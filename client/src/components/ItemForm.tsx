import { isValidCurrencyFormat } from "@shared/currency";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { sessions } from "@/lib/sessionStore";
import {
  ArrowLeft,
  X,
  ImagePlus,
  Loader2,
  BookOpen,
  Laptop,
  Sofa,
  Shirt,
  Trophy,
  Package,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { Link } from "wouter";

const categoryMetadata = [
  { name: "Books", icon: BookOpen, desc: "Textbooks, novels, notes" },
  { name: "Electronics", icon: Laptop, desc: "Gadgets, accessories, chargers" },
  { name: "Furniture", icon: Sofa, desc: "Chairs, study tables, lamps" },
  { name: "Clothing", icon: Shirt, desc: "Lab coats, jerseys, casuals" },
  { name: "Sports", icon: Trophy, desc: "Rackets, balls, gym gear" },
  { name: "Other", icon: Package, desc: "Miscellaneous campus items" },
];

const conditionMetadata = [
  { name: "New", desc: "Unused in original packaging" },
  { name: "Like New", desc: "Excellent condition, barely used" },
  { name: "Good", desc: "Fully functional, minor wear & tear" },
  { name: "Fair", desc: "Visible wear, still works" },
] as const;

const BANNED_KEYWORDS = [
  "maggi",
  "noodle",
  "noodles",
  "kettle",
  "harmful",
  "substance",
  "substances",
  "weapon",
  "drug",
  "drugs",
  "cigarette",
  "alcohol",
  "liquor",
  "vape",
  "gun",
  "knife",
];

function containsBannedKeywords(text: string | undefined): boolean {
  if (!text) return false;
  const lowerText = text.toLowerCase();
  return BANNED_KEYWORDS.some(keyword => {
    const regex = new RegExp(`\\b${keyword}\\b`, "i");
    return regex.test(lowerText);
  });
}

export interface ItemFormData {
  title: string;
  description: string;
  amount: string;
  category: string;
  condition?: "New" | "Like New" | "Good" | "Fair";
  imageUrl?: string;
  mediaId?: string;
}

interface ItemFormProps {
  mode: "create" | "edit";
  initialData?: ItemFormData;
  onSubmit: (data: ItemFormData) => Promise<void> | void;
  isSubmitting?: boolean;
}

export default function ItemForm({
  mode,
  initialData,
  onSubmit,
  isSubmitting = false,
}: ItemFormProps) {
  const scope = sessions.snapshot();
  const [step, setStep] = useState(1);
  const [data, setData] = useState<ItemFormData>(
    initialData ?? {
      title: "",
      description: "",
      amount: "",
      category: "Other",
      condition: "Good",
    }
  );
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const busy = uploading || isSubmitting;

  const [title, setTitle] = useState(data.title);
  useEffect(() => {
    const timer = setTimeout(() => setTitle(data.title), 350);
    return () => clearTimeout(timer);
  }, [data.title]);
  const { data: suggestion } = trpc.items.getPriceSuggestion.useQuery(
    { category: data.category, title },
    { enabled: step === 1 && title === data.title, staleTime: 30000 }
  );

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const image = file ? preview : data.imageUrl;

  function update(changes: Partial<ItemFormData>) {
    setData(prev => ({ ...prev, ...changes }));
    setErrors(prev => {
      const next = { ...prev };
      Object.keys(changes).forEach(key => delete next[key]);
      return next;
    });
  }

  function selectPhoto(selected: File) {
    if (
      !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(
        selected.type
      ) ||
      selected.size > 5 * 1024 * 1024
    ) {
      setErrors(prev => ({
        ...prev,
        photo: "Choose a still JPG, PNG, GIF or WebP photo up to 5 MiB.",
      }));
      return;
    }
    setFile(selected);
    setErrors(prev => ({ ...prev, photo: "" }));
  }

  function changeStep(next: number) {
    setErrors({});
    setStep(next);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const issues: Record<string, string> = {};
    if (step === 1) {
      if (!data.title.trim()) issues.title = "Enter the item name.";
      else if (containsBannedKeywords(data.title))
        issues.title =
          "The title contains a restricted item. Check the campus rules.";
      if (!isValidCurrencyFormat(data.amount))
        issues.amount =
          "Enter ₹0.01 to ₹9,99,99,999.99 with up to two decimal places.";
    }
    if (step === 2) {
      if (!data.description.trim()) issues.description = "Describe your item.";
      else if (containsBannedKeywords(data.description))
        issues.description =
          "The description mentions a restricted item. Check the campus rules.";
    }
    const first = Object.keys(issues)[0];
    if (first) {
      setErrors(issues);
      requestAnimationFrame(() => document.getElementById(first)?.focus());
      return;
    }
    if (step < 3) return changeStep(step + 1);

    let imageUrl = data.imageUrl;
    let mediaId = data.mediaId;
    if (file) {
      setUploading(true);
      setErrors({});
      try {
        if (!scope?.id) throw new Error("Sign in to upload");
        const body = new FormData();
        body.append("image", file);
        const result = await scope.fetch("/api/upload", {
          method: "POST",
          body,
        });
        const uploaded = await result.json();
        if (scope !== sessions.snapshot() || !result.ok || !uploaded.imageUrl || !uploaded.mediaId) throw new Error("Upload failed");
        imageUrl = uploaded.imageUrl;
        mediaId = uploaded.mediaId;
        update({ imageUrl, mediaId });
        setFile(undefined);
      } catch {
        setErrors({
          upload:
            "Couldn’t upload the photo. Choose a still image up to 5 MiB and 20 megapixels.",
        });
        return;
      } finally {
        setUploading(false);
      }
    }
    await onSubmit({
      ...data,
      title: data.title.trim(),
      amount: data.amount.trim(),
      description: data.description.trim(),
      imageUrl,
      mediaId,
    });
  }

  function field(name: "title" | "amount" | "description") {
    return {
      id: name,
      name,
      required: true,
      value: data[name],
      "aria-invalid": !!errors[name],
      "aria-describedby": errors[name] ? name + "-error" : undefined,
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
      ) => update({ [name]: event.target.value }),
    };
  }
  function error(name: string) {
    return (
      errors[name] && (
        <p
          id={name + "-error"}
          role="alert"
          className="mt-2 text-sm text-destructive"
        >
          {errors[name]}
        </p>
      )
    );
  }
  const label = "block mb-2 text-sm font-semibold";
  const option =
    "flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm font-medium hover:bg-muted has-checked:border-primary has-checked:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring";
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <Link
        href="/dashboard"
        className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" /> Back to dashboard
      </Link>
      <h1 className="mb-6 mt-2 text-3xl">
        {mode === "create" ? "List an item" : "Edit listing"}
      </h1>
      <form
        noValidate
        onSubmit={submit}
        className="space-y-6 rounded-xl border bg-card p-4 sm:p-8"
      >
        <div>
          <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-xl">
            <span className="mb-1 block text-sm font-medium text-primary">
              Step {step} of 3
            </span>
            {
              ["Item details", "Description and photo", "Review your listing"][
                step - 1
              ]
            }
          </h2>
          <div className="mt-4 flex gap-2" aria-hidden="true">
            {[1, 2, 3].map(n => (
              <span
                key={n}
                className={`h-1 flex-1 rounded-full ${n <= step ? "bg-primary" : "bg-muted"}`}
              />
            ))}
          </div>
        </div>
        {step === 1 && (
          <>
            <div>
              <label htmlFor="title" className={label}>
                Item name
              </label>
              <Input
                {...field("title")}
                maxLength={255}
                placeholder="Engineering Physics, 3rd edition"
              />
              {error("title")}
            </div>
            <fieldset>
              <legend className={label}>Category</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {categoryMetadata.map(({ name, icon: Icon, desc }) => (
                  <label
                    key={name}
                    className={
                      option +
                      " flex-col justify-center sm:flex-row sm:justify-start"
                    }
                    title={desc}
                  >
                    <input
                      type="radio"
                      name="category"
                      value={name}
                      className="sr-only"
                      checked={data.category === name}
                      onChange={() => update({ category: name })}
                    />
                    <Icon className="size-5 text-primary" aria-hidden="true" />
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className={label}>Condition</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {mode === "edit" && initialData?.condition === undefined && (
                  <label className={option}>
                    <input
                      type="radio"
                      className="size-4 shrink-0 accent-primary"
                      name="condition"
                      checked={data.condition === undefined}
                      onChange={() => update({ condition: undefined })}
                    />
                    Poor (keep current condition)
                  </label>
                )}
                {conditionMetadata.map(({ name, desc }) => (
                  <label key={name} className={option}>
                    <input
                      type="radio"
                      className="size-4 shrink-0 accent-primary"
                      name="condition"
                      value={name}
                      checked={data.condition === name}
                      onChange={() => update({ condition: name })}
                    />
                    <span>
                      {name}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {desc}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="amount" className={label}>
                Price in rupees
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                  ₹
                </span>
                <Input
                  {...field("amount")}
                  inputMode="decimal"
                  className="pl-8"
                  placeholder="250.00"
                />
              </div>
              {error("amount")}
              {suggestion?.suggestedPrice && title === data.title && (
                <button
                  type="button"
                  onClick={() => update({ amount: suggestion.suggestedPrice! })}
                  className="mt-1 min-h-11 text-left text-sm text-primary hover:underline"
                >
                  Use ₹{suggestion.suggestedPrice} based on{" "}
                  {suggestion.sampleCount} past sales
                </button>
              )}
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <div>
              <label htmlFor="description" className={label}>
                Description
              </label>
              <Textarea
                {...field("description")}
                className="min-h-36"
                maxLength={4000}
                placeholder="Include what comes with the item, any signs of wear and where to meet on campus."
              />
              {error("description")}
              <p className="mt-1 text-right text-xs text-muted-foreground">
                {data.description.length} / 4,000
              </p>
            </div>
            <div>
              <p className={label}>Photo (optional)</p>
              <input
                ref={photo}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                hidden
                onChange={event => {
                  const selected = event.target.files?.[0];
                  if (selected) selectPhoto(selected);
                  event.target.value = "";
                }}
              />
              {image ? (
                <div className="rounded-xl border bg-muted p-3">
                  <img
                    className="mx-auto max-h-64 rounded-lg object-contain"
                    alt={data.title}
                    src={image}
                  />
                  <div className="mt-2 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => photo.current?.click()}
                    >
                      Change photo
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setFile(undefined);
                        update({ imageUrl: "", mediaId: undefined });
                        setErrors(prev => ({ ...prev, photo: "" }));
                      }}
                    >
                      <X /> Remove
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => photo.current?.click()}
                  onDragOver={event => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={event => {
                    event.preventDefault();
                    setDragging(false);
                    const selected = event.dataTransfer.files[0];
                    if (selected) selectPhoto(selected);
                  }}
                  className={`flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed px-3 py-8 text-sm hover:bg-muted ${dragging ? "border-primary bg-muted" : "border-input"}`}
                >
                  <ImagePlus className="size-7 text-primary" />
                  <span className="font-semibold">
                    Choose a photo or drop it here
                  </span>
                  <span className="text-muted-foreground">
                    Still JPG, PNG, GIF or WebP up to 5 MiB
                  </span>
                </button>
              )}
              {error("photo")}
            </div>
          </>
        )}
        {step === 3 && (
          <div className="space-y-3 [overflow-wrap:anywhere]">
            {image && (
              <img
                className="max-h-72 w-full rounded-lg bg-muted object-contain"
                alt={data.title}
                src={image}
              />
            )}
            <p className="text-sm text-muted-foreground">
              {data.category} · {data.condition ?? "Poor"}
            </p>
            <h3 className="text-xl">{data.title}</h3>
            <p className="text-xl font-bold text-primary">
              ₹{Number(data.amount).toLocaleString("en-IN")}
            </p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">
              {data.description}
            </p>
            {error("upload")}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-5">
          {step > 1 && (
            <Button
              type="button"
              className="mr-auto"
              variant="outline"
              disabled={busy}
              onClick={() => changeStep(step - 1)}
            >
              <ChevronLeft /> Back
            </Button>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? (
              <>
                <Loader2 className="animate-spin" />
                {uploading ? "Uploading…" : "Saving…"}
              </>
            ) : step < 3 ? (
              <>
                {step === 1 ? "Continue" : "Review"}
                <ChevronRight />
              </>
            ) : mode === "create" ? (
              "Publish listing"
            ) : (
              "Save changes"
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
