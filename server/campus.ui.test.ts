import { Router } from "wouter";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Profile from "@/pages/Profile";
import CreatePost from "@/pages/CreatePost";

vi.mock("@/lib/sessionLifecycle", () => ({ endSession: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { id: 4, name: "Student" } }),
}));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false }) };
  const empty = { useQuery: () => ({}) };
  return { trpc: {
    useUtils: () => ({}),
    user: {
      getProfile: { useQuery: () => ({ data: { whatsappVerified: 0 } }) },
      deleteAccount: mutation, updateProfile: mutation,
    },
    items: {
      getBySeller: { useQuery: () => ({ data: [{ id: 1 }] }) },
      getPriceSuggestion: empty, create: mutation,
    },
    reviews: { getByUser: empty },
  } };
});

it("renders the actual listing form for a returning seller without a verified phone", () => {
  const html = renderToStaticMarkup(createElement(Router, { ssrPath: "/create-post", children: createElement(CreatePost) }));
  expect(html).toContain("Item details");
  expect(html).not.toMatch(/WhatsApp|Verify your number/i);
});

it("keeps payment settings and deletion accessible without collecting a phone or offering a code", () => {
  const html = renderToStaticMarkup(createElement(Router, { ssrPath: "/profile", children: createElement(Profile) }));
  expect(html).toContain("Use deal chat");
  expect(html).toContain('name="upiId"');
  expect(html).toContain("Permanently delete account");
  expect(html).not.toMatch(/WhatsApp|one-time-code|verify now/i);
});
