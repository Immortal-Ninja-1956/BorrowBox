import crypto from "crypto";
import bcrypt from "bcryptjs";

// ─── Configuration ──────────────────────────────────────────────────────────

const BCRYPT_ROUNDS = 10;

function getHmacSecret(): string {
  const secret = process.env.DEAL_HMAC_SECRET;
  if (!secret || secret !== secret.trim() || Buffer.byteLength(secret) < 32) {
    throw new Error("Invalid deal tag configuration");
  }
  return secret;
}

function pinKeys() {
  const previous = process.env.PIN_PREVIOUS_KEYS;
  const keys = [process.env.PIN_ENCRYPTION_KEY ?? "", ...(previous ? previous.split(",") : [])];
  if (keys.length > 5 || keys.some(key => !/^[a-f0-9]{64}$/i.test(key)) ||
      new Set(keys.map(key => key.toLowerCase())).size !== keys.length) {
    throw new Error("Invalid PIN key configuration");
  }
  return keys.map(hex => {
    const key = Buffer.from(hex, "hex");
    const id = crypto.createHash("sha256").update(key).digest("hex").slice(0, 32);
    return { key, header: "v1:" + id };
  });
}

export function validateSecrets() {
  const reservation = process.env.ACCOUNT_RESERVATION_KEY ?? "";
  const hmac = getHmacSecret().toLowerCase();
  const keys = pinKeys().map(({ key }) => key.toString("hex"));
  if (!/^[a-f0-9]{64}$/i.test(reservation) ||
      new Set([...keys, reservation.toLowerCase(), hmac]).size !== keys.length + 2) {
    throw new Error("Invalid or reused server secrets");
  }
}

// Keep legacy AES-GCM packing readable. New envelopes authenticate the format
// and key identifier as well as the ciphertext.
export function pinCodec() {
  const keys = pinKeys();
  const active = keys[0];

  function encrypt(plain: string, legacy = false) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", active.key, iv);
    if (!legacy) cipher.setAAD(Buffer.from(active.header));
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    return legacy ? payload : active.header + ":" + payload;
  }

  function decrypt(packed: string) {
    const separator = packed.lastIndexOf(":");
    const payload = packed.slice(separator + 1);
    const header = packed.slice(0, separator);
    const data = Buffer.from(payload, "base64");
    if (data.length === 34 && data.toString("base64") === payload) {
      for (const candidate of keys) {
        if (separator !== -1 && candidate.header !== header) continue;
        try {
          const cipher = crypto.createDecipheriv("aes-256-gcm", candidate.key, data.subarray(0, 12));
          if (separator !== -1) cipher.setAAD(Buffer.from(header));
          cipher.setAuthTag(data.subarray(12, 28));
          const plain = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
          if (/^\d{6}$/.test(plain)) return plain;
        } catch {
          // Only unversioned legacy records can try another retained key.
        }
      }
    }
    throw new Error("PIN recovery required");
  }

  return { encrypt, decrypt, current: (packed: string) => packed.startsWith(active.header + ":") };
}

export function decryptPin(packed: string) {
  return pinCodec().decrypt(packed);
}

// ─── PIN Generation ─────────────────────────────────────────────────────────

/**
 * Generates a 6-digit PIN, bcrypt-hashes it, and AES-encrypts it.
 * Returns all three representations.
 */
export async function generatePin(): Promise<{
  plain: string;
  hash: string;
  encrypted: string;
}> {
  const plain = crypto.randomInt(100000, 999999).toString();
  const hash = await bcrypt.hash(plain, BCRYPT_ROUNDS);
  const encrypted = pinCodec().encrypt(plain);
  return { plain, hash, encrypted };
}

// ─── PIN Verification ───────────────────────────────────────────────────────

/**
 * Timing-safe comparison of a plaintext PIN against a bcrypt hash.
 */
export async function verifyPin(
  plain: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// ─── UPI Transaction Note Tag ───────────────────────────────────────────────

/**
 * Generates a deterministic deal tag for UPI transaction notes.
 * Format: BBX-{dealId}-{6-char HMAC fragment}
 */
export function generateDealTag(dealId: number): string {
  const hmac = crypto
    .createHmac("sha256", getHmacSecret())
    .update(String(dealId))
    .digest("hex");
  const fragment = hmac.substring(0, 6);
  return `BBX-${dealId}-${fragment}`;
}
