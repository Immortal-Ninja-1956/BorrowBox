import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const annotate = vi.hoisted(() => vi.fn());
vi.mock("@google-cloud/vision", () => ({
  default: { ImageAnnotatorClient: class { annotateImage = annotate; } },
}));
vi.mock("./db", () => ({
  getVisionCacheByHash: vi.fn(), saveVisionCacheByHash: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

it("moderates bounded bytes with a deadline and fails closed on incomplete or failed checks", async () => {
  for (const name of ["GOOGLE_CLIENT_EMAIL", "GOOGLE_PRIVATE_KEY", "GOOGLE_PROJECT_ID"]) {
    vi.stubEnv(name, randomUUID());
  }
  const { checkImageSafety } = await import("./vision");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected request"));
  const bytes = Buffer.from("normalized fixture");
  expect((await checkImageSafety(Buffer.alloc(0))).safe).toBe(false);
  expect((await checkImageSafety(Buffer.alloc(5 * 1024 * 1024 + 1))).safe).toBe(false);
  expect(annotate).not.toHaveBeenCalled();
  annotate.mockRejectedValueOnce(new Error("private fixture"))
    .mockResolvedValueOnce([{ error: { message: "private fixture" } }])
    .mockResolvedValueOnce([{ labelAnnotations: [{ description: "book", score: 0.95 }] }])
    .mockResolvedValueOnce([{ safeSearchAnnotation: { adult: "VERY_UNLIKELY" },
      labelAnnotations: [{ description: "book", score: 0.95 }] }]);
  for (let i = 0; i < 3; i++) {
    expect(await checkImageSafety(bytes)).toEqual({ safe: false, unavailable: true });
  }
  expect((await checkImageSafety(bytes)).safe).toBe(true);
  expect(annotate).toHaveBeenCalledWith(expect.objectContaining({image:{content:bytes}}),
    expect.objectContaining({timeout:10000}));
  expect(network).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain("private fixture");
});

it("coalesces requests, evicts old entries and refreshes expired decisions", async () => {
  annotate.mockReset();
  for (const key of ["GOOGLE_CLIENT_EMAIL","GOOGLE_PRIVATE_KEY","GOOGLE_PROJECT_ID"]) vi.stubEnv(key, randomUUID());
  const { checkImageSafety } = await import("./vision");
  annotate.mockResolvedValue([{ safeSearchAnnotation:{adult:"VERY_UNLIKELY"}, labelAnnotations:[{description:"book",score:0.9}],
    textAnnotations:[{description:"Numerical Methods"}] }]);
  const bytes = Buffer.from("book");
  expect((await Promise.all([checkImageSafety(bytes),checkImageSafety(bytes)])).every(x=>x.safe)).toBe(true);
  expect(annotate).toHaveBeenCalledTimes(1);
  for(let i=0;i<256;i++) await checkImageSafety(Buffer.from(String(i)));
  await checkImageSafety(bytes);
  expect(annotate).toHaveBeenCalledTimes(258);
  const now = Date.now();
  vi.spyOn(Date,"now").mockReturnValue(now + 16*60*1000);
  annotate.mockResolvedValueOnce([{safeSearchAnnotation:{adult:"LIKELY"}}]);
  expect((await checkImageSafety(bytes)).safe).toBe(false);
});
