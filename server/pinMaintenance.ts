import { and, eq, gt, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { deals, users } from "../drizzle/schema";
import { reservation } from "./accounts";
import { getDb } from "./db";
import { pinCodec, validateSecrets, verifyPin } from "./pin";

export type MaintenanceMode = "check" | "migrate" | "rollback-legacy";

// Startup authenticates existing ciphertext without changing view or expiry
// metadata. Offline operations also compare each PIN against its bcrypt hash.
export async function checkStoredSecrets(mode: MaintenanceMode | "startup") {
  validateSecrets();
  const codec = pinCodec();
  const db = await getDb();
  const { reservationKeyId } = reservation("");
  const [mismatch] = await db.select({ id: users.id }).from(users).where(and(
    isNotNull(users.reservedEmail),
    or(isNull(users.reservationKeyId), ne(users.reservationKeyId, reservationKeyId)),
  )).limit(1);
  if (mismatch) throw new Error("Account reservation key mismatch");

  return db.transaction(async tx => {
    const writing = mode === "migrate" || mode === "rollback-legacy";
    const legacy = mode === "rollback-legacy";
    if (writing) {
      // Operators must quiesce every writer before cutover. Do not allow
      // concurrent inserts to escape this pass or two rotations to interleave.
      await tx.execute(sql`LOCK TABLE deals IN SHARE ROW EXCLUSIVE MODE`);
    }
    let checked = 0;
    let updated = 0;
    let lastId: number | undefined;
    for (;;) {
      const batch = await tx.select({
        id: deals.id, ciphertext: deals.pinEncrypted, hash: deals.pinHash,
      }).from(deals).where(and(
        lastId === undefined ? undefined : gt(deals.id, lastId),
        mode === "startup" ? isNotNull(deals.pinEncrypted) : or(isNotNull(deals.pinEncrypted), isNotNull(deals.pinHash)),
      )).orderBy(deals.id).limit(250);
      if (!batch.length) return { checked, updated };

      for (const row of batch) {
        lastId = row.id;
        const packed = row.ciphertext;
        if (!packed) throw new Error("Missing PIN ciphertext");
        const pin = codec.decrypt(packed);
        if (mode !== "startup" && (!row.hash || !await verifyPin(pin, row.hash))) {
          throw new Error("PIN verification failed");
        }
        checked++;
        if (!writing || (!legacy && codec.current(packed))) continue;

        const replacement = codec.encrypt(pin, legacy);
        const [saved] = await tx.update(deals).set({
          pinEncrypted: replacement,
          // Suppress Drizzle's automatic timestamp update for inactive deals.
          updatedAt: sql`${deals.updatedAt}`,
        }).where(eq(deals.id, row.id)).returning({ value: deals.pinEncrypted });
        if (saved?.value !== replacement || codec.decrypt(saved.value) !== pin) {
          throw new Error("PIN migration failed");
        }
        updated++;
      }
    }
  });
}
