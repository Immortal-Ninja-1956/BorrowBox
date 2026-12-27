import { z } from "zod";
import { conditionEnum, dealStatusEnum, roleEnum, statusEnum, reviewRoleEnum, type Deal } from "../drizzle/schema";
import { canCompleteDeal, canRaiseDispute } from "../shared/dealLifecycle";

export const session = z.object({
  id: z.number(), name: z.string(), email: z.string(), role: z.enum(roleEnum.enumValues),
});
export const self = session.extend({
  upiId: z.string().nullable(), upiName: z.string().nullable(),
  whatsappVerified: z.number(),
});
export const adminUser = session.extend({
  createdAt: z.date(), isBanned: z.number(), whatsappVerified: z.number(),
});
export const listing = z.object({
  id: z.number(), sellerId: z.number(), title: z.string(), description: z.string().nullable(),
  amount: z.string(), category: z.string().nullable(), imageUrl: z.string().nullable(),
  condition: z.enum(conditionEnum.enumValues), status: z.enum(statusEnum.enumValues),
  createdAt: z.date(), updatedAt: z.date(),
});
export const marketplace = listing.extend({
  sellerName: z.string(), sellerTrustScore: z.string().nullable(), sellerWhatsappVerified: z.number(),
});
export const publicReview = z.object({
  id: z.number(), rating: z.number(), comment: z.string().nullable(),
  role: z.enum(reviewRoleEnum.enumValues), createdAt: z.date(),
});
export const participantReview = publicReview.extend({ reviewerId: z.number() });
export const message = z.object({
  id: z.number(), senderId: z.number(), text: z.string(), createdAt: z.date(),
});

const summary = z.object({
  id: z.number(), itemId: z.number(), sellerId: z.number(), buyerId: z.number().nullable(),
  amount: z.string(), status: z.enum(dealStatusEnum.enumValues), createdAt: z.date(),
  buyerConfirmed: z.number(), pinAttempts: z.number(), pinLockedAt: z.date().nullable(),
});
const withItem = summary.extend({
  item: listing.extend({ deletedAt: z.date().nullable() }),
});

const itemHistory = summary.pick({ id: true, buyerId: true, status: true });

export function offer(deal: Pick<Deal, "id" | "buyerId" | "status">) {
  return itemHistory.parse(deal);
}

// Read the stored note, including legacy formats. Never expose the payment URI to sellers.
export function sellerDashboard(deal: Deal) {
  let paymentNote: string | null = null;
  if (deal.upiQrCode && canCompleteDeal(deal)) {
    try {
      const note = new URL(deal.upiQrCode).searchParams.get("tn");
      if (note && /^BBX-[0-9]+(?:-[a-z0-9]+)?$/i.test(note)) paymentNote = note;
    } catch { /* Unknown legacy format, omit the note. */ }
  }
  return { ...dashboard(deal), paymentNote, canRaiseDispute: canRaiseDispute(deal.status, deal.disputeCount) };
}

export function dashboard(deal: Deal) {
  return { ...withItem.parse(deal), upiQrCode: null, utr: null };
}

export function buyerQr(deal: Deal) {
  return canCompleteDeal(deal) ? deal.upiQrCode : null;
}

export function detail(deal: Deal, viewer: number) {
  const buyer = viewer === deal.buyerId;
  return {
    ...withItem.parse(deal),
    disputeCount: buyer ? deal.disputeCount : 0,
    upiQrCode: buyer ? buyerQr(deal) : null,
    utr: buyer && ["PAID", "DISPUTED"].includes(deal.status) ? deal.utr : null,
  };
}
