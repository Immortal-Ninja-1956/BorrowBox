# BorrowBox identity cutover and account lifecycle

## Before upgrading

1. Stop sign-ins, writes and background jobs. Take a protected backup and test recovery on an isolated instance. Keep the current Supabase project fixed. UUIDs are scoped to that project. Moving to another project needs a separate reconciliation.
2. Match the [migration history](OPERATIONS.md#upgrading-an-existing-deals-database). On a populated database check for duplicate normalized addresses before applying [0004](../drizzle/0004_account_identity.sql). The unique index rejects collisions. Resolve ownership independently without deleting or merging history.

```sql
SELECT array_agg(id ORDER BY id) AS conflicting_ids
FROM users GROUP BY lower(btrim(email)) HAVING count(*) > 1;
```

3. Configure a separate server-only `ACCOUNT_RESERVATION_KEY` of 32 random bytes encoded as 64 hex characters. Use one stable value across instances. Keep a protected backup separate from the data. Never use a public Vite variable, a deal key or a provider key. A missing key blocks new accounts, address updates and deletion. A changed key cannot reproduce prior reservations. Restore the correct key before continuing. A mismatched active reservation prevents new reservations and automatic enrollment.
4. Apply the complete migrations in order. Schema push alone omits the identity trigger and the legacy reconciliation steps. Keep the sale index, registry and existing local IDs. The legacy deletion placeholder marks a tombstone with its previous update time as an estimate. Historical unsold inventory without outstanding deals is retired. Inspect surviving obligations and pending reviews for previously deleted users and resolve them through authorized support before reopening trading.
5. Check provider email confirmation policy, redirect origins and browser/server project alignment in a separately authorized environment. The server relies on Supabase returning an accurate email confirmation timestamp. An automatically confirmed address cannot establish actual mailbox control on its own.

## Reconcile existing accounts

The migration leaves all legacy UUIDs unset. Review the outstanding counts in a private operator session.

```sql
SELECT count(*) FILTER (WHERE "providerId" IS NULL) AS unlinked,
       count(*) FILTER (WHERE "deletedAt" IS NOT NULL AND "reservationKeyId" IS NULL) AS missing_reservations
FROM users;
```

Use evidence that ties the historical **local ID** to the immutable **Supabase user UUID**. Examples include a trustworthy historical identity record or a documented institutional ownership investigation. A matching email, current mailbox access, a display name and user-editable metadata are insufficient. Check admin access and bans explicitly. Record evidence and reviewer decisions in a restricted system outside the repository.

For a reviewed mapping, lock the local row in a transaction, recheck the evidence and use a parameterized update. Bind the local ID and approved UUID separately. Require exactly one returned ID. Roll back on ambiguity, missing rows or constraint errors.

```sql
UPDATE users SET "providerId" = $2::uuid
WHERE id = $1 AND "providerId" IS NULL AND "deletedAt" IS NULL
RETURNING id;
```

Preserve role, ban status, listing ownership, reviews and transaction links. The next successful provider check normalizes and verifies the current address. A verified, eligible address change on the same UUID keeps the same local ID if the new address is free and unreserved. A different UUID never inherits an account through email.

For a legacy deletion, independently establish both the historical UUID and original institutional address. Use [reservation](../server/accounts.ts) in a restricted server process with the original reservation key. Bind its two outputs to the following update. Do not put the raw address or key in a migration, command line, log or ticket.

```sql
UPDATE users SET "providerId" = $2::uuid, "reservedEmail" = $3, "reservationKeyId" = $4
WHERE id = $1 AND "deletedAt" IS NOT NULL AND "providerId" IS NULL
  AND "reservationKeyId" IS NULL
RETURNING id;
```

Unresolved legacy subjects pause automatic first-time provisioning across the installation, since an unknown UUID might belong to a renamed existing account. A missing legacy reservation also blocks automatic email changes. Matched accounts with unchanged verified addresses can continue to sign in. Leave uncertain rows unresolved and escalate them for review. Never fabricate a mapping to reopen registration.

## Deletion and reenrollment

Profile requires the user to type `DELETE`. Administrators must step down first. Either party to a nonterminal deal must settle or cancel it, including disputes and frozen payments. Pending listing reviews must finish first.

Deletion permanently denies all BorrowBox sessions for the subject and retires unsold listings. It removes the profile name, original address, contact and payment fields, verification challenges and reset data. The tombstone retains the local ID, UUID, keyed email digest and key identifier. Listings and their photos, transaction history, reviews, messages, moderation and audit records remain. Free text and retained media can contain personal information. This is local profile anonymization. The Supabase identity remains, and previously shared information cannot be recalled.

For a genuinely reassigned address, independently verify the institutional reassignment and distinct new UUID. Review the old tombstone and confirm the digest matches the reviewed address. Only an authorized operator may release that reservation. In a locked transaction bind the old local ID, expected digest and verified replacement UUID. Require one returned ID and document the decision. Keep the key identifier to distinguish a reviewed release from missing legacy evidence.

```sql
UPDATE users SET "reservedEmail" = NULL
WHERE id = $1 AND "deletedAt" IS NOT NULL AND "reservedEmail" = $2
  AND "providerId" <> $3::uuid AND "reservationKeyId" IS NOT NULL
RETURNING id;
```

The original UUID stays blocked. A different eligible subject may start fresh after release. No history, privileges or balances transfer. The application offers no self-service release or restoration.

## Sessions and rollback

Deploy matching browser and server builds together. API requests and uploads use bearer credentials only. Cookie-only clients become guests. The old cookie synchronization endpoint is gone. Clear legacy cookies at their original host/domain during client retirement. Existing JWTs without valid subject, session ID or expiry require a fresh login.

Ordinary logout and ten-minute browser inactivity clear the current account cache, revoke the session across token rotations and request local-scope sign-out from Supabase. Other devices keep separate sessions. Each tab has a client-side inactivity timer. An idle tab can end the shared session for other tabs. Browser persistence remains exposed to same-origin script compromise. A server request already accepted can still finish.

If cleanup fails, the UI warns that revocation is uncertain. Clear local site data on shared devices and arrange provider-side session review through authorized support. The server retains session hashes because the expiry of a single access token cannot bound a refreshable session. Preserve these rows and existing token revocations. Incrementing a local token version alone does not invalidate provider sessions.

Before reopening, check the trigger, normalized email and UUID indexes, reviewed mapping counts, role and history samples, denied identities, verified sign-in, refresh, logout and account switching on isolated fixtures. Stop traffic on any mismatch. Prefer forward repair. Restoring an earlier email-based application or a backup missing newer tombstones, reservations, sales or revocations can restore access incorrectly. Preserve and reconcile all intervening state, the exact reservation key and media before a tested compatible recovery.
