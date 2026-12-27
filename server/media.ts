import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { mediaAssets, type MediaAsset } from "../drizzle/schema";
import { PublicError, logFailure } from "./_core/errors";
import type { getDb } from "./db";
import type { VisionSafetyResult } from "./vision";

// Bump when the model, moderation policy or thresholds change.
export const visionPolicy = "campus-vision-v2";
export const verdictLifetime = 24 * 60 * 60 * 1000;

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

function invalidPhoto(): never {
  throw new PublicError({ code: "BAD_REQUEST", message: "Choose a photo you uploaded, or upload it again." });
}

// Write the cleanup record before the irreversible storage operation. A crash
// before the URL is saved leaves a known key, never an untracked file.
export async function registerPhoto(
  db: Database, ownerId: number, storage: string, result: VisionSafetyResult,
  save: (id: string) => Promise<string>,
) {
  const id = randomUUID();
  await db.insert(mediaAssets).values({
    id, ownerId, storage, visionPolicy, checkedAt: result.checkedAt ?? new Date(), approved: result.safe ? 1 : 0,
    reason: result.reason, confidenceScores: JSON.stringify(result.confidenceScores ?? {}),
  });
  const url = await save(id);
  const [ready] = await db.update(mediaAssets).set({ url })
    .where(and(eq(mediaAssets.id, id), eq(mediaAssets.deleting, 0))).returning();
  if (!ready) invalidPhoto();
  return { imageUrl: url, mediaId: id };
}

// Older clients may echo the exact registered URL instead of the ID. Never
// interpret it as a path or fetch target. Lock again inside the write transaction.
export async function ownedPhoto(db: Database | Tx, owner: number, url: string, id?: string) {
  const [row] = await db.select().from(mediaAssets).where(and(
    id ? eq(mediaAssets.id, id) : eq(mediaAssets.url, url),
    eq(mediaAssets.ownerId, owner), eq(mediaAssets.deleting, 0),
  )).for("update");
  if (!row?.url || (url && url !== row.url)) invalidPhoto();
  return row;
}

export async function holdPhoto(tx: Tx, owner: number, url: string, review = false) {
  const row = await ownedPhoto(tx, owner, url);
  if (!review && (!row.approved || row.visionPolicy !== visionPolicy || !row.checkedAt ||
      row.checkedAt.getTime() <= Date.now() - verdictLifetime)) invalidPhoto();
  await tx.update(mediaAssets).set({ unusedSince: null }).where(eq(mediaAssets.id, row.id));
}

// Retain published listings, transaction history, reports and pending reviews.
// Recheck after acquiring a lock so a concurrent attachment always wins or fails.
const unused = sql`NOT EXISTS (SELECT 1 FROM items i WHERE i."imageUrl" = ${mediaAssets.url}
    AND (i."deletedAt" IS NULL OR i.status = 'SOLD' OR EXISTS (SELECT 1 FROM deals d WHERE d."itemId"=i.id)
      OR EXISTS (SELECT 1 FROM item_reports p WHERE p."itemId"=i.id)))
  AND NOT EXISTS (SELECT 1 FROM deals d WHERE d."listingPhoto" = ${mediaAssets.url})
  AND NOT EXISTS (SELECT 1 FROM item_rejections r WHERE r."imageUrl" = ${mediaAssets.url} AND r.status = 'PENDING')`;

export async function cleanPhotos(db: Database, remove: (asset: MediaAsset) => Promise<void>) {
  const due = or(isNull(mediaAssets.unusedSince), lt(mediaAssets.unusedSince, sql`now() - interval '24 hours'`));
  const candidates = await db.select({ id: mediaAssets.id }).from(mediaAssets)
    .where(and(due, unused)).orderBy(mediaAssets.unusedSince).limit(50);
  for (const { id } of candidates) {
    const claimed = await db.transaction(async tx => {
      const [asset] = await tx.select().from(mediaAssets)
        .where(and(eq(mediaAssets.id, id), due)).for("update", { skipLocked: true });
      if (!asset) return;
      const [row] = await tx.update(mediaAssets).set(asset.unusedSince
        ? { deleting: 1, unusedSince: sql`now()` }
        : { unusedSince: sql`now()` })
        .where(and(eq(mediaAssets.id, id), unused)).returning();
      return row?.deleting ? row : undefined;
    });
    if (!claimed) continue;
    try {
      await remove(claimed);
      await db.delete(mediaAssets).where(and(eq(mediaAssets.id, id), eq(mediaAssets.deleting, 1)));
    } catch {
      // Keep the tombstone ineligible for reuse. Retry on a subsequent sweep.
      logFailure("media.cleanup");
    }
  }
}
