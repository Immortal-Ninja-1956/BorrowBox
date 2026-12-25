import sharp from "sharp";
import { authenticationStatus, PublicError, logFailure } from "./_core/errors";
import { Router } from "express";
import multer from "multer";
import path from "path";
import { uploadFile, storageName } from "./storage";
import { checkImageSafety } from "./vision";
import { registerPhoto } from "./media";
import { getDb } from "./db";
import { authenticateRequest } from "./_core/auth";
import { chargeUpload } from "./_core/limiter";

const MAX_FILE = 5 * 1024 * 1024;
const MAX_REQUEST = MAX_FILE + 64 * 1024;
const MAX_PIXELS = 20_000_000;
let processing = 0;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE, files: 1, parts: 1, fields: 0, fieldNameSize: 32 },
});

// Some decoders expose only the default frame of an animated PNG.
function animatedPng(bytes: Buffer) {
  for (let i = 8; i + 12 <= bytes.length; i += 12 + bytes.readUInt32BE(i)) {
    if (bytes.toString("latin1", i + 4, i + 8) === "acTL") return true;
  }
  return false;
}

export async function normalizePhoto(file: Express.Multer.File) {
  if (!isValidImageMagicBytes(file.buffer) || file.size > MAX_FILE) throw new Error("Invalid image");
  const image = sharp(file.buffer, { limitInputPixels: MAX_PIXELS, failOn: "warning" });
  const meta = await image.metadata();
  const ext = path.extname(file.originalname).slice(1).toLowerCase();
  if (!["png", "jpeg", "gif", "webp"].includes(meta.format) ||
      meta.format !== (ext === "jpg" ? "jpeg" : ext) ||
      file.mimetype !== "image/" + meta.format ||
      (meta.pages ?? 1) !== 1 || meta.width > 8192 || meta.height > 8192 ||
      (meta.format === "png" && animatedPng(file.buffer))) {
    throw new Error("Invalid image");
  }
  const bytes = await image.rotate()
    .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 }).timeout({ seconds: 10 }).toBuffer();
  if (bytes.length > MAX_FILE) throw new Error("Image too large");
  return bytes;
}

/**
 * Validates image file content against standard file signatures (magic bytes).
 * Ensures a renamed script or executable cannot bypass our validation.
 */
export function isValidImageMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 12) return false;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return true;
  }

  // GIF: GIF87a (47 49 46 38 37 61) or GIF89a (47 49 46 38 39 61)
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return true;
  }

  // WEBP: RIFF (52 49 46 46) at 0..3 and WEBP (57 45 42 50) at 8..11
  const isRiff =
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46;
  const isWebp =
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50;
  if (isRiff && isWebp) {
    return true;
  }

  return false;
}

export const uploadRouter = Router();

uploadRouter.post(
  "/api/upload",
  async (req, res, next) => {
    const size = Number(req.headers["content-length"]);
    if (!Number.isSafeInteger(size) || size < 0) {
      res.status(411).json({ error: "Upload size required." });
      return;
    }
    if (size > MAX_REQUEST) {
      res.status(413).json({ error: "Upload too large." });
      return;
    }
    try {
      const user = await authenticateRequest(req);
      if (!user) {
        res.status(401).json({ error: "Sign in to upload." });
        return;
      }
      res.locals.owner = user.id;
    } catch (error) {
      const status = authenticationStatus(error);
      res.status(status).json({
        error: status === 503 ? "Sign-in temporarily unavailable." : "Upload access denied.",
        requestId: logFailure("upload.auth", status),
      });
      return;
    }
    try {
      await chargeUpload(res.locals.owner);
    } catch (error) {
      if (error instanceof PublicError && error.code === "TOO_MANY_REQUESTS") {
        res.status(429).json({ error: "Upload limit reached. Try again in an hour." });
      } else {
        res.status(503).json({ error: "Uploads temporarily unavailable.", requestId: logFailure("upload.limit", 503) });
      }
      return;
    }
    if (processing >= 4) {
      res.status(503).json({ error: "Uploads are busy. Try again shortly." });
      return;
    }
    processing++;
    next();
  },
  (req, res) => {
    upload.single("image")(req, res, async error => {
      try {
        if (error || !req.file) {
          const status = error?.code === "LIMIT_FILE_SIZE" ? 413 : 400;
          res.status(status).json({ error: "Invalid image upload." });
          return;
        }
        const bytes = await normalizePhoto(req.file).catch(() => null);
        if (!bytes) {
          res.status(400).json({ error: "Choose a valid still JPG, PNG, GIF or WebP photo." });
          return;
        }
        const result = await checkImageSafety(bytes);
        if (result.unavailable) {
          res.status(503).json({ error: "Photo checking is temporarily unavailable.", requestId: logFailure("upload.moderation", 503) });
          return;
        }
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const photo = await registerPhoto(db, res.locals.owner, storageName(), result, id => uploadFile(bytes, id));
        res.json(photo);
      } catch {
        res.status(500).json({ error: "Failed to upload image", requestId: logFailure("upload.storage") });
      } finally {
        processing--;
      }
    });
  }
);
