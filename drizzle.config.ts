import { defineConfig } from "drizzle-kit";

import { databaseConfig } from "./server/databaseConfig";

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: databaseConfig(),
});
