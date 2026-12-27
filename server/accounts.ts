import { createHmac } from "node:crypto";
import { and, eq, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { deals, item_rejections, items, users } from "../drizzle/schema";
import { PublicError } from "./_core/errors";
import { getDb } from "./db";

function mismatchedKey(keyId: string) {
  return and(isNotNull(users.reservedEmail), ne(users.reservationKeyId, keyId));
}

function deny(message: string): never {
  throw new PublicError({ code: "FORBIDDEN", message });
}

function review(): never {
  deny("Account linking needs review. Contact BorrowBox support before signing in.");
}

export function reservation(email: string) {
  const secret = process.env.ACCOUNT_RESERVATION_KEY;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) throw new Error("Account key unavailable");
  const digest = (value: string) => createHmac("sha256", Buffer.from(secret, "hex"))
    .update(value).digest("hex");
  return {
    reservedEmail: digest("email:" + email.trim().toLowerCase()),
    reservationKeyId: digest("key-id"),
  };
}

export async function resolveAccount(subject: string, email: string, fullName: unknown, googleRegistration: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db.transaction(async tx => {
    // Row locks cannot serialize two first requests for an absent subject.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${subject}, 0))`);
    const [account] = await tx.select().from(users).where(eq(users.providerId, subject)).for("update");
    if (account?.deletedAt) deny("This BorrowBox account was deleted. Contact support for help.");
    if (account && account.isBanned !== 0) deny("This account is banned. Contact BorrowBox support to appeal.");
    if (account?.email === email && account.isEmailVerified === 1) return account;

    // Do not infer ownership, including for banned, legacy and admin accounts.
    const [owner] = await tx.select({ id: users.id }).from(users)
      .where(sql`lower(btrim(${users.email})) = ${email}`);
    if (owner && owner.id !== account?.id) review();

    const { reservedEmail, reservationKeyId } = reservation(email);
    const [blocked] = await tx.select({ id: users.id }).from(users).where(or(
      eq(users.reservedEmail, reservedEmail),
      and(isNotNull(users.deletedAt), or(isNull(users.reservationKeyId),
        mismatchedKey(reservationKeyId))),
      // An unknown subject could be an existing student with a changed address.
      !account ? isNull(users.providerId) : undefined,
    )).limit(1);
    if (blocked) review();

    const verified = { email, isEmailVerified: 1 };
    if (account) {
      const [updated] = await tx.update(users).set({
        ...verified, emailOtp: null, emailOtpExpiresAt: null, resetToken: null, resetTokenExpiresAt: null,
      }).where(eq(users.id, account.id)).returning();
      return updated;
    }
    if (!googleRegistration) deny("Use your VIT Google account to register.");
    const name = typeof fullName === "string" ? fullName.trim().replaceAll("\0", "") : "";
    const [created] = await tx.insert(users).values({
      ...verified, providerId: subject,
      name: Array.from(name || email.split("@")[0]).slice(0, 255).join(""),
    }).onConflictDoNothing().returning();
    if (!created) review();
    return created;
  });
}

export async function deleteAccount(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db.transaction(async tx => {
    const [account] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!account?.providerId || account.deletedAt || account.isBanned) review();
    if (account.role === "admin") deny("Transfer administrator responsibilities and step down before deleting your account.");

    // New obligations take a shared account lock before inserting.
    const [active] = await tx.select({ id: deals.id }).from(deals).where(and(
      or(eq(deals.buyerId, userId), eq(deals.sellerId, userId)),
      notInArray(deals.status, ["PAID", "CANCELLED"]),
    )).limit(1);
    if (active) deny("Finish or cancel all outstanding deals before deleting your account.");
    const [pending] = await tx.select({ id: item_rejections.id }).from(item_rejections)
      .where(and(eq(item_rejections.userId, userId), eq(item_rejections.status, "PENDING"))).limit(1);
    if (pending) deny("Wait for pending listing reviews to finish before deleting your account.");

    const reserved = reservation(account.email);
    const [wrongKey] = await tx.select({ id: users.id }).from(users)
      .where(mismatchedKey(reserved.reservationKeyId)).limit(1);
    if (wrongKey) deny("Account deletion is temporarily unavailable. Contact BorrowBox support.");
    const deletedAt = new Date();
    await tx.update(items).set({ deletedAt }).where(and(
      eq(items.sellerId, userId), isNull(items.deletedAt), ne(items.status, "SOLD"),
    ));
    await tx.update(users).set({
      ...reserved, deletedAt,
      email: `deleted_user_${userId}@deleted.invalid`, name: "Deleted User",
      isBanned: 1, isEmailVerified: 0, tokenVersion: sql`${users.tokenVersion} + 1`,
      upiId: null, upiName: null, whatsapp: null, whatsappVerified: 0,
      whatsappOtp: null, whatsappOtpExpiresAt: null, emailOtp: null, emailOtpExpiresAt: null,
      resetToken: null, resetTokenExpiresAt: null,
    }).where(eq(users.id, userId));
  });
}
