import { trpc } from "@/lib/trpc";
import { useCallback, useEffect } from "react";
import { endSession } from "@/lib/sessionLifecycle";
import { sessions } from "@/lib/sessionStore";

export function useAuth() {
  const scope = sessions.snapshot();
  const sessionReady = !!scope?.id;
  const meQuery = trpc.auth.me.useQuery(undefined, {
    enabled: sessionReady, retry: false, refetchOnWindowFocus: "always",
  });
  const logout = useCallback(() => scope && endSession(scope), [scope]);
  const user = sessionReady && !meQuery.error ? meQuery.data ?? null : null;
  return {
    user, loading: sessionReady && meQuery.isLoading, error: meQuery.error,
    isAuthenticated: !!user, logout,
  };
}

export function useInactivityLogout() {
  const scope = sessions.snapshot();
  useEffect(() => {
    if (!scope?.id) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void endSession(scope, "expired"), 10 * 60 * 1000);
    };
    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    reset();
    events.forEach(event => window.addEventListener(event, reset));
    return () => {
      clearTimeout(timer);
      events.forEach(event => window.removeEventListener(event, reset));
    };
  }, [scope]);
}
