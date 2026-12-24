import { chargeUpload, clearExpiredLimits, failedAuthLimit, transportLimit } from "./_core/limiter";
import { randomBytes, randomUUID } from "node:crypto";
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createContext } from "./_core/context";
import { hashToken } from "./_core/auth";
import { appRouter } from "./routers";
import { closeDbConnection, createDeal, createItem, revokeToken, updateUserProfile, updateUserBanStatus } from "./db";
import { reservation } from "./accounts";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser } }) }));
const url = process.env.BORROWBOX_TEST_URL;

describe.skipIf(!url)("PostgreSQL authentication and account lifecycle", () => {
  const database = "borrowbox_accounts_" + randomUUID().replaceAll("-", "");
  let admin: postgres.Sql;
  let sql: postgres.Sql;
  let created = false;
  const students = new Map<string, string>();

  beforeAll(async () => {
    const local = new URL(url!);
    if (local.protocol !== "postgresql:" || local.hostname !== "127.0.0.1" || !local.port ||
        local.pathname !== "/postgres" || local.search || local.hash) throw new Error("Expected disposable loopback cluster");
    admin = postgres(local.href, { max: 1 });
    await admin`CREATE DATABASE ${admin(database)}`;
    created = true;
    local.pathname = "/" + database;
    vi.stubEnv("DATABASE_URL", local.href);
    sql = postgres(local.href, { onnotice: () => {} });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
  }, 30000);

  afterAll(async () => {
    await closeDbConnection();
    await sql?.end();
    vi.unstubAllEnvs();
    try {
      if (created) await admin`DROP DATABASE ${admin(database)}`;
    } finally { await admin?.end(); }
  }, 30000);

  beforeEach(async () => {
    await sql`TRUNCATE operation_limits, users, revoked_sessions, revoked_tokens CASCADE`;
    vi.stubEnv("ACCOUNT_RESERVATION_KEY", randomBytes(32).toString("hex"));
    getUser.mockReset().mockImplementation(async token => {
      const { sub } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
      return { data: { user: { id: sub, email: students.get(sub), email_confirmed_at: "2025-02-01T00:00:00Z",
        user_metadata: { full_name: "Student", role: "admin" } } } };
    });
  });

  function session(email = randomUUID() + "@vitstudent.ac.in", sub: string = randomUUID(), session_id = randomUUID()) {
    students.set(sub, email);
    const payload = Buffer.from(JSON.stringify({ sub, session_id, exp: 4102444800, nonce: randomUUID() })).toString("base64url");
    const token = "test." + payload + ".fixture";
    const login = async () => {
      const context = await createContext({ req: { headers: { authorization: "Bearer " + token } } } as Parameters<typeof createContext>[0]);
      const caller = appRouter.createCaller(context);
      return { caller, user: (await caller.auth.me())! };
    };
    return { sub, session_id, email, token, login };
  }

  it("charges single and mixed batch calls equally across sessions and isolates peers on one IP", async () => {
    const app = express().use(transportLimit, failedAuthLimit);
    app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected loopback port");
      const api = "http://127.0.0.1:" + address.port + "/api/trpc/";
      const a = session();
      const b = session();
      const report = "items.report";
      const post = async (token: string, paths = [report]) => {
        const inputs = paths.map(path => ({ json: path === report
          ? { itemId: -1, reason: "fixture", userId: 9876 } : { dealId: -1 } }));
        const batch = paths.length > 1;
        const response = await fetch(api + paths.join(",") + (batch ? "?batch=1" : ""), {
          method: "POST", headers: {
            "content-type": "application/json", "x-forwarded-for": "203.0.113.9",
            ...(token ? { authorization: "Bearer " + token } : {}),
          },
          body: JSON.stringify(batch ? { ...inputs } : inputs[0]),
        });
        const payload = await response.json();
        return (batch ? payload : [payload]).map((row: any) => row.error.json.data.code);
      };
      expect(await post("")).toEqual(["UNAUTHORIZED"]);
      getUser.mockResolvedValueOnce({ error: { status: 401 } });
      expect(await post(a.token)).toEqual(["UNAUTHORIZED"]);
      expect(await sql`SELECT * FROM operation_limits`).toHaveLength(0);
      expect(await post(a.token)).toEqual(["NOT_FOUND"]);
      const codes = await post(a.token, [report, "deals.raiseDispute", report, report, report, report]);
      expect(codes[1]).toEqual("NOT_FOUND");
      expect(codes.filter((code: string) => code === "TOO_MANY_REQUESTS")).toHaveLength(1);
      expect(await post(session(a.email, a.sub).token)).toEqual(["TOO_MANY_REQUESTS"]);
      expect(await post(b.token)).toEqual(["NOT_FOUND"]);
      const calls = getUser.mock.calls.length;
      expect(new Set(await post(b.token, Array(21).fill(report)))).toEqual(new Set(["BAD_REQUEST"]));
      expect(getUser).toHaveBeenCalledTimes(calls);
      expect(await sql`SELECT hits FROM operation_limits WHERE bucket LIKE 'items.report:%' ORDER BY hits`)
        .toMatchObject([{ hits: 1 }, { hits: 5 }]);
    } finally { server.close(); }
  });

  it("serializes upload quota admission, survives reconnect and resets only after expiry", async () => {
    const { user } = await session().login();
    const attempt = () => chargeUpload(user.id);
    const results = await Promise.allSettled(Array.from({ length: 25 }, attempt));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(8);
    await closeDbConnection();
    await expect(attempt()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    await sql`UPDATE operation_limits SET expires_at=now() WHERE bucket LIKE 'upload:%'`;
    await attempt();
    await sql`UPDATE operation_limits SET expires_at=now() WHERE bucket LIKE 'auth.me:%'`;
    await clearExpiredLimits();
    expect(await sql`SELECT hits FROM operation_limits`).toMatchObject([{ hits: 1 }]);
  });

  it("fails closed before sensitive writes when quota storage fails", async () => {
    const { caller, user } = await session().login();
    await sql`ALTER TABLE operation_limits RENAME TO offline_limits`;
    try {
      await expect(caller.user.updateProfile({ upiName: "blocked" })).rejects.toThrow();
      expect((await sql`SELECT "upiName" FROM users WHERE id=${user.id}`)[0].upiName).toBeNull();
    } finally { await sql`ALTER TABLE offline_limits RENAME TO operation_limits`; }
  });

  it("enforces authorization and revocation through the actual Express batch transport", async () => {
    const app = express();
    app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected loopback port");
      const api = "http://127.0.0.1:" + address.port + "/api/trpc/";
      const a = session();
      const headers = { authorization: "Bearer " + a.token, cookie: "sb-access-token=ignored" };
      const me = () => fetch(api + "auth.me?batch=1", { headers });
      const guest = await fetch(api + "auth.me?batch=1", { headers: { cookie: "sb-access-token=" + a.token } });
      expect((await guest.json())[0].result.data.json).toBeNull();
      expect(getUser).not.toHaveBeenCalled();
      const profile = (await (await me()).json())[0].result.data.json;
      expect(Object.keys(profile).sort()).toEqual(["email", "id", "name", "role"]);
      await updateUserBanStatus(profile.id, 1);
      const denied = await me();
      expect(denied.status).toBe(403);
      expect((await denied.json())[0].error.json.message).toContain("banned");
      const logout = await fetch(api + "auth.clearSession?batch=1", {
        method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ 0: { json: null } }),
      });
      expect(logout.status).toBe(200);
      expect(logout.headers.get("set-cookie")).toBeNull();
      await updateUserBanStatus(profile.id, 0);
      expect((await me()).status).toBe(401);
    } finally {
      server.close();
    }
  });

  it("serializes simultaneous first logins and never accepts metadata privileges", async () => {
    const first = session();
    const results = await Promise.all(Array.from({ length: 8 }, first.login));
    expect(new Set(results.map(r => r.user.id)).size).toBe(1);
    expect(results[0].user).toEqual({ id: expect.any(Number), role: "user", email: first.email, name: "Student" });
    expect(await sql`SELECT * FROM users`).toMatchObject([{ providerId: first.sub, isEmailVerified: 1 }]);
  });

  it("admits only one subject racing for an address and prevents rebinding", async () => {
    const first = session();
    const other = session(first.email.toUpperCase());
    const calls = await Promise.allSettled([first.login(), other.login()]);
    expect(calls.filter(c => c.status === "fulfilled")).toHaveLength(1);
    expect(await sql`SELECT id FROM users`).toHaveLength(1);
    await expect(sql`UPDATE users SET "providerId"=${randomUUID()}`).rejects.toMatchObject({ code: "P0001" });
    await expect(sql`UPDATE users SET "providerId"=null`).rejects.toMatchObject({ code: "P0001" });
  });

  it("requires independent legacy mapping and preserves role, links and bans through verified renames", async () => {
    const owner = session();
    const [legacy] = await sql`INSERT INTO users(name,email,role) VALUES ('Legacy',${owner.email.toUpperCase()},'admin') RETURNING id`;
    await sql`INSERT INTO items ("sellerId",title,amount) VALUES (${legacy.id},'Book',1)`;
    await expect(owner.login()).rejects.toThrow(/review/);
    await expect(session().login()).rejects.toThrow(/review/);
    await sql`UPDATE users SET "providerId"=${owner.sub} WHERE id=${legacy.id}`;
    const { caller } = await owner.login();
    await expect(caller.user.deleteAccount({ confirm: "DELETE" })).rejects.toThrow(/administrator/);
    const next = session("new@vitstudent.ac.in", owner.sub);
    expect((await next.login()).user).toMatchObject({ id: legacy.id, name: "Legacy", email: next.email, role: "admin" });
    expect(await sql`SELECT "sellerId" FROM items`).toMatchObject([{ sellerId: legacy.id }]);
    const another = session();
    await another.login();
    await expect(session(another.email, owner.sub).login()).rejects.toThrow(/review/);
    await updateUserBanStatus(legacy.id, 1);
    await expect(session(owner.email, owner.sub).login()).rejects.toThrow(/banned/);
    expect((await sql`SELECT email FROM users WHERE id=${legacy.id}`)[0].email).toBe(next.email);
  });

  it("revokes all rotations of one session, honors old token bans and keeps other devices active", async () => {
    expect(Object.keys(appRouter._def.procedures)).not.toContain("auth.syncSession");
    const a = session();
    const { caller, user } = await a.login();
    await caller.auth.clearSession();
    await expect(a.login()).rejects.toThrow(/revoked/);
    await expect(session(a.email, a.sub, a.session_id).login()).rejects.toThrow(/revoked/);
    const b = session(a.email, a.sub);
    expect((await b.login()).user.id).toBe(user.id);
    await revokeToken(hashToken(b.token), new Date(Date.now() + 60000));
    await expect(b.login()).rejects.toThrow(/revoked/);
  });

  it("can revoke a verified session even when app access is denied, without creating an account", async () => {
    const a = session();
    const request = (paths: string[], token?: string) => createContext({
      req: { headers: { authorization: token ? "Bearer " + token : undefined } },
      info: { calls: paths.map(path => ({ path })) },
    } as unknown as Parameters<typeof createContext>[0]);
    const path = "auth.clearSession";
    const guest = appRouter.createCaller(await request([path]));
    await expect(guest.auth.clearSession()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const context = await request([path], a.token);
    expect(context.user).toBeNull();
    await appRouter.createCaller(context).auth.clearSession();
    expect(await sql`SELECT id FROM users`).toHaveLength(0);
    await expect(a.login()).rejects.toThrow(/revoked/);
    await expect(request([path, "auth.me"], a.token)).rejects.toThrow(/revoked/);
    const banned = session();
    const { user } = await banned.login();
    await updateUserBanStatus(user.id, 1);
    await expect(banned.login()).rejects.toThrow(/banned/);
    await appRouter.createCaller(await request([path], banned.token)).auth.clearSession();
    await updateUserBanStatus(user.id, 0);
    await expect(banned.login()).rejects.toThrow(/revoked/);
  });

  it("does not report successful revocation or authorization on dependency failure", async () => {
    const a = session();
    vi.stubEnv("ACCOUNT_RESERVATION_KEY", "");
    await expect(a.login()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(await sql`SELECT id FROM users`).toHaveLength(0);
    vi.stubEnv("ACCOUNT_RESERVATION_KEY", randomBytes(32).toString("hex"));
    const { caller } = await a.login();
    await sql`ALTER TABLE revoked_sessions RENAME TO unavailable`;
    try {
      await expect(caller.auth.clearSession()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      await expect(a.login()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    } finally { await sql`ALTER TABLE unavailable RENAME TO revoked_sessions`; }
  });

  it("blocks unsettled deals for either party, pending reviews and missing confirmation", async () => {
    const seller = await session().login();
    const buyer = await session().login();
    const id = seller.user.id;
    const itemId = await createItem({ sellerId: id, title: "Book", amount: "10" });
    await createDeal({ itemId, sellerId: id, buyerId: buyer.user.id, amount: "10" });
    for (const { caller } of [seller, buyer]) {
      await expect(caller.user.deleteAccount({ confirm: "DELETE" })).rejects.toThrow(/outstanding/);
    }
    await sql`UPDATE deals SET status='CANCELLED'`;
    await sql`INSERT INTO item_rejections ("userId",title,reason) VALUES (${id},'Book','Fixture')`;
    await expect(seller.caller.user.deleteAccount({ confirm: "DELETE" })).rejects.toThrow(/pending/);
    await expect(buyer.caller.user.deleteAccount(undefined as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await sql`SELECT * FROM items`)[0].deletedAt).toBeNull();
  });

  it("preserves sales and reviews, retires inventory, scrubs PII and blocks reenrollment across devices", async () => {
    const a = session();
    const { user, caller } = await a.login();
    const buyerSession = session();
    const { user: buyer, caller: buyerCaller } = await buyerSession.login();
    await sql`UPDATE users SET "upiId"='fixture',"upiName"='fixture',whatsapp='fixture',"resetToken"='fixture' WHERE id=${user.id}`;
    const [sold] = await sql`INSERT INTO items ("sellerId",title,amount,status) VALUES
      (${user.id},'Sold',5,'SOLD'),(${user.id},'Unsold',2,'OPEN') RETURNING id`;
    const [deal] = await sql`INSERT INTO deals ("itemId","buyerId","sellerId",amount,status)
      VALUES (${sold.id},${buyer.id},${user.id},5,'PAID') RETURNING id`;
    await sql`INSERT INTO reviews ("dealId","reviewerId","revieweeId",rating,role)
      VALUES (${deal.id},${buyer.id},${user.id},5,'buyer')`;
    await caller.user.deleteAccount({ confirm: "DELETE" });
    await updateUserProfile(user.id, { upiName: "stale" });
    const [deleted] = await sql`SELECT * FROM users WHERE id=${user.id}`;
    expect(deleted).toMatchObject({ ...reservation(a.email), providerId: a.sub, isBanned: 1, name: "Deleted User",
      upiId: null, upiName: null, whatsapp: null, resetToken: null, isEmailVerified: 0 });
    expect(JSON.stringify(deleted)).not.toContain(a.email);
    expect(await sql`SELECT "deletedAt" IS NOT NULL AS retired FROM items ORDER BY id`).toMatchObject([{ retired: false }, { retired: true }]);
    expect(await sql`SELECT * FROM reviews`).toMatchObject([{ revieweeId: user.id, dealId: deal.id }]);
    expect(await sql`SELECT * FROM deals`).toMatchObject([{ status: "PAID", sellerId: user.id }]);
    await expect(updateUserBanStatus(user.id, 0)).rejects.toThrow();
    await expect(a.login()).rejects.toThrow(/deleted/);
    await expect(session(undefined, a.sub).login()).rejects.toThrow(/deleted/);
    const successor = session(a.email);
    await expect(successor.login()).rejects.toThrow(/review/);
    await expect(session(a.email, buyerSession.sub).login()).rejects.toThrow(/review/);
    vi.stubEnv("ACCOUNT_RESERVATION_KEY", randomBytes(32).toString("hex"));
    await expect(successor.login()).rejects.toThrow(/review/);
    await expect(buyerCaller.user.deleteAccount({ confirm: "DELETE" })).rejects.toThrow(/unavailable/);
    await sql`UPDATE users SET "reservedEmail"=NULL WHERE id=${user.id}`;
    expect((await successor.login()).user.id).not.toBe(user.id);
    await expect(a.login()).rejects.toThrow(/deleted/);
  });

  it("serializes new obligations against deletion and rejects a stale listing submission", async () => {
    const seller = await session().login();
    const buyer = await session().login();
    const sellerId = seller.user.id;
    const itemId = await createItem({ sellerId, amount: "1", title: "Book" });
    const result = await Promise.allSettled([
      seller.caller.user.deleteAccount({ confirm: "DELETE" }),
      createDeal({ sellerId, buyerId: buyer.user.id, itemId, amount: "1" }),
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    if (result[1].status === "fulfilled") {
      await sql`UPDATE deals SET status='CANCELLED'`;
      await seller.caller.user.deleteAccount({ confirm: "DELETE" });
    }
    await expect(createItem({ sellerId, amount: "1", title: "Book" })).rejects.toThrow(/available/);
  });
});
