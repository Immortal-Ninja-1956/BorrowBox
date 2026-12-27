import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import BuyerConfirmation from "@/pages/BuyerConfirmation";
import { DealCard, statusFlow, statusLabels } from "@/components/dashboard/Shared";

const { readDeal, reveal } = vi.hoisted(() => ({ readDeal: vi.fn(), reveal: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { id: 2 } }),
}));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false }) };
  return {
    trpc: {
      useUtils: () => ({ client: { deals: { getMyDealPin: { query: reveal } } } }),
      useContext: () => ({}),
      deals: {
        getById: { useQuery: readDeal },
        getEvents: { useQuery: () => ({ data: [] }) },
        getMyDealPin: { useQuery: reveal },
        raiseDispute: mutation, confirmDelivery: mutation, confirmWithPin: mutation, submitUtr: mutation,
      },
    },
  };
});

describe("Deal handoff screens", () => {
  it.each([2, 3])("shows applicable recovery after %i disputes", disputeCount => {
    const deal = {
      id: 1, buyerId: 2, sellerId: 3, status: "CONFIRMED", buyerConfirmed: 1,
      amount: "15.00", item: { title: "Book", status: "DELIVERED" },
      pinAttempts: 3, pinLockedAt: new Date(), disputeCount, canRaiseDispute: disputeCount < 3,
    };
    readDeal.mockReturnValue({ data: deal });
    for (const children of [createElement(BuyerConfirmation), createElement(DealCard, {
      deal, statusFlow, statusLabels, onStatusUpdate: vi.fn(), onCancel: vi.fn(), isUpdating: false,
    })]) {
      const html = renderToStaticMarkup(createElement(Router, { ssrPath: "/", children }));
      expect(html.includes("Raise a Problem")).toBe(disputeCount < 3);
      expect(html.includes("manual review")).toBe(disputeCount === 3);
      expect(html).not.toContain("Reveal my PIN");
    }
  });

  it.each([
    ["DELIVERED", 0, false],
    ["CONFIRMED", 0, false],
    ["CONFIRMED", 1, true],
    ["DISPUTED", 0, false],
    ["DISPUTED", 1, false],
    ["NEEDS_ATTENTION", 1, false],
    ["CANCELLED", 1, false],
  ] as const)("renders %s with receipt flag %i without requesting a PIN", (status, buyerConfirmed, ready) => {
    const deal = {
      id: 1, buyerId: 2, sellerId: 3, status, buyerConfirmed, amount: "15.00",
      item: { title: "Book", status: "DELIVERED" }, pinAttempts: 0, pinLockedAt: null, disputeCount: 0,
    };
    readDeal.mockReturnValue({ data: deal });
    const buyer = renderToStaticMarkup(createElement(Router, {
      ssrPath: "/", children: createElement(BuyerConfirmation),
    }));
    expect(reveal).not.toHaveBeenCalled();
    expect(buyer.includes("Reveal my PIN")).toBe(ready);
    expect(buyer.includes("no UPI QR code configured")).toBe(ready);
    readDeal.mockReturnValue({ data: { ...deal, upiQrCode: "upi://pay?am=15.00" } });
    const withLink = renderToStaticMarkup(createElement(Router, {
      ssrPath: "/", children: createElement(BuyerConfirmation),
    }));
    expect(withLink.includes("Open in UPI App")).toBe(ready);
    expect(reveal).not.toHaveBeenCalled();
    if (status === "DELIVERED") expect(buyer).toContain("Confirm delivery");
    if (status === "DISPUTED") expect(buyer).toContain("Submit Payment Evidence");
    const seller = renderToStaticMarkup(createElement(Router, {
      ssrPath: "/", children: createElement(DealCard, {
        deal: { ...deal, paymentNote: "BBX-1-123abc" }, statusFlow, statusLabels, onStatusUpdate: vi.fn(), onCancel: vi.fn(), isUpdating: false,
      }),
    }));
    if (ready) {
      expect(seller).toContain('aria-label="6-digit security verification PIN"');
      expect(seller).toContain("3 of 3 remaining");
    }
    expect(seller.includes("BBX-1-123abc")).toBe(ready);
    expect(seller.includes("Complete the Deal (Secure Handshake)")).toBe(ready);
  });
});

it.each([
  ["FORBIDDEN", "permission"], ["NOT_FOUND", "Deal not found"],
  ["SERVICE_UNAVAILABLE", "Could not load deal"], ["UNAUTHORIZED", "Sign in"],
])("distinguishes confirmation errors %s", (code, label) => {
  readDeal.mockReturnValue({error:{data:{code},message:"private details"}});
  const html = renderToStaticMarkup(createElement(Router, {
    ssrPath: "/", children: createElement(BuyerConfirmation),
  }));
  expect(html).toContain(label);
  expect(html).not.toContain("private details");
  expect(html).toContain("Try again");
});
