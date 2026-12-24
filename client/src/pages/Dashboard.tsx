import React, { useState, useEffect, Suspense } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  Loader2,
  Plus,
  Store,
  ShoppingBag,
  Star,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import { URGENT_STATES } from "@/components/dashboard/Shared";

const MyListings = React.lazy(
  () => import("@/components/dashboard/MyListings")
);
const SellerDeals = React.lazy(
  () => import("@/components/dashboard/SellerDeals")
);
const BuyerDeals = React.lazy(
  () => import("@/components/dashboard/BuyerDeals")
);

export default function Dashboard() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const [, setLocation] = useLocation();

  usePageMetadata(
    "My Dashboard",
    "Manage your listed items, active trade deals, and purchase confirmations on BorrowBox."
  );

  const [tab, setTab] = useState("listings");
  const [openReviewDealId, setOpenReviewDealId] = useState<number | null>(null);

  const {
    data: deals,
    isError: salesError,
    isLoading,
    refetch: refetchDeals,
  } = trpc.deals.getBySeller.useQuery(undefined, {
    enabled: isAuthenticated,
    refetchInterval: query =>
      tab === "listings" && query.state.data?.some(deal =>
        deal.status === "DELIVERED" || deal.status === "CONFIRMED"
      ) ? 10000 : false,
    refetchIntervalInBackground: false,
  });

  const {
    data: buyerDeals,
    isError: purchasesError,
    isLoading: isBuyerLoading,
    refetch: refetchBuyerDeals,
  } = trpc.deals.getByBuyer.useQuery(undefined, { enabled: isAuthenticated });

  const {
    data: sellerItems,
    isError: itemsError,
    isLoading: itemsLoading,
    refetch: refetchItems,
  } = trpc.items.getBySeller.useQuery(
    { sellerId: user?.id || 0 },
    { enabled: isAuthenticated && !!user?.id }
  );

  // Proactive review nudge for PAID deals
  useEffect(() => {
    if (!buyerDeals && !deals) return;

    // Find any PAID deal where the user is buyer or seller that hasn't been nudged yet
    const paidBuyerDeal = buyerDeals?.find(d => d.status === "PAID");
    const paidSellerDeal = deals?.find(d => d.status === "PAID");

    const dealToNudge = paidBuyerDeal || paidSellerDeal;
    if (dealToNudge) {
      const storageKey = `nudged-review-${dealToNudge.id}`;
      if (!sessionStorage.getItem(storageKey)) {
        sessionStorage.setItem(storageKey, "true");
        toast.custom(
          t => (
            <div className="bg-card border border-border/85 rounded-xl p-5 shadow-xl max-w-sm flex flex-col gap-3.5 border-amber-500/20">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 shrink-0">
                  <Star className="w-5 h-5 fill-amber-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-bold text-foreground">
                    Deal complete
                  </h4>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    You completed the deal for "
                    {dealToNudge.item?.title || `Item #${dealToNudge.itemId}`}".
                    Leave a review to help build campus trust!
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-border/40 pt-3">
                <Button
                  variant="ghost"
                  onClick={() => toast.dismiss(t)}
                  className="text-sm font-semibold rounded-lg h-10 px-3"
                >
                  Dismiss
                </Button>
                <Button
                  onClick={() => {
                    toast.dismiss(t);
                    setTab(paidBuyerDeal ? "purchases" : "listings");
                    setOpenReviewDealId(dealToNudge.id);
                  }}
                  className="bg-primary hover:bg-primary/95 text-primary-foreground text-sm font-semibold rounded-lg h-10 px-4"
                >
                  Write review
                </Button>
              </div>
            </div>
          ),
          { duration: 8000 }
        );
      }
    }
  }, [buyerDeals, deals]);

  const itemsListed = sellerItems?.length || 0;
  const activeDeals =
    deals?.filter(d => d.status !== "PAID" && d.status !== "CANCELLED")
      .length || 0;

  if (authLoading || isLoading || isBuyerLoading || itemsLoading) {
    return (
      <div className="container py-10 space-y-6" role="status">
        <span className="sr-only">Loading dashboard</span>
        <div className="w-48 h-9 skeleton-shimmer rounded-lg" />
        <div className="h-32 skeleton-shimmer rounded-xl" />
        <div className="h-64 skeleton-shimmer rounded-xl" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-4 text-foreground">
            Sign in to access your dashboard
          </h2>
          <Button
            onClick={() => {
              sessionStorage.setItem("redirect_after_login", "/dashboard");
              setLocation("/login");
            }}
          >
            Sign in
          </Button>
        </div>
      </div>
    );
  }

  const urgentCount =
    (deals ? deals.filter(d => URGENT_STATES.includes(d.status)).length : 0) +
    (buyerDeals
      ? buyerDeals.filter(d => URGENT_STATES.includes(d.status)).length
      : 0);

  const metrics = [
    ["Listings", itemsListed],
    ["Active sales", activeDeals],
    [
      "Active purchases",
      buyerDeals?.filter(d => !["PAID", "CANCELLED"].includes(d.status))
        .length || 0,
    ],
    [
      "Completed deals",
      (deals?.filter(d => d.status === "PAID").length || 0) +
        (buyerDeals?.filter(d => d.status === "PAID").length || 0),
    ],
  ] as const;

  if (salesError || purchasesError || itemsError) {
    return (
      <div className="container py-12 space-y-4">
        <p role="alert">We couldn't load your dashboard. Please try again.</p>
        <Button
          onClick={() => {
            if (salesError) void refetchDeals();
            if (purchasesError) void refetchBuyerDeals();
            if (itemsError) void refetchItems();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="container py-8 sm:py-12">
      <header className="flex flex-wrap items-center justify-between gap-5 mb-8">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Your dashboard
          </h1>
          <p className="text-muted-foreground mt-2">
            Manage your listings and track deals.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={() => setLocation("/profile")}>
            Edit profile
          </Button>
          <Button onClick={() => setLocation("/create-post")}>
            <Plus className="size-4" />
            List an item
          </Button>
        </div>
      </header>
      {urgentCount > 0 && (
        <p
          className="flex items-center gap-3 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100 rounded-xl p-4 mb-5"
          role="status"
        >
          <AlertTriangle className="size-5 shrink-0" />
          {urgentCount} {urgentCount === 1 ? "deal needs" : "deals need"} your
          attention. Check your sales and purchases below.
        </p>
      )}
      <dl className="grid grid-cols-2 sm:grid-cols-4 border border-border bg-card rounded-xl mb-8">
        {metrics.map(([label, count]) => (
          <div
            key={label}
            className="p-4 md:p-6 even:border-l sm:[&:not(:first-child)]:border-l max-sm:[&:nth-child(n+3)]:border-t"
          >
            <dt className="text-sm font-medium text-muted-foreground">
              {label}
            </dt>
            <dd className="text-2xl font-bold tabular-nums mt-1">{count}</dd>
          </div>
        ))}
      </dl>
      <Tabs value={tab} onValueChange={setTab} className="gap-6">
        <TabsList
          aria-label="Dashboard sections"
          className="grid w-full max-w-md grid-cols-2 h-auto p-1"
        >
          <TabsTrigger className="min-h-11 text-sm" value="listings">
            <Store className="size-4 hidden sm:block" />
            Selling
          </TabsTrigger>
          <TabsTrigger className="min-h-11 text-sm" value="purchases">
            <ShoppingBag className="size-4 hidden sm:block" />
            Buying
          </TabsTrigger>
        </TabsList>
        <TabsContent value="listings" className="space-y-8">
          <div>
            <h2 className="text-xl font-semibold mb-4">Your listings</h2>
            <Suspense
              fallback={
                <div className="flex justify-center p-8">
                  <Loader2 className="w-8 h-8 animate-spin" />
                </div>
              }
            >
              <MyListings
                sellerItems={sellerItems || []}
                refetchItems={refetchItems}
              />
            </Suspense>
          </div>

          <div>
            <h2 className="text-xl font-semibold mb-4">Sales</h2>
            <Suspense
              fallback={
                <div className="flex justify-center p-8">
                  <Loader2 className="w-8 h-8 animate-spin" />
                </div>
              }
            >
              <SellerDeals
                deals={deals || []}
                sellerItems={sellerItems || []}
                refetchDeals={refetchDeals}
                refetchItems={refetchItems}
                openReviewDealId={openReviewDealId}
                setOpenReviewDealId={setOpenReviewDealId}
              />
            </Suspense>
          </div>
        </TabsContent>

        <TabsContent value="purchases" className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold mb-4">
              Purchases and requests
            </h2>
            <Suspense
              fallback={
                <div className="flex justify-center p-8">
                  <Loader2 className="w-8 h-8 animate-spin" />
                </div>
              }
            >
              <BuyerDeals
                buyerDeals={buyerDeals || []}
                refetchBuyerDeals={refetchBuyerDeals}
                openReviewDealId={openReviewDealId}
                setOpenReviewDealId={setOpenReviewDealId}
              />
            </Suspense>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
