# BorrowBox operations guide

[Overview](../README.md) · [Development](DEVELOPMENT.md) · [Database upgrades](#upgrading-an-existing-deals-database) · [Photo storage](#photo-storage-and-upgrades) · [Deployment](#deployment)

> [!IMPORTANT]
> The owner disabled Render auto-deploy before merging PR #2. A green build on `main` does not establish which version is live. Check the [release gates](../ops/PHASE-7D.md), [change plan](../ops/PHASE-7C.md#d-production-change-plan-separate-approval-required) and [recovery procedure](../ops/RECOVERY.md) before any production change. Database changes and deployment each require separate approval.

## Database prerequisites

Complete the historical checks below and apply migrations through [0011](../drizzle/0011_browser_isolation.sql) before starting this release. Migration 0010 adds five history indexes. Migration 0011 enables row-level security and removes browser grants. Rehearse lock duration on a restored backup. Provision the isolated production login `borrowbox_runtime` separately and apply the [runtime grants and policies](../ops/supabase/runtime.sql) once as the migration owner. Keep owner credentials out of the running app. Verify the [signup hook](../ops/supabase/before-user-created.sql) and its Auth binding separately. Deploy frontend and server together.

## Upgrading an existing deals database

**Populated installations with an empty journal must stop here.** Follow the [reviewed baseline plan](../ops/PHASE-7C.md#d-production-change-plan-separate-approval-required) before running any migrator. The [current release review](../ops/PHASE-7D.md) records the known production differences.

Back up the database and rehearse restoration on a separate instance. Check the actual schema and migration history. Before installing the sale index, pause deal writes and check for conflicting history.

```sql
SELECT "itemId", count(*) AS paid_sales
FROM deals
WHERE status = 'PAID'
GROUP BY "itemId"
HAVING count(*) > 1;
```

If any rows appear, stop for manual reconciliation with the participants' payment records. The migration fails on duplicates and never chooses a winner. Allow for write locks during index creation.

- **Tracked migrations.** For a schema matching the recorded `0000` migration, run `pnpm exec drizzle-kit migrate`. [0001](../drizzle/0001_align_schema.sql) adds the missing tables, constraints, indexes and columns and widens both OTP fields. [0002](../drizzle/0002_one_sale_per_item.sql) limits each listing to one paid deal. [0003](../drizzle/0003_media_assets.sql) adds the photo registry. [0004](../drizzle/0004_account_identity.sql) adds account mappings and session revocation. Pause old clients and servers before `0004` and follow the [identity cutover](ACCOUNT_LIFECYCLE.md). Then apply [0005](../drizzle/0005_operation_limits.sql) for persistent operation limits and [0006](../drizzle/0006_whatsapp_challenges.sql) to clear legacy WhatsApp verification and install the contact trigger. Review the [campus verification and recovery guide](CAMPUS_VERIFICATION.md) before resuming service.
- **Previous `pnpm db:push` installations.** Compare the actual catalog, constraints, data and journal with the migration history on a restored copy. Establish the baseline before selecting any next migration. Do not replay `0000` over existing tables or invent journal entries.
- **Other schema differences.** Stop and compare the database with [the schema](../drizzle/schema.ts) and snapshots. Review a specific reconciliation plan before applying changes.

**Upgrading beyond 0006.** Pause application writes and cleanup, then follow the [integrity and media upgrade guide](INTEGRITY_UPGRADE.md) through `0011`. Use the tracked migrator only for a database with valid, reconciled migration history.

Verify the partial unique index `deals_one_paid_per_item` and the application version together before resuming writes. For rollback, pause writes and keep the additive schema and sale index in place. The earlier application lacks the transaction fixes. A schema reversal requires a reviewed restore or forward repair that preserves intervening sales, event history and account revocations. Keep invalidated challenges and verification flags cleared.

## Photo storage and upgrades

Install the frozen dependencies with native Sharp support for the target platform. Apply the registry migration before starting the updated app. Keep the local `uploads/` directory on a persistent shared volume or configure Cloudinary. Keep the same storage namespace available for cleanup. Unchanged photos stay on their original listings. Existing public provider URLs need a separate storage inventory and privacy cutover.

Submit one still JPEG, PNG, GIF or WebP file in the `image` field with a declared request length. The file limit is 5 MiB plus up to 64 KiB of multipart framing. Photos must fit within 8192 pixels per side and 20 megapixels overall. The server normalizes them to WebP and checks the pixels before storage. Submit the returned `mediaId` with the listing. Remove a photo by sending an empty `imageUrl` without a media ID.

The service preserves published photos, pending reviews and retained transaction or report evidence. A periodic job removes up to 50 registered, unused photos per pass after at least 24 hours. For an application rollback, pause uploads and cleanup, retain the registry and storage together, and verify compatibility on a restored copy before resuming writes.

## Deployment

The Render service uses GitHub `main` as its source and runs the app as a single Node.js service. Set the [build and runtime variables](DEVELOPMENT.md#configure-services) in the service environment. Use persistent media storage for photos that need to survive redeployments. Keep migrations out of the build and start commands.

```sh
pnpm install --frozen-lockfile && pnpm build
pnpm start
```

Build with the frozen development dependencies and matching public Supabase settings. Deploy the complete `dist` directory with production dependencies, including the native Sharp binary. Run `pnpm start` or `node dist/index.js` from the app root. The bundle selects production mode. Set `FRONTEND_URL` to the canonical HTTPS origin without a path. This also determines the robots and sitemap host. Supply an HTTPS Supabase project origin. Use an integer `PORT` between 1 and 65535 (default 3000). Binding failures exit without selecting another port. Keep `TRUST_SINGLE_PROXY=false` unless the sole trusted ingress overwrites forwarding headers and direct origin access is blocked.

### Health checks and shutdown

Startup requires a successful database probe. The server retries initialization once and exits on failure. `system.health` reports liveness. `GET /api/ready` checks PostgreSQL and returns 503 if unavailable. The transaction adapter sets UTC, a 15-second statement timeout and a 5-second lock timeout on each borrowed connection. Check actual cancellation through the target pooler. The server never retries writes automatically.

Use `/api/live` for HTTP liveness and `/api/ready` for the Render health check. Allow for the encrypted PIN scan within the two-minute startup budget. Send SIGTERM to Node and allow at least ten seconds for draining. Graceful shutdown includes database and Vision clients. Provider calls have finite deadlines. A timeout can leave the outcome of a write unknown. Refresh state before retrying. The owner notification service reports that it is unavailable. Deal transitions do not send email.

After deployment, open [the marketplace](https://borrowbox-last.onrender.com/marketplace), check that the assets load, and verify that a known listing appears at its exact price and disappears below that cap. A successful HTML response alone does not establish that PostgreSQL is reachable.
