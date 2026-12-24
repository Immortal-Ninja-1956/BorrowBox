import { describe, it, expect } from "vitest";
import { isValidDealTransition } from "../shared/dealLifecycle";

describe("Deal State Machine & Transition Audit Tests", () => {
  describe("isValidDealTransition", () => {
    it("allows legal forward transitions in the deal lifecycle", () => {
      expect(isValidDealTransition("OPEN", "Contacted")).toBe(true);
      expect(isValidDealTransition("DELIVERED", "CONFIRMED")).toBe(true);
      expect(isValidDealTransition("Contacted", "DELIVERED")).toBe(true);
      expect(isValidDealTransition("CONFIRMED", "PAID")).toBe(true);
      expect(isValidDealTransition("DELIVERED", "PAID")).toBe(false);
    });

    it("allows transitions to DISPUTED or CANCELLED from non-terminal states", () => {
      expect(isValidDealTransition("OPEN", "CANCELLED")).toBe(true);
      expect(isValidDealTransition("CONFIRMED", "DISPUTED")).toBe(true);
      expect(isValidDealTransition("DELIVERED", "DISPUTED")).toBe(true);
    });

    it("requires a new handoff to resume payment after a freeze", () => {
      expect(isValidDealTransition("NEEDS_ATTENTION", "OPEN")).toBe(true);
      expect(isValidDealTransition("DISPUTED", "DELIVERED")).toBe(true);
      expect(isValidDealTransition("NEEDS_ATTENTION", "PAID")).toBe(false);
      expect(isValidDealTransition("DISPUTED", "PAID")).toBe(false);
      expect(isValidDealTransition("DISPUTED", "CONFIRMED")).toBe(false);
    });

    it("rejects illegal state jumps (e.g., DELIVERED -> OPEN or PAID -> OPEN)", () => {
      expect(isValidDealTransition("DELIVERED", "OPEN")).toBe(false);
      expect(isValidDealTransition("OPEN", "CONFIRMED")).toBe(false);
      expect(isValidDealTransition("PAID", "PAID")).toBe(false);
      expect(isValidDealTransition("CONFIRMED", "DELIVERED")).toBe(false);
      expect(isValidDealTransition("PAID", "OPEN")).toBe(false);
      expect(isValidDealTransition("PAID", "DELIVERED")).toBe(false);
      expect(isValidDealTransition("CANCELLED", "CONFIRMED")).toBe(false);
    });
  });

});
