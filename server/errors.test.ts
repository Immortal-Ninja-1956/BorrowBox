import express from "express";
import { apiError } from "./_core/errors";
import { describe, expect, it, vi } from "vitest";
import { resolveResponse } from "@trpc/server/http";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import { publicProcedure, router } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";

const marker = "fixture-private-value";
const api = router({
  queryFailure: publicProcedure.query(() => { throw new Error(marker); }),
  wrapped: publicProcedure.query(() => {
    throw new TRPCError({ code: "BAD_REQUEST", cause: new Error(marker) });
  }),
  internal: publicProcedure.query(() => {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: marker });
  }),
});

describe("RPC responses", () => {
  it.each(["queryFailure", "wrapped", "internal"])("classifies %s without disclosing details", async path => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await resolveResponse({
        router: api, path, req: new Request("http://localhost/" + path),
        createContext: async () => ({} as TrpcContext), error: null,
      });
      const body = await response.text();
      expect(body).not.toContain(marker);
      expect(body).not.toContain("stack");
      const { data } = JSON.parse(body).error.json;
      expect(data.requestId).toMatch(/^[a-f0-9-]{36}$/);
      expect(JSON.stringify(log.mock.calls)).toContain(data.requestId);
      expect(JSON.stringify(log.mock.calls)).not.toContain(marker);
    } finally { log.mockRestore(); }
  });

  it("sanitizes malformed Express JSON and preserves the client status", async () => {
    const app = express().use(express.json()).use(apiError);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Loopback address required");
      const res = await fetch("http://127.0.0.1:" + address.port, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: marker,
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.requestId).toBeTruthy();
      expect(JSON.stringify([log.mock.calls, body])).not.toContain(marker);
    } finally {
      server.close();
      log.mockRestore();
    }
  });

  it("does not register operator diagnostics", () => {
    expect(Object.keys(appRouter._def.procedures)).not.toContain("items.testVision");
  });
});
