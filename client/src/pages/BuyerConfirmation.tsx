import { QueryFailure } from "@/components/QueryFailure";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { useLocation, useParams } from "wouter";
import { trpc } from "@/lib/trpc";
import { canCompleteDeal, canRaiseDispute, isDealFrozen, pinRecovery } from "@shared/dealLifecycle";
import {
  ArrowLeft,
  Loader2,
  AlertCircle,
  CheckCircle2,
  BadgeCheck,
  Eye,
} from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/Notifications";
import { QRCodeSVG as QRCode } from "qrcode.react";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";

import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import DealTimeline from "@/components/dashboard/DealTimeline";

// Local to this deal and PIN generation. Never prefetch or cache the plaintext.
function PinReveal({ dealId }: { dealId: number }) {
  const toast = useToast();
  const { client } = trpc.useUtils();
  const [pin, setPin] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function reveal() {
    setLoading(true);
    try {
      const result = await client.deals.getMyDealPin.query({ dealId });
      setPin(result.pin);
    } catch {
      toast.error("Could not reveal the PIN. Check the deal status and try again.");
    } finally {
      setLoading(false);
    }
  }

  return !pin ? (
    <Button
      size="lg"
      onClick={reveal}
      disabled={loading}
      className="w-full md:w-auto font-semibold"
    >
      <Eye className="w-4 h-4 mr-2" />
      {loading ? "Loading PIN..." : "Reveal my PIN"}
    </Button>
  ) : (
    <div className="space-y-4">
      <div className="flex justify-center items-center gap-2 sm:gap-3 py-4">
        {pin
          .split("")
          .map((digit, i) => (
            <div
              key={i}
              className="w-11 h-14 sm:w-14 sm:h-16 rounded-xl bg-card border-2 border-primary/50 text-primary font-bold text-2xl sm:text-3xl flex items-center justify-center shadow-lg font-tabular"
            >
              {digit}
            </div>
          ))}
      </div>
      <Button
        type="button"
        variant="outline"
        onClick={() => setPin(null)}
      >
        Hide PIN
      </Button>
    </div>
  );
}

export default function BuyerConfirmation() {
  const toast = useToast();
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const { dealId } = useParams<{ dealId: string }>();
  const dealIdNum = Number(dealId || "0");

  const [utr, setUtr] = useState("");

  const {
    data: deal, error,
    isLoading,
    refetch: refetchDeal,
  } = trpc.deals.getById.useQuery(
    { id: dealIdNum },
    {
      enabled: isAuthenticated && dealIdNum > 0,
      staleTime: 0,
      refetchInterval: query => {
        if (query.state.error) return false;
        const currentDeal = query.state?.data;
        if (currentDeal && ["PAID", "CANCELLED"].includes(currentDeal.status)) {
          return false;
        }
        // Exponential backoff: start at 3s, step up to 5s -> 10s -> max 30s for long open/shipped deals
        const updates = query.state?.dataUpdateCount ?? 0;
        if (updates <= 3) return 3000;
        if (updates <= 8) return 5000;
        if (updates <= 15) return 10000;
        return 30000;
      },
      refetchIntervalInBackground: false,
    }
  );

  usePageMetadata(
    deal
      ? `Deal #${deal.id} - ${deal.item?.title || "Confirmation"}`
      : "Delivery confirmation",
    "Confirm item delivery, check available payment details, and complete your purchase handshake."
  );

  const confirmDeliveryMutation = trpc.deals.confirmDelivery.useMutation({
    onSuccess: () => {
      toast.success("Delivery confirmed!");
    },
    onError: error => {
      toast.error("Failed to confirm delivery: " + error.message);
    },
  });

  const raiseDisputeMutation = trpc.deals.raiseDispute.useMutation({
    onSuccess: async () => {
      toast.success("Deal frozen for independent review. The previous PIN is invalid.");
    },
    onError: error => {
      toast.error("Failed to raise dispute: " + error.message);
    },
  });

  const submitUtrMutation = trpc.deals.submitUtr.useMutation({
    onSuccess: () => {
      toast.success("UTR submitted successfully. Thank you!");
    },
    onError: error => {
      toast.error("Failed to submit UTR: " + error.message);
    },
  });

  if (authLoading || isLoading) {
    return (
      <div className="min-h-screen bg-background auth-bg py-8 px-4">
        <div className="container max-w-4xl mx-auto space-y-6">
          <div className="w-32 h-6 skeleton-shimmer rounded-lg" />
          <div className="bg-card border border-border rounded-xl p-8 space-y-6">
            <div className="flex justify-between items-start">
              <div>
                <div className="w-48 h-8 skeleton-shimmer rounded-xl mb-2" />
                <div className="w-32 h-4 skeleton-shimmer rounded-md" />
              </div>
              <div className="w-24 h-8 skeleton-shimmer rounded-full" />
            </div>
            <div className="w-full h-16 skeleton-shimmer rounded-xl" />
            <div className="grid sm:grid-cols-2 gap-6 pt-4">
              <div className="h-44 skeleton-shimmer rounded-xl" />
              <div className="h-44 skeleton-shimmer rounded-xl" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) return <div className="container py-12">
    <p>Sign in to view this deal.</p><Button onClick={() => setLocation("/login")}>Sign in</Button>
  </div>;
  if (error) return <QueryFailure error={error} subject="Deal" retry={refetchDeal} />;
  if (!deal) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <AlertCircle className="w-12 h-12 text-destructive mx-auto mb-4" />
          <h2 className="text-2xl font-bold mb-4 text-foreground">
            Deal not found
          </h2>
          <Button onClick={() => setLocation("/marketplace")} variant="outline">
            Back to Marketplace
          </Button>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || user?.id !== deal.buyerId) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <AlertCircle className="w-12 h-12 text-destructive mx-auto mb-4" />
          <h2 className="text-2xl font-bold mb-4 text-foreground">
            Only the buyer can view this page
          </h2>
          <Button onClick={() => setLocation("/")} variant="outline">
            Go Home
          </Button>
        </div>
      </div>
    );
  }

  const isDelivered = deal.status === "DELIVERED";
  const isConfirmed = canCompleteDeal(deal) && deal.item.status === "DELIVERED" && !deal.item.deletedAt;
  const isPaid = deal.status === "PAID";
  const isDisputed = deal.status === "DISPUTED";
  const needsAttention = deal.status === "NEEDS_ATTENTION";
  const eligible = canRaiseDispute(deal.status, deal.disputeCount);

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="border-b border-border bg-card">
        <div className="container py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Back to dashboard"
              onClick={() => setLocation("/dashboard")}
            >
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <h1 className="text-2xl font-bold text-foreground">
              Delivery confirmation
            </h1>
          </div>
          {eligible && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={raiseDisputeMutation.isPending}
                >
                  Raise a Problem
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Raise a Dispute</AlertDialogTitle>
                  <AlertDialogDescription>
                    Are you sure you want to raise a dispute for this deal? This
                    will freeze the deal and regenerate the PIN. Use this if
                    there's an issue with the item or payment.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() =>
                      raiseDisputeMutation.mutate({ dealId: dealIdNum })
                    }
                  >
                    Yes, Raise Dispute
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="container max-w-2xl py-8 [overflow-wrap:anywhere]">
        <DealTimeline
          key={deal.status}
          createdAt={deal.createdAt}
          dealId={deal.id}
          currentStatus={deal.status}
          isBuyer={true}
          pinAttempts={deal.pinAttempts}
          pinLockedAt={deal.pinLockedAt}
        />
        {/* Status Banners */}
        {isDisputed && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 sm:p-6 mb-8 flex items-start gap-4">
            <AlertCircle className="w-8 h-8 text-red-600 flex-shrink-0" />
            <div>
              <h3 className="text-lg font-bold text-red-900 mb-1">
                Deal Disputed
              </h3>
              <p className="text-red-800 text-sm">
                Payment and PIN access are paused during the dispute.
                If you've already paid, please submit your UTR reference below.
              </p>
            </div>
          </div>
        )}
        {needsAttention && (
          <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 sm:p-6 mb-8 flex items-start gap-4">
            <AlertCircle className="w-8 h-8 text-orange-600 flex-shrink-0" />
            <div>
              <h3 className="text-lg font-bold text-orange-900 mb-1">
                Needs Attention
              </h3>
              <p className="text-orange-800 text-sm">
                Payment and PIN access are paused pending independent review.
              </p>
            </div>
          </div>
        )}

        {/* Deal Info */}
        <div className="bg-card border border-border rounded-xl p-4 sm:p-7 mb-8">
          <h2 className="text-2xl font-bold text-foreground mb-6">
            Deal details
          </h2>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 justify-between items-center">
              <span className="text-muted-foreground">Deal ID:</span>
              <span className="font-semibold text-foreground">#{deal.id}</span>
            </div>
            {deal.item && (
              <div className="flex flex-wrap gap-2 justify-between items-center">
                <span className="text-muted-foreground">Item:</span>
                <span className="font-semibold text-foreground">
                  {deal.item.title}
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-2 justify-between items-center">
              <span className="text-muted-foreground">Amount:</span>
              <span className="text-2xl font-bold text-primary">
                ₹{deal.amount}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 justify-between items-center">
              <span className="text-muted-foreground">Current Status:</span>
              <span
                className={`px-4 py-2 rounded-full text-sm font-semibold ${
                  isPaid
                    ? "bg-green-100 text-green-800"
                    : isDisputed
                      ? "bg-red-100 text-red-800"
                      : deal.status === "CONFIRMED"
                        ? "bg-purple-100 text-purple-800"
                        : deal.status === "DELIVERED"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-yellow-100 text-yellow-800"
                }`}
              >
                {isPaid
                  ? "Completed"
                  : deal.status === "CONFIRMED"
                    ? "Payment Ready"
                    : deal.status === "DELIVERED"
                      ? "Confirm handover"
                      : deal.status === "Shipped"
                        ? "Meetup Arranged"
                        : deal.status === "CANCELLED"
                          ? "Cancelled"
                          : deal.status === "DISPUTED"
                            ? "Disputed"
                            : deal.status === "NEEDS_ATTENTION"
                              ? "Needs Attention"
                              : "Open"}
              </span>
            </div>
          </div>
        </div>

        {/* === STATE: PAID (Final) === */}
        {deal.status === "CANCELLED" ? (
          <Button variant="outline" onClick={() => setLocation("/dashboard")}>
            Back to dashboard
          </Button>
        ) : isPaid ? (
          <div className="space-y-8">
            <div className="bg-green-50 border border-green-200 rounded-xl p-4 sm:p-7">
              <div className="flex items-center gap-3 mb-4">
                <BadgeCheck className="w-10 h-10 text-green-600" />
                <h3 className="text-xl font-bold text-green-900">
                  Deal complete
                </h3>
              </div>
              <p className="text-green-800">
                BorrowBox recorded this deal as complete. We do not transfer funds
                or verify settlement. Check your bank or payment app.
              </p>
            </div>

            {/* Optional UTR Submission post-payment */}
            {!deal.utr && (
              <div className="bg-card border border-border rounded-xl p-4 sm:p-6">
                <h3 className="font-semibold text-foreground mb-2">
                  Add a payment reference (optional)
                </h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Add your 12-digit UPI reference number from your payment app.
                  It can help resolve a dispute.
                </p>
                <div className="flex gap-2">
                  <Input
                    aria-label="12-digit UPI reference number"
                    placeholder="12-digit UTR"
                    value={utr}
                    onChange={e => setUtr(e.target.value.replace(/\D/g, ""))}
                    maxLength={12}
                    inputMode="numeric"
                    pattern="[0-9]*"
                  />
                  <Button
                    onClick={() =>
                      submitUtrMutation.mutate({ dealId: dealIdNum, utr })
                    }
                    disabled={utr.length !== 12 || submitUtrMutation.isPending}
                  >
                    Save
                  </Button>
                </div>
              </div>
            )}
            {deal.utr && (
              <div className="bg-card border border-border rounded-xl p-4 sm:p-6 flex flex-wrap gap-2 justify-between items-center">
                <span className="font-semibold text-foreground">
                  Payment Reference (UTR):
                </span>
                <span className="text-muted-foreground">{deal.utr}</span>
              </div>
            )}

            <Button
              onClick={() => setLocation("/dashboard")}
              variant="outline"
              className="w-full"
            >
              Back to Dashboard
            </Button>
          </div>
        ) : isDealFrozen(deal.status) || raiseDisputeMutation.isPending ? (
          <div className="space-y-6">
            <p>An independent administrator must reopen this deal. Confirm receipt again after a new handover.</p>
            {/* Dispute UTR Submission */}
            {isDisputed && !deal.utr && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-4 sm:p-6 mt-4">
                <h3 className="font-semibold text-red-900 mb-2">
                  Submit Payment Evidence
                </h3>
                <p className="text-sm text-red-800 mb-4">
                  Since this deal is disputed, if you have already
                  transferred money, please provide the 12-digit UTR from
                  your bank app.
                </p>
                <div className="flex gap-2">
                  <Input
                    aria-label="12-digit UPI reference number"
                    placeholder="12-digit UTR"
                    value={utr}
                    onChange={e =>
                      setUtr(e.target.value.replace(/\D/g, ""))
                    }
                    maxLength={12}
                    inputMode="numeric"
                    className="bg-card"
                  />
                  <Button
                    variant="destructive"
                    onClick={() =>
                      submitUtrMutation.mutate({ dealId: dealIdNum, utr })
                    }
                    disabled={
                      utr.length !== 12 || submitUtrMutation.isPending
                    }
                  >
                    Submit UTR
                  </Button>
                </div>
              </div>
            )}
            {deal.utr && (
              <div className="bg-card border border-border rounded-xl p-4 sm:p-6 flex flex-wrap gap-2 justify-between items-center mt-4">
                <span className="font-semibold text-foreground">
                  Submitted UTR:
                </span>
                <span className="text-muted-foreground font-mono">
                  {deal.utr}
                </span>
              </div>
            )}
          </div>
        ) : !isDelivered && !isConfirmed ? (
          /* === STATE: Waiting for seller to mark as DELIVERED === */
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-4 sm:p-7">
            <h3 className="text-lg font-bold text-yellow-900 mb-4 flex items-center gap-2">
              Waiting for seller
              <Loader2 className="w-5 h-5 animate-spin text-yellow-600" />
            </h3>
            <p className="text-yellow-800">
              The seller has not marked this item as DELIVERED yet. Once they
              do, you'll be able to confirm delivery and proceed with payment.
            </p>
          </div>
        ) : isConfirmed ? (
          /* === STATE: Confirmed delivery/Payment ready, show QR + Reveal PIN === */
          <div className="space-y-8">
            <div className="bg-green-50 border border-green-200 rounded-xl p-4 sm:p-7">
              <div className="flex items-center gap-3 mb-4">
                <CheckCircle2 className="w-8 h-8 text-green-600" />
                <h3 className="text-lg font-bold text-green-900">
                  Delivery Confirmed!
                </h3>
              </div>
              <p className="text-green-800">
                You've confirmed delivery. Check the payment details below.
              </p>
            </div>

            {/* UPI QR Code */}
            <div className="bg-card border border-border rounded-xl p-4 sm:p-7">
              <h3 className="text-lg font-bold text-foreground mb-6">
                Payment instructions
              </h3>
              <div className="space-y-6">
                {!deal.upiQrCode ? (
                  <p className="text-sm text-muted-foreground">
                    The seller has no UPI QR code configured. Contact the seller
                    to confirm payment details before sharing your PIN.
                  </p>
                ) : (
                  <>
                    <div>
                      <p className="text-sm text-muted-foreground mb-3">
                        UPI Payment Details:
                      </p>
                      <div className="bg-muted p-4 rounded-lg">
                        <p className="text-sm text-foreground">
                          <strong>Amount:</strong> ₹{deal.amount}
                        </p>
                        <p className="text-sm text-foreground mt-2">
                          <strong>UPI Link:</strong>
                        </p>
                        <p className="text-xs text-primary font-mono mt-1 break-all">
                          {deal.upiQrCode}
                        </p>
                      </div>
                    </div>

                    {/* QR Code Display */}
                    <div className="flex flex-col items-center">
                      <p className="text-sm text-muted-foreground mb-4 font-semibold">
                        Scan this QR code to pay:
                      </p>
                      <div className="flex flex-col items-center w-full">
                        <div className="bg-white p-4 rounded-xl border-2 border-border shadow-md inline-block w-full max-w-[320px] mb-6">
                          <QRCode
                            title="Scan to pay the seller by UPI"
                            value={deal.upiQrCode}
                            size={100}
                            style={{ width: "100%", height: "auto" }}
                            level="H"
                            includeMargin={true}
                          />
                        </div>
                        <Button
                          asChild
                          className="w-full max-w-[320px] font-bold h-12 text-base rounded-xl"
                        >
                          <a href={deal.upiQrCode}>Open in UPI App</a>
                        </Button>
                      </div>
                    </div>
                  </>
                )}

                {/* PIN Reveal Action */}
                <div className="bg-muted border border-border rounded-xl p-4 sm:p-6 text-center">
                  <h4 className="font-bold text-foreground mb-3">
                    Complete the deal
                  </h4>
                  {deal.pinLockedAt ? (
                    <p role="status">Seller PIN entry is locked. {pinRecovery(eligible)}</p>
                  ) : (
                    <>
                      <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
                        Share this PIN with the seller{" "}
                        <strong>only after you have the item and have paid.</strong>
                      </p>
                      <PinReveal key={`${deal.id}-${deal.disputeCount}`} dealId={deal.id} />
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* === STATE: DELIVERED but not confirmed yet === */
          <div className="space-y-6">
            {/* Confirmation Prompt */}
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 sm:p-7">
              <h3 className="text-lg font-bold text-blue-900 mb-4">
                Confirm delivery
              </h3>
              <p className="text-blue-800 mb-6">
                Have you received the item in good condition? Please confirm
                delivery to proceed with payment.
              </p>
              <Button
                onClick={() =>
                  confirmDeliveryMutation.mutate({ dealId: dealIdNum })
                }
                className="w-full"
                disabled={confirmDeliveryMutation.isPending}
              >
                {confirmDeliveryMutation.isPending
                  ? "Confirming..."
                  : "Confirm delivery"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
