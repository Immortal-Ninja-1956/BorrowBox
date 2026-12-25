import { chargeUpload } from "./_core/limiter";
import { AuthUnavailable, PublicError } from "./_core/errors";
import { uploadError } from "@/lib/uploadError";
import { checkImageSafety } from "./vision";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { uploadRouter } from "./upload";
import { authenticateRequest } from "./_core/auth";
import { uploadFile } from "./storage";

vi.mock("./vision", () => ({ checkImageSafety: vi.fn() }));
vi.mock("./db", () => ({ getDb: () => ({}) }));
vi.mock("./media", () => ({
  registerPhoto: async (_db: unknown, _owner: number, _store: string, _result: unknown, save: (id:string) => Promise<string>) =>
    ({ imageUrl: await save("test") }),
}));
vi.mock("./_core/auth", () => ({ authenticateRequest: vi.fn() }));
vi.mock("./storage", async importOriginal => ({
  ...await importOriginal<typeof import("./storage")>(),
  isCloudinaryConfigured: () => true, uploadFile: vi.fn(),
}));
// Keep this fixture independent of the hourly account budget.
vi.mock("./_core/limiter", () => ({ chargeUpload: vi.fn() }));

let server: Server;
let endpoint: string;
let png: Buffer;
const max = 5 * 1024 * 1024;
beforeAll(async () => {
  png = await sharp({ create: { width: 12, height: 10, channels: 3, background: "red" } }).png().toBuffer();
  const app = express().use(uploadRouter);
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  endpoint = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/upload";
});
afterAll(() => server.close());
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkImageSafety).mockResolvedValue({safe:true});
  vi.mocked(authenticateRequest).mockResolvedValue({ id: 17 } as never);
  vi.mocked(uploadFile).mockResolvedValue("https://example.invalid/image.webp");
});

function post(bytes: Buffer, name = "image.png", type = "image/png", extra = false) {
  const body = new FormData();
  body.append("image", new Blob([new Uint8Array(bytes)], { type }), name);
  if (extra) body.append("other", "value");
  return fetch(endpoint, { method: "POST", body });
}

describe("multipart endpoint", () => {
  it.each([
    [new PublicError({ code: "UNAUTHORIZED" }), 401, "Sign in"],
    [new PublicError({ code: "FORBIDDEN" }), 403, "account"],
    [new AuthUnavailable("verify"), 503, "temporarily"],
    [new Error("private account database details"), 503, "temporarily"],
  ] as const)("classifies authentication failures before charging uploads (%s)", async (failure, status, hint) => {
    vi.mocked(authenticateRequest).mockRejectedValueOnce(failure);
    const response = await post(png);
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain("private account");
    expect(uploadError(response.status)).toContain(hint);
    expect(chargeUpload).not.toHaveBeenCalled();
    expect(checkImageSafety).not.toHaveBeenCalled();
  });

  it("authenticates before decoding", async () => {
    vi.mocked(authenticateRequest).mockResolvedValueOnce(null);
    expect((await post(png)).status).toBe(401);
    expect(uploadFile).not.toHaveBeenCalled();
    expect(chargeUpload).not.toHaveBeenCalled();
  });
  it("charges the authenticated owner before processing and stops on quota failure", async () => {
    vi.mocked(chargeUpload).mockRejectedValueOnce(new PublicError({ code: "TOO_MANY_REQUESTS" }));
    expect((await post(png)).status).toBe(429);
    expect(chargeUpload).toHaveBeenCalledWith(17);
    vi.mocked(chargeUpload).mockRejectedValueOnce(new Error("private"));
    expect((await post(png)).status).toBe(503);
    expect(checkImageSafety).not.toHaveBeenCalled();
  });
  it("accepts a decodable image and stores normalized pixels", async () => {
    expect((await post(png)).status).toBe(200);
    const [bytes] = vi.mocked(uploadFile).mock.calls[0];
    expect(checkImageSafety).toHaveBeenCalledWith(bytes);
    expect((await sharp(bytes).metadata()).format).toBe("webp");
  });
  it("keeps file and multipart limits distinct", async () => {
    const exact = Buffer.concat([png, Buffer.alloc(max - png.length)]);
    expect((await post(exact)).status).toBe(200);
    expect((await post(Buffer.concat([exact, Buffer.alloc(1)]))).status).toBe(413);
    expect(uploadFile).toHaveBeenCalledTimes(1);
  });
  it("rejects extra fields and inconsistent types", async () => {
    expect((await post(png, "image.png", "image/png", true)).status).toBe(400);
    expect((await post(png, "image.jpg", "image/jpeg")).status).toBe(400);
    expect((await post(png, "image.jpg")).status).toBe(400);
    expect(uploadFile).not.toHaveBeenCalled();
  });
  it("rejects truncated files and excessive dimensions", async () => {
    expect((await post(png.subarray(0, 16))).status).toBe(400);
    const wide = await sharp({ create: { width: 8200, height: 1, channels: 3, background: "red" } }).png().toBuffer();
    expect((await post(wide)).status).toBe(400);
    expect(uploadFile).not.toHaveBeenCalled();
  });
  it("accepts each supported still format and rejects animation", async () => {
    for (const format of ["jpeg", "webp", "gif"] as const) {
      const bytes = await sharp(png).toFormat(format).toBuffer();
      expect((await post(bytes, "image." + format, "image/" + format)).status).toBe(200);
    }
    const animated = await sharp(Buffer.from([255, 0, 0, 0, 255, 0]), {
      raw: { width: 1, height: 2, channels: 3, pageHeight: 1 },
    }).gif({ delay: [100, 100] }).toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    expect((await post(animated, "image.gif", "image/gif")).status).toBe(400);
    expect(uploadFile).toHaveBeenCalledTimes(3);
  });
  it("fails closed when moderation is unavailable", async () => {
    vi.mocked(checkImageSafety).mockResolvedValueOnce({safe:false, unavailable:true});
    expect((await post(png)).status).toBe(503);
    expect(uploadFile).not.toHaveBeenCalled();
  });
  it("hides provider errors and correlates logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.mocked(uploadFile).mockRejectedValueOnce(new Error("private fixture"));
      const response = await post(png);
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body.requestId).toBeTruthy();
      expect(JSON.stringify(log.mock.calls)).toContain(body.requestId);
      expect(JSON.stringify([body, log.mock.calls])).not.toContain("private fixture");
    } finally { log.mockRestore(); }
  });
});
