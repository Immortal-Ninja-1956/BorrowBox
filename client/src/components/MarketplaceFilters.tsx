import { useState } from "react";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  categories,
  conditions,
  parseBudget,
  type Filters,
  type UpdateFilters,
} from "@/lib/marketplace";

interface Props {
  filters: Filters;
  update: UpdateFilters;
}

function Panel({ filters, update, onApply }: Props & { onApply?: () => void }) {
  const [error, setError] = useState("");
  const mobile = !!onApply;

  return (
    <form
      className="divide-y text-sm"
      onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const min = String(data.get("min")).trim();
        const max = String(data.get("max")).trim();
        const budget = parseBudget(min, max);
        setError(budget.error || "");
        if (budget.error) {
          event.currentTarget
            .querySelector<HTMLInputElement>('[name="min"]')
            ?.focus();
          return;
        }
        update({
          min,
          max,
          category: String(data.get("category") || ""),
          condition: data.getAll("condition").join(","),
        });
        onApply?.();
      }}
    >
      <fieldset className="pb-5">
        <legend className="mb-2 font-bold">Category</legend>
        {["", ...categories].map(name => (
          <label
            key={name}
            className="flex min-h-11 cursor-pointer items-center gap-3 hover:text-primary md:min-h-9 md:border-l-2 md:border-transparent md:pl-4 md:has-checked:border-primary md:has-checked:bg-muted has-checked:font-semibold has-checked:text-primary has-focus-visible:outline-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio"
              name="category"
              value={name}
              {...(mobile
                ? { defaultChecked: filters.category === (name || "all") }
                : {
                    checked: filters.category === (name || "all"),
                    onChange: () => update({ category: name }),
                  })}
              className="size-4 accent-primary md:sr-only"
            />
            {name || "All categories"}
          </label>
        ))}
      </fieldset>
      <div className="py-5">
        <fieldset>
          <legend className="mb-3 font-bold">Price (₹)</legend>
          <div className="flex gap-2">
            {(["min", "max"] as const).map(key => (
              <input
                key={
                  key +
                  String(key === "min" ? filters.minPrice : filters.maxPrice)
                }
                name={key}
                inputMode="decimal"
                aria-label={
                  key === "min"
                    ? "Minimum price in rupees"
                    : "Maximum price in rupees"
                }
                placeholder={key === "min" ? "Min" : "Max"}
                defaultValue={
                  key === "min" ? filters.minPrice : filters.maxPrice
                }
                aria-invalid={!!error}
                onChange={() => setError("")}
                className="h-11 w-0 flex-1 rounded-md border border-input bg-card px-2 text-base tabular-nums placeholder:text-muted-foreground md:text-sm"
              />
            ))}
            {!mobile && (
              <button
                aria-label="Apply price range"
                className="grid size-11 place-items-center rounded-md border border-input hover:bg-muted"
              >
                <ArrowRight className="size-4" />
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-2 text-destructive">
              {error}
            </p>
          )}
        </fieldset>
      </div>
      <details className="py-3" open={mobile || !!filters.conditions?.length}>
        <summary className="cursor-pointer py-2 font-bold">Condition</summary>
        <fieldset>
          <legend className="sr-only">Condition</legend>
          {conditions.map(name => (
            <label
              key={name}
              className="flex min-h-11 cursor-pointer items-center gap-3 hover:text-primary md:min-h-9"
            >
              <input
                type="checkbox"
                name="condition"
                value={name}
                {...(mobile
                  ? { defaultChecked: filters.conditions?.includes(name) }
                  : {
                      checked: !!filters.conditions?.includes(name),
                      onChange: event =>
                        update({
                          condition: new FormData(event.target.form!)
                            .getAll("condition")
                            .join(","),
                        }),
                    })}
                className="size-4 accent-primary"
              />
              {name}
            </label>
          ))}
        </fieldset>
      </details>
      {mobile && (
        <div className="sticky bottom-0 flex justify-between bg-background py-4">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              update({ category: "", min: "", max: "", condition: "" });
              onApply();
            }}
          >
            Reset
          </Button>
          <Button type="submit">Show listings</Button>
        </div>
      )}
    </form>
  );
}

export function DesktopFilters(props: Props) {
  return (
    <aside aria-label="Filter listings">
      <Panel {...props} />
    </aside>
  );
}

export function MobileFilters({ filters, update }: Props) {
  const [open, setOpen] = useState(false);
  const count =
    Number(filters.category !== "all") +
    Number(filters.minPrice !== undefined || filters.maxPrice !== undefined) +
    (filters.conditions?.length ?? 0);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="flex min-h-11 items-center gap-2 text-sm font-semibold md:hidden">
          <SlidersHorizontal className="size-4" />
          Filters{count ? " (" + count + ")" : ""}
        </button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] gap-0 overflow-y-auto px-5 py-0"
      >
        <DialogTitle className="mb-4 border-b py-4">Filters</DialogTitle>
        <Panel
          filters={filters}
          update={update}
          onApply={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
