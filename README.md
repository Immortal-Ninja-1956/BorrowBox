# BorrowBox

BorrowBox is a student marketplace for VIT Chennai. Anyone can browse open listings. Students sign in with an `@vitstudent.ac.in` account to list items, arrange campus pickups, and track deals.

[Open the marketplace](https://borrowbox-last.onrender.com/marketplace) · [Architecture](ARCHITECTURE.md) · [Interface notes](docs/UI_REFRESH.md) · [Report a bug](https://github.com/Immortal-Ninja-1956/BorrowBox/issues)

![BorrowBox marketplace with category navigation, a price range, and a book listing](docs/marketplace-desktop.png)

[Mobile layouts](docs/marketplace-mobile.png) · [Dark theme](docs/marketplace-dark.png) · [Homepage](docs/home-light.png)

The screenshots use sample data. Live inventory changes as students post and sell items.

## Using the marketplace

**Find an item.** Search titles and descriptions with `Ctrl+K` or `Cmd+K`. Use the arrow keys and Enter to open a suggestion. Choose a category, enter an optional rupee range, and select any acceptable conditions. On phones, open **Filters** and choose **Show listings**. Sorting and filters apply across the catalog before pagination.

[Example search for books up to ₹500](https://borrowbox-last.onrender.com/marketplace?category=Books&max=500). Copy the URL to share the filters. **My listings** uses the signed-in viewer’s account. It shows their open items. The [dashboard](https://borrowbox-last.onrender.com/dashboard) also tracks purchases and sales.

**List an item.** Select **List an item**, describe its condition, set a price, and review the listing before publishing. The form can suggest a price using previous sales. A listing can have one photo. The server checks the listing text and any supplied image. Administrators can review rejected submissions.

**Arrange a pickup.** Open a listing and select **I’m interested**. Use deal chat to agree on a meeting. BorrowBox keeps phone numbers private. After handover, the seller marks the item delivered and the buyer confirms receipt. When the seller has configured a UPI ID and payee name, the buyer can use the QR code to pay in a UPI app. The buyer reveals the deal PIN and the seller enters it to finish the exchange. BorrowBox records the exchange but does not verify bank settlement. See the [deal lifecycle](ARCHITECTURE.md#deal-lifecycle) for disputes and other completion paths.

## Run locally

The project uses React 19, Vite, Tailwind CSS, Express, tRPC, Drizzle ORM, and PostgreSQL. Use Node.js 22.12+ or Node.js 24 and pnpm 10.34.10. Enable Corepack where available or install that exact pnpm release separately. Check `pnpm --version` before installing.

Use `pnpm-lock.yaml` as the only lockfile in development, CI and hosting. Use a clean checkout when switching from npm. The [package manifest](package.json) pins the package manager and applies a [Wouter patch](patches/wouter@3.7.1.patch). npm installs omit that patch. For dependency changes, regenerate the lock with the pinned pnpm, review the diff, run `pnpm audit` and verify a clean frozen install. Keep the scoped esbuild and glob overrides until the Drizzle Kit loader and the Vision client's rimraf dependency resolve patched versions on their own.

### 1. Prepare the checkout

From PowerShell, run the following for a fresh checkout. If you already have a local `.env`, keep it.

```powershell
git clone https://github.com/Immortal-Ninja-1956/BorrowBox.git
Set-Location BorrowBox
pnpm install --frozen-lockfile
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

### 2. Configure services

Use a development database and Supabase project. [The environment template](.env.example) is a starting point. Supply the required settings below to the root `.env`. Vite embeds `VITE_*` values in the browser bundle, so only use public client values there.

| Variable | When it is needed |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection for listings, accounts, deals, Drizzle commands, and database tests. |
| `DATABASE_CA_FILE` | Optional path to the trusted PostgreSQL CA certificate bundle (PEM). |
| `TRUST_SINGLE_PROXY` | Enable only behind one trusted ingress that replaces forwarded headers. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Supabase project URL and public anonymous key for the browser and server. Set both before building. |
| `ACCOUNT_RESERVATION_KEY` | Server only. Use a dedicated, stable 32-byte random key encoded as 64 hex characters for address reservations. Back it up securely before use. |
| `PIN_ENCRYPTION_KEY` | Deal creation and PIN retrieval. Supply 32 random bytes encoded as 64 hexadecimal characters. |
| `PIN_PREVIOUS_KEYS` | Optional comma-separated list of up to four older PIN keys. |
| `DEAL_HMAC_SECRET` | Separate random secret of at least 32 bytes used to generate the deal tag in UPI transaction notes. |
| `GOOGLE_PROJECT_ID`, `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY` | Google Cloud Vision service account for photo moderation. Without it, photo checks can block publication. |
| `CLOUDINARY_URL` | Cloudinary storage. The alternative is to set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` together. Without either configuration, uploads use the local `uploads/` directory. |
| `FRONTEND_URL` | Required in production. Set the public origin, such as `https://borrowbox-last.onrender.com`. |
| `PORT` | Optional preferred HTTP port. Defaults to `3000`. |

For new development secrets, run the command below three times and use a different output for each deal secret and the account reservation key. Keep the values out of Git. Startup validates the three secrets, checks account reservations and authenticates stored PINs. Before changing keys or upgrading existing deals, follow the [rotation and rollback procedure](docs/SECRET_ROTATION_PLAN.md).

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use verified VIT Google enrollment. Keep password access and recovery for eligible existing accounts. Configure exact redirects for `/login`, `/verify-email` and `/reset-password`. Review the [account migration and session policy](docs/ACCOUNT_LIFECYCLE.md) and verify the Before User Created hook before opening registration.

### 3. Prepare PostgreSQL and start the app

Use a single PostgreSQL URL with an explicit user and database. Percent-encode credentials. Remote and production connections require a password and always validate the certificate chain and host against Node's roots or the configured CA. Use the certificate's DNS name. Only exact `localhost` or `127.0.0.1` outside production permits plaintext. Omit query parameters or use `sslmode=verify-full`. Legacy `require` also verifies identity. Only local plaintext accepts `disable`. Setting a CA forces TLS. Drizzle uses the same trust policy.

Build with the frozen development dependencies and matching public Supabase settings. Deploy the complete `dist` directory with production dependencies, including the native Sharp binary. Run `pnpm start` or `node dist/index.js` from the app root. The bundle selects production mode. Set `FRONTEND_URL` to the canonical HTTPS origin without a path. This also determines the robots and sitemap host. Supply an HTTPS Supabase project origin. Use an integer `PORT` between 1 and 65535 (default 3000). Binding failures exit without selecting another port. Keep `TRUST_SINGLE_PROXY=false` unless the sole trusted ingress overwrites forwarding headers and direct origin access is blocked.

Use `/api/live` for HTTP liveness and `/api/ready` for database readiness. Allow for the encrypted PIN scan within the two-minute startup budget. Send SIGTERM to Node and allow at least ten seconds for draining. Graceful shutdown includes database and Vision clients. Provider calls have finite deadlines. A timeout can leave the outcome of a write unknown. Refresh state before retrying. Owner notification reports unavailable and deal transitions do not send email.

Complete the historical checks below and apply migrations through [0011](drizzle/0011_browser_isolation.sql) before starting this release. Migration 0010 adds five history indexes. Migration 0011 enables row-level security and removes browser grants. Rehearse lock duration on a restored backup. Provision the isolated production login `borrowbox_runtime` separately and apply the [runtime grants and policies](ops/supabase/runtime.sql) once as the migration owner. Keep owner credentials out of the running app. Verify the [signup hook](ops/supabase/before-user-created.sql) and its Auth binding separately. Deploy frontend and server together.

Startup requires a successful database probe. The server retries initialization once and exits on failure. `system.health` reports liveness. `GET /api/ready` checks PostgreSQL and returns 503 if unavailable. The transaction adapter sets UTC, a 15-second statement timeout and a 5-second lock timeout on each borrowed connection. Check actual cancellation through the target pooler. No automatic replay of writes.

For a new, empty local database, verify the target of `DATABASE_URL` and run the committed migrations.

```sh
pnpm exec drizzle-kit migrate
pnpm dev
```

Open the URL printed by Express, normally [127.0.0.1:3000](http://127.0.0.1:3000). Development binds to IPv4 loopback and accepts only `localhost` and `127.0.0.1` as HTTP hosts. Use local port forwarding for remote development. Express mounts Vite, HMR and the API on the same port. Running Vite alone can display the interface while requests to `/api/trpc` fail.

### Upgrading an existing deals database

**Populated installations with an empty journal must stop here.** Follow the [reviewed baseline plan](ops/PHASE-7C.md#d-production-change-plan-separate-approval-required) before running any migrator. The [current release review](ops/PHASE-7D.md) records the known production differences.

Back up the database and rehearse restoration on a separate instance. Check the actual schema and migration history. Before installing the sale index, pause deal writes and check for conflicting history.

```sql
SELECT "itemId", count(*) AS paid_sales
FROM deals
WHERE status = 'PAID'
GROUP BY "itemId"
HAVING count(*) > 1;
```

If any rows appear, stop for manual reconciliation with the participants' payment records. The migration fails on duplicates and never chooses a winner. Allow for write locks during index creation.

- **Tracked migrations.** For a schema matching the recorded `0000` migration, run `pnpm exec drizzle-kit migrate`. [0001](drizzle/0001_align_schema.sql) adds the missing tables, constraints, indexes and columns and widens both OTP fields. [0002](drizzle/0002_one_sale_per_item.sql) limits each listing to one paid deal. [0003](drizzle/0003_media_assets.sql) adds the photo registry. [0004](drizzle/0004_account_identity.sql) adds account mappings and session revocation. Pause old clients and servers before `0004` and follow the [identity cutover](docs/ACCOUNT_LIFECYCLE.md). Then apply [0005](drizzle/0005_operation_limits.sql) for persistent operation limits and [0006](drizzle/0006_whatsapp_challenges.sql) to clear legacy WhatsApp verification and install the contact trigger. Review the [campus verification and recovery guide](docs/CAMPUS_VERIFICATION.md) before resuming service.
- **Previous `pnpm db:push` installations.** Compare the actual catalog, constraints, data and journal with the migration history on a restored copy. Establish the baseline before selecting any next migration. Do not replay `0000` over existing tables or invent journal entries.
- **Other schema differences.** Stop and compare the database with [the schema](drizzle/schema.ts) and snapshots. Review a specific reconciliation plan before applying changes.

**Upgrading beyond 0006.** Pause application writes and cleanup, then follow the [integrity and media upgrade guide](docs/INTEGRITY_UPGRADE.md) through `0011`. Use the tracked migrator only for a database with valid, reconciled migration history.

Verify the partial unique index `deals_one_paid_per_item` and the application version together before resuming writes. For rollback, pause writes and keep the additive schema and sale index in place. The earlier application lacks the transaction fixes. A schema reversal requires a reviewed restore or forward repair that preserves intervening sales, event history and account revocations. Keep invalidated challenges and verification flags cleared.

### Photo storage and upgrades

Install the frozen dependencies with native Sharp support for the target platform. Apply the registry migration before starting the updated app. Keep the local `uploads/` directory on a persistent shared volume or configure Cloudinary. Keep the same storage namespace available for cleanup. Unchanged photos stay on their original listings. Existing public provider URLs need a separate storage inventory and privacy cutover.

Submit one still JPEG, PNG, GIF or WebP file in the `image` field with a declared request length. The file limit is 5 MiB plus up to 64 KiB of multipart framing. Photos must fit within 8192 pixels per side and 20 megapixels overall. The server normalizes them to WebP and checks the pixels before storage. Submit the returned `mediaId` with the listing. Remove a photo by sending an empty `imageUrl` without a media ID.

The service preserves published photos, pending reviews and retained transaction or report evidence. A periodic job removes up to 50 registered, unused photos per pass after at least 24 hours. For an application rollback, pause uploads and cleanup, retain the registry and storage together, and verify compatibility on a restored copy before resuming writes.

## Development checks

| Command | Purpose |
| --- | --- |
| `pnpm check` | Run TypeScript without emitting files. |
| `pnpm test` | Run Vitest. Integration tests create their own disposable databases. |
| `pnpm exec vitest run server/marketplace.test.ts server/ui.test.ts` | Check filter parsing, API forwarding, and rendered accessibility attributes. |
| `pnpm build` | Build the browser assets in `dist/public` and the Node entry point in `dist/index.js`. |
| `pnpm start` | Serve the built application in production mode. Requires `FRONTEND_URL`. |
| `pnpm format` | Format the repository with Prettier. This rewrites files. |

The [deal](server/deals.integration.test.ts) and [account](server/accounts.integration.test.ts) integration suites run only when `BORROWBOX_TEST_URL` is set to a disposable local PostgreSQL cluster in the form `postgresql://USER:PASSWORD@127.0.0.1:PORT/postgres`. Use a role that can create databases. Each suite creates randomly named databases, runs real migrations and tRPC procedures with synthetic users, then drops its databases. Run `pnpm exec vitest run server/accounts.integration.test.ts server/deals.integration.test.ts server/deals.ui.test.ts server/state_machine.test.ts server/deals.pin.test.ts` from the repository root. Check that the integration suite ran. To include TLS verification, enable TLS on that cluster with a trusted test certificate for DNS `localhost` only and set `BORROWBOX_TEST_CA` to the test CA PEM path. Leave `DATABASE_CA_FILE` unset for plaintext fixture URLs. The test configuration clears the application database URL. Token revocation runs inside the isolated account suite.

For a change to browsing, test a narrow screen, keyboard navigation, both themes, and listings with missing photos. Check an empty result separately from a failed request. For a deal change, test both participants in separate sessions.

## Deployment

The existing Render service deploys from GitHub `main`. The application runs as one Node web service. A compatible clean build uses `pnpm install --frozen-lockfile && pnpm build` and starts with `pnpm start`. Set build-time and runtime variables in the service environment. Use persistent media storage if photos must survive redeployments.

After deployment, open [the marketplace](https://borrowbox-last.onrender.com/marketplace), check that the assets load, and verify that a known listing appears at its exact price and disappears below that cap. A successful HTML response alone does not establish that PostgreSQL is reachable.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Listings fail to load | Check the response for `items.getAll`, the Express process, and PostgreSQL connectivity. An empty result is a successful query with no matches. |
| Sign-in fails | Check the verified student email, provider availability, reviewed UUID mapping, reservation key and migration status. Rebuild after changing browser environment variables. |
| A photo uploads but the listing fails | Check the listing requirements and review status. For an upload error, check the image limits, Vision and storage configuration, and the request ID in server logs. |
| A listing request reaches its limit | A confirmed campus account allows five creation attempts per hour. Wait for the quota to reset. WhatsApp verification is disabled. Use deal chat for pickup. |
| The UPI code is missing | Check buyer confirmation, the seller’s UPI ID and payee name, and the deal tag secret. |

## Contributing and support

Start with the [architecture guide](ARCHITECTURE.md) for the request flow, API boundaries, and database tables. The [search migration plan](docs/SEARCH_MIGRATION_PLAN.md) describes potential future work. Current search uses PostgreSQL.

Open a focused pull request with the checks you ran and screenshots for visible changes. Use [GitHub Issues](https://github.com/Immortal-Ninja-1956/BorrowBox/issues) for bugs. Report security issues privately to `security@borrowbox.dev` and follow the [secret rotation plan](docs/SECRET_ROTATION_PLAN.md) for exposed credentials.

Maintained by [Immortal-Ninja-1956](https://github.com/Immortal-Ninja-1956). The project declares the MIT license in [package.json](package.json).
