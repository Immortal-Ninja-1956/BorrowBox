import express from "express";
import { failedAuthLimit, chargeProcedure, transportLimit, probeLimit } from "./_core/limiter";
import { getDb } from "./db";
import type { TrpcContext } from "./_core/context";
vi.mock("./db", () => ({ getDb: vi.fn() }));
import { describe, it, expect, vi } from "vitest";

describe("Rate limiting", () => {
  it("accounts for probes independently from API traffic on one network", async () => {
    const app = express();
    app.get("/api/live", probeLimit, (_req, res) => res.sendStatus(200));
    app.use("/api", transportLimit, (_req, res) => res.sendStatus(200));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error();
      const remaining = async (path: string) => {
        const response = await fetch("http://127.0.0.1:" + address.port + "/api/" + path);
        await response.text();
        return response.headers.get("RateLimit");
      };
      expect(await remaining("items")).toContain("remaining=1799");
      expect(await remaining("live")).toContain("remaining=1799");
      expect(await remaining("items")).toContain("remaining=1798");
    } finally {
      server.close();
    }
  });

  it("stops repeated authentication failures before the verifier, excluding successful requests", async () => {
    const app = express();
    let calls = 0;
    app.use(failedAuthLimit);
    app.get("/", (req, res) => {
      calls++;
      res.sendStatus(req.headers.authorization === "Bearer ok" ? 200 : 401);
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected loopback port");
      const request = async (token: string) => {
        const res = await fetch("http://127.0.0.1:" + address.port, {
          headers: { authorization: "Bearer " + token, "x-forwarded-for": "192.0.2." + calls },
        });
        await res.text();
        return res.status;
      };
      expect(await request("ok")).toBe(200);
      for (let i = 0; i < 120; i++) expect(await request("invalid-" + i)).toBe(401);
      expect(await request("another")).toBe(429);
      expect(calls).toBe(121);
    } finally { server.close(); }
  }, 15000);

  it("accounts for each anonymous profile call using the network, ignoring spoofed identities", async () => {
    const execute = vi.fn().mockResolvedValueOnce([{ hits: 300 }]).mockResolvedValueOnce([]);
    vi.mocked(getDb).mockResolvedValue({ execute } as never);
    const ctx = { user: null, req: { ip: "192.0.2.100", headers: { authorization: "Bearer fake" } } } as TrpcContext;
    const attempt = () => chargeProcedure(ctx, "user.getPublicProfileById", "query");
    await attempt();
    await expect(attempt()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    const queries = JSON.stringify(execute.mock.calls);
    expect(queries).toContain("user.getPublicProfileById:network:");
    expect(queries).not.toMatch(/fake|192\.0\.2\.100/);
  });
});
