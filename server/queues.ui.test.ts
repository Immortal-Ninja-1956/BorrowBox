import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Router } from "wouter";
import { expect, it, vi } from "vitest";
import AdminDashboard from "@/pages/AdminDashboard";
import Profile from "@/pages/Profile";
import { ReviewModal } from "@/components/dashboard/ReviewModal";
import { Pager } from "@/components/Pager";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/sessionLifecycle", () => ({ endSession: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { id: 1, role: "admin" } }),
}));
vi.mock("@/lib/trpc", () => {
  const get = { useQuery: query };
  const change = { useMutation: () => ({}) };
  return {
    trpc: {
      user: { getProfile: get, deleteAccount: change, updateProfile: change },
      reviews: { getByUser: get, create: change },
      admin: {
        getStats: get,
        queues: {
          users: get,
          reports: get,
          rejections: get,
          audit: get,
          frozen: get,
        },
        banUser: change,
        updateReportStatus: change,
        approveRejection: change,
        updateRejectionStatus: change,
        deleteItem: change,
      },
    },
  };
});

it("renders service failures separately from zero statistics or an empty profile", () => {
  query.mockReturnValue({ error: { data: { code: "SERVICE_UNAVAILABLE" } } });
  const render = (page: typeof Profile) =>
    renderToStaticMarkup(
      createElement(Router, {
        ssrPath: "/",
        children: createElement(page),
      })
    );
  expect(render(AdminDashboard)).toContain("Could not load statistics");
  expect(render(Profile)).toContain("Could not load profile");
  query.mockReturnValue({ data: null });
  expect(render(Profile)).toContain("Profile not found");
  query.mockReturnValue({
    data: {
      totalUsers: 0,
      totalItems: 0,
      totalDeals: 0,
      rows: [],
      page: 1,
      total: 0,
      pages: 1,
    },
  });
  expect(render(AdminDashboard)).toContain(">0</p>");
});

it("renders review eligibility without a card query and accessible paging", () => {
  const render = (reviewed: boolean) =>
    renderToStaticMarkup(
      createElement(ReviewModal, {
        deal: { id: 1, status: "PAID", reviewed },
      })
    );
  expect(render(true)).toContain("You left a review");
  expect(render(false)).toContain("Leave a Review");
  const html = renderToStaticMarkup(
    createElement(Pager, {
      label: "Sales",
      info: { total: 7, page: 2, pages: 2 },
      change: vi.fn(),
    })
  );
  expect(html).toContain('aria-label="Sales"');
  expect(html).toContain("Page 2 of 2");
});
