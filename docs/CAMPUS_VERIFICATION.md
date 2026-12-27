# Campus verification and request limits

## Selling and contact

BorrowBox uses the confirmed institutional account described in [Account lifecycle](ACCOUNT_LIFECYCLE.md). Sellers can submit up to five new listing attempts per hour. Existing listings do not count against this window. Students arrange pickup in deal chat. Payment PINs still follow the [deal lifecycle](../ARCHITECTURE.md#deal-lifecycle).

All deployments, including development, have WhatsApp delivery disabled. The two legacy mutations require authentication, consume quota and return an unavailable error for well-formed requests. They never generate or print a code. The UI requests no phone number. Older clients can still update or clear the private number. No profile response includes the number. The buyer contact field is always null, including on active deals. The migration preserves stored numbers, resets existing verification flags and invalidates all earlier codes. A previously shared number cannot be recalled.

## Enforcement

[Procedure middleware](../server/_core/trpc.ts) charges each authorized operation independently before input validation or business logic. Requests rejected by the operation itself count, including failed attempts and retries. Each batch may contain at most 20 calls. A mixed batch can partially succeed. Retry only operations that failed. A missing quota store prevents the operation from running.

The [quota definitions](../server/_core/limiter.ts) use the authenticated local account across devices. Logout uses the verified session hash so an account denied access can still revoke a session. Uploads are charged after length checks and authentication, before multipart processing. Each operation has a separate counter.

| Operation | Attempts per window |
| --- | --- |
| Listing creation, edits, reports | 5, 10, 5 per hour respectively |
| Uploads, reviews, disputes | 8, 5, 3 per hour respectively |
| Deal creation | 20 per 24 hours |
| Chat sends | 30 per minute |
| PIN entry, PIN reveal, payment QR, payment reference submission | 5, 30, 60, 10 per hour respectively |
| Profile changes, account deletion | 20, 5 per hour respectively |
| Public profile and signed-in profile lookup by ID for authenticated viewers | 30 and 60 per minute respectively |
| Session lookup, logout | 120 and 20 per minute respectively |
| WhatsApp send, verify | 3 and 10 per ten minutes respectively |
| Administrator trust recomputation, owner notifications | 3 and 10 per hour respectively |
| Other authenticated mutations and queries | 60 and 240 per minute respectively |

PostgreSQL admits a request through an atomic insert or conditional update. Windows start on first use and reset at expiry. Rejections do not extend them. The database clock governs expiry across processes. The 15-minute maintenance task removes expired rows. Windows can permit adjacent bursts across a reset. Monitor database latency, contention and 429 responses before tuning. Counters contain operation names and account IDs, session hashes or hashed network identifiers. Restrict database access and treat hashes as pseudonymous.

Anonymous public profile requests share 300 attempts per minute per network. Other anonymous queries share 1,200 per minute per procedure. Each process gives HTTP liveness and readiness probes an independent 1,800 requests per minute per network. Ordinary API, uploads and sitemap traffic share a separate 1,800 per minute per network. Failed bearer requests are limited to 120 per minute based on HTTP 401 responses. In-flight bearer checks temporarily occupy slots. Restarting a process resets its transport guards. These coarse limits can affect classmates behind the same NAT. They do not provide distributed denial-of-service protection.

By default the server uses the socket peer. Set `TRUST_SINGLE_PROXY=true` only when exactly one trusted ingress replaces forwarded client addresses and direct access is blocked. Verify real topology before rollout. A misconfigured proxy can combine networks or allow spoofing.

The browser sends password, registration, recovery, email resend and OAuth requests directly to Supabase. Application quotas cover requests to BorrowBox only. Independently verify provider controls and monitoring before release. Never trust a decoded bearer payload as a quota identity.

## Challenge lifecycle for isolated tests

The [challenge service](../server/whatsapp.ts) has no live adapter or runtime switch. Only fixtures inject a delivery function and a separate random secret of at least 32 bytes. An integration would need separate approval, reviewed key management and delivery evidence. No messaging account or key is required now.

A locked account row reserves a random challenge ID and a 60-second resend cooldown. Each new reservation supersedes the prior code. A keyed destination bucket admits three sends in ten minutes across accounts. Delivery runs outside the transaction with an eight-second deadline. Only explicit acceptance for the same pending ID can activate a code. Refusal, timeout and ambiguous failure cannot activate it. Acceptance alone cannot prove receipt.

The six-digit code comes from the system cryptographic random generator. HMAC-SHA-256 binds it to the local ID, normalized international number and challenge ID. Only the digest is stored. The ten-minute expiry uses UTC in the existing timestamp column. Verification locks the account, compares digests in constant time and commits failures before reporting them. Five incorrect attempts consume the challenge and block resend for ten minutes. Success consumes the challenge and sets the verification flag in the same write. Changing the destination, changing ban status or deleting the account invalidates the challenge in PostgreSQL. Changing a number cannot shorten a cooldown. Do not log provider payloads, headers, request bodies or codes.

## Upgrade and recovery

1. Pause older clients, servers and writes. Verify the schema through `0004`, back up and rehearse restoration privately. Check for other uses of the legacy flags. Their reset is intentional.
2. Apply [0005](../drizzle/0005_operation_limits.sql) and [0006](../drizzle/0006_whatsapp_challenges.sql) in order using the [migration instructions](OPERATIONS.md#upgrading-an-existing-deals-database). The SQL trigger is required. Schema push alone omits trigger creation and invalidation of old data.
3. Check the expiry index, new user columns and enabled trigger. The following checks should return zero affected users and one enabled trigger. No contact values are needed.

```sql
SELECT count(*) AS affected_users FROM users
WHERE "whatsappVerified" <> 0 OR "whatsappOtp" IS NOT NULL
   OR "whatsappOtpExpiresAt" IS NOT NULL OR "whatsappChallenge" IS NOT NULL;

SELECT count(*) AS enabled_triggers FROM pg_trigger
WHERE tgrelid = 'users'::regclass AND tgname = 'users_invalidate_whatsapp'
  AND tgenabled IN ('O', 'A');
```

4. Release compatible client and server builds together. Verify campus access, listing, chat, quota enforcement and logout with synthetic data in isolation first. No provider delivery test is implied.
5. For recovery, stop writes and retain the additive schema, trigger and active counters. Prefer a compatible forward repair. Older servers can issue false delivery acknowledgements and bypass quotas. A reviewed restore must preserve intervening sales, media, account mappings, tombstones, reservations and revoked sessions. Reapply invalidation before reopening. Never reinstate earlier challenges or treat old flags as proof of ownership.
