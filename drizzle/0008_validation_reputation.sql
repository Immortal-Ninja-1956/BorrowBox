-- Fail transactionally on incompatible historical inputs. No history is removed.
ALTER TABLE users ALTER COLUMN "trustScore" DROP DEFAULT,
  ALTER COLUMN "trustScore" DROP NOT NULL,
  ADD CONSTRAINT users_ban_flag CHECK ("isBanned" IN (0,1));
--> statement-breakpoint
ALTER TABLE reviews ADD CONSTRAINT reviews_valid CHECK (rating BETWEEN 1 AND 5 AND char_length(comment) <= 2000);
--> statement-breakpoint
ALTER TABLE items ADD CONSTRAINT items_valid CHECK (title ~ '[^[:space:]]' AND amount > 0 AND amount <> 'NaN'
  AND char_length(description) <= 4000 AND (category IS NULL OR category ~ '[^[:space:]]'));
--> statement-breakpoint
ALTER TABLE item_reports ADD CONSTRAINT reports_valid CHECK (reason ~ '[^[:space:]]' AND char_length(description) <= 4000);
--> statement-breakpoint
CREATE INDEX reviews_by_recipient ON reviews ("revieweeId");
--> statement-breakpoint
UPDATE users u SET "trustScore" = (SELECT round(avg(r.rating),2) FROM reviews r WHERE r."revieweeId"=u.id);
