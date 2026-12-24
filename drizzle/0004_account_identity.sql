CREATE TABLE "revoked_sessions" (
	"sessionHash" varchar(64) PRIMARY KEY NOT NULL,
	"revokedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "providerId" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deletedAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "reservedEmail" varchar(64);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "reservationKeyId" varchar(64);--> statement-breakpoint
CREATE UNIQUE INDEX "users_normalized_email" ON "users" USING btree (lower(btrim("email")));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_providerId_unique" UNIQUE("providerId");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_reservedEmail_unique" UNIQUE("reservedEmail");--> statement-breakpoint
-- Preserve the old deletion marker without guessing a subject or original address.
UPDATE users SET "deletedAt" = "updatedAt" AT TIME ZONE 'UTC', "isBanned" = 1,
  "isEmailVerified" = 0, role = 'user'
WHERE lower(email) = 'deleted_user_' || id || '@deleted.invalid';
--> statement-breakpoint
CREATE FUNCTION protect_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."providerId" IS NOT NULL AND OLD."providerId" IS DISTINCT FROM NEW."providerId" THEN
    RAISE EXCEPTION 'Provider identity is immutable';
  END IF;
  IF OLD."deletedAt" IS NOT NULL AND (NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt"
      OR NEW."isBanned" <> 1 OR NEW.role <> 'user' OR NEW.email <> OLD.email) THEN
    RAISE EXCEPTION 'Deleted account cannot be restored';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER protect_account_identity BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION protect_account_identity();
