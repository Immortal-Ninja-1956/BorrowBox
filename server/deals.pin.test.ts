vi.mock("./_core/limiter", () => ({ chargeProcedure: vi.fn() }));
import { describe, it, expect, vi, beforeEach } from "vitest";
import { appRouter } from "./routers";
import * as db from "./db";

// Mock the DB layer
vi.mock("./db", async () => {
  const actual = await vi.importActual("./db");
  return {
    ...actual,
    confirmDealPin: vi.fn(),
    getDealRawById: vi.fn(),
    isDuplicateUtr: vi.fn(),
    setDealUtr: vi.fn(),
    setDealDisputed: vi.fn(),
  };
});

describe("PIN-Based Deal Completion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockDeal = {
    id: 100,
    itemId: 200,
    buyerId: 1,
    sellerId: 2,
    amount: "500",
    status: "CONFIRMED",
    buyerConfirmed: 1,
    pinHash: "mock-hash",
    pinEncrypted: "mock-encrypted",
    pinAttempts: 0,
    pinLockedAt: null,
    pinViewedAt: null,
    utr: null,
  };

  describe("confirmWithPin", () => {
    it("passes the authenticated actor and PIN to one transaction", async () => {
      const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: { id: 2 } as any });
      expect(await caller.deals.confirmWithPin({ dealId: 100, pin: "123456" })).toEqual({ success: true });
      expect(db.confirmDealPin).toHaveBeenCalledWith(100, 2, "123456");
      expect(db.getDealRawById).not.toHaveBeenCalled();
    });

    it.each(["", "abc123", "12345", "1234567"])("rejects malformed PIN %s before verification", async pin => {
      const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: { id: 2 } as any });
      await expect(caller.deals.confirmWithPin({ dealId: 100, pin })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(db.confirmDealPin).not.toHaveBeenCalled();
    });
  });

  describe("submitUtr", () => {
    it("should submit UTR for PAID deal", async () => {
      vi.mocked(db.getDealRawById).mockResolvedValue({ ...mockDeal, status: "PAID" } as any);
      vi.mocked(db.isDuplicateUtr).mockResolvedValue(false);

      const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: { id: 1 } as any });
      await caller.deals.submitUtr({ dealId: 100, utr: "123456789012" });

      expect(db.setDealUtr).toHaveBeenCalledWith(100, "123456789012", 1);
    });

    it("should reject duplicate UTR", async () => {
      vi.mocked(db.getDealRawById).mockResolvedValue({ ...mockDeal, status: "PAID" } as any);
      vi.mocked(db.isDuplicateUtr).mockResolvedValue(true);

      const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: { id: 1 } as any });
      await expect(caller.deals.submitUtr({ dealId: 100, utr: "123456789012" })).rejects.toThrowError(/already been used/);
    });

    it("should reject if status is not PAID/DISPUTED", async () => {
      vi.mocked(db.getDealRawById).mockResolvedValue({ ...mockDeal, status: "DELIVERED" } as any);

      const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: { id: 1 } as any });
      await expect(caller.deals.submitUtr({ dealId: 100, utr: "123456789012" })).rejects.toThrowError(/only be submitted for completed or disputed/);
    });
  });

  describe("raiseDispute", () => {
    it("should set DISPUTED and regenerate pin", async () => {
      vi.mocked(db.getDealRawById).mockResolvedValue(mockDeal as any);

      const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: { id: 1 } as any });
      await caller.deals.raiseDispute({ dealId: 100 });

      expect(db.setDealDisputed).toHaveBeenCalledWith(100, 1, "CONFIRMED");
    });
  });
});
