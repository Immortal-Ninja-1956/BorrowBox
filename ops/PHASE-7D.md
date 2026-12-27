# Phase 7D release review

**Review only. Keep production on hold.** The owner deferred [authentication edge cases](PHASE-7C.md#deferred-authentication-verification) on 2026-12-27. Completed hosted checks stand. Deferral leaves the remaining cases open and changes no access rule.

## Media and moderation

**Live verification is blocked.** There is no verified disposable Cloudinary environment or isolated, billing-enabled Vision project available to this run. The staging launcher supplies neither integration. The local application configuration belongs to the existing environment and cannot serve as a test target. No cloud assets were accessed, no Vision units consumed and no provider or billing settings changed.

| Boundary | Evidence | Required hosted evidence |
| --- | --- | --- |
| Cloudinary delivery | An offline exercise with the installed SDK generated a signed authenticated WebP URL, rejected a different storage namespace and disabled redirects. The fetch was intercepted. | Verify provider-side authenticated delivery of a new disposable upload. Require successful signed retrieval and failed unsigned retrieval of the original and derivatives. |
| Application access | [Photo delivery](../server/photoDelivery.ts) checks current visibility and authorization before origin fetch or conditional response. | Prove owner, independent reviewer and unrelated-user access decisions. Verify published thumbnails revalidate and withdrawal rejects the old ETag. |
| Moderation | [Vision](../server/vision.ts) requests SafeSearch, labels, image properties, text and face detection. [Upload](../server/upload.ts) returns 503 on checker unavailability before registration. Rejected images can still be stored for review. | Use a unique textbook image and unrelated image. Compare fresh provider activity with the actual decisions. Require invalid and unavailable decisions to block ordinary publication. |
| Retention | [Cleanup](../server/media.ts) retains referenced photos and rechecks candidates under lock. The scheduler runs every 15 minutes. | Use a new unreferenced test asset only. After the first unused mark and more than 24 hours, confirm removal on a later sweep, including the registry entry and cached variants. |

Google's [Vision setup](https://docs.cloud.google.com/vision/docs/setup) requires enabled billing. The [pricing table](https://cloud.google.com/vision/pricing) lists a free tier for the first 1,000 monthly units of each feature used here. Two uncached images request five features each. Available quota, existing use and other charges are unverified. A free allowance alone cannot establish a zero-cost run. Do not activate billing or use a paid fallback.

Use a disposable Cloudinary environment distinct from both historical namespaces. Check remaining storage, transformations and delivery allowance before any upload. Follow [Cloudinary access controls](https://cloudinary.com/documentation/control_access_to_media) and [cache invalidation](https://cloudinary.com/documentation/invalidate_cached_media_assets_on_the_cdn). A healthy readiness endpoint cannot establish provider readiness. The app can select local storage without cloud settings and refuse uploads without Vision credentials.

## Production reconciliation

On 2026-12-27 at 07:35:56 UTC, the [legacy aggregate query](supabase/reconcile-legacy.sql) ran through the verified production pooler. One repeatable-read, read-only transaction checked the target and visibility, used bounded timeouts and rolled back. No row-level data, addresses, UUIDs, object URLs, keys or credentials were exported. This inventory supplements the previous schema and recovery work.

| Area | Observation | Decision |
| --- | --- | --- |
| Accounts | 3 app users, 6 Auth subjects. Each app address has one normalized candidate. 3 Auth subjects have no app address match. | No automated bindings, account creation, merging or deletion. Review historical local ID and UUID evidence privately in both directions. |
| Eligibility | 2 institutional candidates have verified Google identity evidence. 1 also has a password identity. 1 app account is outside the domain. | Keep the ineligible account blocked. Resolve its ownership and retention independently. All 3 historical mappings await review. |
| Obligations | No privileged or banned app users, no unverified local flags and no parties to nonterminal deals. | Preserve roles, historical transactions and ownership. Absence of open deals does not authorize account changes. |
| Reviews | 2 legacy pending proposals. The old schema lacks origin and revision evidence. | Keep both pending until a separately authorized disposition. Request fresh submissions if provenance cannot be established. |
| BB-N001 | 5 distinct cloud references across 2 environments, including 2 pending-review references. No conflicting owners per exact URL or other nonempty URL types. Earlier inventory found a 4/1 split and 3 nonvisible listing references. | An application reference does not prove cloud ownership or privacy. Preserve all originals. Verify both environments and reconcile public copies, versions, derivatives and caches before any cutover. |

The [account resolver](../server/accounts.ts) blocks automatic first registration while any legacy subject remains unmapped. Mapping only the two VIT candidates would leave that gate closed. Never use an address match, a fabricated subject or an eligibility exception to clear it. No production UUIDs have been assigned by this review.

## Integration and promotion

- The published application head `24b6c095c8` had a successful GitHub Actions run. The observed main tip `a29a63d0cd` has the same tree as the common ancestor. The application head is 45 commits ahead and one commit behind. A tree match does not reconcile history. Recheck CI on the exact proposed head and integration result after any new commit.
- The recorded production journal was empty on a populated database. Rehearsal aligned the equivalent 0001 baseline and applied 0002–0011. The [production change plan](PHASE-7C.md#d-production-change-plan-separate-approval-required) requires a fresh comparison under a writer freeze and separate owner and runtime credentials. Never run the initial migration over the existing tables.
- The production runtime needs the restricted role and policies, verified CA, transaction-local time limits, matching browser and server projects, the bound enrollment hook and stable protected keys. Confirm PIN and deal-tag continuity and reservation-key history privately. No historical timestamp shift is justified.
- The [portable archive restore](RECOVERY.md) on encrypted storage remains open. Recovery must cover the database, Auth, secrets, provider configuration and media together. Preserve prior backups. A code rollback alone cannot undo account, media or secret transitions.
- Keep BB-059 open for mobile performance evidence. Record deferred authentication cases separately from the completed run. Compare current Render settings with the planned health path, proxy trust and automatic deployment behavior. On-commit deployment was reported enabled. Obtain explicit approvals for production changes, merge and deployment before crossing any of those boundaries.
