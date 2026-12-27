import type { ReactNode } from "react";
import { useAuth, useInactivityLogout } from "@/_core/hooks/useAuth";
import { isLeaving, notice, retryAuthorization } from "@/lib/sessionLifecycle";
import { sessions } from "@/lib/sessionStore";

// No private route, verification success or sign-in redirect can mount until
// auth.me succeeds in the new account's own QueryClient.
export function AuthorizationGate({ children }: { children?: ReactNode }) {
  const { isAuthenticated, loading, error, logout } = useAuth();
  useInactivityLogout();
  if (isLeaving()) return <p className="container py-12" role="status">Signing out…</p>;
  if (loading) return <p className="container py-12" role="status">Checking your BorrowBox account…</p>;
  if (sessions.snapshot()?.id && !isAuthenticated) {
    return (
      <main className="mx-auto my-16 max-w-lg rounded-xl border p-6">
        <h1 className="text-xl font-bold">Unable to sign in to BorrowBox</h1>
        <p role="alert" className="my-4">{error?.data?.code ? error.message :
          "BorrowBox could not confirm your access. Check your connection and try again."}</p>
        <div className="flex gap-4">
          <button className="rounded-lg bg-primary p-3 text-primary-foreground" onClick={retryAuthorization}>Try again</button>
          <button className="underline" onClick={logout}>Sign out</button>
        </div>
      </main>
    );
  }
  return <>{notice && <p role="alert" className="container py-4 font-medium">{notice}</p>}{children}</>;
}
