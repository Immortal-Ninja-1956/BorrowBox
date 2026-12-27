-- NULL origin means historical, unverified provenance. Never infer create vs edit.
ALTER TABLE item_rejections ADD COLUMN origin text,
 ADD COLUMN "originalItemId" integer REFERENCES items(id),
 ADD COLUMN "baseRevision" integer,
 ADD CONSTRAINT review_origin CHECK (
   (origin IS NULL AND "originalItemId" IS NULL AND "baseRevision" IS NULL)
   OR (origin IS NOT NULL AND origin='create' AND "originalItemId" IS NULL AND "baseRevision" IS NULL)
   OR (origin IS NOT NULL AND origin='edit' AND "originalItemId" IS NOT NULL AND "baseRevision" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE items ADD COLUMN revision integer NOT NULL DEFAULT 0,
 ADD COLUMN "approvedText" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Preserve a documented prior override only when the audit link and exact text agree.
UPDATE items i SET "approvedText"=true
FROM item_rejections r JOIN admin_actions a
 ON a.action='APPROVE_REJECTED_ITEM' AND a.details='Approved false rejection ID '||r.id||' for seller ID '||r."userId"
WHERE a."targetId"=i.id AND r.status='APPROVED' AND r."userId"=i."sellerId"
 AND i.title=r.title AND i.description IS NOT DISTINCT FROM r.description;
--> statement-breakpoint
CREATE INDEX vision_cache_age ON image_vision_cache ("createdAt", id);
--> statement-breakpoint
CREATE INDEX items_media ON items ("imageUrl");
--> statement-breakpoint
CREATE INDEX reviews_media ON item_rejections ("imageUrl");
--> statement-breakpoint
ALTER TABLE media_assets ADD COLUMN "checkedAt" timestamptz, ADD COLUMN "visionPolicy" text;
--> statement-breakpoint
-- Snapshot new transaction evidence. Do not invent historical photo identities.
ALTER TABLE deals ADD COLUMN "listingPhoto" text;
--> statement-breakpoint
CREATE INDEX deals_media ON deals ("listingPhoto");
