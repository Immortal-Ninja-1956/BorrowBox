import { useAuth } from "@/_core/hooks/useAuth";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import ItemForm, { ItemFormData } from "@/components/ItemForm";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Link, useLocation, useParams } from "wouter";

export default function EditPost() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  const [, setLocation] = useLocation();
  const { id } = useParams<{ id: string }>();
  const itemId = parseInt(id || "0");

  const {
    data: item,
    isLoading: itemLoading,
    error,
  } = trpc.items.getById.useQuery(
    { id: itemId },
    { enabled: isAuthenticated && Number.isInteger(itemId) }
  );

  usePageMetadata(
    item ? `Edit "${item.title}"` : "Edit listing",
    "Modify the details, price, condition, or image for your active campus listing."
  );

  const updateItemMutation = trpc.items.update.useMutation({
    onSuccess: () => {
      void utils.items.invalidate();
      toast.success("Listing updated successfully!");
      setLocation(`/item/${itemId}`);
    },
    onError: err => {
      toast.error("Failed to update listing: " + err.message);
    },
  });

  const handleSubmit = async (formData: ItemFormData) => {
    updateItemMutation.mutate({
      id: itemId,
      title: formData.title,
      description: formData.description,
      amount: formData.amount,
      category: formData.category,
      condition: formData.condition,
      mediaId: formData.mediaId,
      imageUrl: formData.mediaId ? undefined : formData.imageUrl,
    });
  };

  if (authLoading || itemLoading) {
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
        <h1 className="text-2xl">Sign in to edit this listing</h1>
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
  if (error || !item || item.sellerId !== user?.id) {
    return (
      <div className="mx-auto mt-12 max-w-md space-y-5 px-4 text-center">
        <h1 className="text-2xl">
          {error
            ? "Couldn’t load this listing"
            : !item
              ? "Listing unavailable"
              : "Only the seller can edit this listing"}
        </h1>
        <Button asChild>
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </div>
    );
  }

  return (
    <ItemForm
      key={itemId}
      mode="edit"
      initialData={{
        title: item.title,
        description: item.description || "",
        amount: String(item.amount),
        category: item.category || "Other",
        // Older listings may use Poor. Omit it to preserve the stored value.
        condition: item.condition === "Poor" ? undefined : item.condition,
        imageUrl: item.imageUrl || "",
      }}
      onSubmit={handleSubmit}
      isSubmitting={updateItemMutation.isPending}
    />
  );
}
