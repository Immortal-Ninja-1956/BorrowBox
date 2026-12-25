import { listingFields } from "../shared/validation";
import { isAllowedEmail } from "./_core/identity";
import { checkTextModeration } from "./moderation";
import { holdPhoto } from "./media";
import { PublicError, logFailure } from "./_core/errors";
import { eq, desc, and, or, sql, like, ilike, asc, lt, ne, inArray, isNull, gte, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { users, items, deals, reviews, messages, item_reports, revoked_tokens, revokedSessions, admin_actions, item_rejections, image_vision_cache, deal_events, user_pin_failures } from "../drizzle/schema";
import type {
  InsertUser,
  InsertReview,
  InsertMessage,
  InsertItemReport,
  InsertAdminAction,
  InsertItemRejection,
  InsertImageVisionCache,
} from "../drizzle/schema";
import crypto from "crypto";

import { parseCurrencyAmount } from "../shared/currency";
import { canCompleteDeal, canParticipantCancel, isDealFrozen, isValidDealTransition } from "../shared/dealLifecycle";
import { decryptPin, generatePin, verifyPin } from "./pin";
import { databaseConfig } from "./databaseConfig";

let client: postgres.Sql | undefined;
let connecting: Promise<ReturnType<typeof drizzle>> | undefined;

async function probe(query: Promise<unknown>, timeout: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Database probe timed out")), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function connectDatabase() {
  const credentials = databaseConfig();
  for (let attempt = 0; attempt < 2; attempt++) {
    let pool: postgres.Sql | undefined;
    try {
      pool = postgres({
        ...credentials, prepare: false, connect_timeout: 5, idle_timeout: 30,
        connection: { statement_timeout: 15000, lock_timeout: 5000 },
        onnotice: () => {},
      });
      await probe(pool`SELECT 1`, 6000);
      const db = drizzle(pool);
      client = pool;
      return db;
    } catch {
      await pool?.end({ timeout: 0 }).catch(() => logFailure("Database.close"));
      logFailure("Database.connect", 503);
      if (!attempt) await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  throw new Error("Database unavailable");
}

export function getDb() {
  return connecting ??= connectDatabase().catch(error => {
    connecting = undefined;
    throw error;
  });
}

let checking: Promise<boolean> | undefined;

export function databaseReady() {
  if (!client) return Promise.resolve(false);
  if (checking) return checking;

  // Keep returning 503 after a timeout until this query actually settles.
  // Do not enqueue more work or open a second cancellation connection on
  // a stalled network. Startup probes instead discard their entire pool.
  const pool = client;
  const query = pool`SELECT 1`.finally(() => {
    if (client === pool) checking = undefined;
  });
  checking = probe(query, 2000).then(() => true, () => false);
  return checking;
}

export async function closeDbConnection() {
  await connecting?.catch(() => {});
  const pool = client;
  client = undefined;
  checking = undefined;
  connecting = undefined;
  await pool?.end({ timeout: 5 }).catch(() => logFailure("Database.close"));
}

// ─── Auth ────────────────────────────────────────────────────────────────────

export async function isSessionRevoked(sessionHash: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [revoked] = await db.select().from(revokedSessions)
    .where(eq(revokedSessions.sessionHash, sessionHash));
  return !!revoked;
}

export async function revokeSession(sessionHash: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.insert(revokedSessions).values({ sessionHash }).onConflictDoNothing();
}

async function lockActiveUsers(tx: Transaction, ...ids: number[]) {
  const active = await tx.select({ id: users.id, email: users.email, verified: users.isEmailVerified, subject: users.providerId }).from(users)
    .where(and(inArray(users.id, ids), isNull(users.deletedAt), eq(users.isBanned, 0)))
    .orderBy(users.id).for("share");
  if (active.length !== new Set(ids).size || active.some(u => !u.subject || !u.verified || !isAllowedEmail(u.email))) conflict("Account no longer available.");
}

export async function getUserById(userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getUsersByIds(userIds: number[]) {
  if (userIds.length === 0) return [];
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(users)
    .where(inArray(users.id, userIds));
}

export async function updateUserProfile(
  userId: number,
  data: {
    upiId?: string;
    upiName?: string;
    whatsapp?: string | null;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const updateData: any = {};
  if (data.upiId !== undefined) updateData.upiId = data.upiId;
  if (data.upiName !== undefined) updateData.upiName = data.upiName;
  if (data.whatsapp !== undefined) updateData.whatsapp = data.whatsapp;
  return await db.update(users).set(updateData).where(and(eq(users.id, userId), isNull(users.deletedAt)));
}

export async function updateUserEmailOtp(
  userId: number,
  otp: string,
  expiresAt: Date
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  // Store a SHA-256 hash — the raw OTP never touches the database
  const otpHash = crypto.createHash("sha256").update(otp).digest("hex");
  return await db
    .update(users)
    .set({ emailOtp: otpHash, emailOtpExpiresAt: expiresAt })
    .where(eq(users.id, userId));
}

// ─── Items ────────────────────────────────────────────────────────────────────

export async function createItem(data: {
  sellerId: number;
  title: string;
  description?: string;
  amount: string;
  imageUrl?: string;
  category?: string;
  condition?: string;
}): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const formattedAmount = parseCurrencyAmount(data.amount);
  return db.transaction(async tx => {
    await lockActiveUsers(tx, data.sellerId);
    if (data.imageUrl) await holdPhoto(tx, data.sellerId, data.imageUrl);
    const result = await tx.insert(items).values({
      sellerId: data.sellerId,
      title: data.title,
      description: data.description,
      amount: formattedAmount as any,
      imageUrl: data.imageUrl,
      category: data.category,
      condition: data.condition as any,
    }).returning({ insertId: items.id });
    return result[0].insertId;
  });
}

export async function getItemById(itemId: number, includeDeleted = false) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const conditions = [eq(items.id, itemId)];
  if (!includeDeleted) {
    conditions.push(isNull(items.deletedAt));
  }
  const result = await db
    .select()
    .from(items)
    .where(and(...conditions))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getItemsBySellerId(sellerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db
    .select()
    .from(items)
    .where(and(eq(items.sellerId, sellerId), isNull(items.deletedAt)));
}



export async function getPagedItems(options: {
  limit: number;
  offset: number;
  minPrice?: number;
  maxPrice?: number;
  conditions?: (typeof items.$inferSelect.condition)[];
  search?: string;
  category?: string;
  sellerId?: number;
  sortBy?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const conditions: any[] = [eq(items.status, "OPEN"), isNull(items.deletedAt)];

  if (options.category && options.category !== "all") {
    conditions.push(eq(items.category, options.category));
  }

  if (options.minPrice !== undefined) {
    conditions.push(gte(items.amount, String(options.minPrice)));
  }
  if (options.maxPrice !== undefined) {
    conditions.push(lte(items.amount, String(options.maxPrice)));
  }
  if (options.conditions?.length) {
    conditions.push(inArray(items.condition, options.conditions));
  }

  if (options.sellerId !== undefined) {
    conditions.push(eq(items.sellerId, options.sellerId));
  }

  if (options.search) {
    conditions.push(
      sql`to_tsvector('english', ${items.title} || ' ' || coalesce(${items.description}, '')) @@ plainto_tsquery('english', ${options.search})`
    );
  }

  const sellers = aliasedTable(users, "sellers");

  let query = db
    .select({
      item: items,
      sellerName: sellers.name,
      sellerTrustScore: sellers.trustScore,
      sellerWhatsappVerified: sellers.whatsappVerified,
      sellerRole: sellers.role,
    })
    .from(items)
    .innerJoin(sellers, eq(items.sellerId, sellers.id))
    .where(and(...conditions));

  if (options.sortBy === "price-low") {
    query = query.orderBy(asc(items.amount), desc(items.id)) as any;
  } else if (options.sortBy === "price-high") {
    query = query.orderBy(desc(items.amount), desc(items.id)) as any;
  } else if (options.sortBy === "oldest") {
    query = query.orderBy(asc(items.createdAt), asc(items.id)) as any;
  } else {
    // Default to newest first
    query = query.orderBy(desc(items.createdAt), desc(items.id)) as any;
  }

  const results = await query.limit(options.limit).offset(options.offset);
  return results.map(r => ({
    ...r.item,
    sellerName: r.sellerName,
    sellerTrustScore: r.sellerTrustScore,
    sellerWhatsappVerified: r.sellerWhatsappVerified,
    sellerRole: r.sellerRole,
  }));
}

export async function updateItem(
  itemId: number, owner: number, revision: number,
  data: {
    title?: string;
    description?: string;
    amount?: string;
    imageUrl?: string;
    category?: string;
    condition?: string;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const updateData: any = {};
  if (data.title !== undefined) updateData.title = data.title;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.amount !== undefined) updateData.amount = parseCurrencyAmount(data.amount);
  if (data.imageUrl !== undefined) updateData.imageUrl = data.imageUrl;
  if (data.category !== undefined) updateData.category = data.category;
  if (data.condition !== undefined) updateData.condition = data.condition;
  if (Object.keys(updateData).length === 0) return;
  return db.transaction(async tx => {
    await lockActiveUsers(tx, owner);
    const [item] = await tx.select().from(items).where(and(
      eq(items.id, itemId), eq(items.sellerId, owner), isNull(items.deletedAt),
    )).for("update");
    if (!item || item.status !== "OPEN" || item.revision !== revision) conflict("Listing is no longer editable.");
    updateData.revision = item.revision + 1;
    if ((data.title !== undefined && data.title !== item.title) ||
        (data.description !== undefined && data.description !== (item.description ?? ""))) updateData.approvedText = false;
    if (data.imageUrl && data.imageUrl !== item.imageUrl) await holdPhoto(tx, owner, data.imageUrl);
    await tx.update(items).set(updateData).where(eq(items.id, itemId));
  });
}

async function retireItem(tx: Transaction, itemId: number, owner?: number) {
  const item = await lockListing(tx, itemId);
  if (owner !== undefined && item.sellerId !== owner) throw new PublicError({ code: "FORBIDDEN" });
  if (item.deletedAt) conflict("Listing already removed.");
  const [active] = await tx.select({ id: deals.id }).from(deals).where(and(
    eq(deals.itemId, itemId), ne(deals.status, "PAID"), ne(deals.status, "CANCELLED"),
  )).limit(1);
  if (active) conflict("Resolve all active deals before removing this listing.");
  await tx.update(items).set({ deletedAt: new Date() }).where(eq(items.id, itemId));
}

export async function deleteItem(itemId: number, owner: number) {
  const db = await getDb();
  return db.transaction(tx => retireItem(tx, itemId, owner));
}

// ─── Deals ────────────────────────────────────────────────────────────────────

export async function expireOldDeals() {
  const db = await getDb();
  await db.transaction(expireInTransaction);
}

async function expireInTransaction(db: Transaction) {
  const now = new Date();
  const openCutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000);
  const pickupCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const expired = or(
    and(eq(deals.status, "OPEN"), lt(deals.createdAt, openCutoff),
      sql`NOT EXISTS (SELECT 1 FROM deal_events e WHERE e."dealId"=${deals.id}
        AND e."toStatus"='OPEN' AND e.timestamp >= ${openCutoff.toISOString()}::timestamp)`),
    and(inArray(deals.status, ["Contacted", "Shipped"]), lt(deals.updatedAt, pickupCutoff)),
  );
  const candidates = await db.select({ id: deals.id }).from(deals).where(expired).orderBy(deals.itemId, deals.id);
  for (const candidate of candidates) {
    await lockedDeal(db, candidate.id, async (tx, deal, item) => {
      // An active user or another worker may have progressed this deal.
      const [stillExpired] = await tx.select({ id: deals.id }).from(deals)
        .where(and(eq(deals.id, deal.id), expired));
      if (!stillExpired) return;
      if (deal.pinViewedAt || deal.pinAttempts > 0 || deal.utr !== null) {
        await transition(tx, deal, "NEEDS_ATTENTION", null, "Expired with activity requiring review");
      } else {
        await cancelAndReconcile(tx, deal, item, null, "Expired due to inactivity");
      }
    });
  }
  await db.delete(revoked_tokens).where(lt(revoked_tokens.expiresAt, now));
  await pruneVision(db);
}

export async function createDeal(data: {
  itemId: number;
  sellerId: number;
  buyerId: number;
  amount: string;
  pinHash?: string;
  pinEncrypted?: string;
}): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const formattedAmount = parseCurrencyAmount(data.amount);
  return db.transaction(async tx => {
    await lockActiveUsers(tx, data.sellerId, data.buyerId);
    const item = await lockListing(tx, data.itemId);
    if (item.deletedAt || item.status !== "OPEN" || item.sellerId !== data.sellerId ||
        item.amount !== formattedAmount || data.buyerId === item.sellerId) {
      conflict("This listing has changed or is no longer open.");
    }
    if (!item.approvedText && !checkTextModeration(item.title, item.description).safe) {
      conflict("This listing needs moderator review.");
    }
    const [winner] = await tx.select({ id: deals.id }).from(deals)
      .where(and(eq(deals.itemId, item.id), eq(deals.status, "PAID"))).limit(1);
    if (winner) conflict("This listing has already been sold.");
    const [result] = await tx.insert(deals).values({
      ...data, amount: item.amount, status: "OPEN", listingPhoto: item.imageUrl,
    }).onConflictDoNothing().returning({ id: deals.id });
    if (!result) conflict("Already expressed interest in this listing.");
    return result.id;
  });
}

export async function revealDealPin(dealId: number, buyerId: number) {
  return withLockedDeal(dealId, async (tx, deal, item) => {
    if (buyerId !== deal.buyerId) {
      throw new PublicError({ code: "FORBIDDEN", message: "Only the buyer can view the deal PIN" });
    }
    if (!canCompleteDeal(deal) || item.status !== "DELIVERED" || item.deletedAt) {
      conflict("PIN unavailable until delivery is confirmed for an active sale.");
    }
    if (!deal.pinEncrypted || !deal.pinHash) {
      throw new PublicError({ code: "INTERNAL_SERVER_ERROR", message: "PIN data is missing for this deal" });
    }
    const pin = decryptPin(deal.pinEncrypted);
    if (!deal.pinViewedAt) {
      await tx.update(deals).set({ pinViewedAt: new Date() }).where(eq(deals.id, deal.id));
    }
    return { pin, viewedBefore: !!deal.pinViewedAt };
  });
}

export async function setDealUtr(dealId: number, utr: string, buyerId: number) {
  try {
    await withLockedDeal(dealId, async (tx, deal) => {
      if (deal.buyerId !== buyerId) throw new PublicError({ code: "FORBIDDEN" });
      if (deal.utr !== null || !["PAID", "DISPUTED"].includes(deal.status)) {
        conflict("Evidence already submitted or deal state changed.");
      }
      // A review loaded in the same clock tick must still become stale.
      const submitted = new Date(Math.max(Date.now(), deal.updatedAt.getTime() + 1));
      await tx.update(deals).set({ utr, utrSubmittedAt: submitted, updatedAt: submitted }).where(eq(deals.id, dealId));
    }, buyerId);
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    if ((cause as { code?: string })?.code === "23505") conflict("This reference is already in use.");
    throw error;
  }
}

export async function isDuplicateUtr(utr: string, excludeDealId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const result = await db
    .select()
    .from(deals)
    .where(and(eq(deals.utr, utr), ne(deals.id, excludeDealId)))
    .limit(1);
  return result.length > 0;
}

type Deal = typeof deals.$inferSelect;
type Item = typeof items.$inferSelect;
type Status = Deal["status"];
type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function conflict(message: string): never {
  throw new PublicError({ code: "CONFLICT", message });
}

// Always lock the listing before any of its deals, including competing offers.
// A deal lookup before locking is only a locator. Re-read its state under lock.
async function lockListing(tx: Transaction, itemId: number) {
  const [item] = await tx.select().from(items).where(eq(items.id, itemId)).for("update");
  if (!item) throw new PublicError({ code: "NOT_FOUND", message: "Item not found" });
  return item;
}

async function withLockedDeal<T>(
  dealId: number,
  action: (tx: Transaction, deal: Deal, item: Item) => Promise<T>,
  actorId?: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db.transaction(tx => lockedDeal(tx, dealId, action, actorId));
}

async function lockedDeal<T>(
  tx: Transaction, dealId: number,
  action: (tx: Transaction, deal: Deal, item: Item) => Promise<T>,
  actorId?: number,
) {
    // Match the account -> listing -> deal order used when creating obligations.
    if (actorId !== undefined) {
      const [actor] = await tx.select({ id: users.id }).from(users).where(and(
        eq(users.id, actorId), isNull(users.deletedAt), eq(users.isBanned, 0),
      )).for("update");
      if (!actor) throw new PublicError({ code: "FORBIDDEN" });
    }
    const [ref] = await tx.select({ itemId: deals.itemId }).from(deals).where(eq(deals.id, dealId));
    if (!ref) throw new PublicError({ code: "NOT_FOUND", message: "Deal not found" });
    const item = await lockListing(tx, ref.itemId);
    const [deal] = await tx.select().from(deals).where(eq(deals.id, dealId)).for("update");
    if (!deal || deal.itemId !== item.id || deal.sellerId !== item.sellerId) {
      conflict("Deal and listing no longer match.");
    }
    return action(tx, deal, item);
}

async function transition(
  tx: Transaction, deal: Deal, status: Status, actorId: number | null, reason: string,
) {
  if (!isValidDealTransition(deal.status, status)) {
    conflict(`Invalid deal status transition from ${deal.status} to ${status}`);
  }
  await tx.update(deals).set({ status }).where(eq(deals.id, deal.id));
  await tx.insert(deal_events).values({
    dealId: deal.id, fromStatus: deal.status, toStatus: status, actorId, reason,
  });
}

async function cancelAndReconcile(
  tx: Transaction, deal: Deal, item: Item, actorId: number | null, reason: string,
) {
  await transition(tx, deal, "CANCELLED", actorId, reason);
  if (item.deletedAt || item.status === "SOLD" || item.status === "OPEN") return;
  const [remaining] = await tx.select({ id: deals.id }).from(deals).where(and(
    eq(deals.itemId, item.id),
    inArray(deals.status, ["Shipped", "DELIVERED", "CONFIRMED", "PAID", "DISPUTED", "NEEDS_ATTENTION"]),
  )).limit(1);
  if (!remaining) await tx.update(items).set({ status: "OPEN" }).where(eq(items.id, item.id));
}

export async function setDealDisputed(dealId: number, actorId: number, expected: Status) {
  await withLockedDeal(dealId, async (tx, deal) => {
    if (actorId !== deal.buyerId && actorId !== deal.sellerId) throw new PublicError({ code: "FORBIDDEN" });
    if (deal.status !== expected) conflict("Deal changed. Refresh before raising a dispute.");
    if (deal.disputeCount >= 3) {
      conflict("Dispute limit reached for this deal (maximum 3 disputes allowed). Please contact support for manual resolution.");
    }
    const replacement = await generatePin();
    if (deal.pinHash && await verifyPin(replacement.plain, deal.pinHash)) {
      conflict("Could not replace the PIN. Please retry.");
    }
    await transition(tx, deal, "DISPUTED", actorId, "Dispute raised");
    await tx.update(deals).set({
      disputedAt: new Date(), disputeCount: deal.disputeCount + 1,
      pinHash: replacement.hash, pinEncrypted: replacement.encrypted,
      pinViewedAt: null, pinAttempts: 0, pinLockedAt: null,
    }).where(eq(deals.id, deal.id));
  }, actorId);
}

export async function getDealRawById(dealId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db
    .select()
    .from(deals)
    .where(eq(deals.id, dealId))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

const GLOBAL_PIN_FAILURE_LIMIT = 15;
const DEAL_PIN_FAILURE_LIMIT = 3;

export async function confirmDealPin(dealId: number, actorId: number, pin: string) {
  // A rejected guess must commit its counters before the RPC returns an error.
  const failure = await withLockedDeal(dealId, async (tx, deal, item) => {
    if (deal.sellerId !== actorId) {
      throw new PublicError({ code: "FORBIDDEN", message: "Only the seller can confirm with PIN" });
    }
    if (!canCompleteDeal(deal) || item.status !== "DELIVERED" || item.deletedAt) {
      conflict("PIN entry requires a confirmed delivery on an active deal.");
    }
    if (deal.pinLockedAt || deal.pinAttempts >= DEAL_PIN_FAILURE_LIMIT) {
      throw new PublicError({ code: "BAD_REQUEST", message: "PIN entry is locked. Please raise a dispute to unlock." });
    }
    if (!deal.pinHash) conflict("PIN unavailable for this deal.");

    // The seller row serializes first failures, window resets and successes
    // across listings even when there is no counter row to lock yet.
    const now = sql`statement_timestamp() AT TIME ZONE 'UTC'`;
    const [window] = await tx.select().from(user_pin_failures).where(and(
      eq(user_pin_failures.userId, actorId), sql`${user_pin_failures.resetAt} > ${now}`,
    )).for("update");
    if (window && window.failureCount >= GLOBAL_PIN_FAILURE_LIMIT) {
      throw new PublicError({ code: "TOO_MANY_REQUESTS", message: "Global PIN limit exceeded. Try again later." });
    }
    if (await verifyPin(pin, deal.pinHash)) {
      await finishSale(tx, deal, item, actorId);
      await tx.delete(user_pin_failures).where(eq(user_pin_failures.userId, actorId));
      return null;
    }

    const failureCount = (window?.failureCount ?? 0) + 1;
    const resetAt = window?.resetAt ?? sql`(${now}) + interval '1 hour'`;
    await tx.insert(user_pin_failures).values({ userId: actorId, failureCount, resetAt })
      .onConflictDoUpdate({ target: user_pin_failures.userId, set: window ? { failureCount } : { failureCount, resetAt } });
    const pinAttempts = deal.pinAttempts + 1;
    await tx.update(deals).set({
      pinAttempts, pinLockedAt: pinAttempts === DEAL_PIN_FAILURE_LIMIT ? now : null,
    }).where(eq(deals.id, dealId));
    if (failureCount === GLOBAL_PIN_FAILURE_LIMIT) {
      await tx.insert(item_reports).values({
        itemId: item.id, reporterId: actorId, securityAlert: true, reason: "Security Alert: Brute Force",
        description: "Global PIN failure limit reached. PIN verification locked until the window resets.",
      });
    }
    return { pinAttempts, failureCount };
  }, actorId);

  if (failure) {
    const locked = failure.pinAttempts === DEAL_PIN_FAILURE_LIMIT;
    const global = failure.failureCount === GLOBAL_PIN_FAILURE_LIMIT;
    const message = locked ? "PIN is now locked after 3 failed attempts. Raise a dispute to reset."
      : global ? "Incorrect PIN." : `Incorrect PIN. ${DEAL_PIN_FAILURE_LIMIT - failure.pinAttempts} attempt(s) remaining.`;
    throw new PublicError({
      code: "BAD_REQUEST",
      message: global ? message + " Global PIN limit reached. Try again later." : message,
    });
  }
}

export async function completeDealAtomically(dealId: number, actorId: number, expected: Status) {
  await withLockedDeal(dealId, async (tx, deal, item) => {
    if (deal.buyerId !== actorId) throw new PublicError({ code: "FORBIDDEN" });
    if (deal.status !== expected || !canCompleteDeal(deal)) conflict("Deal is not ready for payment.");
    if (item.status !== "DELIVERED" || item.deletedAt) conflict("Listing is not awaiting payment.");
    await finishSale(tx, deal, item, actorId);
  });
}

async function finishSale(tx: Transaction, deal: Deal, item: Item, actorId: number) {
  const others = await tx.select().from(deals).where(and(
    eq(deals.itemId, item.id), ne(deals.id, deal.id), ne(deals.status, "CANCELLED"),
  )).for("update");
  if (others.some(other => other.status === "PAID")) conflict("This listing has already been sold.");
  // Reconcile stray offers from older data. Preserve disputes and evidence.
  for (const other of others) {
    if (other.status === "OPEN") {
      await transition(tx, other, "CANCELLED", actorId, "Listing sold to another buyer");
    }
  }
  await transition(tx, deal, "PAID", actorId, "Completion recorded by BorrowBox");
  await tx.update(items).set({ status: "SOLD" }).where(eq(items.id, item.id));
}

// A legacy receipt may still have a saved UPI link during a freeze.
function participantDeal<T extends Deal>(deal: T) {
  return isDealFrozen(deal.status)
    ? { ...deal, upiQrCode: null, pinHash: null, pinEncrypted: null }
    : deal;
}

export async function getDealById(dealId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db
    .select({
      deal: deals,
      item: items,
    })
    .from(deals)
    .innerJoin(items, eq(deals.itemId, items.id))
    .where(eq(deals.id, dealId))
    .limit(1);
  return result.length > 0 ? participantDeal({ ...result[0].deal, item: result[0].item }) : null;
}

export async function getDealsByItemId(itemId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const rows = await db.select().from(deals).where(eq(deals.itemId, itemId));
  return rows.map(participantDeal);
}

export async function getDealsBySellerId(sellerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const results = await db
    .select({
      deal: deals,
      item: items,
    })
    .from(deals)
    .innerJoin(items, eq(deals.itemId, items.id))
    .where(eq(deals.sellerId, sellerId));
  return results.map(r => participantDeal({ ...r.deal, item: r.item }));
}

export async function getCompletedDealsCountBySellerId(sellerId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(deals)
    .where(
      and(
        eq(deals.sellerId, sellerId),
        eq(deals.status, "PAID")
      )
    );
  return Number(result[0]?.count || 0);
}

export async function getDealsByBuyerId(buyerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const results = await db
    .select({
      deal: deals,
      item: items,
    })
    .from(deals)
    .innerJoin(items, eq(deals.itemId, items.id))
    .where(eq(deals.buyerId, buyerId));
  return results.map(r => participantDeal({ ...r.deal, item: r.item }));
}

export async function confirmDeliveryAtomically(
  dealId: number, qrCode: string | undefined, actorId: number,
) {
  await withLockedDeal(dealId, async (tx, deal, item) => {
    if (actorId !== deal.buyerId) throw new PublicError({ code: "FORBIDDEN" });
    if (item.status !== "DELIVERED" || item.deletedAt) conflict("Listing is not awaiting confirmation.");
    await transition(tx, deal, "CONFIRMED", actorId, "Delivery confirmed by buyer");
    await tx.update(deals).set({ buyerConfirmed: 1, upiQrCode: qrCode ?? null })
      .where(eq(deals.id, dealId));
  });
}

export async function advanceDealStatusAtomically(
  dealId: number, expected: Status, status: "OPEN" | "Shipped" | "DELIVERED", actorId: number,
) {
  await withLockedDeal(dealId, async (tx, deal, item) => {
    if (actorId !== deal.sellerId) throw new PublicError({ code: "FORBIDDEN" });
    if (isDealFrozen(deal.status)) conflict("An independent administrator must reopen this deal.");
    if (deal.status !== expected || item.status === "SOLD" || item.deletedAt) {
      conflict("The listing or deal has changed. Refresh before continuing.");
    }
    const others = await tx.select().from(deals)
      .where(and(eq(deals.itemId, item.id), ne(deals.id, dealId), ne(deals.status, "CANCELLED")))
      .for("update");
    if (others.some(d => ["Shipped", "DELIVERED", "CONFIRMED", "PAID"].includes(d.status))) {
      conflict("Another active deal is already in progress for this item.");
    }
    await transition(tx, deal, status, actorId, `Advanced status to ${status}`);
    await tx.update(items).set({ status }).where(eq(items.id, item.id));
    if (deal.buyerConfirmed || deal.upiQrCode) {
      await tx.update(deals).set({ buyerConfirmed: 0, upiQrCode: null }).where(eq(deals.id, dealId));
    }
    if (status === "OPEN") return;
    for (const other of others) {
      if (other.status === "OPEN") {
        await transition(tx, other, "CANCELLED", actorId, "Auto-cancelled due to another deal progressing");
      }
    }
  }, actorId);
}

export async function cancelDealAtomically(
  dealId: number, actorId: number, expected: Status,
) {
  await withLockedDeal(dealId, async (tx, deal, item) => {
    if (actorId !== deal.buyerId && actorId !== deal.sellerId) throw new PublicError({ code: "FORBIDDEN" });
    if (deal.status !== expected) conflict("Deal changed. Refresh before cancelling.");
    if (!canParticipantCancel(deal.status)) {
      throw new Error("CANNOT_CANCEL_TERMINAL");
    }
    await cancelAndReconcile(tx, deal, item, actorId, "Deal cancelled by user");
  });
}

export function manageDealAsAdmin(dealId: number, adminId: number, review?: {
  status: "DISPUTED" | "NEEDS_ATTENTION"; version: string; reason: string; decision: "CANCEL" | "REOPEN";
}) {
  return audited({ adminId, action: review?.decision === "REOPEN" ? "REOPEN_DEAL" : "CANCEL_DEAL", targetId: dealId, details: review?.reason ?? "Cancelled by administrator" },
    tx => lockedDeal(tx, dealId, async (tx, deal, item) => {
      if (deal.sellerId === adminId || deal.buyerId === adminId) throw new PublicError({ code: "FORBIDDEN" });
      if (review || isDealFrozen(deal.status)) {
        if (!review || review.status !== deal.status || review.version !== deal.updatedAt.toISOString()) {
          conflict("Review the latest evidence before resolving this deal.");
        }
      }
      if (review?.decision !== "REOPEN") {
        return cancelAndReconcile(tx, deal, item, adminId, "Cancelled by administrator");
      }
      const [blocking] = await tx.select({id:deals.id}).from(deals).where(and(
        eq(deals.itemId,item.id), ne(deals.id,deal.id),
        inArray(deals.status,["Shipped","DELIVERED","CONFIRMED","PAID","DISPUTED","NEEDS_ATTENTION"])
      )).limit(1);
      if (blocking || item.deletedAt || item.status === "SOLD") conflict("Listing is unavailable.");
      const pin = await generatePin();
      if (deal.pinHash && await verifyPin(pin.plain, deal.pinHash)) conflict("Retry PIN replacement.");
      await transition(tx, deal, "OPEN", adminId, "Reopened after administrator review");
      await tx.update(deals).set({
        buyerConfirmed: 0, upiQrCode: null, pinHash: pin.hash, pinEncrypted: pin.encrypted,
        pinViewedAt: null, pinAttempts: 0, pinLockedAt: null,
      }).where(eq(deals.id, deal.id));
      await tx.update(items).set({status:"OPEN"}).where(eq(items.id,item.id));
    }));
}

export async function getFrozenDeals(adminId: number) {
  const db = await getDb();
  return db.transaction(async tx => {
    await requireAdmin(tx, adminId);
    const rows = await tx.select({
      id: deals.id, status: deals.status, updatedAt: deals.updatedAt, evidenceAt: deals.utrSubmittedAt,
      disputes: deals.disputeCount, itemId: deals.itemId,
    }).from(deals).where(and(inArray(deals.status, ["DISPUTED", "NEEDS_ATTENTION"]),
      ne(deals.sellerId, adminId), or(isNull(deals.buyerId), ne(deals.buyerId, adminId))))
      .orderBy(asc(deals.updatedAt));
    return rows.map(({updatedAt,...row}) => ({...row, version: updatedAt.toISOString()}));
  });
}

export async function updateUserResetToken(
  email: string,
  token: string | null,
  expiresAt: Date | null
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  
  let tokenHash = null;
  if (token) {
    tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  }

  return await db
    .update(users)
    .set({ resetToken: tokenHash, resetTokenExpiresAt: expiresAt })
    .where(eq(users.email, email));
}

export async function getUserByResetToken(token: string) {
  const db = await getDb();
  if (!db) return undefined;

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  const result = await db
    .select()
    .from(users)
    .where(eq(users.resetToken, tokenHash))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}



export async function incrementUserTokenVersion(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db
    .update(users)
    .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(eq(users.id, userId));
}

// Serialize writers before reading an aggregate under READ COMMITTED.
// NO KEY UPDATE is compatible with foreign-key checks by other reviewers.
async function lockRecipients(tx: Transaction, id?: number) {
  await tx.select({ id: users.id }).from(users)
    .where(id === undefined ? undefined : eq(users.id, id)).orderBy(users.id).for("no key update");
}

async function refreshScores(tx: Transaction, id?: number) {
  const changed = await tx.update(users).set({
    trustScore: sql`(SELECT round(avg(r.rating),2) FROM reviews r WHERE r."revieweeId" = users.id)`,
  }).where(id === undefined ? undefined : eq(users.id, id)).returning({ id: users.id });
  return changed.length;
}

export function recomputeAllUserTrustScores(adminId: number) {
  return audited({ adminId, action: "RECOMPUTE_TRUST_SCORES", targetId: 0 }, async tx => {
    await lockRecipients(tx);
    return refreshScores(tx);
  });
}

export async function createReview(review: InsertReview) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.transaction(async (tx) => {
    await lockRecipients(tx, review.revieweeId);
    const [result] = await tx.insert(reviews).values(review).onConflictDoNothing().returning({ insertId: reviews.id });
    if (!result) conflict("Already reviewed this deal.");
    await refreshScores(tx, review.revieweeId);
    return result.insertId;
  });
}

export async function getReviewsByDealId(dealId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.select().from(reviews).where(eq(reviews.dealId, dealId));
}

export async function getUserReviews(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db
    .select()
    .from(reviews)
    .where(eq(reviews.revieweeId, userId))
    .orderBy(desc(reviews.createdAt));
}

export async function getUserTrustScore(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db
    .select({
      averageRating: sql<string | null>`round(avg(${reviews.rating}),1)::text`,
      trustScore: sql<string | null>`round(avg(${reviews.rating}),2)::text`,
      totalReviews: sql<number>`count(*)::int`,
    })
    .from(reviews)
    .where(eq(reviews.revieweeId, userId));
  return result[0];
}

// Messages

export async function getMessagesByDealId(dealId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db
    .select()
    .from(messages)
    .where(eq(messages.dealId, dealId))
    .orderBy(asc(messages.createdAt));
}

export async function createMessage(data: InsertMessage) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(messages).values(data).returning({ insertId: messages.id });
  return result[0].insertId;
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export async function getAllUsersAdmin(options?: { limit?: number; offset?: number }) {
  const limit = options?.limit ?? 100;
  const offset = options?.offset ?? 0;
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isBanned: users.isBanned,
      createdAt: users.createdAt,
      whatsappVerified: users.whatsappVerified,
    })
    .from(users)
    .orderBy(desc(users.createdAt))
    .limit(limit)
    .offset(offset);
}

export function updateUserBanStatus(userId: number, isBanned: 0 | 1, adminId: number) {
  return audited({ adminId, action: isBanned ? "BAN_USER" : "UNBAN_USER", targetId: userId }, async tx => {
    const changed = await tx.update(users).set({ isBanned }).where(and(
      eq(users.id, userId), eq(users.role, "user"), ne(users.id, adminId),
      ne(users.isBanned, isBanned), isNull(users.deletedAt)
    )).returning({ id: users.id });
    if (!changed.length) conflict("Account unavailable, protected or already in this state.");
  });
}

export async function getPlatformStats() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [userCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users);
  const [itemCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(items);
  const [dealCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(deals);

  return {
    totalUsers: Number(userCount?.count || 0),
    totalItems: Number(itemCount?.count || 0),
    totalDeals: Number(dealCount?.count || 0),
  };
}

import { aliasedTable } from "drizzle-orm";

// ─── Reports ────────────────────────────────────────────────────────────────────

export async function getItemReportByUserAndItem(itemId: number, reporterId: number) {
  const db = await getDb();
  if (!db) return null;
  const [report] = await db
    .select()
    .from(item_reports)
    .where(and(eq(item_reports.itemId, itemId), eq(item_reports.reporterId, reporterId), eq(item_reports.securityAlert, false)))
    .limit(1);
  return report || null;
}

export async function createItemReport(data: InsertItemReport) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(item_reports).values({ ...data, securityAlert: false }).onConflictDoNothing().returning({ insertId: item_reports.id });
  if (!result.length) conflict("Already reported this item.");
  return result[0].insertId;
}

export async function getAllItemReportsAdmin(options?: { limit?: number; offset?: number }) {
  const limit = options?.limit ?? 100;
  const offset = options?.offset ?? 0;
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  
  const reporters = aliasedTable(users, "reporters");
  const sellers = aliasedTable(users, "sellers");

  return await db
    .select({
      id: item_reports.id,
      itemId: item_reports.itemId,
      reporterId: item_reports.reporterId,
      securityAlert: item_reports.securityAlert,
      reason: item_reports.reason,
      description: item_reports.description,
      status: item_reports.status,
      createdAt: item_reports.createdAt,
      reporterName: reporters.name,
      reporterEmail: reporters.email,
      itemTitle: items.title,
      sellerId: items.sellerId,
      sellerName: sellers.name,
      sellerEmail: sellers.email,
      sellerBanned: sellers.isBanned,
      sellerRole: sellers.role,
    })
    .from(item_reports)
    .innerJoin(reporters, eq(item_reports.reporterId, reporters.id))
    .innerJoin(items, eq(item_reports.itemId, items.id))
    .innerJoin(sellers, eq(items.sellerId, sellers.id))
    .orderBy(desc(item_reports.createdAt))
    .limit(limit)
    .offset(offset);
}

export function updateItemReportStatus(reportId: number, status: "OPEN" | "RESOLVED" | "DISMISSED", adminId: number) {
  return audited({ adminId, action: "UPDATE_REPORT_STATUS", targetId: reportId, details: status }, async tx => {
    const changed = await tx.update(item_reports).set({ status }).where(and(
      eq(item_reports.id, reportId), ne(item_reports.status, status)
    )).returning({ id: item_reports.id });
    if (!changed.length) conflict("Report missing or unchanged.");
  });
}

// ─── Token Revocation ────────────────────────────────────────────────────────

export async function revokeToken(tokenHash: string, expiresAt: Date) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  
  // Clean up any already-expired tokens concurrently to keep DB clean
  try {
    await db.delete(revoked_tokens).where(lt(revoked_tokens.expiresAt, new Date()));
  } catch (err) {
    logFailure("Database");
  }

  return await db.insert(revoked_tokens).values({
    tokenHash,
    expiresAt,
  }).onConflictDoNothing();
}

export async function isTokenRevoked(tokenHash: string): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");

  const result = await db
    .select()
    .from(revoked_tokens)
    .where(eq(revoked_tokens.tokenHash, tokenHash))
    .limit(1);

  return result.length > 0;
}

// ─── Admin Audit Trail ────────────────────────────────────────────────────────

async function requireAdmin(tx: Transaction, adminId: number) {
  const [admin] = await tx.select({ id: users.id }).from(users).where(and(
    eq(users.id, adminId), eq(users.role, "admin"), isNull(users.deletedAt), eq(users.isBanned, 0)
  )).for("share");
  if (!admin) throw new PublicError({ code: "FORBIDDEN" });
}

async function audited<T>(entry: InsertAdminAction, mutate: (tx: Transaction) => Promise<T>) {
  const db = await getDb();
  return db.transaction(async tx => {
    await requireAdmin(tx, entry.adminId);
    const result = await mutate(tx);
    await tx.insert(admin_actions).values(entry);
    return result;
  });
}

export function removeListingAsAdmin(itemId: number, adminId: number) {
  return audited({ adminId, action: "DELETE_ITEM", targetId: itemId }, tx => retireItem(tx, itemId));
}

export async function getAdminActions(limit = 100) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const admins = aliasedTable(users, "admins");

  return await db
    .select({
      id: admin_actions.id,
      adminId: admin_actions.adminId,
      action: admin_actions.action,
      targetId: admin_actions.targetId,
      details: admin_actions.details,
      timestamp: admin_actions.timestamp,
      adminName: admins.name,
      adminEmail: admins.email,
    })
    .from(admin_actions)
    .innerJoin(admins, eq(admin_actions.adminId, admins.id))
    .orderBy(desc(admin_actions.timestamp))
    .limit(limit);
}

// ─── Rejection Review Queue ──────────────────────────────────────────────────

export async function createItemRejection(data: InsertItemRejection) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db.transaction(async tx => {
    await lockActiveUsers(tx, data.userId);
    let original: Item | undefined;
    if (data.origin === "edit" && data.originalItemId) {
      original = await lockListing(tx, data.originalItemId);
      if (original.sellerId !== data.userId || original.deletedAt || original.status !== "OPEN" ||
          original.revision !== data.baseRevision) conflict("Listing changed.");
    }
    if (data.imageUrl && data.imageUrl !== original?.imageUrl) await holdPhoto(tx, data.userId, data.imageUrl, true);
    const [result] = await tx.insert(item_rejections).values(data).returning({ insertId: item_rejections.id });
    return result.insertId;
  });
}

export async function getAllItemRejectionsAdmin() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const sellers = aliasedTable(users, "sellers");

  return await db
    .select({
      id: item_rejections.id,
      userId: item_rejections.userId,
      origin: item_rejections.origin,
      originalItemId: item_rejections.originalItemId,
      title: item_rejections.title,
      description: item_rejections.description,
      amount: item_rejections.amount,
      imageUrl: item_rejections.imageUrl,
      category: item_rejections.category,
      condition: item_rejections.condition,
      reason: item_rejections.reason,
      confidenceScores: item_rejections.confidenceScores,
      status: item_rejections.status,
      createdAt: item_rejections.createdAt,
      updatedAt: item_rejections.updatedAt,
      sellerName: sellers.name,
      sellerEmail: sellers.email,
    })
    .from(item_rejections)
    .innerJoin(sellers, eq(item_rejections.userId, sellers.id))
    .orderBy(desc(item_rejections.createdAt));
}

export function dismissRejection(rejectionId: number, adminId: number) {
  return audited({ adminId, action: "UPDATE_REJECTION_STATUS", targetId: rejectionId, details: "DISMISSED" }, async tx => {
    const changed = await tx.update(item_rejections).set({ status: "DISMISSED" }).where(and(
      eq(item_rejections.id, rejectionId), eq(item_rejections.status, "PENDING"), ne(item_rejections.userId, adminId)
    )).returning({ id: item_rejections.id });
    if (!changed.length) conflict("No eligible pending rejection.");
  });
}

export async function approveRejectionAndCreateItem(rejectionId: number, adminId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.transaction(async (tx) => {
    await requireAdmin(tx, adminId);
    const [rejection] = await tx
      .select()
      .from(item_rejections)
      .where(eq(item_rejections.id, rejectionId))
      .for("update");

    if (!rejection) conflict("Rejection record not found");
    if (rejection.status !== "PENDING" || rejection.userId === adminId) conflict("Not eligible for approval.");

    await lockActiveUsers(tx, rejection.userId);
    if (!rejection.origin) conflict("Legacy review has no provenance. Request a new submission.");
    const validated = listingFields.safeParse({
      ...rejection, category: rejection.category ?? undefined, description: rejection.description ?? undefined,
    });
    if (!validated.success) conflict("Invalid listing. Request a new submission.");
    const fields = {
      ...validated.data, description: rejection.description, category: rejection.category,
      imageUrl: rejection.imageUrl, approvedText: true,
    };
    let itemId: number;
    if (rejection.origin === "edit") {
      if (!rejection.originalItemId) conflict("Missing original listing.");
      const original = await lockListing(tx, rejection.originalItemId);
      if (original.deletedAt || original.status !== "OPEN" || original.sellerId !== rejection.userId ||
          original.revision !== rejection.baseRevision) conflict("Original listing has changed.");
      if (fields.imageUrl && fields.imageUrl !== original.imageUrl) await holdPhoto(tx, rejection.userId, fields.imageUrl, true);
      itemId = original.id;
      await tx.update(items).set({ ...fields, revision: original.revision + 1 }).where(eq(items.id, itemId));
    } else {
      if (fields.imageUrl) await holdPhoto(tx, rejection.userId, fields.imageUrl, true);
      const [created] = await tx.insert(items).values({ ...fields, sellerId: rejection.userId }).returning({id:items.id});
      itemId = created.id;
    }

    // 2. Mark rejection status as APPROVED
    await tx
      .update(item_rejections)
      .set({ status: "APPROVED" })
      .where(eq(item_rejections.id, rejectionId));

    // 3. Log admin action
    await tx.insert(admin_actions).values({
      adminId,
      action: "APPROVE_REJECTED_ITEM",
      targetId: itemId,
      details: `Approved false rejection ID ${rejectionId} for seller ID ${rejection.userId}`,
    });

    return itemId;
  });
}

// ─── Image Vision Cache (GCV Deduplication) ──────────────────────────────────

export async function getVisionCacheByHash(imageHash: string) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(image_vision_cache)
    .where(and(eq(image_vision_cache.imageHash, imageHash),
      sql`${image_vision_cache.createdAt} > now() - interval '24 hours'`))
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function saveVisionCacheByHash(data: InsertImageVisionCache) {
  const db = await getDb();
  await db.transaction(async tx => {
    // Serialize eviction across workers without locking the provider call.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(99887767)`);
    await tx.insert(image_vision_cache).values(data).onConflictDoUpdate({
      target: image_vision_cache.imageHash, set: {...data, createdAt: sql`now()`},
    });
    await pruneVision(tx);
  });
}

async function pruneVision(tx: Transaction) {
  await tx.execute(sql`DELETE FROM image_vision_cache WHERE "createdAt" <= now() - interval '24 hours'
    OR id IN (SELECT id FROM image_vision_cache ORDER BY "createdAt" DESC, id DESC OFFSET 4096)`);
}

// ─── Deal Events (Dispute Forensics) ──────────────────────────────────────────

// A buyer can start a deal or dispute unilaterally. Require a seller action too.
export async function sellerContact(sellerId: number, buyerId: number, itemId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [row] = await db.select({ number: users.whatsapp })
    .from(deals)
    .innerJoin(users, eq(users.id, deals.sellerId))
    .innerJoin(items, eq(items.id, deals.itemId))
    .innerJoin(deal_events, eq(deal_events.dealId, deals.id))
    .where(and(
      eq(deals.sellerId, sellerId), eq(deals.buyerId, buyerId), eq(deals.itemId, itemId),
      ne(deals.status, "PAID"), ne(deals.status, "CANCELLED"), isNull(items.deletedAt),
      eq(users.whatsappVerified, 1), eq(users.isBanned, 0),
      eq(deal_events.actorId, sellerId), inArray(deal_events.toStatus, ["Contacted", "Shipped", "DELIVERED"]),
    )).limit(1);
  return row?.number ?? null;
}

export async function getDealEventsByDealId(dealId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const actors = aliasedTable(users, "actors");

  return await db
    .select({
      id: deal_events.id,
      dealId: deal_events.dealId,
      fromStatus: deal_events.fromStatus,
      toStatus: deal_events.toStatus,
      actorId: deal_events.actorId,
      reason: deal_events.reason,
      timestamp: deal_events.timestamp,
      actorName: actors.name,
    })
    .from(deal_events)
    .leftJoin(actors, eq(deal_events.actorId, actors.id))
    .where(eq(deal_events.dealId, dealId))
    .orderBy(asc(deal_events.timestamp));
}

export async function getAllDealEventsAdmin(limit = 100) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const actors = aliasedTable(users, "actors");

  return await db
    .select({
      id: deal_events.id,
      dealId: deal_events.dealId,
      fromStatus: deal_events.fromStatus,
      toStatus: deal_events.toStatus,
      actorId: deal_events.actorId,
      reason: deal_events.reason,
      timestamp: deal_events.timestamp,
      actorName: actors.name,
    })
    .from(deal_events)
    .leftJoin(actors, eq(deal_events.actorId, actors.id))
    .orderBy(desc(deal_events.timestamp))
    .limit(limit);
}

// ─── Distributed Advisory Lock Guarded Scheduler ─────────────────────────────

export async function runDistributedGuardedCleanupJob(): Promise<boolean> {
  try {
    const db = await getDb();
    return await db.transaction(async tx => {
      const [lock] = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(99887766) AS acquired`);
      if (!lock.acquired) return false;
      await expireInTransaction(tx);
      return true;
    });
  } catch {
    logFailure("Distributed Scheduler");
    return false;
  }
}

// ─── Price Suggestion (Median Sold Prices) ──────────────────────────────────

export async function getSuggestedPrice(options: { category?: string; title?: string }) {
  const db = await getDb();
  if (!db) return { suggestedPrice: null, sampleCount: 0, matchedBy: null };

  const cleanCategory = options.category && options.category !== "all" ? options.category : undefined;
  const cleanTitle = options.title?.trim();

  let matchedBy: "title_and_category" | "title" | "category" | null = null;
  // One PAID deal per listing (0002). Aggregate in PostgreSQL using exact numeric
  // arithmetic, including half-paise medians. Never sample the editable asking price.
  const fetchPrices = async (filter: ReturnType<typeof and>) => {
    const ranked = db.select({
      price: deals.amount,
      pos: sql<number>`row_number() over (order by ${deals.amount})`.as("pos"),
      n: sql<number>`count(*) over ()`.as("n"),
    }).from(deals).innerJoin(items, eq(items.id, deals.itemId))
      .where(and(eq(deals.status, "PAID"), sql`${deals.amount} > 0 AND ${deals.amount} <> 'NaN'`, filter)).as("sales");
    const [row] = await db.select({
      suggestedPrice: sql<string>`round(avg(${ranked.price}) filter (where ${ranked.pos} between (${ranked.n}+1)/2 and (${ranked.n}+2)/2),2)::text`,
      sampleCount: sql<number>`count(*)::int`,
      minPrice: sql<string>`min(${ranked.price})::text`,
      maxPrice: sql<string>`max(${ranked.price})::text`,
    }).from(ranked);
    return row.sampleCount ? row : undefined;
  };
  let sample: Awaited<ReturnType<typeof fetchPrices>>;

  const safeTitlePattern = cleanTitle ? cleanTitle.replace(/[%_\\]/g, "\\$&") : "";

  // Stage 1: Try matching BOTH title AND category
  if (cleanTitle && cleanTitle.length >= 2 && cleanCategory) {
    sample = await fetchPrices(
      and(
        eq(items.category, cleanCategory),
        or(
          sql`to_tsvector('english', ${items.title} || ' ' || coalesce(${items.description}, '')) @@ plainto_tsquery('english', ${cleanTitle})`,
          ilike(items.title, `%${safeTitlePattern}%`)
        )
      )
    );
    if (sample) matchedBy = "title_and_category";
  }

  // Stage 2: Fall back to matching Title across all categories
  if (!sample && cleanTitle && cleanTitle.length >= 2) {
    sample = await fetchPrices(
      or(
        sql`to_tsvector('english', ${items.title} || ' ' || coalesce(${items.description}, '')) @@ plainto_tsquery('english', ${cleanTitle})`,
        ilike(items.title, `%${safeTitlePattern}%`)
      )
    );
    if (sample) matchedBy = "title";
  }

  // Stage 3: Fall back to matching Category alone
  if (!sample && cleanCategory) {
    sample = await fetchPrices(eq(items.category, cleanCategory));
    if (sample) matchedBy = "category";
  }

  return sample ? { ...sample, matchedBy } : { suggestedPrice: null, sampleCount: 0, matchedBy: null };
}
