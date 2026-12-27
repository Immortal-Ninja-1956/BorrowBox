import { trpc } from "@/lib/trpc";
import { AuthorizationGate } from "@/components/AuthorizationGate";
import { installSessionListener } from "@/lib/sessionLifecycle";
import { sessions } from "@/lib/sessionStore";
import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";

installSessionListener();

function SessionRoot() {
  const scope = useSyncExternalStore(sessions.subscribe, sessions.snapshot);
  const client = useMemo(() => scope && trpc.createClient({
    links: [httpBatchLink({ maxItems: 20, url: "/api/trpc", transformer: superjson, fetch: scope.fetch })],
  }), [scope]);
  if (!scope || !client) return null;
  return (
    <trpc.Provider key={scope.generation} client={client} queryClient={scope.queryClient}>
      <QueryClientProvider client={scope.queryClient}>
        <AuthorizationGate><App /></AuthorizationGate>
      </QueryClientProvider>
    </trpc.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<SessionRoot />);
