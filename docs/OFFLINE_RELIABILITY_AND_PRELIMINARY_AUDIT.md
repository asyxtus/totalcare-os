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
- IndexedDB database `totalcare-offline` stores an outbox and a cache store. The schema does not provide encryption at rest.
- `components/AppShell.tsx` writes clinic/staff context to localStorage. Offline clinical records and queued payloads are stored locally; shared-device logout and retention controls need a dedicated privacy design.
- `lib/offline/outbox.ts` previously excluded abandoned `processing` records from retry eligibility. This branch adds a lease-based recovery.
- `OfflineSyncManager` previously ran on initial mount and connectivity events only. This branch adds periodic retry checks.

### Connectivity
- `app/api/health/route.ts` returns HTTP 204/200 without checking Supabase.
- `hasWorkingConnection()` therefore verifies reachability of the deployed application endpoint, not database health. Do not interpret the existing online indicator as proof that PostgreSQL is reachable.
- `useNetworkStatus()` in this branch now probes `/api/health` every 30 seconds, so the UI distinguishes browser Wi-Fi/mobile signal from reachability of the deployed Next.js app. The endpoint still does not check Supabase/PostgreSQL.

### Authentication and privacy
- `getCurrentStaff()` resolves the authenticated Supabase user, active staff record, effective role, and clinic. Sensitive server actions must continue to enforce authorization independently; navigation visibility is not authorization.
- `LogoutButton` signs out but does not clear IndexedDB/localStorage. Blindly clearing the outbox would risk losing unsynchronized clinical work; retaining it without encryption and device/session separation also creates confidentiality risk. This needs a deliberate encrypted-storage and recovery design before implementing automatic deletion.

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
- Add encrypted local storage with a defensible key lifecycle. Do not hard-code an encryption key in the JavaScript bundle or store it beside ciphertext.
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
