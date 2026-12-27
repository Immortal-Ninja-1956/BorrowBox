-- Run under the migrator transaction. Never pick winners or discard evidence.
LOCK TABLE deals, reviews, item_reports, items IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
ALTER TABLE item_reports ADD COLUMN "securityAlert" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Historical alerts have no authenticated provenance. Preserve the known legacy signature.
UPDATE item_reports SET "securityAlert" = true
WHERE reason = 'Security Alert: Brute Force'
  AND (description = 'Global PIN failure limit reached. PIN verification locked until the window resets.'
    OR description = 'User ' || "reporterId" || ' has exceeded the global PIN attempt limit (15 failed attempts across deals) and is locked for 1 hour.');
--> statement-breakpoint
DO $$
DECLARE conflicts text;
BEGIN
 SELECT string_agg(kind || '=' || n, ', ') INTO conflicts FROM (
   SELECT 'review groups' kind, count(*) n FROM
     (SELECT 1 FROM reviews GROUP BY "dealId","reviewerId" HAVING count(*) > 1) r
   UNION ALL SELECT 'report groups', count(*) FROM
     (SELECT 1 FROM item_reports WHERE NOT "securityAlert" GROUP BY "itemId","reporterId" HAVING count(*) > 1) p
   UNION ALL SELECT 'interest groups', count(*) FROM
     (SELECT 1 FROM deals WHERE status <> 'CANCELLED' AND "buyerId" IS NOT NULL
      GROUP BY "itemId","buyerId" HAVING count(*) > 1) d
   UNION ALL SELECT 'hidden active deals', count(*) FROM deals d JOIN items i ON i.id=d."itemId"
     WHERE i."deletedAt" IS NOT NULL AND d.status NOT IN ('PAID','CANCELLED')
 ) counts WHERE n > 0;
 IF conflicts IS NOT NULL THEN RAISE EXCEPTION 'Review history before upgrading: %', conflicts; END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX reviews_once ON reviews ("dealId","reviewerId");
--> statement-breakpoint
CREATE UNIQUE INDEX reports_once ON item_reports ("itemId","reporterId") WHERE NOT "securityAlert";
--> statement-breakpoint
CREATE UNIQUE INDEX interests_once ON deals ("itemId","buyerId") WHERE status <> 'CANCELLED';
