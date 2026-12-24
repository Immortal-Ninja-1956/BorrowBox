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
  getUserByEmail: lookup,
}));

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
