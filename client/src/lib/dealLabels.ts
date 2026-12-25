export const statusFlow = ["OPEN", "Shipped", "DELIVERED"] as const;
export const statusLabels: Record<string, string> = {
  Contacted: "Contacted",
  OPEN: "Open",
  Shipped: "Meetup Arranged",
  DELIVERED: "Waiting for Buyer",
  CONFIRMED: "Awaiting Payment",
  PAID: "Recorded as complete",
  CANCELLED: "Cancelled",
  DISPUTED: "Disputed",
  NEEDS_ATTENTION: "Needs Attention",
};

export const buyerLabels: Record<string, string> = {
  ...statusLabels,
  DELIVERED: "Action Required: Confirm Handover",
  CONFIRMED: "Payment Ready",
};
