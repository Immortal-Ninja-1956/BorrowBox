vi.mock("./_core/limiter", () => ({ chargeProcedure: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { getPagedItems } from "./db";
import { parseBudget, readFilters } from "@/lib/marketplace";

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getPagedItems: vi.fn(),
}));

describe("marketplace API", () => {
  const caller = appRouter.createCaller({ user: null } as Parameters<
    typeof appRouter.createCaller
  >[0]);

  it("passes filters through on subsequent pages", async () => {
    vi.mocked(getPagedItems).mockResolvedValueOnce([]);
    const filters = readFilters("min=0&max=200&condition=Good,New");
    const page = await caller.items.getAll({
      ...filters,
      offset: 12,
      limit: 12,
    });
    expect(getPagedItems).toHaveBeenCalledWith(
      expect.objectContaining({
        minPrice: 0,
        maxPrice: 200,
        conditions: ["New", "Good"],
        offset: 12,
        limit: 13,
      })
    );
    expect(page.nextOffset).toBeNull();
  });

  it("rejects negative prices at the API boundary", async () => {
    await expect(caller.items.getAll({ maxPrice: -1 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

describe("marketplace filters", () => {
  it("restores shared search, category, price, condition and sort together", () => {
    expect(
      readFilters(
        "q=physics&category=books&min=0&max=450.50&condition=Like+New,Good&sort=price-low"
      )
    ).toEqual({
      search: "physics",
      category: "Books",
      minPrice: 0,
      maxPrice: 450.5,
      conditions: ["Like New", "Good"],
      sortBy: "price-low",
    });
  });

  it("does not let a URL choose another seller for My listings", () => {
    expect(readFilters("mine=1&sellerId=99", 12).sellerId).toBe(12);
    expect(readFilters("mine=1&sellerId=99").sellerId).toBeUndefined();
  });

  it("ignores invalid URLs and normalizes repeated conditions", () => {
    expect(
      readFilters(
        "condition=New,New,Used&min=abc&category=unknown&sort=constructor"
      )
    ).toMatchObject({
      conditions: ["New"],
      minPrice: undefined,
      category: "all",
      sortBy: "newest",
    });
  });

  it("supports open-ended price ranges and the full currency precision", () => {
    expect(parseBudget("", "300")).toEqual({
      minPrice: undefined,
      maxPrice: 300,
    });
    expect(parseBudget("99999999.99", "")).toEqual({
      minPrice: 99999999.99,
      maxPrice: undefined,
    });
  });

  it.each([
    ["50", "40"],
    ["-1", ""],
    ["", "100000000"],
    ["1.001", ""],
    ["1e5", ""],
  ])("rejects invalid ranges %s through %s", (min, max) => {
    expect(parseBudget(min, max).error).toBeTruthy();
  });
});
