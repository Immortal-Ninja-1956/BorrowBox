import { Pager, type DealPages } from "../Pager";
import { Button } from "@/components/ui/button";
import { useLocation } from "wouter";
import { DealCard, statusFlow, statusLabels } from "./Shared";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export default function SellerDeals({
  paging,
  deals,
  sellerItems,
  refetchDeals,
  refetchItems,
  openReviewDealId,
  setOpenReviewDealId,
}: {
  paging: DealPages;
  deals: any[];
  sellerItems: any[];
  refetchDeals: () => void;
  refetchItems: () => void;
  openReviewDealId: number | null;
  setOpenReviewDealId: (id: number | null) => void;
}) {
  const [, setLocation] = useLocation();



  const updateStatusMutation = trpc.deals.updateStatus.useMutation({
    onSuccess: () => {
      toast.success("Deal status updated!");
    },
    onError: error => {
      toast.error("Failed to update status: " + error.message);
    },
    onSettled: () => {
      refetchDeals();
    },
  });

  const cancelDealMutation = trpc.deals.cancel.useMutation({
    onSuccess: () => {
      toast.success("Deal cancelled successfully!");
    },
    onError: error => {
      toast.error("Failed to cancel deal: " + error.message);
    },
    onSettled: () => {
      refetchDeals();
      refetchItems();
    },
  });

  if (!deals || deals.filter(d => d.status !== "CANCELLED").length === 0) {
    return (
      <div className="bg-card border border-border rounded-xl px-5 py-8 text-center">
        <p className="text-muted-foreground text-sm">
          No active deals on your listed items yet.
        </p>
        {(!sellerItems || sellerItems.length === 0) && (
          <Button
            onClick={() => setLocation("/create-post")}
            className="bg-primary hover:bg-primary/95 text-primary-foreground font-semibold rounded-xl mt-6"
          >
            Post your first item
          </Button>
        )}
      </div>
    );
  }

  const paginatedActiveDeals = deals.filter(d => d.status !== "PAID");
  const completedDealsList = deals.filter(d => d.status === "PAID");

  return (
    <div className="space-y-6">
      {paginatedActiveDeals.map(deal => (
        <DealCard
          key={deal.id}
          deal={deal}
          statusFlow={statusFlow}
          statusLabels={statusLabels}
          onStatusUpdate={status => {
            updateStatusMutation.mutate({
              dealId: deal.id,
              status: status as any,
            });
          }}
          onCancel={() => cancelDealMutation.mutate({ dealId: deal.id })}
          isUpdating={
            updateStatusMutation.isPending || cancelDealMutation.isPending
          }
          triggerReviewOpen={openReviewDealId === deal.id}
          onTriggerReviewOpenHandled={() => setOpenReviewDealId(null)}
        />
      ))}

      <Pager label="SellerDeals" info={paging.current} change={paging.change} />

      {completedDealsList.length > 0 && (
        <details className="group border border-border/40 rounded-xl overflow-hidden bg-card/20 mt-8">
          <summary className="px-6 py-4 font-bold cursor-pointer flex items-center justify-between text-muted-foreground hover:bg-card/40 transition-colors list-none [&::-webkit-details-marker]:hidden">
            Completed sales
            <span className="text-xs font-semibold bg-muted px-2 py-0.5 rounded-full">
              {paging.past.total}
            </span>
          </summary>
          <div className="p-4 space-y-4 border-t border-border/40">
            {completedDealsList.map(deal => (
              <DealCard
                key={deal.id}
                deal={deal}
                statusFlow={statusFlow}
                statusLabels={statusLabels}
                onStatusUpdate={status => {
                  updateStatusMutation.mutate({
                    dealId: deal.id,
                    status: status as any,
                  });
                }}
                onCancel={() => cancelDealMutation.mutate({ dealId: deal.id })}
                isUpdating={
                  updateStatusMutation.isPending || cancelDealMutation.isPending
                }
                triggerReviewOpen={openReviewDealId === deal.id}
                onTriggerReviewOpenHandled={() => setOpenReviewDealId(null)}
              />
            ))}
          </div>
          <Pager label="Completed SellerDeals" info={paging.past} change={paging.changePast} />
        </details>
      )}
    </div>
  );
}
