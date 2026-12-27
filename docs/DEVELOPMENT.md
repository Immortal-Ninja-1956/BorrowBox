# BorrowBox development guide

[Overview](../README.md) · [Configuration](#configure-services) · [Checks](#development-checks) · [Troubleshooting](#troubleshooting) · [Operations](OPERATIONS.md)

## Prepare the checkout

Use Node.js 22.12+ or Node.js 24 and pnpm 10.34.10. Enable Corepack where available or install that exact pnpm release separately. Check `pnpm --version` before installing.

Use `pnpm-lock.yaml` as the only lockfile in development, CI and hosting. Use a clean checkout when switching from npm. The [package manifest](../package.json) pins the package manager and applies a [Wouter patch](../patches/wouter@3.7.1.patch). npm installs omit that patch. For dependency changes, regenerate the lock with the pinned pnpm, review the diff, run `pnpm audit` and verify a clean frozen install. Keep the scoped esbuild and glob overrides until the Drizzle Kit loader and the Vision client's rimraf dependency resolve patched versions on their own.

From PowerShell, run the following for a fresh checkout. If you already have a local `.env`, keep it.

```powershell
git clone https://github.com/Immortal-Ninja-1956/BorrowBox.git
Set-Location BorrowBox
pnpm install --frozen-lockfile
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

## Configure services

Use a development database and Supabase project. [The environment template](../.env.example) is a starting point. Supply the required settings below to the root `.env`. Vite embeds `VITE_*` values in the browser bundle, so only use public client values there.

| Variable | When it is needed |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection for listings, accounts, deals and Drizzle commands. Integration tests use a separate `BORROWBOX_TEST_URL`. |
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

For new development secrets, run the command below three times and use a different output for each deal secret and the account reservation key. Keep the values out of Git. Startup validates the three secrets, checks account reservations and authenticates stored PINs. Before changing keys or upgrading existing deals, follow the [rotation and rollback procedure](SECRET_ROTATION_PLAN.md).

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use verified VIT Google enrollment. Keep password access and recovery for eligible existing accounts. Configure exact redirects for `/login`, `/verify-email` and `/reset-password`. Review the [account migration and session policy](ACCOUNT_LIFECYCLE.md) and verify the [Before User Created hook](../ops/supabase/before-user-created.sql) before opening registration.

## Start the development server

Use a single PostgreSQL URL with an explicit user and database. Percent-encode credentials. Remote and production connections require a password and always validate the certificate chain and host against Node's roots or the configured CA. Use the certificate's DNS name. Only exact `localhost` or `127.0.0.1` outside production permits plaintext. Omit query parameters or use `sslmode=verify-full`. Legacy `require` also verifies identity. Only local plaintext accepts `disable`. Setting a CA forces TLS. Drizzle uses the same trust policy.

> [!WARNING]
> Use the following commands only with a new, empty development database. For an existing database, review the [upgrade procedure](OPERATIONS.md#upgrading-an-existing-deals-database) first.

Verify the target of `DATABASE_URL` and run the committed migrations.

```sh
pnpm exec drizzle-kit migrate
pnpm dev
```

Open the URL printed by Express, normally [127.0.0.1:3000](http://127.0.0.1:3000). Development binds to IPv4 loopback and accepts only `localhost` and `127.0.0.1` as HTTP hosts. Use local port forwarding for remote development. Express mounts Vite, HMR and the API on the same port. Running Vite alone can display the interface while requests to `/api/trpc` fail.

## Development checks

| Command | Purpose |
| --- | --- |
| `pnpm check` | Run TypeScript without emitting files. |
| `pnpm test` | Run Vitest. Integration tests create their own disposable databases. |
| `pnpm exec vitest run server/marketplace.test.ts server/ui.test.ts` | Check filter parsing, API forwarding, and rendered accessibility attributes. |
| `pnpm build` | Build the browser assets in `dist/public` and the Node entry point in `dist/index.js`. |
| `pnpm start` | Serve the built application in production mode. Requires `FRONTEND_URL`. |
| `pnpm format` | Format the repository with Prettier. This rewrites files. |

The [deal](../server/deals.integration.test.ts) and [account](../server/accounts.integration.test.ts) integration suites run only when `BORROWBOX_TEST_URL` is set to a disposable local PostgreSQL cluster in the form `postgresql://USER:PASSWORD@127.0.0.1:PORT/postgres`. Use a role that can create databases. Each suite creates randomly named databases, runs real migrations and tRPC procedures with synthetic users, then drops its databases. Run `pnpm exec vitest run server/accounts.integration.test.ts server/deals.integration.test.ts server/deals.ui.test.ts server/state_machine.test.ts server/deals.pin.test.ts` from the repository root. Check that the integration suite ran. To include TLS verification, enable TLS on that cluster with a trusted test certificate for DNS `localhost` only and set `BORROWBOX_TEST_CA` to the test CA PEM path. Leave `DATABASE_CA_FILE` unset for plaintext fixture URLs. The test configuration clears the application database URL. Token revocation runs inside the isolated account suite.

For a change to browsing, test a narrow screen, keyboard navigation, both themes, and listings with missing photos. Check an empty result separately from a failed request. For a deal change, test both participants in separate sessions.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Listings fail to load | Check the response for `items.getAll`, the Express process, and PostgreSQL connectivity. An empty result is a successful query with no matches. |
| Sign-in fails | Check the verified student email, provider availability, reviewed UUID mapping, reservation key and migration status. Rebuild after changing browser environment variables. |
| A photo uploads but the listing fails | Check the listing requirements and review status. For an upload error, check the image limits, Vision and storage configuration, and the request ID in server logs. |
| A listing request reaches its limit | A confirmed campus account allows five creation attempts per hour. Wait for the quota to reset. WhatsApp verification is disabled. Use deal chat for pickup. |
| The UPI code is missing | Check buyer confirmation, the seller’s UPI ID and payee name, and the deal tag secret. |
