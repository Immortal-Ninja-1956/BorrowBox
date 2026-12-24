import { createServer, type Socket } from "node:net";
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
    for (const socket of sockets) socket.destroy();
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
  const [row] = await db.execute(sql`SELECT ssl, current_setting('statement_timeout') AS budget
    FROM pg_stat_ssl WHERE pid = pg_backend_pid()`);
  expect(row).toMatchObject({ ssl: true, budget: "15s" });
  await closeDbConnection();
  expect(await databaseReady()).toBe(false);
}, 15000);
