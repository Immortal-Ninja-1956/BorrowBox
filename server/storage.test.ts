import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { MediaAsset } from "../drizzle/schema";

const cloud = vi.hoisted(() => ({
  config: vi.fn(() => ({ cloud_name: "example" })),
  uploader: { upload: vi.fn(), destroy: vi.fn() },
}));
vi.mock("cloudinary", () => ({ v2: cloud }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

it("uses generated keys for local writes and removal, including retries", async () => {
  vi.stubEnv("CLOUDINARY_URL", "");
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", "");
  const dir = await mkdtemp(join(tmpdir(), "bb-storage-"));
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
  const store = await import("./storage");
  cwd.mockRestore();
  const id = randomUUID();
  const row = { id, storage: "local" } as MediaAsset;
  const bytes = Buffer.from("fixture");
  const file = join(dir, "uploads", "bb_" + id + ".webp");
  try {
    expect(await store.uploadFile(bytes, id)).toBe("/uploads/bb_" + id + ".webp");
    expect(await readFile(file)).toEqual(bytes);
    await expect(store.uploadFile(bytes, id)).rejects.toMatchObject({code:"EEXIST"});
    await expect(store.removePhoto({ ...row, id: "unknown" })).rejects.toThrow();
    await store.removePhoto(row);
    await expect(readFile(file)).rejects.toMatchObject({code:"ENOENT"});
  } finally {
    await store.removePhoto(row);
    await rmdir(join(dir, "uploads"));
    await rmdir(dir);
  }
});

it("pins cloud upload and deletion to the configured namespace", async () => {
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", "example");
  vi.stubEnv("CLOUDINARY_URL", "");
  vi.stubEnv("CLOUDINARY_API_KEY", randomUUID());
  vi.stubEnv("CLOUDINARY_API_SECRET", randomUUID());
  const store = await import("./storage");
  const id = randomUUID();
  const key = "borrowbox/bb_" + id;
  const url = "https://res.cloudinary.com/example/image/upload/v1/" + key + ".webp";
  cloud.uploader.upload.mockResolvedValue({ public_id: key, secure_url: url });
  expect(await store.uploadFile(Buffer.from("fixture"), id)).toBe(url);
  expect(cloud.uploader.upload).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/webp/),
    expect.objectContaining({ public_id: key, overwrite: false, timeout: 15000 }));
  cloud.uploader.upload.mockResolvedValueOnce({ public_id: key, secure_url: "https://example.invalid/" + key + ".webp" });
  await expect(store.uploadFile(Buffer.from("fixture"), id)).rejects.toThrow();
  const row = { id, storage: "cloud:example" } as MediaAsset;
  await expect(store.removePhoto({ ...row, storage: "cloud:changed" })).rejects.toThrow();
  expect(cloud.uploader.destroy).not.toHaveBeenCalled();
  cloud.uploader.destroy.mockResolvedValue({ result: "ok" });
  await store.removePhoto(row);
  expect(cloud.uploader.destroy).toHaveBeenCalledWith(key, expect.objectContaining({ invalidate: true }));
});
