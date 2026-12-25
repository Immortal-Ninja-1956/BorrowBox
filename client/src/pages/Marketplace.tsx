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
  ArrowUpRight,
  MapPin,
  ChevronDown,
  X,
  Plus,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DesktopFilters, MobileFilters } from "@/components/MarketplaceFilters";
import { ListingImage } from "@/components/ListingImage";
import { price, readFilters, sorts } from "@/lib/marketplace";

const posted = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

export default function Marketplace() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const search = useSearch();
  const filters = readFilters(search, user?.id);
  const {
    search: query = "",
    category,
    sortBy,
    sellerId,
    minPrice,
    maxPrice,
    conditions,
  } = filters;
  const activeFilters: [string, Record<string, string>][] = [];
  if (query) activeFilters.push(["“" + query + "”", { q: "" }]);
  if (category !== "all") activeFilters.push([category, { category: "" }]);
  if (minPrice !== undefined)
    activeFilters.push(["From " + price.format(minPrice), { min: "" }]);
  if (maxPrice !== undefined)
    activeFilters.push(["Up to " + price.format(maxPrice), { max: "" }]);
  for (const condition of conditions || []) {
    activeFilters.push([
      condition,
      { condition: (conditions || []).filter(v => v !== condition).join(",") },
    ]);
  }
  const filtered = activeFilters.length > 0;
  const [draft, setDraft] = useState(query);
  const [suggest, setSuggest] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  usePageMetadata("Marketplace", "Browse items listed by students on campus.");

  // Keep filters in history so returning from a listing restores the same search.
  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(search);
    if (changes.q !== undefined) setDraft(changes.q);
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

  const summary = results.isPending
    ? "Loading listings…"
    : results.isError && !items.length
      ? "Listings unavailable"
      : items.length +
        (items.length === 1 ? " listing" : " listings") +
        (results.hasNextPage ? " shown" : "");
  function reset() {
    update({ category: "", condition: "", min: "", max: "", q: "" });
  }
  return (
    <div className="container pb-16">
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-4 border-b py-5 md:gap-6 md:py-7 lg:grid-cols-[220px_1fr_auto] lg:gap-x-14">
        <div>
          <h1 className="font-sans text-[1.55rem] font-bold tracking-[-0.04em] sm:text-3xl">
            Marketplace
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
            <MapPin className="size-3.5" aria-hidden />
            VIT Chennai
          </p>
        </div>
        <div
          className="relative col-span-full row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1"
          role="search"
        >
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
            placeholder="Search listings"
            className="h-12 rounded-md border-input bg-card pl-12 pr-14 md:text-base"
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
              if (e.nativeEvent.isComposing) return;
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
                const n =
                  draft.trim() === query && query.length >= 2
                    ? Math.min(5, items.length)
                    : 0;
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
              className="absolute top-full z-20 mt-2 max-h-60 w-full overflow-auto rounded-md border bg-card p-1 shadow-md"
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

        <Button
          asChild
          className="rounded-md bg-foreground text-background hover:bg-foreground/85 sm:h-12 sm:has-[>svg]:px-5"
        >
          <Link href="/create-post">
            <Plus aria-hidden className="max-[365px]:hidden" />
            List an item
          </Link>
        </Button>
      </div>
      <div className="grid gap-8 md:grid-cols-[190px_minmax(0,1fr)] md:pt-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-14">
        <div className="hidden pt-3 md:block">
          <DesktopFilters filters={filters} update={update} />
        </div>
        <section aria-label="Marketplace results" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2 border-b py-1 md:pt-0">
            <MobileFilters filters={filters} update={update} />
            <div className="hidden min-h-11 items-center gap-4 md:flex">
              <p role="status" className="font-semibold">
                {summary}
              </p>
            </div>
            <div className="flex items-center gap-4">
              {user && (
                <label className="hidden min-h-11 cursor-pointer items-center gap-2 text-sm font-medium md:flex">
                  <input
                    className="size-4 accent-primary"
                    type="checkbox"
                    checked={!!sellerId}
                    onChange={() => update({ mine: sellerId ? "" : "1" })}
                  />
                  My listings
                </label>
              )}
              <label className="relative flex min-h-11 items-center gap-2 text-sm">
                <span className="hidden text-muted-foreground sm:inline">
                  Sort by
                </span>
                <select
                  aria-label="Sort listings"
                  value={sortBy}
                  onChange={e => update({ sort: e.target.value })}
                  className="h-11 appearance-none bg-transparent pr-6 font-semibold hover:text-primary"
                >
                  {Object.entries(sorts).map(([key, label]) => (
                    <option
                      className="bg-card text-foreground"
                      key={key}
                      value={key}
                    >
                      {label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-0 size-4" />
              </label>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-3 text-[13px] text-muted-foreground md:hidden">
            <p role="status">{summary}</p>
            {user && (
              <label className="flex min-h-9 cursor-pointer items-center gap-2 font-semibold text-foreground">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={!!sellerId}
                  onChange={() => update({ mine: sellerId ? "" : "1" })}
                />
                My listings
              </label>
            )}
          </div>
          {filtered && (
            <div className="flex flex-wrap items-center gap-2 pt-4">
              {activeFilters.map(([label, changes], index) => (
                <button
                  key={index}
                  className="inline-flex min-h-9 max-w-full items-center gap-2 rounded bg-muted px-2.5 text-sm font-medium hover:text-primary"
                  aria-label={"Remove filter: " + label}
                  onClick={() => update(changes)}
                >
                  <span className="truncate">{label}</span>
                  <X className="size-3.5 shrink-0" />
                </button>
              ))}
              {activeFilters.length > 1 && (
                <button
                  className="min-h-10 px-2 text-sm font-semibold underline underline-offset-4"
                  onClick={reset}
                >
                  Clear all
                </button>
              )}
            </div>
          )}

          {results.isPending ? (
            <div aria-hidden className="divide-y">
              {[0, 1, 2].map(i => (
                <div
                  key={i}
                  className="flex gap-5 py-6 motion-safe:animate-pulse"
                >
                  <div className="aspect-[4/3] w-28 rounded bg-muted sm:w-44" />
                  <div className="flex-1 space-y-4 py-2">
                    <div className="h-4 w-2/3 bg-muted" />
                    <div className="h-3 w-1/3 bg-muted" />
                  </div>
                </div>
              ))}
            </div>
          ) : !items.length ? (
            <div className="max-w-lg py-10 sm:py-14">
              <h2 className="font-sans text-xl font-bold">
                {results.isError
                  ? "Listings couldn’t load"
                  : filtered
                    ? "No matching listings"
                    : sellerId
                      ? "You have no active listings"
                      : "Nothing listed on campus yet"}
              </h2>
              <p className="mt-2 mb-4 text-sm leading-relaxed text-muted-foreground">
                {results.isError
                  ? "Check your connection or try again in a moment."
                  : filtered
                    ? "Try a broader search or remove a filter."
                    : "New items will appear here when they’re posted."}
              </p>
              {results.isError ? (
                <Button
                  onClick={() => results.refetch()}
                  disabled={results.isFetching}
                >
                  Try again
                </Button>
              ) : filtered ? (
                <Button variant="outline" onClick={reset}>
                  Clear filters
                </Button>
              ) : sellerId ? (
                <Button variant="outline" onClick={() => update({ mine: "" })}>
                  Browse all listings
                </Button>
              ) : (
                <Link
                  className="font-semibold text-primary underline underline-offset-4"
                  href="/create-post"
                >
                  List the first item
                </Link>
              )}
            </div>
          ) : (
            <>
              <ul className="divide-y border-b">
                {items.map((item, index) => {
                  const date = new Date(item.createdAt);
                  const own = user?.id === item.sellerId;
                  return (
                    <li key={item.id} className="relative">
                      <Link
                        href={"/item/" + item.id}
                        state={returnState}
                        className="group grid grid-cols-[30%_minmax(0,1fr)] items-start gap-4 py-5 sm:grid-cols-[minmax(9rem,21%)_minmax(0,1fr)_auto] sm:gap-6 sm:py-6"
                        onFocus={() =>
                          utils.items.getById.prefetch({ id: item.id })
                        }
                      >
                        <ListingImage item={item} eager={index < 3} priority={index === 0} />
                        <div className="min-w-0 self-stretch flex flex-col">
                          <h2 className="line-clamp-2 break-words font-sans text-base leading-snug font-bold tracking-[-0.02em] group-hover:underline group-hover:underline-offset-4 sm:text-xl">
                            {item.title}
                          </h2>
                          <p className="mt-1 font-bold tabular-nums sm:hidden">
                            {price.format(Number(item.amount))}
                          </p>
                          <p className="mt-1.5 text-xs font-medium text-muted-foreground sm:text-[13px]">
                            {[item.category, item.condition]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {item.description && (
                            <p className="mt-2 hidden text-sm leading-relaxed break-words text-muted-foreground sm:line-clamp-2">
                              {item.description}
                            </p>
                          )}
                          <p className="mt-auto pt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground sm:text-[13px]">
                            {item.sellerName && (
                              <span className="max-w-full truncate font-medium">
                                {own ? "Your listing" : item.sellerName}
                              </span>
                            )}
                            {item.sellerName && <span aria-hidden>·</span>}
                            <time dateTime={date.toISOString()}>
                              {posted.format(date)}
                            </time>
                          </p>
                        </div>
                        <div className="hidden self-stretch flex-col items-end justify-between gap-3 sm:flex">
                          <p className="text-xl font-bold tracking-tight tabular-nums">
                            {price.format(Number(item.amount))}
                          </p>
                          {!own && (
                            <span
                              aria-hidden="true"
                              className="inline-flex items-center gap-1 text-sm font-semibold text-primary group-hover:underline"
                            >
                              View listing <ArrowUpRight className="size-4" />
                            </span>
                          )}
                        </div>
                      </Link>
                      {own && (
                        <Link
                          href={"/edit-post/" + item.id}
                          aria-label={"Edit " + item.title}
                          className="mb-3 -mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline sm:absolute sm:right-0 sm:bottom-3 sm:m-0"
                        >
                          Edit listing
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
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
        </section>
      </div>
    </div>
  );
}
