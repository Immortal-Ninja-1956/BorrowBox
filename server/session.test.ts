import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionStore } from "../client/src/lib/sessionStore";
import { randomUUID } from "node:crypto";

const a = { user: { id: "first", email: "first@example.invalid" }, access_token: randomUUID() };
const b = { user: { id: "second", email: "second@example.invalid" }, access_token: randomUUID() };
const key = [["user", "getProfile"]];
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["items.create", "admin.queues.rejections"],
  ["items.update", "admin.getRejections"],
  ["reviews.create", "reviews.getByUser"],
  ["user.updateProfile", "user.getProfile"],
  ["deals.confirmWithPin", "admin.queues.reports"],
])("reconciles %s after a rejected response", async (path, view) => {
  const store = createSessionStore();
  store.change(a);
  const client = store.snapshot()!.queryClient;
  const query = [view.split("."), { input: { page: 2 } }];
  client.setQueryData(query, "old");
  const mutation = client.getMutationCache().build(client, {
    mutationKey: [path.split(".")],
    mutationFn: async () => { throw new Error("response lost"); },
  });
  await expect(mutation.execute(undefined)).rejects.toThrow("response lost");
  expect(client.getQueryState(query)?.isInvalidated).toBe(true);
});

describe("browser account boundary", () => {
  it("discards fresh queries and mutations on direct switch, logout and re-entry", () => {
    const store = createSessionStore();
    expect(store.snapshot()).toBeNull();
    for (const user of [a, b, null, a]) {
      const old = store.snapshot();
      store.change(user);
      const next = store.snapshot()!;
      expect(next.generation).not.toBe(old?.generation);
      expect(old?.queryClient.getQueryCache().getAll() ?? []).toHaveLength(0);
      expect(old?.queryClient.getMutationCache().getAll() ?? []).toHaveLength(0);
      expect(next.queryClient.getQueryData(key)).toBeUndefined();
      next.queryClient.setQueryData(key, user?.user.id);
      next.queryClient.getMutationCache().build(next.queryClient, {});
    }
  });

  it("cancels pending work even if a transport ignores abort and completes late", async () => {
    const store = createSessionStore();
    store.change(a);
    const first = store.snapshot()!;
    let finish!: (r: Response) => void;
    const network = vi.fn((_url, _options) => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", network);
    const pending = first.queryClient.fetchQuery({ queryKey: key, queryFn: () => first.fetch("/api/trpc") });
    const rejected = expect(pending).rejects.toBeDefined();
    store.change(b);
    expect(network.mock.calls[0][1].signal.aborted).toBe(true);
    finish(new Response("first"));
    await rejected;
    await expect(first.fetch("/api/upload")).rejects.toThrow();
    expect(network).toHaveBeenCalledTimes(1);
    expect(store.snapshot()!.queryClient.getQueryData(key)).toBeUndefined();
    expect(first.queryClient.getQueryData(key)).toBeUndefined();
  });

  it("uses rotated credentials only for the same identity and never falls back to cookies", async () => {
    const store = createSessionStore();
    const network = vi.fn(async (_url, _options) => new Response());
    vi.stubGlobal("fetch", network);
    store.change(a);
    const first = store.snapshot()!;
    const token = randomUUID();
    store.change({ ...a, access_token: token });
    expect(store.snapshot()).toBe(first);
    await first.fetch("/api/trpc");
    expect(network.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer " + token);
    store.change({ ...a, user: { ...a.user, email: b.user.email } });
    expect(store.snapshot()).not.toBe(first);
    store.change(null);
    await store.snapshot()!.fetch("/api/trpc");
    expect(network.mock.calls[1][1].headers.has("Authorization")).toBe(false);
    expect(network.mock.calls[1][1]).toMatchObject({ credentials: "omit", cache: "no-store" });
  });
});

it.each([
  ["items.delete", ["items.getById", "dashboard.listings", "user.getPublicProfileById"]],
  ["deals.confirmWithPin", ["items.getAll", "deals.getByItem", "deals.getById", "dashboard.history", "user.getPublicProfileById"]],
  ["reviews.create", ["reviews.getByUser", "dashboard.history", "user.getProfileById"]],
  ["admin.resolveFrozenDeal", ["admin.queues.audit", "admin.queues.frozen", "dashboard.history"]],
])("invalidates cached pages after %s without touching auth or chat", async (path, targets) => {
  const store = createSessionStore();
  store.change(a);
  const client = store.snapshot()!.queryClient;
  const keys = [...targets, "auth.me", "messages.getByDealId"].map(name =>
    [name.split("."), {input:{page:3}, type:"query"}]);
  for (const key of keys) client.setQueryData(key, "cached");
  await client.getMutationCache().build(client, {
    mutationKey: [path.split(".")], mutationFn: async () => true,
  }).execute(undefined);
  keys.forEach((key, i) => expect(client.getQueryState(key)?.isInvalidated).toBe(i < targets.length));
});
