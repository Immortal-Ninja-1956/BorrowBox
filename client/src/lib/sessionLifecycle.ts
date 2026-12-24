import { httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { browserSessionId, sessions } from "./sessionStore";
import { storageKey, supabase } from "./supabase";
import { trpc } from "./trpc";

type Scope = NonNullable<ReturnType<typeof sessions.snapshot>>;
let departing: string | undefined;
export let notice = "";

function storedToken(): string | undefined {
  return JSON.parse(localStorage.getItem(storageKey) || "null")?.access_token;
}

function sameSession(token?: string) {
  if (!departing || !token) return false;
  const sessionId = browserSessionId(departing);
  return sessionId ? browserSessionId(token) === sessionId : departing === token;
}

export function installSessionListener() {
  supabase.auth.onAuthStateChange((event, session) => {
    if (departing && (!session || sameSession(session.access_token))) return;
    if (session) notice = "";
    const old = sessions.snapshot();
    sessions.change(session);
    if (session && sessions.snapshot() === old && event === "TOKEN_REFRESHED") {
      void old?.queryClient.invalidateQueries({ queryKey: [["auth", "me"]] });
    }
  });
  // The SDK skips its sign-out broadcast on provider failure.
  window.addEventListener("storage", event => {
    if (event.key === storageKey && !event.newValue && !departing && !storedToken()) {
      sessions.change(null);
    }
  });
}

export function retryAuthorization() {
  const current = sessions.snapshot();
  const token = current?.departingToken();
  if (token && current?.id) {
    sessions.change({ access_token: token, user: { id: current.id, email: current.email } }, true);
  }
}

export function isLeaving() {
  return !!departing && !sessions.snapshot()?.id;
}

async function revoke(token: string) {
  // This request must survive disposal of the private query client.
  const client = trpc.createClient({ links: [httpBatchLink({
    url: "/api/trpc", transformer: superjson,
    headers: { Authorization: "Bearer " + token },
    fetch: (url, init) => fetch(url, {
      ...init, credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(12000),
    }),
  })] });
  return (await client.auth.clearSession.mutate()).success;
}

export async function endSession(scope: Scope, reason: "logout" | "expired" | "deleted" | "reset" = "logout") {
  const token = scope.departingToken();
  if (!token || sessions.snapshot() !== scope || departing) return;
  departing = token;
  sessions.change(null);
  // Deletion itself denies every session by immutable subject.
  const revoked = reason === "deleted" || await revoke(token).catch(() => false);
  let signedOut = false;
  try {
    if (!sessions.snapshot()?.id && sameSession(storedToken())) {
      signedOut = await supabase.auth.signOut({ scope: "local" })
        .then(result => !result.error).catch(() => false);
    }
    if (!signedOut && sameSession(storedToken())) {
      for (const suffix of ["", "-user", "-code-verifier"]) localStorage.removeItem(storageKey + suffix);
    }
  } catch {
    signedOut = false;
  } finally {
    departing = undefined;
  }
  if (sessions.snapshot()?.id) return;
  const messages = {
    expired: "Your session expired after 10 minutes of inactivity. Sign in again.",
    deleted: "Your BorrowBox account was deleted.",
    reset: "Password updated. Sign in with your new password.",
    logout: "",
  };
  notice = messages[reason];
  if (!revoked || !signedOut) {
    notice += " Sign-out could not be fully confirmed. Clear this site's data and contact support if you are on a shared device.";
  }
  window.history.replaceState(null, "", reason === "logout" && !notice ? "/" : "/login");
  sessions.change(null, true);
}
