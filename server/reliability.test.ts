import { expect, it } from "vitest";
import { startupConfig } from "./_core/startup";
import { boundedProvider } from "./_core/deadline";
import { createServer } from "node:net";
import { once } from "node:events";
import { databaseSocket } from "./databaseSocket";

it("requires an exact port and canonical HTTPS origins", () => {
  for (const PORT of ["", "0", "65536", "3100x"]) expect(() => startupConfig({ PORT })).toThrow();
  const env = { NODE_ENV: "production", VITE_SUPABASE_URL: "https://fixture.invalid", VITE_SUPABASE_ANON_KEY: "test" };
  for (const FRONTEND_URL of ["", "http://example.org", "https://example.org/path", "https://user@example.org"])
    expect(() => startupConfig({ ...env, FRONTEND_URL })).toThrow();
  expect(startupConfig({ ...env, FRONTEND_URL: "https://example.org/", PORT: "8080" })).toBe(8080);
});

it("does not accumulate stalled work or retry side effects", async () => {
  const call = boundedProvider(1, 15);
  let finish!: () => void;
  await expect(call(() => new Promise<void>(resolve => { finish = resolve; }))).rejects.toThrow("timeout");
  await expect(call(async () => 1)).rejects.toThrow("busy");
  finish();
  await new Promise(resolve => setImmediate(resolve));
  expect(await call(async () => 2)).toBe(2);
});

it("closes a silent database transport", async () => {
  const server = createServer(socket => socket.resume()).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const connection = databaseSocket({host:"127.0.0.1", port:address.port}, 80);
    await once(connection, "error");
    expect(connection.destroyed).toBe(true);
  } finally { server.close(); }
});
