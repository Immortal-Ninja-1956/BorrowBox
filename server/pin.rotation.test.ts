import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decryptPin, generatePin, pinCodec, validateSecrets } from "./pin";

const secret = () => randomBytes(32).toString("hex");
beforeEach(() => {
  vi.stubEnv("PIN_ENCRYPTION_KEY", secret());
  vi.stubEnv("PIN_PREVIOUS_KEYS", "");
  vi.stubEnv("ACCOUNT_RESERVATION_KEY", secret());
  vi.stubEnv("DEAL_HMAC_SECRET", secret());
});
afterEach(() => { vi.unstubAllEnvs(); });

it("validates independent secrets and a bounded, unambiguous retained set", () => {
  validateSecrets();
  const active = process.env.PIN_ENCRYPTION_KEY!;
  for (const [name, value] of [
    ["PIN_ENCRYPTION_KEY", "z".repeat(64)], ["PIN_ENCRYPTION_KEY", ""],
    ["ACCOUNT_RESERVATION_KEY", active], ["ACCOUNT_RESERVATION_KEY", "short"],
    ["DEAL_HMAC_SECRET", active], ["DEAL_HMAC_SECRET", " ".repeat(64)],
    ["PIN_PREVIOUS_KEYS", active.toUpperCase()], ["PIN_PREVIOUS_KEYS", secret() + ","],
    ["PIN_PREVIOUS_KEYS", Array.from({ length: 5 }, secret).join(",")],
  ]) {
    const previous = process.env[name];
    vi.stubEnv(name, value);
    expect(validateSecrets).toThrow(/Invalid/);
    vi.stubEnv(name, previous);
  }
});

it("reads the original binary layout and exports records readable by the old decoder", () => {
  const key = Buffer.from(process.env.PIN_ENCRYPTION_KEY!, "hex");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update("234567"), cipher.final()]);
  const packed = Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  expect(decryptPin(packed)).toBe("234567");
  const legacy = Buffer.from(pinCodec().encrypt("345678", true), "base64");
  const decoder = createDecipheriv("aes-256-gcm", key, legacy.subarray(0, 12));
  decoder.setAuthTag(legacy.subarray(12, 28));
  expect(decoder.update(legacy.subarray(28)) + decoder.final("utf8")).toBe("345678");
});

it("rejects malformed, relabelled, downgraded or damaged records", async () => {
  const { encrypted } = await generatePin();
  const [, id, body] = encrypted.split(":");
  const damaged = Buffer.from(body, "base64");
  damaged[15] ^= 1;
  for (const record of ["", body, encrypted + "!", "v2:" + id + ":" + body,
    "v1:" + secret().slice(0, 32) + ":" + body, "v1:" + id + ":" + damaged.toString("base64")]) {
    expect(() => decryptPin(record)).toThrow(/^PIN recovery required$/);
  }
});
