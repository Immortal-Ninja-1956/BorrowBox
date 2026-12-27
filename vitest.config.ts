import { defineConfig } from "vitest/config";
import { randomBytes } from "node:crypto";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    include: ["{client/src,server,shared}/**/*.{test,spec}.{ts,tsx}"],
    maxWorkers: 2,
    env: {
      DATABASE_URL: "",
      DATABASE_CA_FILE: "",
      VITE_SUPABASE_URL: "https://fixture.invalid",
      VITE_SUPABASE_ANON_KEY: "test-only",
      ACCOUNT_RESERVATION_KEY: randomBytes(32).toString("hex"),
      PIN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      PIN_PREVIOUS_KEYS: "",
      DEAL_HMAC_SECRET: randomBytes(32).toString("hex"),
      CLOUDINARY_URL: "",
      CLOUDINARY_CLOUD_NAME: "",
      GOOGLE_PRIVATE_KEY: "",
    },
  },
});
