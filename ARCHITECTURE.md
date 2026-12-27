# BorrowBox architecture

BorrowBox runs as one Node.js service. Express serves a React application, a typed API, and an image upload endpoint. PostgreSQL holds marketplace data. Supabase Auth manages student sign-in. See the [development guide](docs/DEVELOPMENT.md) for setup and environment variables and the [operations guide](docs/OPERATIONS.md) for deployment.

## Runtime

```mermaid
flowchart LR
    Browser["React and Wouter"] -->|Sign-in and refresh| Auth["Supabase Auth"]
    Browser -->|Pages and assets| App["Express"]
    Browser -->|"/api/trpc"| App
    Browser -->|"POST /api/upload"| App
    App -->|Verify token| Auth
    App --> API["tRPC procedures"]
    App --> Upload["Multer"]
    Upload --> Media["Cloudinary or local uploads"]
    Upload -->|Photo checks| Vision["Google Cloud Vision"]
    API --> Data["Drizzle ORM"]
    App --> Cleanup["Scheduled deal cleanup"]
    Cleanup --> Data
    Data --> DB[("PostgreSQL")]
```

[The server entry point](server/_core/index.ts) loads environment variables, configures CORS, Helmet, body parsing, and rate limits, then mounts the application routes. The server tries `PORT` or 3000 first and checks up to 20 consecutive ports.

- **Development** — `pnpm dev` runs the Express entry point under `tsx watch`. [Vite middleware](server/_core/vite.ts) serves the client through that same HTTP server.
- **Production** — `pnpm build` writes Vite assets to `dist/public` and bundles the server with esbuild into `dist/index.js`. External Node packages remain runtime dependencies. Express serves static files and falls back to `index.html` for client routes. Production startup requires `FRONTEND_URL`.
- **HTTP routes** — `/api/trpc` handles typed calls. `POST /api/upload` accepts multipart form data. `/uploads` serves local files. `/sitemap.xml` includes open, non-deleted listings.

## Client structure

[main.tsx](client/src/main.tsx) creates the TanStack Query client and tRPC batch link. Both ends use SuperJSON and support up to 20 calls per batch. [Operation limits](docs/CAMPUS_VERIFICATION.md) apply separately to each call after authorization. [App.tsx](client/src/App.tsx) owns the route switch, lazy page imports, theme, skip link, route focus, and reduced-motion configuration. [Navbar.tsx](client/src/components/Navbar.tsx) provides desktop and mobile navigation.

| Routes | Responsibility |
| --- | --- |
| `/`, `/marketplace`, `/item/:id` | Campus landing page, public search, and listing details. The homepage redirects signed-in students to browsing except at `#how-it-works`. |
| `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` | Supabase account access and recovery. Sign-in and registration share [AuthCard](client/src/components/AuthCard.tsx). |
| `/create-post`, `/edit-post/:id` | Listing creation and editing share [ItemForm](client/src/components/ItemForm.tsx). |
| `/dashboard`, `/confirm/:dealId` | Selling, buying, deal history, handover confirmation, and payment steps. |
| `/profile`, `/user/:id` | Account settings and public seller details. |
| `/admin` | User management, reports, rejected listings, and audit history. |

## Authentication and permissions

1. [The browser client](client/src/lib/supabase.ts) persists the Supabase session in local storage. The [session store](client/src/lib/sessionStore.ts) binds API requests to the active identity. Ordinary browser requests use its bearer token and omit cookies. Switching accounts replaces both providers and clears cached queries, mutations and private component state.
2. [Request authentication](server/_core/auth.ts) accepts only bearer credentials. Supabase verifies the token. Its subject, session ID and expiry must be present and valid. A non-anonymous user must have a confirmed institutional email. [Account resolution](server/accounts.ts) checks the immutable UUID, legacy and session revocation records, ban and deletion state. Verified address changes keep the original local ID, subject to collision and reservation checks.
3. [Context creation](server/_core/context.ts) supplies the request, response, and user to tRPC. [Procedure middleware](server/_core/trpc.ts) distinguishes public, signed-in, and admin operations. Individual procedures check ownership or deal participation. [Response schemas](server/responses.ts) project session, profile and transaction data for each view. Unexpected errors carry a request ID for matching sanitized server logs.
4. The [authorization gate](client/src/components/AuthorizationGate.tsx) waits for `auth.me` in the current query client before mounting signed-in routes. [Session lifecycle](client/src/lib/sessionLifecycle.ts) discards account data on logout and calls `auth.clearSession` with the departing bearer. Standalone logout authenticates the provider session without provisioning or requiring marketplace access. The server retains a hash of the session ID across token rotations. The browser requests provider sign-out for that session and warns on incomplete cleanup.
5. Profile deletion requires explicit confirmation. A transaction locks the user against new obligations, retires unsold inventory, clears personal profile fields and permanently denies the subject. See [account lifecycle](docs/ACCOUNT_LIFECYCLE.md) for retained records, reconciliation and recovery.

The VIT Chennai label describes the intended community. Access checks use the student email domain. The listing query has no separate campus or distance filter.

## Marketplace search

[Marketplace.tsx](client/src/pages/Marketplace.tsx) keeps the applied search in the URL. [The filter parser](client/src/lib/marketplace.ts) converts that URL into an `items.getAll` input. [MarketplaceFilters](client/src/components/MarketplaceFilters.tsx) renders the desktop sidebar and mobile dialog.

| URL parameter | API input | Meaning |
| --- | --- | --- |
| `q` | `search` | Trimmed text. PostgreSQL searches the English full-text vector of title and description. |
| `category` | `category` | Books, Electronics, Furniture, Clothing, Sports, or Other. An absent or unrecognized category selects all. |
| `min`, `max` | `minPrice`, `maxPrice` | Inclusive rupee bounds. Either bound can be omitted. The UI rejects an inverted range and accepts up to two decimal places. |
| `condition` | `conditions` | Comma-separated subset of New, Like New, Good, Fair, Poor. An item can match any selected condition. |
| `sort` | `sortBy` | `newest` by default, or `oldest`, `price-low`, `price-high`. |
| `mine=1` | `sellerId` | The client supplies the current user’s ID when signed in. This is a public listing filter, not an authorization check. |

For example, `/marketplace?category=Books&max=500&condition=Good,Like+New&sort=price-low` requests books priced at ₹500 or less in either selected condition, cheapest first.

```mermaid
sequenceDiagram
    participant UI as Marketplace
    participant Cache as TanStack Query
    participant API as items.getAll
    participant DB as PostgreSQL
    UI->>UI: Debounce search for 300 ms and update URL
    UI->>Cache: Look up pages using normalized filters
    alt Fresh cached pages
        Cache-->>UI: Return existing pages
    else Fetch a page
        Cache->>API: Filters, limit 12, offset
        API->>DB: Apply predicates, join seller, sort, read up to 13 rows
        DB-->>API: Matching rows
        API-->>Cache: Up to 12 items and nextOffset
        Cache-->>UI: Render accumulated pages
    end
```

- **Query behavior.** The infinite query uses a 30-second stale time. Suggestions reuse up to five loaded results after two characters. The listing link carries the current search in navigation state so the detail page can reconstruct the return URL.
- **Database behavior.** [getPagedItems](server/db.ts) selects `OPEN` items whose `deletedAt` is null, applies filters, and joins the seller in one query. Sorting uses the numeric price or creation time with item ID as a tie-breaker. Offset pagination can still shift when listings change between requests.
- **Result counts.** The server reads one extra row to decide whether another page exists. `nextOffset` is null at the end. While more pages exist, the count describes loaded rows. There is no separate total-count query.
- **Presentation.** Desktop rows align prices and show a description excerpt. Mobile rows put prices below titles. [ListingImage](client/src/components/ListingImage.tsx) handles missing or failed images on both browse and detail pages. Failed requests expose a retry action distinct from an empty result.

The schema declares a GIN index for full-text search plus indexes for status, category, seller, and creation time. The [search migration plan](docs/SEARCH_MIGRATION_PLAN.md) describes a possible external search service. Production search currently uses PostgreSQL.

## Listing publication and moderation

1. [The upload route](server/upload.ts) authenticates and bounds a single multipart photo. Sharp verifies the still image, applies orientation, removes metadata and produces WebP. [Vision](server/vision.ts) checks those bytes using the hash caches and Google Cloud Vision. If moderation is unavailable, the upload stops.
2. [The registry](server/media.ts) records the owner, generated storage key and decision. [Storage](server/storage.ts) writes the normalized photo locally or to Cloudinary. The browser uses the returned ID for attachment. The API also recognizes the exact registered URL for older clients. Legacy references can remain on the same listing.
3. The listing procedure checks ownership and text moderation. Listing and review writes lock the media record before attachment. Pending reviews retain rejected photos. An edit records its listing ID and revision. A pending approval must still match the seller, listing and revision. The text override is cleared on text changes. See [delivery and retention](docs/INTEGRITY_UPGRADE.md). The cleanup job checks references under lock before claiming unused files and retries failed removals. Reports against published items use `item_reports`.
4. Confirmed campus accounts can submit five listing attempts per hour. The [WhatsApp challenge service](server/whatsapp.ts) has no delivery provider. Both legacy verification routes refuse requests. Profile and listing flows require no phone number, and seller contact stays in deal chat.
5. Price suggestions use the exact median of matched `PAID` snapshots. Only these deals count as completed. Unrated profiles have a null score. The query starts with title and category, then tries title alone and finally category alone. The seller chooses whether to use the suggestion.

## Deal lifecycle

The following diagram describes the usual interface flow. [The router](server/routers.ts) checks the actor for each operation. [Shared lifecycle rules](shared/dealLifecycle.ts) define allowed transitions for both the interface and server. [The database layer](server/db.ts) locks the listing first, reads the deal again under lock and commits status, event history and inventory together. A PostgreSQL partial unique index allows at most one `PAID` deal per listing.

```mermaid
sequenceDiagram
    participant Buyer
    participant API as BorrowBox
    participant Seller
    Buyer->>API: Express interest in an open item
    API-->>Buyer: OPEN deal with a snapshot of the price
    Buyer->>Seller: Arrange pickup through deal chat
    Seller->>API: Mark meetup arranged (Shipped)
    Seller->>API: Mark item handed over (DELIVERED)
    Buyer->>API: Confirm receipt (CONFIRMED)
    API-->>Buyer: UPI QR when seller payment details exist
    Buyer->>Seller: Pay externally and share the deal PIN
    Seller->>API: Confirm the PIN
    API->>API: Set deal PAID and item SOLD together
```

- **Reservation.** Moving a deal to `Shipped` or `DELIVERED` updates the item and cancels competing open deals. `Shipped` is the stored label for a campus meetup. `Contacted` also exists in the schema.
- **Confirmation.** `deals.confirmDelivery` requires the buyer and a `DELIVERED` deal. The buyer confirmation page polls with increasing intervals and stops on `PAID` or `CANCELLED`. The UPI QR uses the seller’s payment details, the deal amount, and a transaction note tag.
- **Completion.** After the buyer confirms receipt, the buyer can explicitly reveal the [deal PIN](server/pin.ts). The first successful reveal records the view. Both seller-side `deals.confirmWithPin` and buyer-side `deals.markPaid` require a confirmed receipt on a delivered listing. Both use the same locked sale transition in `finishSale`. Neither path queries a bank for settlement.
- **Suspended payments.** `DISPUTED` and `NEEDS_ATTENTION` pause PIN access and both completion paths. Only an administrator outside the deal may cancel or reopen it after reviewing the current evidence status and supplying an audit reason. Reopening rotates the PIN and clears the old receipt and QR. The seller marks delivery again and the buyer confirms receipt again. The previous receipt cannot authorize payment.
- **Disputes.** Three failed PIN attempts lock that deal’s PIN. Either participant can raise a dispute on a nonterminal deal. A single transaction sets `DISPUTED`, records the event and dispute count, replaces the PIN, and resets the view, attempt count and deal lock. The three-dispute maximum still applies. A buyer can submit one 12-digit UTR for a `PAID` or `DISPUTED` deal. It remains immutable across recovery. The administrator queue displays only the submission timestamp.
- **History and reviews.** The transition helper writes `deal_events` when the status changes. Participant cancellation, administrator cancellation and expiry reopen eligible inventory when no reservation, freeze or sale remains. Sold and deleted listings stay unavailable. Completed deals support reviews. Stored trust scores can be recomputed by an administrator.
- **PIN limits.** Five calls per seller per hour include successes and failures. Monitor `pin.quota` (429) for rejected calls. The fifteen-failure seller guard remains a backstop for accumulated state and is normally unreachable through this stricter quota. PIN verification locks the actor, listing and deal in order. A wrong guess commits both counters together. Only a successful seller PIN completion clears the seller failure counter. After three disputes, a new PIN lock requires manual support review. No extra dispute or automatic reset is granted.
- **Upgrade checks.** Pause writes and review unresolved historical disputes and their events before resuming handoffs. The old flow could persist a dispute without replacing its PIN. Missing PIN fields, retained view or lock timestamps and nonzero attempts are warning signs. Even clean counters cannot prove replacement. Keep uncertain deals frozen for authorized reconciliation. Never complete them or reset counts automatically.
- **Expiry.** Every 15 minutes the server attempts a transaction-scoped PostgreSQL advisory lock on the cleanup connection. It checks `OPEN` deals older than 72 hours since creation or administrator reopening and `Contacted` or `Shipped` deals older than seven days by update time. A viewed PIN, attempted PIN, or recorded UTR sends an eligible deal to `NEEDS_ATTENTION`. Otherwise cleanup cancels it.

## Data and API reference

[drizzle/schema.ts](drizzle/schema.ts) defines the PostgreSQL schema. [server/routers.ts](server/routers.ts) defines the application procedures and their Zod inputs. Use the typed client rather than copying serialized tRPC payloads.

| Area | Tables | Representative procedures |
| --- | --- | --- |
| Request limits | `operation_limits` | Per-operation PostgreSQL counters and expiry cleanup. Transport and failed bearer guards are per process. |
| Accounts and sessions | `users`, `revoked_tokens`, `revoked_sessions` | `auth.me`, `auth.clearSession`, `user.getProfile`, `user.updateProfile`, `user.deleteAccount` |
| Listings | `items`, `media_assets`, `image_vision_cache` | `items.getAll`, `items.getById`, `items.getPriceSuggestion`, `items.create`, `items.update`, `items.delete` |
| Exchanges | `deals`, `deal_events`, `user_pin_failures` | `deals.create`, `deals.updateStatus`, `deals.getEvents`, `deals.confirmDelivery`, `deals.raiseDispute` |
| Chat and reputation | `messages`, `reviews` | `messages.getByDealId`, `messages.send`, `reviews.create`, `reviews.getByUser` |
| Moderation | `item_reports`, `item_rejections`, `admin_actions` | `items.report`, `admin.getReports`, `admin.getRejections`, `admin.approveRejection`, `admin.getAuditLogs` |

Item and deal amounts use PostgreSQL `decimal(10,2)`. [Currency helpers](shared/currency.ts) validate and normalize amounts. Item deletion sets `deletedAt`, preserving references from historical deals. The public marketplace excludes those rows.

For changes to these boundaries, start with [marketplace tests](server/marketplace.test.ts), [UI rendering tests](server/ui.test.ts), [deal PIN tests](server/deals.pin.test.ts), and [state transition tests](server/state_machine.test.ts). See the [development checks](docs/DEVELOPMENT.md#development-checks) for database requirements.
