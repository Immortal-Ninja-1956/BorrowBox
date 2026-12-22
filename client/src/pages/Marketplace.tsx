import { useAuth } from "@/_core/hooks/useAuth";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { useInfiniteQuery } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { Link, useLocation, useSearch } from "wouter";
import {
  Search,
  BookOpen,
  Laptop,
  Sofa,
  Shirt,
  Trophy,
  Package,
  LayoutGrid,
  Edit2,
  SearchX,
  PackageOpen,
  ArrowUpDown,
  ChevronDown,
  X,
  AlertCircle,
  Plus,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const categories = {
  all: LayoutGrid,
  Books: BookOpen,
  Electronics: Laptop,
  Furniture: Sofa,
  Clothing: Shirt,
  Sports: Trophy,
  Other: Package,
};
const sorts = {
  newest: "Newest first",
  oldest: "Oldest first",
  "price-low": "Lowest price",
  "price-high": "Highest price",
};
const price = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
});
const grid =
  "grid gap-4 min-[360px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 md:gap-6";

export default function Marketplace() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const query = params.get("q")?.trim() || "";
  const category =
    Object.keys(categories).find(
      key => key.toLowerCase() === params.get("category")?.toLowerCase()
    ) || "all";
  const sortBy =
    Object.keys(sorts).find(key => key === params.get("sort")) || "newest";
  const sellerId = params.get("mine") === "1" ? user?.id : undefined;
  const filtered = !!(query || category !== "all" || sellerId);
  const [draft, setDraft] = useState(query);
  const [suggest, setSuggest] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  usePageMetadata("Marketplace", "Browse items listed by students on campus.");

  // Keep filters in history so returning from a listing restores the same search.
  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    navigate(next.size ? "/marketplace?" + next : "/marketplace", {
      replace: true,
    });
  }

  useEffect(() => {
    setDraft(query);
    setActive(-1);
  }, [query]);
  useEffect(() => {
    if (draft.trim() === query) return;
    const timer = setTimeout(() => update({ q: draft.trim() }), 300);
    return () => clearTimeout(timer);
  }, [draft, search]);

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        input.current?.focus();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  const filters = { search: query || undefined, category, sortBy, sellerId };
  const results = useInfiniteQuery({
    queryKey: getQueryKey(trpc.items.getAll, filters, "infinite"),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      utils.client.items.getAll.query({
        ...filters,
        limit: 12,
        offset: pageParam,
      }),
    getNextPageParam: page => page.nextOffset,
    staleTime: 30_000,
    retry: 1,
  });
  const items = results.data?.pages.flatMap(page => page.items) || [];
  const suggestions =
    suggest && query.length >= 2 && draft.trim() === query
      ? items.slice(0, 5)
      : [];
  const expanded = !!suggestions.length;
  const returnState = { marketplaceSearch: search };
  function openItem(id: number) {
    navigate("/item/" + id, { state: returnState });
  }

  return (
    <div className="container py-6 sm:py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Marketplace
        </h1>
        <Button asChild>
          <Link href="/create-post">
            <Plus />
            List an item
          </Link>
        </Button>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="relative w-full sm:w-auto sm:flex-1" role="search">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-4 top-3.5 size-5 text-muted-foreground"
          />
          <Input
            ref={input}
            value={draft}
            role="combobox"
            aria-label="Search listings"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? "suggestions" : undefined}
            aria-activedescendant={
              suggestions[active] ? "suggestion-" + active : undefined
            }
            placeholder="Search campus listings"
            className="h-12 bg-card pl-12 pr-14 md:text-base"
            onFocus={() => setSuggest(true)}
            onBlur={() => {
              setSuggest(false);
              setActive(-1);
            }}
            onChange={e => {
              setDraft(e.target.value);
              setSuggest(true);
              setActive(-1);
            }}
            onKeyDown={e => {
              if (e.key === "Escape") {
                setSuggest(false);
                setActive(-1);
              }
              if (e.key === "Enter") {
                if (suggestions[active]) openItem(suggestions[active].id);
                else {
                  setSuggest(false);
                  update({ q: draft.trim() });
                }
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setSuggest(true);
                const n = Math.min(5, items.length);
                if (!n) return;
                const index =
                  e.key === "ArrowDown"
                    ? (active + 1) % n
                    : active <= 0
                      ? n - 1
                      : active - 1;
                setActive(index);
                document
                  .getElementById("suggestion-" + index)
                  ?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
          {draft ? (
            <button
              className="absolute right-1 top-0 grid size-12 place-items-center text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
              onClick={() => {
                setDraft("");
                update({ q: "" });
                input.current?.focus();
              }}
            >
              <X className="size-4" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-3 top-3 hidden rounded border px-1.5 py-0.5 text-xs text-muted-foreground md:block">
              {/Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}
            </kbd>
          )}
          {expanded && (
            <ul
              id="suggestions"
              role="listbox"
              aria-label="Matching listings"
              className="absolute top-full z-20 mt-2 max-h-60 w-full overflow-auto rounded-xl border bg-card p-1 shadow-md"
            >
              {suggestions.map((item, i) => (
                <li
                  key={item.id}
                  id={"suggestion-" + i}
                  role="option"
                  aria-selected={active === i}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => openItem(item.id)}
                  className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg px-3 text-sm hover:bg-muted aria-selected:bg-muted"
                >
                  <span className="truncate">{item.title}</span>
                  <strong>{price.format(Number(item.amount))}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="relative flex-1 sm:flex-none">
          <ArrowUpDown className="pointer-events-none absolute left-3 top-4 size-4 text-muted-foreground" />
          <select
            aria-label="Sort listings"
            value={sortBy}
            onChange={e => update({ sort: e.target.value })}
            className="h-12 w-full cursor-pointer appearance-none rounded-lg border border-input bg-card px-10 text-sm font-medium"
          >
            {Object.entries(sorts).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-4 size-4" />
        </div>
        {user && (
          <button
            aria-pressed={!!sellerId}
            onClick={() => update({ mine: sellerId ? "" : "1" })}
            className="rounded-lg border bg-card px-3 text-sm font-semibold hover:border-primary aria-pressed:border-primary aria-pressed:bg-muted aria-pressed:text-primary"
          >
            My listings
          </button>
        )}
      </div>
      <div
        role="group"
        aria-label="Categories"
        className="mt-4 flex gap-2 overflow-x-auto p-1 -mx-1 pb-3 sm:flex-wrap"
      >
        {Object.entries(categories).map(([name, Icon]) => (
          <button
            key={name}
            aria-pressed={category === name}
            onClick={() => update({ category: name === "all" ? "" : name })}
            className="flex min-h-11 shrink-0 items-center gap-2 rounded-full border bg-card px-4 text-sm font-medium transition-colors hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            <Icon className="size-4" />
            {name === "all" ? "All items" : name}
          </button>
        ))}
      </div>
      <div className="mb-5 mt-2 flex min-h-11 items-center justify-between border-t pt-4">
        <p role="status" className="text-sm font-medium text-muted-foreground">
          {results.isPending
            ? "Loading listings…"
            : results.isError && !items.length
              ? "Listings unavailable"
              : items.length +
                " " +
                (items.length === 1 ? "listing" : "listings") +
                (results.hasNextPage ? " shown" : "")}
        </p>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setDraft("");
              navigate("/marketplace", { replace: true });
            }}
          >
            <X />
            Clear filters
          </Button>
        )}
      </div>
      {results.isPending ? (
        <div className={grid} aria-hidden>
          {Array.from({ length: 8 }, (_, i) => (
            <div
              key={i}
              className="overflow-hidden rounded-xl border bg-card motion-safe:animate-pulse"
            >
              <div className="aspect-[4/3] bg-muted" />
              <div className="m-4 h-5 rounded bg-muted" />
              <div className="m-4 h-4 w-1/2 rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : !items.length ? (
        <div className="flex flex-col items-center gap-4 rounded-xl border bg-card px-5 py-16 text-center">
          {results.isError ? (
            <AlertCircle className="size-10 text-destructive" />
          ) : filtered ? (
            <SearchX className="size-10 text-primary" />
          ) : (
            <PackageOpen className="size-10 text-primary" />
          )}
          <h2 className="text-xl font-semibold">
            {results.isError
              ? "We couldn’t load listings"
              : filtered
                ? "No matching listings"
                : "No listings yet"}
          </h2>
          <p className="max-w-md text-muted-foreground">
            {results.isError
              ? "Check your connection and try again."
              : filtered
                ? "Try a different search or clear your filters to see all items."
                : "Have something you no longer need? List it for other students on campus."}
          </p>
          {results.isError ? (
            <Button
              onClick={() => results.refetch()}
              disabled={results.isFetching}
            >
              Try again
            </Button>
          ) : (
            !filtered && (
              <Button asChild>
                <Link href="/create-post">List an item</Link>
              </Button>
            )
          )}
        </div>
      ) : (
        <>
          <div className={grid}>
            {items.map(item => {
              const Icon =
                categories[item.category as keyof typeof categories] || Package;
              return (
                <article
                  key={item.id}
                  className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:border-primary focus-within:ring-2 focus-within:ring-primary"
                >
                  <Link
                    href={"/item/" + item.id}
                    state={returnState}
                    className="group flex flex-1 flex-col"
                    onFocus={() =>
                      utils.items.getById.prefetch({ id: item.id })
                    }
                  >
                    <div className="relative grid aspect-[4/3] place-items-center overflow-hidden bg-muted">
                      <Icon
                        className="size-10 text-muted-foreground"
                        aria-hidden
                      />
                      {item.imageUrl && (
                        <img
                          src={item.imageUrl}
                          alt=""
                          loading="lazy"
                          onError={e => (e.currentTarget.hidden = true)}
                          className="absolute inset-0 size-full bg-muted object-cover"
                        />
                      )}
                    </div>
                    <div className="flex flex-1 flex-col p-3 sm:p-4">
                      <span className="text-xs text-muted-foreground">
                        {[item.category, item.condition]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <h2 className="mb-3 mt-1 line-clamp-2 break-words text-base sm:text-lg font-semibold group-hover:text-primary">
                        {item.title}
                      </h2>
                      <p className="mt-auto text-lg font-bold tabular-nums">
                        {price.format(Number(item.amount))}
                      </p>
                    </div>
                  </Link>
                  {user?.id === item.sellerId && (
                    <Button
                      asChild
                      variant="outline"
                      size="icon"
                      className="absolute right-2 top-2 bg-card"
                    >
                      <Link
                        href={"/edit-post/" + item.id}
                        aria-label={"Edit " + item.title}
                      >
                        <Edit2 />
                      </Link>
                    </Button>
                  )}
                </article>
              );
            })}
          </div>
          <div className="mt-8 space-y-3 text-center">
            {results.isError && (
              <p role="alert">Couldn’t load listings. Please try again.</p>
            )}
            {(results.hasNextPage || results.isError) && (
              <Button
                variant="outline"
                disabled={results.isFetching}
                onClick={() =>
                  results.isError && !results.isFetchNextPageError
                    ? results.refetch()
                    : results.fetchNextPage()
                }
              >
                {results.isFetching
                  ? "Loading…"
                  : results.isError
                    ? "Try again"
                    : "Load more"}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
