import { refreshViews } from "./refresh";
import { QueryClient, MutationCache } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";

type Identity = Pick<Session, "access_token"> & { user: Pick<Session["user"], "id" | "email"> };

// Used only for client-side cache partitioning. The server verifies all claims.
export function browserSessionId(token?: string): string | undefined {
  if (!token) return;
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = JSON.parse(atob(payload)).session_id;
    if (typeof id === "string") return id;
  } catch { /* Invalid tokens are rejected on the server. */ }
}

function createScope(generation: number, session: Identity | null) {
  const controller = new AbortController();
  const queryClient: QueryClient = new QueryClient({
    mutationCache: new MutationCache({
      onSuccess: (_data, _input, _ctx, mutation) =>
        refreshViews(queryClient, mutation.options.mutationKey),
      onError: (_error, _input, _ctx, mutation) => {
        // Conflicts and lost responses can follow a committed change.
        const key = mutation.options.mutationKey;
        if (Array.isArray(key?.[0]) && ["deals", "admin", "items"].includes(key[0][0]))
          return refreshViews(queryClient, key);
      },
    }),
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
  });
  let token = session?.access_token;
  return {
    generation, queryClient, sessionId: browserSessionId(token),
    departingToken: () => token,
    id: session?.user.id, email: session?.user.email?.toLowerCase(),
    rotate(next: string | undefined) { token = next; },
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const signals = [controller.signal];
      if (init?.signal) signals.push(init.signal);
      signals.push(AbortSignal.timeout(String(input).includes("/api/trpc/auth.me") ? 15000 : 90000));
      const signal = AbortSignal.any(signals);
      signal.throwIfAborted();
      const headers = new Headers(init?.headers);
      headers.delete("Authorization");
      if (token) headers.set("Authorization", "Bearer " + token);
      // A signed-out browser may still have a cookie from the previous account.
      const result = await globalThis.fetch(input, {
        ...init, headers, signal, credentials: "omit", cache: "no-store",
      });
      signal.throwIfAborted();
      return result;
    },
    dispose() {
      token = undefined;
      controller.abort();
      void queryClient.cancelQueries();
      queryClient.clear();
    },
  };
}

export function createSessionStore() {
  let current: ReturnType<typeof createScope> | null = null;
  let generation = 0;
  const listeners = new Set<() => void>();
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    change(session: Identity | null, force = false) {
      if (!force && current && current.sessionId === browserSessionId(session?.access_token) &&
          current.id === session?.user.id &&
          current.email === session?.user.email?.toLowerCase()) {
        current.rotate(session?.access_token);
        return;
      }
      const old = current;
      current = createScope(++generation, session);
      old?.dispose();
      listeners.forEach(listener => listener());
    },
  };
}

export const sessions = createSessionStore();
