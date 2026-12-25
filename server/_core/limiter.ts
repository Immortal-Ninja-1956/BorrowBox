import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { TrpcContext } from "./context";
import { PublicError, logFailure } from "./errors";
import { getDb } from "../db";

// A coarse, per-process guard before parsing bodies or calling the identity
// provider. Campus NATs share this ceiling, never an authenticated quota.
function networkLimit() {
  return rateLimit({
    windowMs: 60_000,
    limit: 1800,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: req => ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? "unknown"),
    message: { error: "Too many requests from this network. Retry in a minute." },
  });
}

export const transportLimit = networkLimit();
export const probeLimit = networkLimit();

// Invalid credentials have no verified subject. Count failed bearer requests
// separately, without trusting a claimed subject or charging successful logins.
export const failedAuthLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  skip: req => !req.headers.authorization,
  keyGenerator: req => ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? "unknown"),
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  legacyHeaders: false,
  message: { error: "Too many failed sign-ins. Retry in one minute." },
});

const minute = 60;
const hour = 60 * minute;
type Policy = readonly [limit: number, seconds: number];
const policies: Record<string, Policy> = {
  "auth.me": [120, minute],
  "auth.clearSession": [20, minute],
  "user.updateProfile": [20, hour],
  "user.deleteAccount": [5, hour],
  "user.sendWhatsAppOtp": [3, 10 * minute],
  "user.verifyWhatsAppOtp": [10, 10 * minute],
  "user.getPublicProfileById": [30, minute],
  "user.getProfileById": [60, minute],
  "items.create": [5, hour],
  "items.update": [10, hour],
  "items.report": [5, hour],
  "deals.create": [20, 24 * hour],
  "deals.confirmWithPin": [5, hour],
  "deals.getMyDealPin": [30, hour],
  "deals.getUpiQrCode": [60, hour],
  "deals.submitUtr": [10, hour],
  "deals.raiseDispute": [3, hour],
  "messages.send": [30, minute],
  "reviews.create": [5, hour],
  "admin.recomputeTrustScores": [3, hour],
  "system.notifyOwner": [10, hour],
};

// The first admitted request starts the window. A conflicting writer waits
// for the row and rechecks the condition. Rejections never extend the window.
export async function charge(bucket: string, [limit, seconds]: Policy) {
  const db = await getDb();
  if (!db) throw new Error("Quota storage unavailable");
  const rows = await db.execute(sql`
    INSERT INTO operation_limits AS q (bucket, hits, expires_at)
    VALUES (${bucket}, 1, statement_timestamp() + ${seconds}::integer * interval '1 second')
    ON CONFLICT (bucket) DO UPDATE SET
      hits = CASE WHEN q.expires_at <= statement_timestamp() THEN 1 ELSE q.hits + 1 END,
      expires_at = CASE WHEN q.expires_at <= statement_timestamp()
        THEN excluded.expires_at ELSE q.expires_at END
    WHERE q.expires_at <= statement_timestamp() OR q.hits < ${limit}
    RETURNING hits`);
  if (!rows.length) {
    if (bucket.startsWith("deals.confirmWithPin:account:")) logFailure("pin.quota", 429);
    throw new PublicError({
      code: "TOO_MANY_REQUESTS",
      message: `Limit reached. Try again in ${seconds / minute} min.`,
    });
  }
}

export async function chargeProcedure(ctx: TrpcContext, path: string, type: string) {
  if (path === "system.health") return;
  if (path === "auth.clearSession") {
    if (ctx.sessionHash) await charge("logout:" + ctx.sessionHash, policies[path]);
    return;
  }
  if (!ctx.user) {
    const address = ipKeyGenerator(ctx.req?.ip ?? ctx.req?.socket?.remoteAddress ?? "unknown");
    const network = createHash("sha256").update(address).digest("hex");
    return charge(path + ":network:" + network, [path === "user.getPublicProfileById" ? 300 : 1200, minute]);
  }
  const policy = policies[path] ?? (type === "mutation" ? [60, minute] : [240, minute]);
  await charge(path + ":account:" + ctx.user.id, policy);
}

export function chargeUpload(id: number) {
  return charge("upload:account:" + id, [8, hour]);
}

export async function clearExpiredLimits() {
  const db = await getDb();
  await db?.execute(sql`DELETE FROM operation_limits WHERE expires_at <= statement_timestamp()`);
}
