import { useAuth } from "@/_core/hooks/useAuth";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import ItemForm, { ItemFormData } from "@/components/ItemForm";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";

export default function CreatePost() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  const [, setLocation] = useLocation();

  usePageMetadata(
    "List an item",
    "List an item for sale to students on campus."
  );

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

  if (authLoading) {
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
  return (
    <ItemForm
      mode="create"
      onSubmit={handleSubmit}
      isSubmitting={createItemMutation.isPending}
    />
  );
}
