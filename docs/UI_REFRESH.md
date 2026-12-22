# BorrowBox interface checkpoint

Updated 23 December 2026. [Light homepage](home-light.png) · [Dark homepage](home-dark.png)

## Where to start

The marketplace was revised after the homepage release. [Desktop](marketplace-desktop.png) · [Phone layouts](marketplace-mobile.png) · [Dark theme](marketplace-dark.png). These local previews use sample data, including a short book listing without a photo to reflect the public inventory.

- Listings use horizontal rows with aligned rupee amounts. On small screens, the price moves below the title, and filters open in a dialog.
- Share a filtered view with a link such as `/marketplace?category=Books&condition=Good,New&min=100&max=500`. Prices include both limits. Selecting multiple conditions matches any selected value. The database applies these filters before pagination. No schema change is required.
- The marketplace update passed the full test suite, including the previously unavailable database tests. A read-only check also confirmed that a ₹300 book in good condition matched the exact price range and fell outside the ₹299.99 cap.

## Project setup

- The product uses BorrowBox as named in the README. Older architecture notes refer to CampusCart. The site is for VIT Chennai students.
- The app keeps React, Wouter, Tailwind, Radix and tRPC. No new packages or languages were installed. The Windows checkout had broken pnpm junctions after a folder move. Their targets now point to the existing packages inside node_modules.
- Run `npm run dev` for the integrated application with configured services. Vite on its own serves the interface without the API, so a listings error is expected in that preview.

## Design and implementation

- Shared colors, type, focus outlines and reduced motion live in `client/src/index.css`. Light is the default. The theme switch preserves an existing preference. Shared controls are in `client/src/components/ui`.
- `App.tsx` provides the skip link, main landmark, route focus and lazy loading. `Navbar.tsx` owns desktop and mobile navigation. Keep buttons for actions and links for destinations.
- The homepage illustration and logo live under `client/public`. `CategoryArt.tsx` holds the six illustrated category links' icons. The category names match marketplace filters. Try `/marketplace?category=Books&q=physics`.
- Marketplace search, item details and reporting use the existing API. Search suggestions reuse the current results. Filters are part of the URL. Empty and failed requests have separate messages.
- Sign-in and registration share `AuthCard.tsx`. Create and edit share `ItemForm.tsx`. The dashboard separates selling and buying. Chat, rating and payment controls retain the existing transaction flow.

## Verification and remaining work

- TypeScript, production build and tracked diff whitespace checks passed. Route splitting reduced the main JavaScript chunk from 1,030 kB to 645 kB (190 kB compressed). Vite still warns about the main chunk.
- The full run timed out on both tests in `server/auth.logout.test.ts` when PostgreSQL returned EAUTHQUERY. The remaining 108 tests passed with `npm run test -- --exclude server/auth.logout.test.ts`, including four new React rendering checks in `server/ui.test.ts`. Rerun `npm test` with a working test database.
- Local Chrome renders covered both homepage themes, phone-width layouts, sign-in, registration, category selection and API failure. Temporary sample data covered populated marketplace results, listing details, the listing form and dashboard. No demo data or test routes ship.
- Before release, check keyboard-only and screen-reader use, browser zoom, and real phone layouts. Test two student accounts through login, upload moderation, chat, delivery, UPI, PIN and reviews in staging. Check administrator permissions separately. Visual checks do not establish WCAG conformance.
