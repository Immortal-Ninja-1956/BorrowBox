import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useToast } from "@/components/Notifications";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { StarRating } from "@/components/ui/star-rating";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { CheckCircle2 } from "lucide-react";

export function ReviewModal({
  deal,
  isBuyer = false,
  triggerOpen = false,
  onTriggerOpenHandled,
}: {
  deal: any;
  isBuyer?: boolean;
  triggerOpen?: boolean;
  onTriggerOpenHandled?: () => void;
}) {
  const toast = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");

  useEffect(() => {
    if (triggerOpen) {
      setIsOpen(true);
      if (onTriggerOpenHandled) onTriggerOpenHandled();
    }
  }, [triggerOpen, onTriggerOpenHandled]);

  const createReviewMutation = trpc.reviews.create.useMutation({
    onSuccess: () => {
      toast.success("Review submitted successfully!");
      setIsOpen(false);
    },
    onError: err => {
      toast.error("Failed to submit review: " + err.message);
    },
  });

  if (deal.status !== "PAID") return null;

  const hasReviewed = deal.reviewed || createReviewMutation.isSuccess;

  if (hasReviewed) {
    return (
      <div className="bg-muted text-muted-foreground px-3 py-1.5 rounded text-sm font-medium inline-flex items-center gap-2">
        <CheckCircle2 className="w-4 h-4" />
        You left a review
      </div>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="border-amber-600 text-[#78350f] bg-white hover:bg-[#fef3c7] dark:bg-[#451a03] dark:text-[#fde68a] dark:hover:bg-[#78350f] focus-visible:ring-amber-700"
        >
          Leave a Review
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Review {isBuyer ? "Seller" : "Buyer"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm text-muted-foreground">
              Rate your experience
            </p>
            <StarRating rating={rating} onRatingChange={setRating} size={32} />
          </div>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Comments (Optional)</p>
            <Textarea
              aria-label="Review comment"
              maxLength={2000}
              placeholder="How was your experience?"
              value={comment}
              onChange={e => setComment(e.target.value)}
              rows={4}
            />
          </div>
          <Button
            className="w-full bg-primary"
            disabled={rating === 0 || createReviewMutation.isPending}
            onClick={() =>
              createReviewMutation.mutate({ dealId: deal.id, rating, comment })
            }
          >
            {createReviewMutation.isPending ? "Submitting..." : "Submit Review"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
