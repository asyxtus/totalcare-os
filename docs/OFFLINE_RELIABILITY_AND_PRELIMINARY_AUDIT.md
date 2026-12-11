# TotalCare OS — Offline Reliability and Preliminary Audit

Date: 2026-12-11
Scope: repository source review and a narrowly scoped offline synchronization hardening patch.
Environment reported by clinic: Vercel hosting, Supabase database, mobile internet.
Status: preliminary static review. This is not a penetration test, production database audit, or clinical safety certification.

## Changes in this branch

1. Offline outbox entries left in `processing` after a browser crash or power loss can now be reclaimed after a 10-minute processing lease expires.
2. The offline sync manager now checks the queue every 15 seconds. This allows failed operations whose backoff has elapsed to retry even when a mobile network transition does not fire a browser `online` event.
3. Existing operation IDs and server-side idempotent RPC actions remain the basis for safe replay. Do not remove or replace those idempotency checks.

These changes are intentionally limited. They do not make all authenticated screens available offline and do not change billing, pharmacy, laboratory authorization, or database schema.

## Confirmed source findings

### Offline and PWA
- `public/sw.js` caches the manifest, two icons, `offline.html`, and `offline-lab.html`.
- Authenticated navigation is network-first and falls back to `offline.html`; the service worker intentionally does not cache API responses or authenticated clinical/financial pages.
- Therefore this is a limited offline workspace, not a fully offline-capable application.
- IndexedDB database `totalcare-offline` stores an outbox and a cache store. This branch adds AES-256-GCM encryption through the offline vault; the default branch remains unencrypted until this PR is merged and deployed.
- `components/AppShell.tsx` writes limited clinic/staff display context to localStorage. This branch gates clinical workspace/sync behind a staff-and-clinic-scoped encrypted vault and locks it on logout; pending encrypted work is deliberately preserved.
- `lib/offline/outbox.ts` previously excluded abandoned `processing` records from retry eligibility. This branch adds a lease-based recovery.
- `OfflineSyncManager` previously ran on initial mount and connectivity events only. This branch adds periodic retry checks.

### Connectivity
- `app/api/health/route.ts` returns HTTP 204/200 without checking Supabase.
- `hasWorkingConnection()` therefore verifies reachability of the deployed application endpoint, not database health. Do not interpret the existing online indicator as proof that PostgreSQL is reachable.
- `useNetworkStatus()` in this branch now probes `/api/health` every 30 seconds, so the UI distinguishes browser Wi-Fi/mobile signal from reachability of the deployed Next.js app. The endpoint still does not check Supabase/PostgreSQL.

### Authentication and privacy
- `getCurrentStaff()` resolves the authenticated Supabase user, active staff record, effective role, and clinic. Sensitive server actions must continue to enforce authorization independently; navigation visibility is not authorization.
- `LogoutButton` in this branch locks the in-memory vault key and clears the cached staff/clinic context, while preserving encrypted queued work. A forgotten passphrase currently has no recovery-code workflow; this is a merge/deployment blocker for clinic-wide use.

### Migrations
- `scripts/migrate.mjs` sorts migrations by numeric prefix and then filename. It tracks exact filenames in `schema_migrations`.
- Its `--baseline` mode marks every currently present migration as applied without executing SQL. Never run baseline against production as a generic repair or upgrade step.
- A live schema comparison is required before proposing migration changes. Repository SQL alone cannot establish what is deployed in Supabase.

### Performance and hosting
- The application uses Next.js 14.2.5 and Supabase JS 2.x.
- Repository source does not establish the actual Vercel deployment region or Supabase project region. Confirm both in their dashboards before changing regions.
- For mobile-only connectivity, optimize round trips and payload size, and consider a second mobile operator as failover. A dual-WAN router is optional and does not require a local server.

## Priority remediation plan

### P0 — Verify before broad rollout
- Inspect Supabase RLS policies, grants, security-definer functions, triggers, and tenant isolation in the live project.
- Compare the live schema and migration history with repository migrations; do not baseline or replay migrations blindly.
- Test idempotency for patient registration, appointment booking, triage, consultation, prescriptions, and laboratory ordering under timeout/retry conditions.
- Review shared-workstation privacy, local data encryption, staff/device isolation, and logout behavior.
- Verify financial invariants: no duplicate charges/payments, no unauthorized lab processing, no accidental stock deductions, and auditable reversals.

### P1 — Offline workflow completion
- Define per-module offline permissions. Clinical drafts may be queued; payments, dispensing, stock movements, and laboratory execution must not be represented as committed until server authorization/reconciliation succeeds.
- Complete the offline vault key lifecycle with a tested recovery-code workflow and migration plan for legacy plaintext records on shared workstations.
- Add a Sync Center with pending, processing, retrying, blocked, and last-success states, plus per-operation explanations.
- Add conflict handling for stale patient/visit context and role changes.
- Add offline browser/device tests including refresh, tab close, browser restart, device restart, network flapping, and multi-tab contention.

### P2 — Latency and availability
- Measure Vercel-to-Supabase round-trip latency and locate both services in nearby supported regions; do not move production data without a planned migration and backup.
- Use pagination, narrow selects, parallel independent queries, and server-side aggregates.
- Preload only minimum necessary patient/encounter context, with expiry and staff/clinic scoping.
- Consider a second mobile operator and automatic WAN failover. Test real packet loss and latency, not only speed-test download rates.

## Required validation before merge/deployment
- Install dependencies from the committed lockfile.
- Run lint, TypeScript checks, production build, and automated tests.
- Run browser-level offline/reconnect tests against a staging Supabase project.
- Verify that each offline operation is idempotent when the server commits but the client loses the response.
- Verify that no sensitive record is exposed across staff accounts or clinic tenants on a shared device.
- Verify the deployed Vercel environment variables and Supabase policies without exposing secrets.

## Explicit limitations
No production database, Vercel project settings, Supabase dashboard, secrets, real staff accounts, or clinic devices were accessed during this source review. No live data was changed. No production migration was created or executed. The changes in this branch are not yet proven by a build or end-to-end test.


## Offline patient-data protection — implementation in this branch

The branch now includes an initial browser-side encrypted vault:

- `lib/offline/vault.ts` derives an AES-256-GCM key using PBKDF2-HMAC-SHA-256 with 600,000 iterations and a random 128-bit salt.
- Each IndexedDB record is encrypted with a fresh 96-bit AES-GCM IV. The store name and record key are authenticated as additional data.
- The active key exists only in JavaScript memory. The passphrase and derived key are not persisted in localStorage or IndexedDB.
- The vault is scoped to the authenticated clinic and staff ID. Encrypted records carry a non-PHI owner-scope marker; records from another scope are not returned.
- The authenticated workspace and offline sync manager are gated until the staff member unlocks or creates their offline vault.
- The vault locks after five minutes without pointer, keyboard, or touch activity. A lock event is broadcast to other open tabs.
- Logout clears the in-memory key and cached staff/clinic context but deliberately preserves encrypted pending work.
- Offline consultation cache keys and metadata are scoped to the active clinic/staff account.
- Existing plaintext records are encrypted lazily for the matching staff member after vault unlock. Legacy records explicitly owned by another staff member are not returned or migrated under the current user's key.

### Important rollout and recovery limitations

- A staff member who forgets their offline passphrase cannot decrypt their unsynchronized local records. A verified recovery-code/escrow workflow is not yet implemented. Do not deploy this as a clinic-wide mandatory control until a recovery procedure has been agreed and tested.
- Legacy outbox records belonging to staff who have not yet unlocked their own vault can remain in plaintext in that browser's old IndexedDB store until that staff member logs in and completes migration. Plan a controlled per-staff migration on each shared workstation; do not clear the database to force migration.
- This is browser-level encryption at rest, not protection against malware, browser extensions, developer-tools access, or XSS while the vault is unlocked. Strong CSP/XSS prevention, device OS accounts, screen locking, disk encryption, and server-side authorization remain necessary.
- IndexedDB indexes no longer expose record metadata because the stored records are ciphertext envelopes. Counts are computed after decryption. Review performance on large queues.
- The first setup requires HTTPS and Web Crypto support. Test the exact supported browsers and clinic devices.
- No production build, typecheck, browser security test, or multi-user shared-device test has been run from this connector session.

### Required acceptance tests before merge

1. Create a vault, store a test clinical record, inspect IndexedDB and confirm patient names/notes are not readable in stored values.
2. Reload and unlock with the correct passphrase; confirm records decrypt.
3. Attempt an incorrect passphrase; confirm no records are exposed.
4. Sign out; confirm the key is cleared, pending ciphertext remains, and another staff account cannot read it.
5. Open two tabs, log out in one, and confirm the other locks immediately.
6. Leave the app idle for five minutes and confirm it locks.
7. Confirm legacy outbox entries migrate only for their owning staff account and remain queued.
8. Confirm failed migration does not delete or overwrite the original legacy entry.
9. Confirm all existing online patient workflows continue to function after vault unlock.
10. Test on the clinic's actual mobile browsers and low-end devices; measure PBKDF2 unlock latency.
