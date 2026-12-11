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

- New v2 vaults now include a separate high-entropy recovery code and credential-reset flow. This has passed TypeScript and production-build checks, but the recovery lifecycle still requires browser-level acceptance testing before clinic-wide rollout. Older v1 preview vaults do not yet support recovery codes.
- Legacy outbox records belonging to staff who have not yet unlocked their own vault can remain in plaintext in that browser's old IndexedDB store until that staff member logs in and completes migration. Plan a controlled per-staff migration on each shared workstation; do not clear the database to force migration.
- This is browser-level encryption at rest, not protection against malware, browser extensions, developer-tools access, or XSS while the vault is unlocked. Strong CSP/XSS prevention, device OS accounts, screen locking, disk encryption, and server-side authorization remain necessary.
- IndexedDB indexes no longer expose record metadata because the stored records are ciphertext envelopes. Counts are computed after decryption. Review performance on large queues.
- The first setup requires HTTPS and Web Crypto support. Test the exact supported browsers and clinic devices.
- TypeScript and Next.js production build checks have passed in GitHub Actions for the current feature branch. Browser security tests, multi-user shared-device tests, and production Supabase authorization/RLS review remain outstanding.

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


## Shared Windows login: required clinic operating procedure

All staff currently use the same Windows account. Therefore Windows account separation cannot be relied upon. TotalCare OS must enforce separation at the application and vault layers.

- The clinic confirms every employee has an individual TotalCare OS/Supabase account. Preserve this requirement in all deployments and enforce staff identity server-side; never rely on client-supplied staff IDs.
- Every employee must create and use an individual offline passphrase, different from their application password. Never save it in the browser, Windows Credential Manager on the shared profile, a text file on the workstation, or a shared password manager.
- New vaults use a random 256-bit data-encryption key. The key is independently wrapped by a passphrase-derived key and a high-entropy 192-bit recovery code. The recovery code is shown once during setup and after credential reset.
- A recovery code can unlock the vault when the passphrase is lost. The recovery flow requires the staff member to set a new passphrase and generates a replacement recovery code. Store the recovery code separately from the workstation, preferably in a controlled sealed envelope or another approved secure location.
- Staff must sign out when handing over a workstation. The five-minute idle lock is a backstop, not a substitute for logout.
- The vault locks across open tabs when a lock event is broadcast. Staff must not leave a clinical session open for the next person.
- A shared Windows login still permits anyone with physical access to the workstation to access the browser profile, developer tools, browser extensions, and any data while a staff vault is unlocked. This implementation does not protect against a malicious local user, malware, keyloggers, browser compromise, or XSS. Device-level controls and application authorization remain essential.

## Recovery and migration boundaries

- New v2 vaults support a separate recovery code. Older v1 preview vaults remain readable using their original passphrase but do not support recovery codes; they must be migrated through a separately tested key-rotation procedure before production rollout.
- Legacy plaintext records are migrated only if the record explicitly identifies the same clinic and staff member as the unlocked vault. Ambiguous/unowned records are intentionally not adopted by any staff member. They remain untouched for controlled administrator review; do not clear IndexedDB to force migration.
- Recovery codes are not stored by the application or sent to Supabase. Losing both the passphrase and recovery code means unsynchronized encrypted data cannot be recovered.
- If the browser profile is cleared, the device fails, or local storage is removed, locally queued work may be lost. The server remains the authoritative copy only after successful synchronization.

## Additional shared-workstation acceptance tests

11. Staff A creates a v2 vault and records the recovery code outside the workstation; Staff B logs in using a separate application account and cannot read Staff A's cached records or outbox.
12. Staff A signs out; confirm every open tab locks and the next staff member is required to unlock their own vault.
13. Staff A recovers access with the recovery code, sets a new passphrase, receives a replacement recovery code, and verifies the old recovery code no longer unlocks the vault.
14. Verify recovery codes and passphrases never appear in localStorage, IndexedDB, application logs, analytics, or network requests.
15. Confirm ambiguous legacy cache/outbox entries without explicit clinic and staff ownership remain untouched and are not returned by the current staff vault.
16. Confirm the vault gate also covers onboarding and competency panels, not only the route content and sync manager.
17. Verify the clinic has an individual app login for every staff member. If multiple employees share one TotalCare OS login, technical staff isolation cannot be guaranteed.


## Product and commercialization requirements

The product owner confirms that TotalCare OS is intended to be commercialized, and that the current clinic staff already have separate application accounts. The design and release criteria must therefore go beyond a single-clinic deployment.

### Multi-tenant SaaS security is a release blocker
- Treat every clinic/customer as a separate tenant. A staff account must be bound to an authorized clinic membership; never trust a clinic ID supplied by the browser without server-side membership validation.
- Enforce tenant isolation in Supabase RLS on every tenant-owned table, view, storage bucket, and RPC. Test both same-role cross-clinic access and attempts to change tenant identifiers.
- Review all SECURITY DEFINER functions for safe search_path, explicit authorization, tenant scoping, and least-privilege grants. Revoke unintended access from anon/authenticated roles.
- Ensure service-role credentials are server-only and never bundled into browser code.
- Add automated negative tests proving Clinic A cannot read, mutate, export, or infer Clinic B's patient, appointment, billing, pharmacy, laboratory, staff, or reporting data.
- Keep audit trails for sensitive record access, changes, exports, permission changes, and administrative actions. Audit events should identify actor, tenant, action, target, timestamp, and outcome without copying unnecessary clinical data into logs.
- Define tenant provisioning, suspension, staff offboarding, data export, retention, backup, restore, and secure tenant deletion workflows before onboarding external clinics.
- Document data-processing roles, hosting/subprocessor locations, breach response, support access, and applicable privacy obligations for each market before commercial launch.

### Shared-device requirements
- Individual staff application accounts are confirmed to exist. Continue to require individual sign-in and staff-scoped offline vaults on shared Windows workstations.
- Application logout and vault lock must occur on staff handover; the idle timeout is only a fallback.
- Do not use a single shared clinic login, shared recovery code, or shared offline passphrase.
- The shared Windows profile remains a local threat: browser-profile access, malware, extensions, developer tools, and XSS can expose data while unlocked. This is a known residual risk and must be addressed with endpoint hardening and browser controls.

### Commercial release gate
Do not market the current branch as production-grade multi-tenant security or deploy it to external clinics until a dedicated tenant-isolation review, Supabase RLS/RPC audit, independent security testing, recovery/migration testing, backup-restore exercise, and privacy/legal review have passed. Passing TypeScript and a production build is necessary but does not establish security or clinical safety.
