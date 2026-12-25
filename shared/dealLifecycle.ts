import type { Deal } from "../drizzle/schema";

type Status = Deal["status"];

export const LEGAL_DEAL_TRANSITIONS: Record<Status, readonly Status[]> = {
  OPEN: ["Contacted", "Shipped", "DELIVERED", "CANCELLED", "NEEDS_ATTENTION", "DISPUTED"],
  Contacted: ["Shipped", "DELIVERED", "CANCELLED", "NEEDS_ATTENTION", "DISPUTED"],
  Shipped: ["DELIVERED", "CANCELLED", "NEEDS_ATTENTION", "DISPUTED"],
  DELIVERED: ["CONFIRMED", "CANCELLED", "NEEDS_ATTENTION", "DISPUTED"],
  CONFIRMED: ["PAID", "CANCELLED", "NEEDS_ATTENTION", "DISPUTED"],
  NEEDS_ATTENTION: ["OPEN", "Shipped", "DELIVERED", "CANCELLED", "DISPUTED"],
  DISPUTED: ["OPEN", "Shipped", "DELIVERED", "CANCELLED"],
  PAID: [],
  CANCELLED: [],
};

export function isValidDealTransition(from: Status, to: Status): boolean {
  return LEGAL_DEAL_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isDealFrozen(status: Status) {
  return status === "DISPUTED" || status === "NEEDS_ATTENTION";
}

export function canParticipantCancel(status: Status) {
  return !isDealFrozen(status) && isValidDealTransition(status, "CANCELLED");
}

export const disputeLimit = 3;

export function canRaiseDispute(status: Status, count: number) {
  return count < disputeLimit && isValidDealTransition(status, "DISPUTED");
}

export function pinRecovery(eligible: boolean) {
  return eligible
    ? "Use Raise a Problem to request independent review."
    : "The dispute limit has been reached. Contact BorrowBox support for manual review.";
}

// A previous receipt alone cannot authorize completion during a freeze.
export function canCompleteDeal(deal: Pick<Deal, "buyerConfirmed" | "status">) {
  return deal.buyerConfirmed === 1 && isValidDealTransition(deal.status, "PAID");
}
