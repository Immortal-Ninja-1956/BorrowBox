import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { users } from "../drizzle/schema";
import { PublicError } from "./_core/errors";
import { charge } from "./_core/limiter";
import { getDb } from "./db";

export function normalizeDestination(value: string) {
  const number = value.replace(/\s+/g, "");
  return /^\+[1-9]\d{9,14}$/.test(number) ? number : null;
}

type Delivery = {
  key: Buffer;
  send: (destination: string, code: string, signal: AbortSignal) => Promise<{ accepted: boolean }>;
};

function unavailable(): never {
  throw new PublicError({
    code: "PRECONDITION_FAILED",
    message: "WhatsApp verification is unavailable. Use deal chat. No code is needed to list items.",
  });
}

function invalid(): never {
  throw new PublicError({ code: "BAD_REQUEST", message: "Invalid or expired code. Request a new code after the cooldown." });
}

function wait(): never {
  throw new PublicError({ code: "TOO_MANY_REQUESTS", message: "Wait before requesting another code. After five errors, wait ten minutes." });
}

const active = (id: number) => and(eq(users.id, id), isNull(users.deletedAt), eq(users.isBanned, 0));
const clear = { whatsappOtp: null, whatsappOtpExpiresAt: null, whatsappChallenge: null };
const unexpired = sql<boolean>`"whatsappOtpExpiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;

// Provider I/O is never performed while holding a database lock. The nonce
// reserves one pending send. A pending nonce alone cannot authorize verification.
export function createChallenges(delivery?: Delivery) {
  if (!delivery) return { send: async (_id: number) => unavailable(), verify: async (_id: number, _code: string) => unavailable() };
  if (delivery.key.length < 32) throw new Error("Challenge key unavailable");
  const mac = (...fields: (number | string)[]) => createHmac("sha256", delivery.key)
    .update(JSON.stringify(fields)).digest();
  return {
    async send(id: number) {
      const db = await getDb();
      if (!db) unavailable();
      const nonce = randomUUID();
      const destination = await db.transaction(async tx => {
        const [row] = await tx.select({
          number: users.whatsapp, verified: users.whatsappVerified,
          cooling: sql<boolean>`"whatsappRetryAt" > clock_timestamp()`,
        }).from(users).where(active(id)).for("update");
        const number = row?.number && normalizeDestination(row.number);
        if (!number || row.verified) unavailable();
        if (row.cooling) wait();
        await tx.update(users).set({
          ...clear, whatsappChallenge: nonce, whatsappFailures: 0,
          whatsappRetryAt: sql`clock_timestamp() + interval '60 seconds'`,
        }).where(active(id));
        return number;
      });

      const pending = and(active(id), eq(users.whatsappChallenge, nonce));
      const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
      const digest = mac("otp", id, destination, nonce, code).toString("hex");
      let accepted = false;
      try {
        await charge("destination:" + mac("destination", destination).toString("hex"), [3, 600]);
        const signal = AbortSignal.timeout(8000);
        const result = await Promise.race([
          delivery.send(destination, code, signal),
          new Promise<null>(resolve => signal.addEventListener("abort", () => resolve(null), { once: true })),
        ]);
        accepted = result?.accepted === true && !signal.aborted;
      } catch {
        // Never log or propagate provider exceptions, which can echo request data.
      }
      if (!accepted) {
        await db.update(users).set(clear).where(pending);
        unavailable();
      }
      const rows = await db.update(users).set({
        whatsappOtp: digest,
        whatsappOtpExpiresAt: sql`(clock_timestamp() AT TIME ZONE 'UTC') + interval '10 minutes'`,
      }).where(pending).returning({ id: users.id });
      if (!rows.length) unavailable();
      return { accepted: true };
    },

    async verify(id: number, code: string) {
      const db = await getDb();
      if (!db) unavailable();
      // Return the outcome first. Throwing inside this transaction would
      // roll back wrong guesses and let an attacker retry indefinitely.
      const outcome = await db.transaction(async tx => {
        const [row] = await tx.select().from(users).where(active(id)).for("update");
        if (!row || row.whatsappVerified) return "invalid";
        if (row.whatsappFailures >= 5) return "locked";
        const destination = row.whatsapp && normalizeDestination(row.whatsapp);
        if (!destination || !row.whatsappChallenge || !row.whatsappOtp) return "invalid";
        const expected = mac("otp", id, destination, row.whatsappChallenge, code);
        const stored = Buffer.from(row.whatsappOtp, "hex");
        const correct = /^\d{6}$/.test(code) && stored.length === expected.length && timingSafeEqual(expected, stored);
        const failures = row.whatsappFailures + 1;
        const changes = correct ? { ...clear, whatsappVerified: 1, whatsappFailures: 0 }
          : failures === 5 ? { ...clear, whatsappFailures: failures,
              whatsappRetryAt: sql`clock_timestamp() + interval '10 minutes'` }
          : { whatsappFailures: failures };
        const updated = await tx.update(users).set(changes)
          .where(and(active(id), unexpired)).returning({ id: users.id });
        if (!updated.length) {
          await tx.update(users).set(clear).where(active(id));
          return "invalid";
        }
        return correct ? "verified" : failures === 5 ? "locked" : "invalid";
      });
      if (outcome === "locked") wait();
      if (outcome !== "verified") invalid();
      return { success: true };
    },
  };
}

// Deliberately disconnected in every environment. No simulator or environment
// switch may enable delivery in the deployed application.
export const whatsappChallenges = createChallenges();
