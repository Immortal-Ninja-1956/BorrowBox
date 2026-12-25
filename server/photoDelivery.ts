import { Router } from "express";
import path from "node:path";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { eq, and } from "drizzle-orm";
import { items, item_rejections, mediaAssets } from "../drizzle/schema";
import { getDb, visibleListing } from "./db";
import { authenticateRequest } from "./_core/auth";
import { fetchPrivatePhoto } from "./storage";
import { authenticationStatus, logFailure } from "./_core/errors";
import { failedAuthLimit } from "./_core/limiter";
import { boundedProvider } from "./_core/deadline";
import { listingWidths, registeredPhoto } from "../shared/listingPhotos";

export const photos = Router();
const root = path.resolve("uploads");
const resize = boundedProvider(6, 15000);

// Exact registry or historical listing paths only. No directory mount or
// caller-controlled remote fetch. Verify access before opening either store.
photos.get("/uploads/:file", failedAuthLimit, async (req, res) => {
  res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  res.vary("Authorization");
  const deny = () => { res.sendStatus(404); };
  const file = req.params.file;
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:webp|jpe?g|png|gif)$/i.test(file)) return deny();
  const url = "/uploads/" + file;
  const width = listingWidths.find(value => String(value) === req.query.w);
  if (req.query.w !== undefined && !width) return deny();
  try {
    const db = await getDb();
    const [asset] = await db.select().from(mediaAssets).where(eq(mediaAssets.url, url));
    if (asset?.deleting) return deny();
    const [published] = await db.select({id:items.id}).from(items)
      .where(and(eq(items.imageUrl,url),visibleListing())).limit(1);
    if (!published) {
      let actor;
      try {
        actor = await authenticateRequest(req);
      } catch (error) {
        res.sendStatus(authenticationStatus(error));
        return;
      }
      if (!actor && req.headers.authorization) { res.sendStatus(401); return; }
      if (!actor || actor.isBanned || actor.deletedAt) return deny();
      if (!asset || actor.id !== asset.ownerId) {
        const [review] = await db.select({owner:item_rejections.userId}).from(item_rejections)
          .where(and(eq(item_rejections.imageUrl,url),eq(item_rejections.status,"PENDING"))).limit(1);
        if (!review || (actor.role !== "admin" && (asset || actor.id !== review.owner))) return deny();
      }
    }
    // Only immutable registry keys on currently visible listings qualify.
    // Recheck publication and seller status even on conditional requests.
    if (width && published && asset?.approved === 1 && registeredPhoto.test(url) &&
        file === `bb_${asset.id}.webp` && !req.headers.authorization) {
      const headers = {
        "Cache-Control": "private, no-cache, must-revalidate",
        ETag: `W/"listing-v1-${asset.id}-${width}"`,
      };
      if (req.headers["if-none-match"] === headers.ETag) {
        res.set(headers).status(304).end();
        return;
      }
      const bytes = await resize(async () => {
        // Release the local file before decoding. A cached libvips file
        // handle can otherwise block Windows cleanup after unpublication.
        const source = asset.storage === "local"
          ? await readFile(path.join(root, file))
          : await fetchPrivatePhoto(asset);
        return sharp(source, { limitInputPixels: 2048 * 2048, failOn: "warning" })
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: 78 }).timeout({ seconds: 5 }).toBuffer();
      });
      res.set(headers).type("image/webp").send(bytes);
      return;
    }
    if (asset && asset.storage !== "local") {
      res.type("image/webp").send(await fetchPrivatePhoto(asset));
      return;
    }
    res.sendFile(file, {root,cacheControl:false,lastModified:false,dotfiles:"deny"}, error => {
      if (error && !res.headersSent) deny();
    });
  } catch {
    logFailure("photo.delivery");
    if (!res.headersSent) deny();
  }
});
photos.use("/uploads", (_req, res) => { res.sendStatus(404); });
