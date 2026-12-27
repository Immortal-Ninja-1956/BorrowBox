import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("fails closed without the public auth key", async () => {
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  await expect(import("@/lib/supabase")).rejects.toThrow("Supabase configuration");
});

it.each(["", "/project"])("uses project-scoped auth, sessions and recovery at base '%s'", async base => {
  const origin = "https://student-fixture.invalid" + base;
  vi.stubEnv("VITE_SUPABASE_URL", origin);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-public-key");
  const requests: Request[] = [];
  const user = { id: "student", email: "student@vitstudent.ac.in" };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    const path = new URL(request.url).pathname.slice(base.length);
    if (path === "/auth/v1/token") {
      return Response.json({
        user, access_token: "test-access", refresh_token: "test-refresh",
        token_type: "bearer", expires_in: 3600,
      });
    }
    if (path === "/auth/v1/user") return Response.json(user);
    return Response.json({});
  });
  const { supabase: { auth }, storageKey } = await import("@/lib/supabase");
  expect(storageKey).toBe("sb-student-fixture-auth-token");
  const events: string[] = [];
  const { data } = auth.onAuthStateChange(event => { events.push(event); });
  try {
    const oauth = await auth.signInWithOAuth({ provider: "google", options: {
      skipBrowserRedirect: true, redirectTo: "https://borrowbox.invalid/login",
    } });
    const authorize = new URL(oauth.data.url!);
    expect(authorize.pathname).toBe(base + "/auth/v1/authorize");
    expect(authorize.searchParams.get("provider")).toBe("google");
    expect(authorize.searchParams.get("code_challenge_method")?.toLowerCase()).toBe("s256");
    expect(authorize.searchParams.get("code_challenge")).toBeTruthy();
    const login = await auth.signInWithPassword({ email: user.email, password: "synthetic" });
    expect(login.error).toBeNull();
    expect(events).toContain("SIGNED_IN");
    expect((await auth.getSession()).data.session?.user.id).toBe(user.id);
    expect((await auth.getUser()).data.user?.id).toBe(user.id);
    expect(requests[0].headers.get("authorization")).toBe("Bearer test-public-key");
    expect(requests[1].headers.get("authorization")).toBe("Bearer test-access");
    expect((await auth.refreshSession()).error).toBeNull();
    expect(events).toContain("TOKEN_REFRESHED");
    const redirectTo = "https://borrowbox.invalid/reset-password";
    expect((await auth.resetPasswordForEmail(user.email, { redirectTo })).error).toBeNull();
    const recovery = new URL(requests.find(r => r.url.includes("/recover"))!.url);
    expect(recovery.searchParams.get("redirect_to")).toBe(redirectTo);
    expect((await auth.signOut({ scope: "local" })).error).toBeNull();
    expect(events).toContain("SIGNED_OUT");
    expect((await auth.getSession()).data.session).toBeNull();
    for (const request of requests) {
      expect(request.url.startsWith(origin + "/auth/v1/")).toBe(true);
      expect(request.headers.get("apikey")).toBe("test-public-key");
    }
  } finally {
    data.subscription.unsubscribe();
    await auth.stopAutoRefresh();
  }
});
