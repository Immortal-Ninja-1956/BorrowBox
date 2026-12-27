<p align="center">
  <img src="client/public/box.svg" width="72" height="72" alt="">
</p>

<h1 align="center">BorrowBox</h1>

<p align="center">
  <strong>The student marketplace for VIT Chennai</strong><br>
  Find a secondhand textbook, sell a spare calculator, and arrange pickup on campus.
</p>

<p align="center">
  <a href="https://github.com/Immortal-Ninja-1956/BorrowBox/actions/workflows/verify.yml"><img src="https://github.com/Immortal-Ninja-1956/BorrowBox/actions/workflows/verify.yml/badge.svg?branch=main" alt="Verify BorrowBox on main"></a>
  <a href=".github/workflows/verify.yml"><img src="https://img.shields.io/badge/Node.js-24-397642?logo=nodedotjs&amp;logoColor=white" alt="Node.js 24"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/pnpm-10.34.10-AC5600?logo=pnpm&amp;logoColor=F9AD33" alt="pnpm 10.34.10"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/license-MIT-6544DD" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://borrowbox-last.onrender.com/marketplace"><strong>Browse the marketplace</strong></a> ·
  <a href="#tech-stack">Tech stack</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="https://github.com/Immortal-Ninja-1956/BorrowBox/issues">Report a bug</a>
</p>

<a href="https://borrowbox-last.onrender.com/marketplace">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.png">
    <img src="docs/home-light.png" width="100%" alt="BorrowBox homepage with an illustrated box of campus essentials and six marketplace categories">
  </picture>
</a>

<p align="center">
  <a href="docs/marketplace-desktop.png">Desktop marketplace</a> ·
  <a href="docs/marketplace-mobile.png">Mobile filters and item details</a> ·
  <a href="docs/marketplace-dark.png">Dark mode</a>
  <br><sub>Previews use sample listings.</sub>
</p>

## How it works

Anyone can browse. Students join with a verified `@vitstudent.ac.in` Google account to post listings, chat and track deals.

- **Find an item.** Press <kbd>Ctrl</kbd> + <kbd>K</kbd> or <kbd>⌘</kbd> + <kbd>K</kbd> to search. Filter by price, category and condition, then share the URL. Try [books up to ₹500](https://borrowbox-last.onrender.com/marketplace?category=Books&max=500).
- **List something.** Add a description, condition and optional photo. BorrowBox can suggest a price based on past sales. Admins can review listings flagged by the text or photo checks.
- **Meet on campus.** Select **I’m interested** and agree on a pickup in deal chat without sharing a phone number. Track purchases and sales in the [dashboard](https://borrowbox-last.onrender.com/dashboard).
- **Complete the exchange.** After handover, the buyer confirms receipt and pays the seller directly. If the seller has added UPI details, the buyer can scan a QR code. The seller enters the buyer’s PIN to [complete the deal](ARCHITECTURE.md#deal-lifecycle). BorrowBox cannot verify bank settlement.

## Tech stack

Express serves the React app and its typed API from one Node.js service. Supabase handles sign-in. The server checks permissions before reading or writing marketplace data in PostgreSQL.

| Layer | Technologies |
| --- | --- |
| [Frontend](client/src) | ![React 19](https://img.shields.io/badge/React%2019-242038?style=flat&logo=react&logoColor=61DAFB) ![TypeScript](https://img.shields.io/badge/TypeScript-242038?style=flat&logo=typescript&logoColor=5DA9FF) ![Vite](https://img.shields.io/badge/Vite-242038?style=flat&logo=vite&logoColor=B39BFF) ![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-242038?style=flat&logo=tailwindcss&logoColor=38BDF8) |
| [API](server/routers.ts) | ![Node.js](https://img.shields.io/badge/Node.js-242038?style=flat&logo=nodedotjs&logoColor=83CD65) ![Express](https://img.shields.io/badge/Express-242038?style=flat&logo=express&logoColor=white) ![tRPC](https://img.shields.io/badge/tRPC-242038?style=flat&logo=trpc&logoColor=65B3FF) ![Zod](https://img.shields.io/badge/Zod-242038?style=flat&logo=zod&logoColor=78B7F5) |
| [Data](drizzle/schema.ts) & [auth](server/_core/auth.ts) | ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-242038?style=flat&logo=postgresql&logoColor=76B7E5) ![Drizzle ORM](https://img.shields.io/badge/Drizzle%20ORM-242038?style=flat&logo=drizzle&logoColor=C5F74F) ![Supabase Auth](https://img.shields.io/badge/Supabase%20Auth-242038?style=flat&logo=supabase&logoColor=3ECF8E) |
| [Photos](server/upload.ts) | ![Sharp](https://img.shields.io/badge/Sharp-242038?style=flat&logo=sharp&logoColor=99CC00) ![Cloudinary](https://img.shields.io/badge/Cloudinary-242038?style=flat&logo=cloudinary&logoColor=90A7FF) ![Google Cloud Vision](https://img.shields.io/badge/Google%20Cloud%20Vision-242038?style=flat&logo=googlecloud&logoColor=65ABFF) |
| [Testing](.github/workflows/verify.yml) & [hosting](docs/OPERATIONS.md#deployment) | ![Vitest](https://img.shields.io/badge/Vitest-242038?style=flat&logo=vitest&logoColor=B7DC60) ![GitHub Actions](https://img.shields.io/badge/GitHub%20Actions-242038?style=flat&logo=githubactions&logoColor=62AEFF) ![Render](https://img.shields.io/badge/Render-242038?style=flat&logo=render&logoColor=white) |

## Quickstart

Use **Node.js 24** or **22.12+** with **pnpm 10.34.10**. You’ll also need a development PostgreSQL database and a Supabase project.

```sh
git clone https://github.com/Immortal-Ninja-1956/BorrowBox.git
cd BorrowBox
pnpm install --frozen-lockfile
```

Copy [`.env.example`](.env.example) to `.env` if needed. Follow the [configuration guide](docs/DEVELOPMENT.md#configure-services) to set up the database, Supabase and three independent server secrets.

> [!IMPORTANT]
> Run the commands below only after confirming that `DATABASE_URL` points to a **new, empty development database**. For an existing database, follow the [upgrade guide](docs/OPERATIONS.md#upgrading-an-existing-deals-database).

```sh
pnpm exec drizzle-kit migrate
pnpm dev
```

Open the address printed by Express, usually [127.0.0.1:3000](http://127.0.0.1:3000).

## Documentation

| I want to… | Start here |
| --- | --- |
| Understand the code | [Architecture](ARCHITECTURE.md) · [Deal lifecycle](ARCHITECTURE.md#deal-lifecycle) · [Interface notes](docs/UI_REFRESH.md) |
| Work on search | [PostgreSQL filters](ARCHITECTURE.md#marketplace-search) · [Future search options](docs/SEARCH_MIGRATION_PLAN.md) |
| Run checks or debug locally | [Development guide](docs/DEVELOPMENT.md) · [Tests](docs/DEVELOPMENT.md#development-checks) · [Troubleshooting](docs/DEVELOPMENT.md#troubleshooting) |
| Review access and privacy | [Accounts and sessions](docs/ACCOUNT_LIFECYCLE.md) · [Campus verification](docs/CAMPUS_VERIFICATION.md) · [Photo access](docs/INTEGRITY_UPGRADE.md#photo-delivery-and-retention) |
| Prepare a release | [Operations](docs/OPERATIONS.md) · [Release gates](ops/PHASE-7D.md) · [Recovery](ops/RECOVERY.md) |

## Contributing

[Open an issue](https://github.com/Immortal-Ninja-1956/BorrowBox/issues) with steps to reproduce the problem. For pull requests, describe the change, list the checks you ran and include screenshots for visible changes.

Report security issues privately to [security@borrowbox.dev](mailto:security@borrowbox.dev). For exposed credentials, follow the [secret rotation guide](docs/SECRET_ROTATION_PLAN.md).

---

Maintained by [Immortal-Ninja-1956](https://github.com/Immortal-Ninja-1956) · [MIT license](package.json)
