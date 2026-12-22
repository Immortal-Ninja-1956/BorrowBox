import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Link, useLocation, useParams } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  MessageCircle,
  ArrowLeft,
  Loader2,
  AlertCircle,
  Share2,
  Package,
  Check,
  ChevronRight,
  Star,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { DealChat } from "@/components/DealChat";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

const dealLabels: Record<string, string> = {
  OPEN: "Open",
  Contacted: "Contacted",
  Shipped: "Meetup arranged",
  DELIVERED: "Waiting for buyer",
  CONFIRMED: "Awaiting payment",
  PAID: "Paid",
  CANCELLED: "Cancelled",
  DISPUTED: "Disputed",
  NEEDS_ATTENTION: "Needs attention",
};

export default function ItemDetail() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const [location, setLocation] = useLocation();
  const { id } = useParams<{ id: string }>();
  const itemId = Number(id);
  const valid = Number.isSafeInteger(itemId) && itemId > 0;
  const search = window.history.state?.marketplaceSearch;
  const marketplace =
    typeof search === "string" && search
      ? "/marketplace?" + search
      : "/marketplace";

  const [copied, setCopied] = useState(false);
  const [showWhatsAppConfirm, setShowWhatsAppConfirm] = useState(false);

  const {
    data: item,
    isLoading,
    refetch: refetchItem,
    isError,
  } = trpc.items.getById.useQuery({ id: itemId }, { enabled: valid });

  usePageMetadata(
    item ? item.title : "Item Detail",
    item
      ? `${item.title} - Condition: ${item.condition}. ${item.description || ""}`.substring(
          0,
          155
        ) + "..."
      : undefined
  );
  const {
    data: deals,
    refetch: refetchDeals,
    isLoading: checkingDeals,
    isError: dealsError,
  } = trpc.deals.getByItem.useQuery(
    {
      itemId,
    },
    { enabled: valid && isAuthenticated && !!item }
  );
  const { data: authenticatedSellerProfile } =
    trpc.user.getProfileById.useQuery(
      { userId: item?.sellerId ?? 0 },
      { enabled: !!item?.sellerId && isAuthenticated }
    );
  const { data: publicSellerProfile } = trpc.user.getPublicProfileById.useQuery(
    { userId: item?.sellerId ?? 0 },
    { enabled: !!item?.sellerId && !isAuthenticated }
  );
  const sellerProfile = isAuthenticated
    ? authenticatedSellerProfile
    : publicSellerProfile;

  const createDealMutation = trpc.deals.create.useMutation({
    onSuccess: () => {
      toast.success("Deal started. You can now message the seller.");
      refetchDeals();
      setLocation("/dashboard");
    },
    onError: err => {
      toast.error("Failed to start deal: " + err.message);
    },
  });

  const handleShare = () => {
    const url = window.location.href;
    const onSuccess = () => {
      setCopied(true);
      toast.success("Link copied to clipboard!");
      setTimeout(() => setCopied(false), 2000);
    };

    if (navigator.clipboard) {
      navigator.clipboard
        .writeText(url)
        .then(onSuccess)
        .catch(() => toast.error("Failed to copy link."));
    } else {
      const textArea = document.createElement("textarea");
      textArea.value = url;
      document.body.appendChild(textArea);
      textArea.select();
      try {
        if (!document.execCommand("copy")) throw new Error();
        onSuccess();
      } catch (err) {
        toast.error("Failed to copy link.");
      }
      document.body.removeChild(textArea);
    }
  };

  if (authLoading || isLoading) {
    return (
      <div
        role="status"
        className="container grid gap-8 py-12 md:grid-cols-2 motion-safe:animate-pulse"
      >
        <span className="sr-only">Loading listing…</span>
        <div className="aspect-[4/3] rounded-xl bg-muted" />
        <div className="space-y-4">
          <div className="h-10 w-3/4 rounded bg-muted" />
          <div className="h-8 w-1/3 rounded bg-muted" />
          <div className="h-32 rounded-xl bg-muted" />
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="container space-y-5 py-24 text-center">
        <AlertCircle className="mx-auto size-10 text-muted-foreground" />
        <h1 className="text-2xl font-semibold">
          {isError ? "We couldn’t load this listing" : "Listing not found"}
        </h1>
        <div className="flex flex-wrap justify-center gap-3">
          {isError && <Button onClick={() => refetchItem()}>Try again</Button>}
          <Button variant="outline" asChild>
            <Link href={marketplace}>Back to marketplace</Link>
          </Button>
        </div>
      </div>
    );
  }

  const isSeller = user?.id === item.sellerId;
  const existingDeal = deals?.find(
    d => d.buyerId === user?.id && d.status !== "CANCELLED"
  );
  const available = item.status === "OPEN";
  const price = Number(item.amount).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
  });
  const whatsapp = authenticatedSellerProfile?.whatsapp?.replace(/\D/g, "");
  const message =
    "Hi, is your " +
    price +
    " listing for “" +
    item.title +
    "” on BorrowBox still available? " +
    window.location.href;
  const reviews = sellerProfile?.trustScore?.totalReviews || 0;

  return (
    <div className="container pb-14">
      <div className="flex items-center justify-between gap-2 py-4 sm:py-6">
        <Link
          href={marketplace}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-primary"
        >
          <ArrowLeft className="size-4" />
          Marketplace
        </Link>
        <Button variant="outline" onClick={handleShare}>
          {copied ? (
            <>
              <Check />
              Copied
            </>
          ) : (
            <>
              <Share2 />
              Copy link
            </>
          )}
        </Button>
      </div>
      <div className="grid items-start gap-6 md:grid-cols-2 md:gap-10 lg:gap-14">
        <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl border bg-muted md:aspect-square">
          <div className="text-center text-muted-foreground">
            <Package className="mx-auto mb-3 size-12" />
            No photo available
          </div>
          {item.imageUrl && (
            <img
              key={item.imageUrl}
              src={item.imageUrl}
              alt={item.title}
              onError={e => (e.currentTarget.hidden = true)}
              className="absolute inset-0 size-full bg-muted object-contain"
            />
          )}
        </div>
        <section className="min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            {item.category && (
              <Link
                href={
                  "/marketplace?category=" + encodeURIComponent(item.category)
                }
                className="font-medium text-primary hover:underline"
              >
                {item.category}
              </Link>
            )}
            <span className="inline-flex items-center gap-2">
              <span
                className={
                  available
                    ? "size-2 rounded-full bg-emerald-600"
                    : "size-2 rounded-full bg-muted-foreground"
                }
              />
              {available
                ? "Available"
                : item.status === "SOLD"
                  ? "Sold"
                  : "Unavailable"}
            </span>
          </div>
          <h1 className="mt-3 break-words text-3xl font-bold tracking-tight lg:text-4xl">
            {item.title}
          </h1>
          <div className="my-5 flex flex-wrap items-center gap-4">
            <p className="text-2xl font-semibold tabular-nums">{price}</p>
            {item.condition && (
              <span className="rounded-md bg-muted px-3 py-1.5 text-sm">
                Condition · {item.condition}
              </span>
            )}
          </div>
          {sellerProfile && (
            <Link
              href={"/user/" + item.sellerId}
              className="mb-5 flex items-center gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary"
            >
              <span
                aria-hidden
                className="grid size-11 shrink-0 place-items-center rounded-full bg-muted text-lg font-bold text-primary"
              >
                {sellerProfile.name?.[0]?.toUpperCase() || "S"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">
                  {sellerProfile.name || "Seller"}
                </p>
                <p className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
                  {reviews ? (
                    <>
                      <Star className="size-4 text-primary" />
                      {sellerProfile.trustScore.averageRating} · {reviews}{" "}
                      {reviews === 1 ? "review" : "reviews"}
                    </>
                  ) : (
                    "No reviews yet"
                  )}
                </p>
              </div>
              <span className="hidden text-sm font-medium text-primary lg:block">
                View profile
              </span>
              <ChevronRight className="size-4" />
            </Link>
          )}
          {isSeller ? (
            <Button className="w-full" asChild>
              <Link href="/dashboard">Manage your listing</Link>
            </Button>
          ) : !isAuthenticated ? (
            available && (
              <Button
                className="w-full"
                onClick={() => {
                  sessionStorage.setItem("redirect_after_login", location);
                  setLocation("/login");
                }}
              >
                Sign in to contact seller
              </Button>
            )
          ) : checkingDeals ? (
            <Button className="w-full" disabled>
              <Loader2 className="animate-spin" />
              Checking deals…
            </Button>
          ) : dealsError ? (
            <div role="alert">
              We couldn’t check your deals.{" "}
              <Button variant="outline" onClick={() => refetchDeals()}>
                Try again
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {existingDeal ? (
                <Button asChild className="w-full">
                  <Link href={"/confirm/" + existingDeal.id}>View deal</Link>
                </Button>
              ) : (
                available && (
                  <Button
                    className="w-full"
                    onClick={() => createDealMutation.mutate({ itemId })}
                    disabled={createDealMutation.isPending}
                  >
                    {createDealMutation.isPending
                      ? "Starting deal…"
                      : "I’m interested"}
                  </Button>
                )
              )}
              <div className="flex flex-wrap gap-3">
                {existingDeal && (
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button className="flex-1" variant="outline">
                        <MessageCircle />
                        Chat in app
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="border-none bg-transparent p-0 shadow-none sm:max-w-[500px]">
                      <DealChat
                        dealId={existingDeal.id}
                        otherPartyName={sellerProfile?.name || "Seller"}
                        dealStatus={existingDeal.status}
                      />
                    </DialogContent>
                  </Dialog>
                )}
                {(available || existingDeal) && whatsapp && (
                  <Button
                    className="flex-1"
                    variant="outline"
                    onClick={() => setShowWhatsAppConfirm(true)}
                  >
                    <MessageCircle />
                    WhatsApp
                  </Button>
                )}
              </div>
            </div>
          )}
          <div className="mt-6 border-t pt-5">
            <h2 className="mb-2 text-lg font-semibold">Description</h2>
            <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
              {item.description || "No description provided."}
            </p>
          </div>
          {isAuthenticated && deals && deals.length > 0 && (
            <div className="mt-5 border-t pt-5">
              <h2 className="mb-2 font-semibold">Deal history</h2>
              {deals.map(deal => (
                <div
                  key={deal.id}
                  className="flex flex-wrap justify-between gap-2 py-1 text-sm"
                >
                  <span className="text-muted-foreground">Deal #{deal.id}</span>
                  <span>{dealLabels[deal.status] || deal.status}</span>
                </div>
              ))}
            </div>
          )}
          {!isSeller && isAuthenticated && (
            <div className="mt-6">
              <ReportListingModal itemId={itemId} itemTitle={item.title} />
            </div>
          )}
        </section>
      </div>
      <AlertDialog
        open={showWhatsAppConfirm}
        onOpenChange={setShowWhatsAppConfirm}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Open WhatsApp?</AlertDialogTitle>
            <AlertDialogDescription>
              You’ll leave BorrowBox to message the seller. Return here to
              complete the deal.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                window.open(
                  "https://wa.me/" +
                    whatsapp +
                    "?text=" +
                    encodeURIComponent(message),
                  "_blank",
                  "noopener,noreferrer"
                )
              }
            >
              Continue to WhatsApp
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ReportListingModal({
  itemId,
  itemTitle,
}: {
  itemId: number;
  itemTitle: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");

  const reportMutation = trpc.items.report.useMutation({
    onSuccess: () => {
      toast.success("Listing reported successfully. Our team will review it.");
      setIsOpen(false);
      setReason("");
      setDescription("");
    },
    onError: err => {
      toast.error("Failed to report listing: " + err.message);
    },
  });

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          className="text-muted-foreground hover:text-destructive flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4" />
          Report listing
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-words">
            Report listing: {itemTitle}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <label htmlFor="reason" className="text-sm font-medium">
              Reason for reporting
            </label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger id="reason">
                <SelectValue placeholder="Select a reason" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fake">Fake or misleading</SelectItem>
                <SelectItem value="scam">Suspected scam</SelectItem>
                <SelectItem value="inappropriate">
                  Inappropriate content
                </SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <label htmlFor="details" className="text-sm font-medium">
              Additional details (optional)
            </label>
            <Textarea
              id="details"
              placeholder="Provide more context..."
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={4}
            />
          </div>
          <Button
            className="w-full bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={!reason || reportMutation.isPending}
            onClick={() =>
              reportMutation.mutate({ itemId, reason, description })
            }
          >
            {reportMutation.isPending ? "Submitting..." : "Submit report"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
