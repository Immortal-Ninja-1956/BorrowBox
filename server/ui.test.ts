import { afterEach, describe, expect, it, vi } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import ForgotPassword from "@/pages/ForgotPassword";
import Home from "@/pages/Home";
import { StarRating } from "@/components/ui/star-rating";
import { OfflineBanner } from "@/components/OfflineBanner";
import { AccountAccess } from "@/components/AuthCard";

vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: false }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

afterEach(() => vi.unstubAllGlobals());

function renderPage(page: React.ReactElement) {
  return renderToStaticMarkup(createElement(Router, { ssrPath: "/", children: page }));
}

describe("BorrowBox guest interface", () => {
  it("links directly to all six marketplace categories", () => {
    const html = renderPage(createElement(Home));
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    for (const name of [
      "Books",
      "Electronics",
      "Furniture",
      "Clothing",
      "Sports",
      "Other",
    ]) {
      expect(html).toContain('href="/marketplace?category=' + name + '"');
    }
  });

  it("offers Google-only enrollment and accessible returning password login", () => {
    for (const register of [false, true]) {
      const html = renderPage(createElement(AccountAccess, { register }));
      expect(html).toContain("Continue with Google");
      if (register) {
        expect(html).not.toContain("<input");
        continue;
      }
      for (const id of ["email", "password"]) {
        expect(html).toContain('for="' + id + '"');
        expect(html).toContain('id="' + id + '"');
      }
      expect(html).toContain("current-password");
    }
  });

  it("renders the recovery request with a labelled email field", () => {
    const html = renderPage(createElement(ForgotPassword));
    expect(html).toContain('for="email"');
    expect(html).toContain('type="email"');
    expect(html).toContain("Send reset link");
  });

  it("announces lost connectivity", () => {
    vi.stubGlobal("navigator", { onLine: false });
    const html = renderToStaticMarkup(createElement(OfflineBanner));
    expect(html).toContain('role="status"');
    expect(html).toContain("offline");
  });

  it("offers keyboard-selectable ratings and a concise read-only label", () => {
    const interactive = renderToStaticMarkup(
      createElement(StarRating, { rating: 3, onRatingChange: vi.fn() })
    );
    expect(interactive.match(/type="radio"/g)).toHaveLength(5);
    expect(interactive.match(/checked=""/g)).toHaveLength(1);
    const summary = renderToStaticMarkup(
      createElement(StarRating, { rating: 3 })
    );
    expect(summary).toContain('aria-label="3 out of 5 stars"');
    expect(summary).not.toContain("<input");
  });
});
