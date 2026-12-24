import { useAuth } from "@/_core/hooks/useAuth";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import ItemForm, { ItemFormData } from "@/components/ItemForm";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";

export default function CreatePost() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  const [, setLocation] = useLocation();

  usePageMetadata(
    "List an item",
    "List an item for sale to students on campus."
  );

  const { data: serverProfile, isLoading: profileLoading } =
    trpc.user.getProfile.useQuery(undefined, {
      enabled: isAuthenticated,
    });

  const { data: userItems, isLoading: itemsLoading } =
    trpc.items.getBySeller.useQuery(
      { sellerId: user?.id as number },
      { enabled: !!user?.id }
    );

  const isUnverified = serverProfile && !serverProfile.whatsappVerified;
  const hasReachedUnverifiedLimit =
    isUnverified && userItems && userItems.length >= 1;

  const createItemMutation = trpc.items.create.useMutation({
    onSuccess: () => {
      void utils.items.invalidate();
      toast.success("Item posted successfully!");
      setLocation("/dashboard");
    },
    onError: error => {
      toast.error("Failed to post item: " + error.message);
    },
  });

  const handleSubmit = async (formData: ItemFormData) => {
    if (hasReachedUnverifiedLimit) {
      toast.error(
        "You have reached the limit of 1 unverified listing. Please verify your WhatsApp number."
      );
      return;
    }

    createItemMutation.mutate({
      title: formData.title,
      description: formData.description,
      amount: formData.amount,
      category: formData.category,
      condition: formData.condition,
      mediaId: formData.mediaId,
      imageUrl: formData.mediaId ? undefined : formData.imageUrl,
    });
  };

  if (authLoading || profileLoading || itemsLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-6" role="status">
        <span className="sr-only">Loading listing…</span>
        <div className="skeleton-shimmer h-9 w-48" />
        <div className="skeleton-shimmer h-80 w-full" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="mx-auto mt-12 max-w-md space-y-5 px-4 text-center">
        <h1 className="text-2xl">Sign in to list an item</h1>
        <Button asChild>
          <Link href="/login">Sign in</Link>
        </Button>
        <Link
          className="block text-sm text-primary underline"
          href="/marketplace"
        >
          Browse the marketplace
        </Link>
      </div>
    );
  }
  if (hasReachedUnverifiedLimit) {
    return (
      <div className="mx-auto mt-12 max-w-md space-y-5 px-4 text-center">
        <h1 className="text-2xl">Verify your WhatsApp number</h1>
        <p className="text-muted-foreground">
          You’ve used your first listing. Verify your number in your profile to
          post more items.
        </p>
        <Button asChild>
          <Link href="/profile">Go to profile</Link>
        </Button>
      </div>
    );
  }

  return (
    <ItemForm
      mode="create"
      onSubmit={handleSubmit}
      isSubmitting={createItemMutation.isPending}
    />
  );
}
