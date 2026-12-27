-- Old verification did not establish current destination ownership.
UPDATE users SET "whatsappVerified" = 0, "whatsappOtp" = NULL, "whatsappOtpExpiresAt" = NULL
WHERE "whatsappVerified" <> 0 OR "whatsappOtp" IS NOT NULL OR "whatsappOtpExpiresAt" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE users
  ADD COLUMN "whatsappChallenge" uuid,
  ADD COLUMN "whatsappFailures" integer NOT NULL DEFAULT 0,
  ADD COLUMN "whatsappRetryAt" timestamptz;
--> statement-breakpoint
CREATE FUNCTION invalidate_whatsapp_challenge() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.whatsapp IS DISTINCT FROM OLD.whatsapp
     OR NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt"
     OR NEW."isBanned" IS DISTINCT FROM OLD."isBanned" THEN
    NEW."whatsappVerified" := 0;
    NEW."whatsappChallenge" := NULL;
    NEW."whatsappOtp" := NULL;
    NEW."whatsappOtpExpiresAt" := NULL;
    NEW."whatsappFailures" := 0;
    -- Changing a number cannot shorten a cooldown or lockout.
    IF NEW."deletedAt" IS NOT NULL THEN NEW."whatsappRetryAt" := NULL;
    ELSE NEW."whatsappRetryAt" := OLD."whatsappRetryAt";
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER users_invalidate_whatsapp
BEFORE UPDATE OF whatsapp, "deletedAt", "isBanned" ON users
FOR EACH ROW EXECUTE FUNCTION invalidate_whatsapp_challenge();
