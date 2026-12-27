import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { beforeEach, expect, it, vi } from "vitest";
import { authenticateRequest } from "./_core/auth";
import { verifiedIdentity } from "./_core/identity";

const { getUser, lookup } = vi.hoisted(() => ({
  getUser: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser } }),
}));
vi.mock("./db", () => ({
  isTokenRevoked: async () => false,
  isSessionRevoked: async () => false,
}));

vi.mock("./accounts", () => ({ resolveAccount: lookup }));

const identity = {
  id: randomUUID(),
  email: "student@vitstudent.ac.in",
  email_confirmed_at: "2025-01-01T00:00:00Z",
};
const request = { headers: { authorization: "Bearer fixture" } } as Request;

beforeEach(() => {
  vi.clearAllMocks();
  lookup.mockResolvedValue({ id: 1, isBanned: 0 });
});

it("accepts the provider subject and normalized, explicitly confirmed VIT email", () => {
  expect(verifiedIdentity({ ...identity, email: identity.email.toUpperCase(),
    email_confirmed_at: "2025-01-01T00:00:00.123456+00:00" }))
    .toEqual({ subject: identity.id, email: identity.email });
});

it.each([
  { id: undefined },
  { id: "invalid" },
  { is_anonymous: true },
  { email: "a@other@vitstudent.ac.in" },
  { email: "@vitstudent.ac.in" },
  { email: "a b@vitstudent.ac.in" },
  { email: "student@vitstudent.ac.in.invalid" },
  { email_confirmed_at: undefined, confirmed_at: identity.email_confirmed_at,
    user_metadata: { email_verified: true } },
  { email_confirmed_at: null },
  { email_confirmed_at: "invalid" },
  { email_confirmed_at: "2999-01-01T00:00:00Z" },
])("rejects invalid provider fields before account lookup (%#)", async fields => {
  getUser.mockResolvedValue({ data: { user: { ...identity, ...fields } }, error: null });
  await expect(authenticateRequest(request)).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(lookup).not.toHaveBeenCalled();
});

it("ignores legacy cookies, but rejects malformed authorization instead of falling back", async () => {
  const headers = { cookie: "sb-access-token=fixture" };
  expect(await authenticateRequest({ headers } as Request)).toBeNull();
  for (const authorization of ["", "Basic abc", "Bearer one two", "Bearer one,two"]) {
    await expect(authenticateRequest({ headers: { ...headers, authorization } } as Request))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
  }
  expect(getUser).not.toHaveBeenCalled();
});

it("distinguishes invalid tokens from provider failures without leaking provider text", async () => {
  for (const status of [401, 429, 503]) {
    getUser.mockResolvedValue({ error: { status, message: "private" } });
    await expect(authenticateRequest(request)).rejects.toMatchObject({
      code: status === 401 ? "UNAUTHORIZED" : "SERVICE_UNAVAILABLE",
      message: expect.not.stringContaining("private"),
    });
  }
  getUser.mockRejectedValue(new Error("private"));
  await expect(authenticateRequest(request)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  expect(lookup).not.toHaveBeenCalled();
});

it("rejects mismatched, expired or sessionless verified payloads", async () => {
  getUser.mockResolvedValue({ data: { user: identity } });
  const valid = { sub: identity.id, session_id: randomUUID(), exp: 4102444800 };
  for (const patch of [{ sub: randomUUID() }, { exp: 1 }, { session_id: null }]) {
    const payload = Buffer.from(JSON.stringify({ ...valid, ...patch })).toString("base64url");
    await expect(authenticateRequest({ headers: { authorization: "Bearer x." + payload + ".y" } } as Request))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
  }
  expect(lookup).not.toHaveBeenCalled();
});

it.each([
  [], [{ provider: "email" }],
  [{ provider: "google", user_id: identity.id, identity_data: { email: identity.email, email_verified: false } }],
  [{ provider: "google", user_id: randomUUID(), identity_data: { email: identity.email, email_verified: true } }],
  [{ provider: "google", user_id: identity.id, identity_data: { email: "other@vitstudent.ac.in", email_verified: true } }],
].map(identities => ({ identities })))("rejects missing or contradictory Google evidence (%#)", async fields => {
  getUser.mockResolvedValue({ data: { user: { ...identity, ...fields,
    user_metadata: { provider: "google", email_verified: true } } } });
  const payload = Buffer.from(JSON.stringify({ sub: identity.id, exp: 4102444800,
    session_id: randomUUID(), amr: [{method:"oauth"}] })).toString("base64url");
  await expect(authenticateRequest({ headers: { authorization: "Bearer x." + payload + ".y" } } as Request))
    .rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(lookup).not.toHaveBeenCalled();
});
