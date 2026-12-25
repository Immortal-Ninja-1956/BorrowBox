import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sessions } from "../client/src/lib/sessionStore";
import { endSession, installSessionListener, notice, retryAuthorization } from "../client/src/lib/sessionLifecycle";

const { revoke, signOut, listener } = vi.hoisted(() => ({
  revoke: vi.fn(), signOut: vi.fn(), listener: vi.fn(),
}));
vi.mock("../client/src/lib/supabase", () => ({
  storageKey: "fixture", supabase: { auth: { signOut, onAuthStateChange: listener } },
}));
vi.mock("../client/src/lib/trpc", () => ({
  trpc: { createClient: () => ({ auth: { clearSession: { mutate: revoke } } }) },
}));

const account = { id: randomUUID(), email: "student@vitstudent.ac.in" };
function session(session_id: string = randomUUID()) {
  const payload = Buffer.from(JSON.stringify({ session_id })).toString("base64url");
  return { user: account, access_token: "fixture." + payload + "." + randomUUID() };
}
const saved = new Map<string, string>();
function emit(identity: ReturnType<typeof session>) {
  saved.set("fixture", JSON.stringify(identity));
  listener.mock.calls[0][0]("SIGNED_IN", identity);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", { getItem: saved.get.bind(saved), removeItem: saved.delete.bind(saved) });
  vi.stubGlobal("window", { history: { replaceState: vi.fn() }, addEventListener: vi.fn() });
  installSessionListener();
  revoke.mockResolvedValue({ success: true });
  signOut.mockResolvedValue({ error: null });
});

afterEach(() => {
  sessions.change(null);
  saved.clear();
  vi.unstubAllGlobals();
});

it("keeps rotations scoped and replaces caches on a separate login to the same account", () => {
  const id = randomUUID();
  emit(session(id));
  const original = sessions.snapshot()!;
  original.queryClient.setQueryData(["private"], "profile");
  original.reviewReminders.add(42);
  emit(session(id));
  expect(sessions.snapshot()).toBe(original);
  expect(original.reviewReminders.has(42)).toBe(true);
  emit(session());
  expect(sessions.snapshot()).not.toBe(original);
  expect(original.reviewReminders.size).toBe(0);
  expect(sessions.snapshot()?.reviewReminders.size).toBe(0);
  expect(original.queryClient.getQueryData(["private"])).toBeUndefined();
  const beforeRetry = sessions.snapshot()!;
  retryAuthorization();
  expect(sessions.snapshot()).not.toBe(beforeRetry);
  expect(beforeRetry.departingToken()).toBeUndefined();
});

it("clears the UI immediately without logging out a new session while revocation is pending", async () => {
  emit(session());
  let finish!: () => void;
  revoke.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ success: true }); }));
  const logout = endSession(sessions.snapshot()!);
  expect(sessions.snapshot()?.id).toBeUndefined();
  const replacement = session();
  emit(replacement);
  finish();
  await logout;
  expect(sessions.snapshot()?.departingToken()).toBe(replacement.access_token);
  expect(signOut).not.toHaveBeenCalled();
  expect(window.history.replaceState).not.toHaveBeenCalled();
});

it.each(["error", "throw"])("removes persisted credentials on provider logout %s and reports incomplete cleanup", async mode => {
  emit(session());
  if (mode === "error") signOut.mockResolvedValueOnce({ error: new Error("private") });
  else signOut.mockRejectedValueOnce(new Error("private"));
  await endSession(sessions.snapshot()!);
  expect(saved.has("fixture")).toBe(false);
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(notice).toMatch(/could not be fully confirmed/);
  expect(notice).not.toContain("private");
});

it("reports failed app revocation even if the provider succeeds on idle expiry", async () => {
  emit(session());
  revoke.mockRejectedValueOnce(new Error("private"));
  await endSession(sessions.snapshot()!, "expired");
  expect(signOut).toHaveBeenCalledOnce();
  expect(notice).toMatch(/expired.*could not be fully confirmed/);
  expect(window.history.replaceState).toHaveBeenCalledWith(null, "", "/login");
});

it("uses the committed account tombstone instead of attempting login after deletion", async () => {
  emit(session());
  await endSession(sessions.snapshot()!, "deleted");
  expect(revoke).not.toHaveBeenCalled();
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(notice).toContain("deleted");
});
