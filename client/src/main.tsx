import { trpc } from "@/lib/trpc";
import { supabase } from "@/lib/supabase";
import { sessions } from "@/lib/sessionStore";
import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";

// One subscription owns the identity transition, including cross-tab logout.
let lastToken: string | undefined;
supabase.auth.onAuthStateChange((event, session) => {
  const invalid = session && !session.user.email?.toLowerCase().endsWith("@vitstudent.ac.in");
  const previous = lastToken;
  lastToken = invalid ? undefined : session?.access_token;
  sessions.change(invalid ? null : session);
  if (event === "SIGNED_OUT" && previous) {
    // Clear only the departing session. This request outlives its query client.
    const departing = trpc.createClient({
      links: [httpBatchLink({
        url: "/api/trpc", transformer: superjson,
        headers: { Authorization: "Bearer " + previous },
      })],
    });
    void departing.auth.clearSession.mutate().catch(() => console.warn("Session cleanup failed"));
  }
  if (invalid) {
    // Do not await Supabase calls inside the auth event callback.
    setTimeout(() => {
      if (!sessions.snapshot()?.id) void supabase.auth.signOut().then(() => window.location.replace("/login"));
    }, 0);
  }
});

function SessionRoot() {
  const scope = useSyncExternalStore(sessions.subscribe, sessions.snapshot);
  const client = useMemo(() => scope && trpc.createClient({
    links: [httpBatchLink({ url: "/api/trpc", transformer: superjson, fetch: scope.fetch })],
  }), [scope]);
  if (!scope || !client) return null;
  return (
    <trpc.Provider key={scope.generation} client={client} queryClient={scope.queryClient}>
      <QueryClientProvider client={scope.queryClient}>
        <App />
      </QueryClientProvider>
    </trpc.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<SessionRoot />);
