CREATE TABLE "operation_limits" (
  "bucket" text PRIMARY KEY,
  "hits" integer NOT NULL,
  "expires_at" timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX "operation_limits_expiry" ON "operation_limits" ("expires_at");
