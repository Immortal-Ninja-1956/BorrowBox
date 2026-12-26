import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const report = JSON.parse(readFileSync("results.json", "utf8"));
if (!report.success || report.numPendingTests || report.numTodoTests) {
  throw new Error("Release requires a passing regression run without skipped tests");
}
for (const name of ["accounts.integration", "deals.integration", "databaseConfig"]) {
  const suite = report.testResults.find(result => result.name.endsWith(name + ".test.ts"));
  if (!suite?.assertionResults.length || suite.assertionResults.some(test => test.status !== "passed")) {
    throw new Error("Missing or incomplete regression suite: " + name);
  }
}
const release = resolve(process.argv[2]);
if (existsSync(resolve(release, "node_modules/vite")) || !existsSync(resolve(release, "node_modules/sharp"))) {
  throw new Error("Expected a production-only install");
}
const url = new URL(process.env.BORROWBOX_TEST_URL);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port ||
    url.pathname !== "/postgres" || url.search || url.hash || !process.env.BORROWBOX_TEST_CA) {
  throw new Error("Disposable loopback TLS fixture required");
}

const admin = postgres(url.href, { max: 1 });
const name = "release_" + randomUUID().replaceAll("-", "");
const secret = () => randomBytes(32).toString("hex");
let created = false, roleCreated = false;
try {
  await admin`CREATE DATABASE ${admin(name)}`;
  created = true;
  url.pathname = "/" + name;
  const client = postgres(url.href);
  try {
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    // Never reuse or change an existing cluster role.
    const password = secret();
    await client.unsafe("CREATE ROLE borrowbox_runtime LOGIN PASSWORD '" + password + "'");
    roleCreated = true;
    await client.unsafe(readFileSync("ops/supabase/runtime.sql", "utf8")).simple();
    url.username = "borrowbox_runtime";
    url.password = password;
  } finally {
    await client.end();
  }
  url.hostname = "localhost";
  // Windows child.kill terminates without delivering POSIX signals. Exercise
  // the same shutdown handler via IPC in the test child only.
  const windows = process.platform === "win32";
  const entry = windows ? ["--input-type=module", "-e",
    "process.once('message', () => process.emit('SIGTERM')); await import('./dist/index.js');"]
    : ["dist/index.js"];
  const server = spawn(process.execPath, entry, {
    cwd: release,
    stdio: windows ? ["ignore", "inherit", "inherit", "ipc"] : "inherit",
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      NODE_OPTIONS: "--dns-result-order=ipv4first",
      NODE_ENV: "production", PORT: "58467",
      DATABASE_URL: url.href, DATABASE_CA_FILE: process.env.BORROWBOX_TEST_CA,
      FRONTEND_URL: "https://borrowbox.invalid",
      VITE_SUPABASE_URL: "https://fixture.invalid", VITE_SUPABASE_ANON_KEY: "test-only",
      ACCOUNT_RESERVATION_KEY: secret(), PIN_ENCRYPTION_KEY: secret(), DEAL_HMAC_SECRET: secret(),
    },
  });
  const exit = once(server, "exit");
  const request = path => fetch("http://127.0.0.1:58467" + path, { signal: AbortSignal.timeout(4000) });
  try {
    for (let i = 0; i < 60 && server.exitCode === null; i++) {
      const live = await request("/api/live").catch(() => null);
      if (live?.ok) break;
      await delay(500);
    }
    for (const path of ["/api/live", "/api/ready", "/", "/robots.txt", "/sitemap.xml"]) {
      const response = await request(path);
      if (response.status !== 200) throw new Error("Smoke check failed for " + path);
      if (path.startsWith("/api/") && !(await response.json()).ok) throw new Error("Unhealthy server");
      console.log(path, response.status);
    }
  } finally {
    if (windows && server.connected) server.send("shutdown");
    else server.kill("SIGTERM");
    const [code] = await exit;
    if (code !== 0) throw new Error("Server did not shut down cleanly");
  }
} finally {
  try {
    if (created) await admin`DROP DATABASE ${admin(name)}`;
  } finally {
    try { if (roleCreated) await admin.unsafe("DROP ROLE borrowbox_runtime"); }
    finally { await admin.end(); }
  }
}
