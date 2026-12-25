# Integrity and media upgrade

Use a restored copy to rehearse the upgrade. Record recovery points for the database and photo stores together. Check the migration journal and the identity and secret prerequisites in the README. Stop writers, older clients and cleanup workers before cutover. Run the tracked migrations in order with `pnpm exec drizzle-kit migrate`. Use a maintenance window sized for table locks, index creation and the reputation backfill.

## Historical checks

1. **0007** counts duplicate reviewer and deal pairs, ordinary reporter and item pairs, non-cancelled buyer and item pairs and hidden active deals before creating indexes. It stops on conflicts. Investigate each group without deleting evidence or automatically choosing a winner. A new interest is allowed after cancellation. The two historical PIN-alert templates have no independent provenance. Compare matches with previous operator records before accepting the classification. Future alerts have a dedicated server flag.
2. **0008** validates ban flags, ratings, comments, titles, prices, categories and reports. Investigate incompatible rows before retrying any failed upgrade. Unrated accounts have a null score. Compare the stored score against the rounded mean of each recipient's reviews. A completed sale is represented by one paid deal, even after listing removal.
3. **0009** retains original listings and attaches new edit proposals to a specific revision. Only pending proposals with known provenance can be approved. Legacy pending proposals need dismissal and a fresh submission. Previous text overrides are preserved only when the approval log and original text match. Check ambiguous historical decisions separately. Confirm that a rejected edit approved twice concurrently changes its original listing once. Test seller eligibility, dismissal, stale edits and review rollback.

## Photo delivery and retention

Route all local photo requests through the application. Disable any independent public static mount, proxy cache or directory listing. Verify anonymous reads of published photos and denial for unpublished, replaced and removed photos. Owners use their session. An independent reviewer uses the authenticated dashboard to view pending submissions. Application responses must stay private and uncached.

New Cloudinary uploads use authenticated delivery. The server fetches signed originals internally. Check upload, delivery, removal and invalidation in an approved isolated provider environment before release. Inventory historical public objects, variants, redirects and caches. Reconcile registry IDs, owner and every listing and review reference. A separate authorized migration must copy required objects into private storage, validate bytes and access, switch references together, and retire all previous public URLs and cached copies. Unknown ownership needs manual reconciliation. Application authorization cannot revoke a prior public URL or downloaded copy.

The cleanup job claims at most 50 unused managed files per pass after at least 24 hours without references. It retains published listings, pending reviews, transaction snapshots and historical listing evidence. Failed removals remain unavailable for reuse and are retried. Inventory unregistered historical objects separately. New transaction snapshots do not infer photos at the time of older sales.

The image moderation memory cache holds 256 verdicts for up to 15 minutes and coalesces concurrent checks. The persistent cache holds up to 4,096 entries after pruning, with a 24-hour lifetime. Bump the policy version for every rule or model change. Existing listings stay visible. Reusing a stale or unversioned automated approval requires a new upload.

## Verification and recovery

Run the isolated PostgreSQL and regression suites before reopening writes. Check that cancellation and reopening require an independent administrator and an audit reason, receipts must be confirmed again, and payment references survive recovery. Confirm that cleanup releases its lock after rollback. Monitor transaction duration and blocked writers during the first cleanup and score recomputation.

If migration fails, leave writers paused, inspect the journal, resolve the reported inconsistency under an approved plan and retry. Prefer a compatible forward fix. Never revert to public storage, unguarded approval, seller-only recovery, or writers that bypass uniqueness and audit checks. For a restore, recover matching code, data, object storage and keys from the validated recovery point and reconcile intervening sales, evidence, identity changes, session revocations and review decisions before resuming. Do not discard post-upgrade records to reverse a migration.
