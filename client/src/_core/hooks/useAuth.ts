import { trpc } from "@/lib/trpc";
import { useCallback, useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { useLocation } from "wouter";

import { sessions } from "@/lib/sessionStore";

export function useAuth() {
  const [, setLocation] = useLocation();
  const scope = sessions.snapshot();
  const sessionReady = !!scope?.id;
  const meQuery = trpc.auth.me.useQuery(undefined, {
    enabled: sessionReady, retry: 1, retryDelay: 500, refetchOnWindowFocus: false,
  });

  const logout = useCallback(async () => {
    if (scope !== sessions.snapshot()) return;
    const result = supabase.auth.signOut();
    sessions.change(null);
    const { error } = await result;
    if (error && !sessions.snapshot()?.id) {
      await supabase.auth.signOut({ scope: "local" });
    }
  }, [scope]);

  // Strict 10-minute inactivity auto-logout
  useEffect(() => {
    let timeoutId: NodeJS.Timeout;

    const resetTimer = () => {
      clearTimeout(timeoutId);
      if (sessionReady) {
        timeoutId = setTimeout(() => {
          logout();
          toast.error("Session expired due to inactivity. Please log in again.");
          setLocation("/login?expired=true");
        }, 10 * 60 * 1000); // 10 minutes
      }
    };

    if (sessionReady) {
      resetTimer();
      // Listen for user activity
      window.addEventListener("mousemove", resetTimer);
      window.addEventListener("keydown", resetTimer);
      window.addEventListener("click", resetTimer);
      window.addEventListener("scroll", resetTimer);
    }

    return () => {
      clearTimeout(timeoutId);
      window.removeEventListener("mousemove", resetTimer);
      window.removeEventListener("keydown", resetTimer);
      window.removeEventListener("click", resetTimer);
      window.removeEventListener("scroll", resetTimer);
    };
  }, [sessionReady, logout, setLocation]);

  const refresh = useCallback(async () => {
    if (sessionReady && sessions.snapshot() === scope) return meQuery.refetch();
  }, [meQuery.refetch, scope, sessionReady]);

  const user = sessionReady ? meQuery.data ?? null : null;
  return {
    user, loading: sessionReady && meQuery.isLoading, error: meQuery.error ?? null,
    isAuthenticated: !!user, refresh, logout,
  };
}
