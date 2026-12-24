import { QueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";

type Identity = Pick<Session, "access_token"> & { user: Pick<Session["user"], "id" | "email"> };

function createScope(generation: number, session: Identity | null) {
  const controller = new AbortController();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
  });
  let token = session?.access_token;
  return {
    generation, queryClient,
    id: session?.user.id, email: session?.user.email?.toLowerCase(),
    rotate(next: string | undefined) { token = next; },
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const signals = [controller.signal];
      if (init?.signal) signals.push(init.signal);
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
    change(session: Identity | null) {
      if (current && current.id === session?.user.id &&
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
