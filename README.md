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

**Arrange a pickup.** Open a listing and select **I’m interested**. Use deal chat or WhatsApp to agree on a meeting. After handover, the seller marks the item delivered and the buyer confirms receipt. When the seller has configured a UPI ID and payee name, the buyer can use the QR code to pay in a UPI app. The buyer reveals the deal PIN and the seller enters it to finish the exchange. BorrowBox records the exchange but does not verify bank settlement. See the [deal lifecycle](ARCHITECTURE.md#deal-lifecycle) for disputes and other completion paths.

## Run locally

The project uses React 19, Vite, Tailwind CSS, Express, tRPC, Drizzle ORM, and PostgreSQL. Use Node.js 22.12+ or Node.js 24 and pnpm 10. The [package manifest](package.json) pins the package manager and declares a [Wouter patch](patches/wouter@3.7.1.patch).

### 1. Prepare the checkout

From PowerShell, run the following for a fresh checkout. If you already have a local `.env`, keep it.

```powershell
git clone https://github.com/Immortal-Ninja-1956/BorrowBox.git
Set-Location BorrowBox
pnpm install --frozen-lockfile
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

### 2. Configure services

Use a development database and Supabase project. [The environment template](.env.example) is a starting point. Add any missing settings below to the root `.env`. Vite embeds `VITE_*` values in the browser bundle, so only use public client values there.

| Variable | When it is needed |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection for listings, accounts, deals, Drizzle commands, and database tests. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Supabase project URL and public anonymous key for the browser and server. Set both before building. |
| `PIN_ENCRYPTION_KEY` | Deal creation and PIN retrieval. Supply 32 random bytes encoded as 64 hexadecimal characters. |
| `DEAL_HMAC_SECRET` | Separate secret used to generate the deal tag in UPI transaction notes. |
| `GOOGLE_PROJECT_ID`, `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY` | Google Cloud Vision service account for photo moderation. Without it, photo checks can block publication. |
| `CLOUDINARY_URL` | Cloudinary storage. The alternative is to set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` together. Without either configuration, uploads use the local `uploads/` directory. |
| `FRONTEND_URL` | Required in production. Set the public origin, such as `https://borrowbox-last.onrender.com`. |
| `PORT` | Optional preferred HTTP port. Defaults to `3000`. |

For new development secrets, run the command below twice and use a different output for each deal secret. Keep the values out of Git. Changing the PIN key can make existing PINs unreadable.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Enable the sign-in methods you intend to test in Supabase Auth. Configure redirect URLs for the local and deployed origins, including the password recovery route `/reset-password`.

### 3. Prepare PostgreSQL and start the app

```sh
pnpm db:push
pnpm dev
```

The first command runs `drizzle-kit push`, which compares [the schema](drizzle/schema.ts) with the database at `DATABASE_URL` and applies changes directly. Check the target database and review proposed changes before applying them to an existing installation. The marketplace filters use existing columns and require no extra migration.

Open the URL printed by Express, normally [localhost:3000](http://localhost:3000). Express mounts Vite in development and serves the API on the same port. Running Vite alone can display the interface while requests to `/api/trpc` fail.

## Development checks

| Command | Purpose |
| --- | --- |
| `pnpm check` | Run TypeScript without emitting files. |
| `pnpm test` | Run Vitest. The [logout suite](server/auth.logout.test.ts) writes a short-lived token revocation record, so use a test database. |
| `pnpm exec vitest run server/marketplace.test.ts server/ui.test.ts` | Check filter parsing, API forwarding, and rendered accessibility attributes. |
| `pnpm build` | Build the browser assets in `dist/public` and the Node entry point in `dist/index.js`. |
| `pnpm start` | Serve the built application in production mode. Requires `FRONTEND_URL`. |
| `pnpm format` | Format the repository with Prettier. This rewrites files. |

For a change to browsing, test a narrow screen, keyboard navigation, both themes, and listings with missing photos. Check an empty result separately from a failed request. For a deal change, test both participants in separate sessions.

## Deployment

The existing Render service deploys from GitHub `main`. The application runs as one Node web service. A compatible clean build uses `pnpm install --frozen-lockfile && pnpm build` and starts with `pnpm start`. Set build-time and runtime variables in the service environment. Use persistent media storage if photos must survive redeployments.

After deployment, open [the marketplace](https://borrowbox-last.onrender.com/marketplace), check that the assets load, and verify that a known listing appears at its exact price and disappears below that cap. A successful HTML response alone does not establish that PostgreSQL is reachable.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Listings fail to load | Check the response for `items.getAll`, the Express process, and PostgreSQL connectivity. An empty result is a successful query with no matches. |
| Sign-in returns to the guest view | Check the student email domain, Supabase project settings, and the redirect origin. Rebuild after changing browser environment variables. |
| A photo uploads but the listing fails | Storage and moderation run separately. Check the Vision configuration and rejection reason. The upload endpoint accepts JPEG, PNG, GIF, and WebP with a 5 MiB request limit. |
| A second listing requires WhatsApp verification | The server limits unverified sellers to one non-deleted listing. The current OTP sender simulates delivery in development. Production delivery still needs a messaging provider. |
| The UPI code is missing | Check buyer confirmation, the seller’s UPI ID and payee name, and the deal tag secret. |

## Contributing and support

Start with the [architecture guide](ARCHITECTURE.md) for the request flow, API boundaries, and database tables. The [search migration plan](docs/SEARCH_MIGRATION_PLAN.md) describes potential future work. Current search uses PostgreSQL.

Open a focused pull request with the checks you ran and screenshots for visible changes. Use [GitHub Issues](https://github.com/Immortal-Ninja-1956/BorrowBox/issues) for bugs. Report security issues privately to `security@borrowbox.dev` and follow the [secret rotation plan](docs/SECRET_ROTATION_PLAN.md) for exposed credentials.

Maintained by [Immortal-Ninja-1956](https://github.com/Immortal-Ninja-1956). The project declares the MIT license in [package.json](package.json).
