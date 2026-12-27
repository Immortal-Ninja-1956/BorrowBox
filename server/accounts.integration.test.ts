import { checkStoredSecrets } from "./pinMaintenance";
import { generatePin, pinCodec } from "./pin";
import { createChallenges } from "./whatsapp";
import { chargeUpload, clearExpiredLimits, failedAuthLimit, transportLimit } from "./_core/limiter";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createContext } from "./_core/context";
import { hashToken } from "./_core/auth";
import { appRouter } from "./routers";
import { isTokenRevoked, closeDbConnection, createDeal, createItem, revokeToken, updateUserProfile, updateUserBanStatus as ban } from "./db";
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
        identities: [{ provider: "google", user_id: sub, identity_data: { email: students.get(sub), email_verified: true } }],
        user_metadata: { full_name: "Student", role: "admin", provider: "google" } } } };
    });
  });

  async function updateUserBanStatus(userId: number, flag: 0 | 1) {
    const [admin] = await sql`INSERT INTO users(name,email,role,"providerId") VALUES ('Moderator',${randomUUID()},'admin',${randomUUID()}) RETURNING id`;
    await ban(userId, flag, admin.id);
  }

  function session(email = randomUUID() + "@vitstudent.ac.in", sub: string = randomUUID(), session_id = randomUUID(), method = "oauth") {
    students.set(sub, email);
    const payload = Buffer.from(JSON.stringify({ sub, session_id, amr: [{method}], exp: 4102444800, nonce: randomUUID() })).toString("base64url");
    const token = "test." + payload + ".fixture";
    const login = async () => {
      const context = await createContext({ req: { headers: { authorization: "Bearer " + token } } } as Parameters<typeof createContext>[0]);
      const caller = appRouter.createCaller(context);
      return { caller, user: (await caller.auth.me())! };
    };
    return { sub, session_id, email, token, login };
  }

  describe("campus listing policy and WhatsApp challenges", () => {
    const number = "+919876543210";
    const replacement = "+919876543211";
    const key = randomBytes(32);
    const provider = () => {
      const send = vi.fn(async (_phone: string, _code: string, _signal: AbortSignal) => ({ accepted: true }));
      return { send, service: createChallenges({ key, send }) };
    };
    async function student() {
      const { user, caller } = await session().login();
      const id = user.id;
      const set = (whatsapp: string) => caller.user.updateProfile({ whatsapp });
      await set("+91 98765 43210");
      const row = async () => (await sql`SELECT * FROM users WHERE id=${id}`)[0];
      const advance = () => sql`UPDATE users SET "whatsappRetryAt"=now() WHERE id=${id}`;
      return { id, caller, set, row, advance };
    }
    const wrong = (code: string) => code === "000000" ? "000001" : "000000";

    it("allows a second listing without a phone and enforces the hourly campus account limit", async () => {
      const { caller } = await session().login();
      const create = () => caller.items.create({ title: "Physics textbook", amount: "150" });
      for (let i = 0; i < 5; i++) expect(await create()).toMatchObject({ success: true });
      await expect(create()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      expect(await sql`SELECT id FROM items`).toHaveLength(5);
    });

    it("denies guests, never simulates delivery or returns contact, and charges disabled requests", async () => {
      const guest = appRouter.createCaller({ user: null } as Parameters<typeof appRouter.createCaller>[0]);
      const code = "529183";
      await expect(guest.user.sendWhatsAppOtp()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(guest.user.verifyWhatsAppOtp({ otp: code })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      const { caller, row } = await student();
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const send = () => caller.user.sendWhatsAppOtp();
        for (let i = 0; i < 3; i++) await expect(send()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        await expect(send()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
        const verify = () => caller.user.verifyWhatsAppOtp({ otp: code });
        for (let i = 0; i < 10; i++) await expect(verify()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        await expect(verify()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
        expect(await row()).toMatchObject({ whatsappOtp: null, whatsappVerified: 0, whatsappChallenge: null });
        const exposed = JSON.stringify([await caller.user.getProfile(), log.mock.calls, error.mock.calls]);
        expect(exposed).not.toContain(number);
        expect(exposed).not.toContain(code);
      } finally { log.mockRestore(); error.mockRestore(); }
    });

    it("accepts one concurrent verification, persists only a keyed digest and denies replay", async () => {
      const { id, row, set } = await student();
      const { send, service } = provider();
      const result = await service.send(id);
      expect(result).toEqual({ accepted: true });
      const [destination, code] = send.mock.calls[0];
      expect(destination).toBe(number);
      expect(code).toMatch(/^\d{6}$/);
      const stored = await row();
      expect(stored.whatsappOtp).toMatch(/^[0-9a-f]{64}$/);
      expect(stored.whatsappOtp).not.toBe(createHash("sha256").update(code).digest("hex"));
      const parallel = await Promise.allSettled(Array.from({ length: 8 }, () => service.verify(id, code)));
      expect(parallel.filter(r => r.status === "fulfilled")).toHaveLength(1);
      await expect(service.verify(id, code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await row()).toMatchObject({ whatsappVerified: 1, whatsappOtp: null, whatsappChallenge: null, whatsappOtpExpiresAt: null });
      await set("+91 98765 43210");
      expect((await row()).whatsappVerified).toBe(1);
      await set("");
      expect(await row()).toMatchObject({ whatsappVerified: 0, whatsapp: null });
    });

    it("checks expiry against the database clock and rejects a transplanted challenge", async () => {
      const a = await student();
      const b = await student();
      const { send, service } = provider();
      await service.send(a.id);
      const code = send.mock.calls[0][1];
      const row = await a.row();
      await sql`UPDATE users SET "whatsappChallenge"=${row.whatsappChallenge}, "whatsappOtp"=${row.whatsappOtp},
        "whatsappOtpExpiresAt"=(now() AT TIME ZONE 'UTC') + interval '1 minute' WHERE id=${b.id}`;
      await expect(service.verify(b.id, code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await sql`UPDATE users SET "whatsappOtpExpiresAt"=now() AT TIME ZONE 'UTC' WHERE id=${a.id}`;
      await expect(service.verify(a.id, code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await a.row()).toMatchObject({ whatsappVerified: 0, whatsappOtp: null });
    });

    it("persists failures through reconnect, counts concurrent guesses and locks resend across changes", async () => {
      const a = await student();
      const { send, service } = provider();
      await service.send(a.id);
      const code = send.mock.calls[0][1];
      const guess = () => service.verify(a.id, wrong(code));
      await expect(guess()).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await closeDbConnection();
      expect((await a.row()).whatsappFailures).toBe(1);
      const results = await Promise.allSettled(Array.from({ length: 6 }, guess));
      expect(results.filter(r => r.status === "rejected" && r.reason.code === "TOO_MANY_REQUESTS")).toHaveLength(3);
      expect(await a.row()).toMatchObject({ whatsappFailures: 5, whatsappOtp: null });
      await expect(service.verify(a.id, code)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      await a.set(replacement);
      await expect(service.send(a.id)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      await a.advance();
      await service.send(a.id);
      await service.verify(a.id, send.mock.calls[1][1]);
      expect((await a.row()).whatsappVerified).toBe(1);
    });

    it("invalidates pending and delivered codes even after a number changes back", async () => {
      const a = await student();
      const { service, send } = provider();
      send.mockImplementationOnce(async (_, code) => {
        await expect(service.verify(a.id, code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await a.set(replacement);
        await a.set(number);
        return { accepted: true };
      });
      await expect(service.send(a.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect((await a.row()).whatsappChallenge).toBeNull();
      await a.advance();
      await service.send(a.id);
      await a.set(replacement);
      await expect(service.verify(a.id, send.mock.calls[1][1])).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await a.row()).toMatchObject({ whatsappVerified: 0, whatsappOtp: null, whatsapp: replacement });
    });

    it("allows one concurrent send and invalidates the prior code on resend", async () => {
      const a = await student();
      const { service, send } = provider();
      const results = await Promise.allSettled([service.send(a.id), service.send(a.id)]);
      expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(send).toHaveBeenCalledTimes(1);
      const previous = (await a.row()).whatsappChallenge;
      await a.advance();
      await service.send(a.id);
      expect((await a.row()).whatsappChallenge).not.toBe(previous);
      const [oldCode, newCode] = send.mock.calls.map(call => call[1]);
      if (oldCode !== newCode) await expect(service.verify(a.id, oldCode)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await service.verify(a.id, newCode);
    });

    it("does not activate refused or uncertain sends and bounds one destination across accounts", async () => {
      const a = await student();
      const { service, send } = provider();
      send.mockResolvedValueOnce({ accepted: false }).mockImplementationOnce(async (phone, code) => {
        throw new Error(phone + code);
      });
      for (let i = 0; i < 2; i++) {
        await expect(service.send(a.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringMatching(/^WhatsApp verification is unavailable/) });
        expect(await a.row()).toMatchObject({ whatsappChallenge: null, whatsappOtp: null });
        await expect(service.verify(a.id, send.mock.calls[i][1])).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(service.send(a.id)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
        await a.advance();
      }
      await service.send(a.id);
      const b = await student();
      await expect(service.send(b.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(send).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(await sql`SELECT bucket FROM operation_limits`)).not.toContain(number);
    });

    it("leaves no usable challenge after a provider timeout, even on late acceptance", async () => {
      const a = await student();
      const { service, send } = provider();
      const controller = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
      let accept!: (value: { accepted: boolean }) => void;
      try {
        send.mockImplementationOnce(() => new Promise(resolve => {
          accept = resolve;
          queueMicrotask(() => controller.abort());
        }));
        await expect(service.send(a.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        expect(timeout).toHaveBeenCalledWith(8000);
        accept({ accepted: true });
        await expect(service.verify(a.id, send.mock.calls[0][1])).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(await a.row()).toMatchObject({ whatsappChallenge: null, whatsappOtp: null });
      } finally { timeout.mockRestore(); }
    });

    it("rejects a late delivery after account deletion or ban", async () => {
      const a = await student();
      const b = await student();
      const { service, send } = provider();
      send.mockImplementationOnce(async () => {
        await a.caller.user.deleteAccount({ confirm: "DELETE" });
        return { accepted: true };
      }).mockImplementationOnce(async () => {
        await updateUserBanStatus(b.id, 1);
        return { accepted: true };
      });
      for (const account of [a, b]) {
        await expect(service.send(account.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
        expect(await account.row()).toMatchObject({ whatsappChallenge: null, whatsappVerified: 0 });
      }
    });
  });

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
          ? { itemId: 2147483647, reason: "fixture", userId: 9876 } : { dealId: 2147483647 } }));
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

  it("persists token revocations only for the revoked token", async () => {
    const hash = hashToken(randomUUID());
    expect(await isTokenRevoked(hash)).toBe(false);
    await revokeToken(hash, new Date(Date.now() + 60000));
    await closeDbConnection();
    expect(await isTokenRevoked(hash)).toBe(true);
    expect(await isTokenRevoked(hashToken(randomUUID()))).toBe(false);
  });

  it("keeps email-only sign-in after a reviewed UUID mapping", async () => {
    const existing = session(undefined, randomUUID(), randomUUID(), "password");
    await sql`INSERT INTO users ("providerId", email, name, "isEmailVerified") VALUES (${existing.sub},${existing.email}, 'Student',1)`;
    getUser.mockResolvedValueOnce({ data: { user: {
      id: existing.sub, email: existing.email, email_confirmed_at: "2025-02-01T00:00:00Z",
      identities: [{ provider: "email", user_id: existing.sub }],
    } } });
    const { user } = await existing.login();
    expect((await session(existing.email, existing.sub).login()).user.id).toBe(user.id);
    expect(await sql`SELECT id FROM users`).toHaveLength(1);
  });

  it("denies direct password provisioning and accepts linked Google/password sessions only for the same UUID", async () => {
    const google = session();
    const password = session(google.email, google.sub, randomUUID(), "password");
    await expect(password.login()).rejects.toThrow(/Google/);
    expect(await sql`SELECT id FROM users`).toHaveLength(0);
    const {user} = await google.login();
    expect((await password.login()).user.id).toBe(user.id);
    await expect(session(google.email, randomUUID(), randomUUID(), "password").login()).rejects.toThrow(/review/);
    expect(await sql`SELECT id FROM users`).toHaveLength(1);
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
    await expect(updateUserBanStatus(legacy.id, 1)).rejects.toThrow(/protected/);
    // Rehearse an existing legacy ban independently of the protected admin API.
    await sql`UPDATE users SET "isBanned"=1 WHERE id=${legacy.id}`;
    await expect(session(owner.email, owner.sub).login()).rejects.toThrow(/banned/);
    expect((await sql`SELECT email FROM users WHERE id=${legacy.id}`)[0].email).toBe(next.email);
  });

  it("rehearses legacy recovery, migration, key retirement and rollback on outstanding deals", async () => {
    const old = randomBytes(32).toString("hex");
    const next = randomBytes(32).toString("hex");
    vi.stubEnv("PIN_ENCRYPTION_KEY", old);
    vi.stubEnv("PIN_PREVIOUS_KEYS", "");
    vi.stubEnv("DEAL_HMAC_SECRET", randomBytes(32).toString("hex"));
    const a = session();
    const { caller: sell, user: seller } = await a.login();
    const { caller: buy, user: buyer } = await session().login();
    const create = async (legacy: boolean) => {
      const itemId = await createItem({ sellerId: seller.id, title: "Book", amount: "10" });
      const { plain, hash, encrypted } = await generatePin();
      const dealId = await createDeal({ itemId, buyerId: buyer.id, sellerId: seller.id, amount: "10",
        pinHash: hash, pinEncrypted: legacy ? pinCodec().encrypt(plain, true) : encrypted });
      await sell.deals.updateStatus({ dealId, status: "DELIVERED" });
      await buy.deals.confirmDelivery({ dealId });
      return { dealId, plain };
    };
    const first = await create(true);
    const second = await create(false);
    const snapshot = () => sql`SELECT * FROM deals ORDER BY id`;
    const original = await snapshot();
    vi.stubEnv("PIN_ENCRYPTION_KEY", next);
    await expect(checkStoredSecrets("startup")).rejects.toThrow(/recovery/);
    await expect(checkStoredSecrets("migrate")).rejects.toThrow(/recovery/);
    expect(await snapshot()).toEqual(original);

    vi.stubEnv("PIN_PREVIOUS_KEYS", old);
    await checkStoredSecrets("startup");
    const current = await create(false);
    const before = await snapshot();
    await sql`UPDATE deals SET "pinEncrypted"=NULL WHERE id=${second.dealId}`;
    await expect(checkStoredSecrets("check")).rejects.toThrow(/Missing PIN/);
    await sql`UPDATE deals SET "pinEncrypted"=${before[1].pinEncrypted} WHERE id=${second.dealId}`;
    expect(await checkStoredSecrets("check")).toEqual({ checked: 3, updated: 0 });
    await sql`UPDATE deals SET "pinHash"='invalid' WHERE id=${second.dealId}`;
    await expect(checkStoredSecrets("migrate")).rejects.toThrow(/verification/);
    expect((await snapshot())[0]).toEqual(before[0]);
    await sql`UPDATE deals SET "pinHash"=${before[1].pinHash} WHERE id=${second.dealId}`;
    expect(await checkStoredSecrets("migrate")).toEqual({ checked: 3, updated: 2 });
    vi.stubEnv("PIN_PREVIOUS_KEYS", "");
    expect(await checkStoredSecrets("migrate")).toEqual({ checked: 3, updated: 0 });
    const migrated = await snapshot();
    for (const [i, row] of Array.from(migrated.entries())) {
      expect({ ...row, pinEncrypted: null }).toEqual({ ...before[i], pinEncrypted: null });
      expect(pinCodec().current(row.pinEncrypted)).toBe(true);
    }
    expect(migrated[2]).toEqual(before[2]);
    await sell.auth.clearSession();
    vi.stubEnv("PIN_ENCRYPTION_KEY", old);
    vi.stubEnv("PIN_PREVIOUS_KEYS", next);
    expect(await checkStoredSecrets("rollback-legacy")).toEqual({ checked: 3, updated: 3 });
    vi.stubEnv("PIN_PREVIOUS_KEYS", "");
    await checkStoredSecrets("startup");
    const restored = await snapshot();
    for (const [i, { dealId, plain }] of Array.from([first, second, current].entries())) {
      expect(restored[i].pinEncrypted).not.toContain(":");
      const revealed = await buy.deals.getMyDealPin({ dealId });
      expect(revealed.viewedBefore).toBe(false);
      expect(revealed.pin === plain).toBe(true);
    }
    await expect(session(a.email, a.sub, a.session_id).login()).rejects.toThrow(/revoked/);
    const fresh = await session(a.email, a.sub).login();
    await fresh.caller.deals.confirmWithPin({ dealId: first.dealId, pin: first.plain });
    expect((await snapshot())[0].status).toBe("PAID");
  }, 20000);

  it("refuses a changed reservation key and recovers with the retained key", async () => {
    vi.stubEnv("PIN_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("PIN_PREVIOUS_KEYS", "");
    vi.stubEnv("DEAL_HMAC_SECRET", randomBytes(32).toString("hex"));
    const key = process.env.ACCOUNT_RESERVATION_KEY!;
    const { caller } = await session().login();
    await caller.user.deleteAccount({ confirm: "DELETE" });
    vi.stubEnv("ACCOUNT_RESERVATION_KEY", randomBytes(32).toString("hex"));
    await expect(checkStoredSecrets("startup")).rejects.toThrow(/reservation/);
    vi.stubEnv("ACCOUNT_RESERVATION_KEY", key);
    expect(await checkStoredSecrets("startup")).toEqual({ checked: 0, updated: 0 });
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
    await expect(updateUserProfile(user.id, { upiName: "stale" })).rejects.toMatchObject({ code: "FORBIDDEN" });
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
