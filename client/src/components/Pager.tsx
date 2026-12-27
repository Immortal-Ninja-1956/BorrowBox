import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";

export type Paging = { page: number; pages: number; total: number };
export function usePage() {
  const [page, setPage] = useState(1);
  return { page, setPage };
}

export function useClamp(state: ReturnType<typeof usePage>, result?: Paging) {
  const { setPage } = state;
  useEffect(() => {
    if (result) setPage(result.page);
  }, [result?.page, setPage, state.page]);
}

export function Pager({
  label,
  info,
  change,
}: {
  label: string;
  info: Paging;
  change: (page: number) => void;
}) {
  if (info.pages < 2) return null;
  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center justify-center gap-2 mt-6"
    >
      <Button
        variant="outline"
        size="sm"
        disabled={info.page <= 1}
        onClick={() => change(info.page - 1)}
      >
        Previous
      </Button>
      <span role="status" className="text-sm text-muted-foreground">
        Page {info.page} of {info.pages}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={info.page >= info.pages}
        onClick={() => change(info.page + 1)}
      >
        Next
      </Button>
    </nav>
  );
}

export type DealPages = {
  current: Paging;
  past: Paging;
  change: (page: number) => void;
  changePast: (page: number) => void;
};
