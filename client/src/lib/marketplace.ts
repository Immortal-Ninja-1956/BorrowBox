export const categories = [
  "Books",
  "Electronics",
  "Furniture",
  "Clothing",
  "Sports",
  "Other",
];
export const conditions = ["New", "Like New", "Good", "Fair", "Poor"] as const;
export const sorts = {
  newest: "Newest first",
  oldest: "Oldest first",
  "price-low": "Lowest price",
  "price-high": "Highest price",
};

export const price = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
});

export function parseBudget(min: string, max: string) {
  const valid = (s: string) => !s || /^\d{1,8}(\.\d{1,2})?$/.test(s);
  if (!valid(min) || !valid(max))
    return { error: "Use up to 8 digits and 2 decimal places." };
  if (min && max && Number(min) > Number(max))
    return { error: "Maximum price must be at least the minimum." };
  return {
    minPrice: min ? Number(min) : undefined,
    maxPrice: max ? Number(max) : undefined,
  };
}

export function readFilters(search: string, userId?: number) {
  const params = new URLSearchParams(search);
  const chosen = params.get("condition")?.split(",") ?? [];
  const selected = conditions.filter(value => chosen.includes(value));
  const { minPrice, maxPrice } = parseBudget(
    params.get("min") || "",
    params.get("max") || ""
  );
  return {
    search: params.get("q")?.trim() || undefined,
    category:
      categories.find(
        key => key.toLowerCase() === params.get("category")?.toLowerCase()
      ) || "all",
    sortBy:
      Object.keys(sorts).find(key => key === params.get("sort")) || "newest",
    sellerId: params.get("mine") === "1" ? userId : undefined,
    conditions: selected.length ? selected : undefined,
    minPrice,
    maxPrice,
  };
}

export type Filters = ReturnType<typeof readFilters>;
export type UpdateFilters = (changes: Record<string, string>) => void;
