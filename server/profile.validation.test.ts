import { expect, it } from "vitest";
import { normalizeDestination } from "./whatsapp";
import { upiId, upiName } from "../shared/validation";

it("normalizes international numbers and rejects invalid payment profiles", () => {
  expect(normalizeDestination("+91 98765 43210")).toBe("+919876543210");
  for (const invalid of ["919876543210","+01234567890","+123","", "+1234567890123456"])
    expect(normalizeDestination(invalid)).toBeNull();
  expect(upiId.parse(" a.b-2@upi ")).toBe("a.b-2@upi");
  expect(upiId.safeParse("a@@upi").success).toBe(false);
  expect(upiName.safeParse("  ").success).toBe(false);
  expect(upiName.safeParse("a".repeat(81)).success).toBe(false);
});
