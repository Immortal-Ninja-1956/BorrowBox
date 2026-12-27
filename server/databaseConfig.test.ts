import { createConnection, createServer, type Socket } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { databaseConfig } from "./databaseConfig";
import { closeDbConnection, databaseReady, getDb } from "./db";

afterEach(async () => {
  await closeDbConnection();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("uses parsed local hosts only and never passes driver overrides", () => {
  const local = "postgresql://dev:p%40ss@127.0.0.1/demo";
  expect(databaseConfig({ DATABASE_URL: local })).toMatchObject({ password: "p@ss", ssl: false });
  const remote = "postgres://localhost:p@localhost.example/127.0.0.1";
  for (const url of [remote, local, remote + "?sslmode=require"]) {
    expect(databaseConfig({ DATABASE_URL: url, NODE_ENV: "production" }).ssl)
      .toMatchObject({ rejectUnauthorized: true });
  }
  expect(databaseConfig({ DATABASE_URL: remote }).ssl).toBeTruthy();
  for (const url of ["", "sensitive", "https://example.org/db", remote + "?sslmode=disable",
    remote + "?sslmode=prefer", remote + "?ssl=false", remote + "?host=localhost",
    remote + "?sslmode=require&sslmode=disable", remote + ",localhost/db"]) {
    expect(() => databaseConfig({ DATABASE_URL: url })).toThrow(/^Invalid database configuration\./);
  }
  expect(() => databaseConfig({ DATABASE_URL: remote, DATABASE_CA_FILE: "missing.pem" }))
    .toThrow(/^Invalid database configuration\./);
});

it("bounds stalled startup, shares attempts and closes failed sockets", async () => {
  const sockets = new Set<Socket>();
  let connections = 0;
  const server = createServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.resume();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error();
    vi.stubEnv("DATABASE_URL", "postgres://dev:sensitive@127.0.0.1:" + addr.port + "/demo");
    vi.stubEnv("DATABASE_CA_FILE", "");
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = getDb();
    expect(getDb()).toBe(first);
    await expect(first).rejects.toThrow(/^Database unavailable$/);
    expect(JSON.stringify(logs.mock.calls)).not.toContain("sensitive");
    expect(connections).toBe(2);
    await vi.waitFor(() => expect(sockets.size).toBe(0));
    expect(await databaseReady()).toBe(false);
  } finally {
    sockets.forEach(socket => socket.destroy());
    server.close();
  }
}, 16000);

// Opt in with a disposable cluster whose trusted certificate has only DNS:localhost.
const fixture = process.env.BORROWBOX_TEST_URL;
const ca = process.env.BORROWBOX_TEST_CA;
it.skipIf(!fixture || !ca)("rejects untrusted and mismatched PostgreSQL peers then recovers over TLS", async () => {
  const url = new URL(fixture!);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port ||
      url.pathname !== "/postgres" || url.search || url.hash) throw new Error("Loopback fixture required");
  url.search = "?sslmode=require";
  vi.stubEnv("DATABASE_CA_FILE", ca);
  vi.stubEnv("DATABASE_URL", url.href);
  await expect(getDb()).rejects.toThrow("Database unavailable");
  url.hostname = "localhost";
  vi.stubEnv("DATABASE_URL", url.href);
  vi.stubEnv("DATABASE_CA_FILE", "");
  await expect(getDb()).rejects.toThrow("Database unavailable");
  vi.stubEnv("DATABASE_CA_FILE", ca);
  const db = await getDb();
  expect(await databaseReady()).toBe(true);
  const [row] = await db.execute(sql`SELECT ssl, current_setting('statement_timeout') AS budget,
    current_setting('TimeZone') AS zone
    FROM pg_stat_ssl WHERE pid = pg_backend_pid()`);
  expect(row).toMatchObject({ ssl: true, budget: "15s", zone: "UTC" });
  await closeDbConnection();
  expect(await databaseReady()).toBe(false);
}, 15000);

it.skipIf(!fixture)("coalesces readiness while an established connection stalls and recovers", async () => {
  const target = new URL(fixture!);
  if (target.hostname !== "127.0.0.1" || !target.port || target.pathname !== "/postgres") throw new Error();
  const clients = new Set<Socket>();
  const relay = createServer(client => {
    const upstream = createConnection({host:"127.0.0.1",port:Number(target.port)});
    clients.add(client);
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.on("close", () => { clients.delete(client); upstream.destroy(); });
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>(resolve => relay.listen(0,"127.0.0.1",resolve));
  try {
    const address = relay.address();
    if (!address || typeof address === "string") throw new Error();
    const local = new URL(fixture!);
    local.port = String(address.port);
    vi.stubEnv("DATABASE_URL",local.href);
    vi.stubEnv("DATABASE_CA_FILE","");
    await getDb();
    expect(await databaseReady()).toBe(true);
    clients.forEach(client => client.pause());
    const pending = databaseReady();
    expect(await pending).toBe(false);
    for (let i=0; i<100; i++) expect(databaseReady()).toBe(pending);
    expect(clients.size).toBe(1);
    clients.forEach(client => client.resume());
    await vi.waitFor(async () => expect(await databaseReady()).toBe(true));
  } finally {
    clients.forEach(client => client.destroy());
    relay.close();
  }
}, 10000);
