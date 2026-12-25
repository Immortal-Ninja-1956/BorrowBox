import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DealTimeline } from "@/components/dashboard/DealTimeline";

const { events } = vi.hoisted(() => ({ events: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { deals: { getEvents: { useQuery: events } } } }));

it.each(["PAID","CANCELLED"])("loads %s history on direct visits without polling", currentStatus => {
  const timestamp = new Date(2026, 3, 7, 11, 37);
  events.mockReturnValue({ data: [{ toStatus: currentStatus, timestamp }] });
  const html = renderToStaticMarkup(createElement(DealTimeline, {dealId: 42, currentStatus}));
  const [input, options] = events.mock.calls.at(-1)!;
  expect(input).toEqual({dealId:42});
  expect(options.enabled).toBe(true);
  expect(options.refetchInterval({})).toBe(false);
  expect(html).toContain("11:37");
  expect(html).not.toContain("Payment received");
});
