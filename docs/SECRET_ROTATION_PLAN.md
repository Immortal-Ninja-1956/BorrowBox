# Secret rotation and recovery

Use independent random secrets for each environment and purpose. Keep them in access-controlled server configuration or a local ignored `.env`. Never use `VITE_*` for secrets. The browser receives only public Supabase settings. Protect backups of keys separately from data backups. Record owners, dates, configuration versions and verification counts without logging values, tokens, PINs, ciphertext or URLs. Review access after staff changes and rotate exposed credentials promptly.

## PIN key cutover

Use a maintenance window. The server checks key configuration, account reservation key continuity and stored PIN decryption before listening. This reads encrypted rows in pages and can increase startup time. It never records a buyer view. Rehearse timing and restoration with an isolated copy first.

1. Stop all writers, including older app instances and jobs. Take a protected consistent backup and verify restoration with **all** required keys. Confirm the database target and TLS trust independently. Preserve the previous binary and configuration. Never overwrite the only copy of a key.
2. From the reviewed checkout use the pinned dependencies, including `tsx`. Supply `DATABASE_URL`, optional `DATABASE_CA_FILE`, `ACCOUNT_RESERVATION_KEY`, `DEAL_HMAC_SECRET`, `PIN_ENCRYPTION_KEY` and optional `PIN_PREVIOUS_KEYS` through an isolated process environment. The commands deliberately ignore local dotenv files. Do not put credentials on command lines. Run the read-only check under the existing configuration.

   ```sh
   pnpm exec tsx server/rotatePins.ts check
   ```

3. For the first upgrade, keep the existing PIN key active until all instances can read the new format. To rotate, supply a new independent 32-byte random hex value as `PIN_ENCRYPTION_KEY`. Move the former active key into `PIN_PREVIOUS_KEYS` with all other needed old keys, separated by commas without spaces. Up to four distinct prior keys are allowed. If full, migrate and verify the existing set before adding a new key. Repeat the check. Resolve missing keys, incomplete hash and ciphertext pairs, unreadable records or hash mismatches before continuing. Deals without either PIN field are untouched.
4. With writes still paused, run the migration and repeat the check.

   ```sh
   pnpm exec tsx server/rotatePins.ts migrate
   pnpm exec tsx server/rotatePins.ts check
   ```

   Each new AES-256-GCM envelope authenticates a format version and a key fingerprint. Only original unlabelled records try multiple keys. The migration takes a write-blocking table lock, checks PINs against bcrypt hashes and verifies the stored replacements in one transaction. It preserves the PIN, hash, status, timestamps, counters and events. Budget for bcrypt work on every encrypted row. A repeated migration under the same key should report zero updates.
5. Remove previous keys from the test process and repeat the check with only the new key. Reconcile counts against the original inventory. Start compatible servers with the tested settings. Confirm readiness, synthetic handoff and session rejection before opening traffic. Retain protected offline keys for every required backup and rollback window. Retire old online keys only after every reader and writer has moved. Destroy archived keys only under an approved retention decision after dependent copies expire.

## Failure and rollback

Keep writes stopped on any error or uncertain commit. Restore the complete key set and rerun `check` against the actual database. A failed transaction rolls back, but a lost connection during commit requires checking the outcome. Never clear PINs, reset disputes or regenerate missing data to bypass verification. If the sole key is lost, restore it from protected escrow. Without it, affected ciphertext cannot be recovered. Keep affected handoffs frozen for authorized review.

For a compatible application rollback, make the former safe key active, retain the newer key for reads and repeat the migration and verification sequence. If a legacy reader is essential, first rehearse the following with that reader's original key active and every other required key retained.

```sh
pnpm exec tsx server/rotatePins.ts rollback-legacy
pnpm exec tsx server/rotatePins.ts check
```

This rewrites all encrypted PINs in the original unlabelled layout under the selected key. Verify again with that key alone before permitting legacy reads. Keep versioned writers stopped. Avoid restoring vulnerable application versions or compromised keys to service. Prefer forward repair. Restoring a database snapshot requires preserving all later obligations, revocations, identity bindings, tombstones, evidence and quotas through authorized reconciliation.

## Account and session recovery

- Keep `ACCOUNT_RESERVATION_KEY` stable. Restore it on mismatch. Reservation digests for deleted accounts cannot be rebuilt from a new key alone. Do not delete reservations or allow email-based relinking. Follow the [account lifecycle procedure](ACCOUNT_LIFECYCLE.md).
- Supabase validates the bearer. BorrowBox checks token and session revocations and the current local account. Updating `tokenVersion` does not invalidate requests. Local sign-out revokes that session across token refreshes. It leaves other devices independent.
- For suspected compromise, restrict access, preserve evidence and inventory affected sessions. Use authorized provider controls to revoke affected refresh sessions and remove trust in compromised signing keys. Follow the project's [signing key procedure](https://supabase.com/docs/guides/auth/signing-keys) and [session controls](https://supabase.com/docs/guides/auth/sessions). Rotation can leave previous signing keys trusted. Account for outstanding access tokens, verifier caches and expiry. Keep access restricted until old tokens and refresh attempts fail. Preserve local revocation rows. Test a fresh authorized login and rejection of revoked and banned identities.
- Replace affected public client configuration on both server and browser builds when required. Never distribute provider signing or administrative secrets to clients. Keep the provider project fixed.

## Other credentials

- **Deal tags** use a separate random `DEAL_HMAC_SECRET` of at least 32 bytes. Rotate consistently across instances. Existing stored payment links can contain older tags. Preserve them for reconciliation. A tag provides no proof of payment.
- **PostgreSQL** requires verified TLS for remote connections. Stage replacement credentials and CA trust, verify startup and readiness, drain existing sessions and revoke the old login under operator control. Never disable certificate checking during recovery.
- **Cloudinary and Vision** require server-only credentials. Replace affected credentials, verify authorized media operations and moderation with isolated fixtures, then retire obsolete access. When compromised, contain access immediately and keep affected operations offline until verified.
- **Incident review** should cover provider and application logs, repository exposure, build artifacts, backups and access records. Revoke disclosed material even if a file has been removed. Coordinate any history changes separately.
