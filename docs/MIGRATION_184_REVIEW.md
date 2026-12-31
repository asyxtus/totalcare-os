# Migration 184 — Offline triage and prescription RPCs

**File:** `migrations/184_offline_sync_rpc_hardening.sql`  
**Branch:** `audit/offline-sync-hardening`  
**Status:** Applied to the live Supabase database on 2026-12-13 after explicit user approval. Application code remains in the open draft PR.

## Purpose

Restore the two database RPCs already called by the offline outbox:

- `public.save_triage_idempotent(...)`
- `public.create_prescription_idempotent(...)`

This is a forward migration. It does not replay historical migrations 177 or 179 verbatim.

## Authorization contract

Both RPCs are `SECURITY DEFINER` because they perform a small atomic multi-table workflow and write to the idempotency table, which has no client INSERT/UPDATE policy. They are therefore treated as privileged API endpoints:

- `search_path` is pinned to `pg_catalog, public, pg_temp` (temporary schema last).
- Every application table/function reference is schema-qualified.
- `auth.uid()` must match the supplied staff row's `auth_user_id`.
- The supplied staff ID and clinic ID must match the same active staff row.
- The clinic itself must be active.
- The database derives effective permission from `COALESCE(staff.active_role, staff.role)`; it does not trust the browser's role.
- Triage requires the active role Nurse or Administrator.
- Prescription creation requires Doctor or Administrator. A Doctor must be the doctor assigned to that consultation; an Administrator may prescribe for another doctor.
- Cross-clinic visit, consultation and product references are rejected.
- EXECUTE is revoked from PUBLIC and anon and granted only to authenticated.

The server actions translate database authorization failures into clear messages, while the database remains authoritative. The RPC checks for an already-committed, identical operation before enforcing the active role for a new write. This deliberate ordering allows the same active staff account to recover a committed operation after switching roles, without permitting a new operation under the wrong role.

## Idempotency contract

The existing unique key is `(clinic_id, operation_id)`. Migration 184 adds a nullable SHA-256 `request_hash` column because older mutation types do not yet use payload hashes.

For the two new RPCs:

1. The function builds a canonical JSONB request envelope containing clinic, staff, visit/consultation and clinical/order payload.
2. PostgreSQL computes a SHA-256 hash using the built-in `pg_catalog.sha256`.
3. A transaction-scoped advisory lock serializes first submissions for the same clinic and operation ID. A row lock alone cannot protect the case where no idempotency row exists yet.
4. An existing operation ID is replayed only when operation type, staff identity and request hash all match.
5. Reuse with a different payload, another staff member, or another operation type is rejected for manual review.
6. The idempotency row and clinical writes are in the same transaction. A failure rolls them all back.

Old rows with a NULL request hash are deliberately not replayed by these new RPCs; they fail closed and require review.

## Triage behavior

- Validates vital-sign ranges and integer-only measurements for integer database columns.
- Locks the visit and requires it to belong to the active clinic and still be in `triage`.
- Inserts vitals and nursing assessment, updates triage priority, and retains the existing vital-flag trigger.
- If a critical flag is detected, the visit remains in triage and the response sets `requires_review=true`.
- Otherwise it calls the existing `public.complete_triage` routine in the same transaction.
- Replay returns the original completion/review result and flags; it does not insert another assessment or vital record.

## Prescription behavior

- Validates JSON shape, item count, product IDs, mutually exclusive catalogue/free-text medication identity, positive integer quantity and optional duration.
- Locks the visit and consultation and verifies both belong to the same clinic and visit.
- Checks the assigned doctor, unless the caller's active role is Administrator.
- Checks each active catalogue product belongs to the clinic.
- Aggregates repeated lines for the same product before comparing with current available stock, preventing two lines from individually passing while their combined quantity exceeds stock.
- Creates the prescription and prescription items atomically.
- **Does not dispense medication, create stock movements, decrement inventory, or reserve stock.** Pharmacy must revalidate availability when dispensing.

## Staff-facing restriction messages

The triage and prescription server actions translate database authorization failures, wrong-doctor restrictions, inactive clinic/session mismatches and operation-ID conflicts into clear English/French blocked Sync Center entries. The database authorizes every new write using the selected active role; identical committed retries remain recoverable after a role switch.

A blocked operation remains in the encrypted local outbox. It is not reported as synchronized and is not automatically retried as a transient network failure. The existing Offline Sync Center shows the exact reason and offers a deliberate Retry action; after the staff member corrects the role/session issue, the same operation ID is retried and the database hash check prevents duplicate writes.

## Required regression tests before production approval

| Test | Expected result |
|---|---|
| Unauthenticated RPC call | Denied |
| Anon RPC call | Denied |
| Nurse in Clinic A submits Clinic A triage | Allowed |
| Doctor active role attempts triage | Blocked with explicit role reason |
| Nurse whose active role is Doctor attempts triage | Blocked |
| Staff ID spoofed to another user | Denied |
| Clinic ID or visit ID from another clinic | Denied |
| Inactive staff or suspended clinic | Denied |
| Critical vital flag | Saved once; visit remains in triage for review |
| Non-critical triage | Saved once; existing completion routine advances visit |
| Same triage operation ID and identical payload | Original response replayed; no duplicate writes |
| Same triage operation replayed after an active-role switch by the same staff member | Existing result returned; no duplicate writes |
| New triage operation after switching away from Nurse/Administrator | Denied with explicit active-role reason |
| Same triage operation ID with changed payload | Rejected |
| Two concurrent identical triage submissions | One write; the other replays |
| Doctor active role prescribes own consultation | Allowed |
| Doctor active role prescribes another doctor's consultation | Denied |
| Administrator active role prescribes another doctor's consultation | Allowed |
| Nurse/receptionist/pharmacist attempts prescription | Blocked with explicit role reason |
| Product ID from another clinic | Denied |
| Repeated product lines exceed aggregate stock | Denied |
| Same prescription operation ID and identical payload | Original prescription ID replayed |
| Same prescription operation replayed after an active-role switch by the same staff member | Existing prescription returned; no duplicate |
| New prescription after switching away from Doctor/Administrator | Denied with explicit active-role reason |
| Same prescription operation ID with changed payload | Rejected |
| Prescription created | No stock movement or decrement |

Tests must use disposable clinic/staff/visit fixtures and separate authenticated users. Do not use real patient data for authorization tests.

## Review caveats

- The current live database has PostgreSQL 17 and the built-in `pg_catalog.sha256(bytea)` function. This was confirmed by read-only catalog queries.
- The current staff role enum includes `nurse`, `doctor`, and `admin`; `active_role` is the selected role and is used by the existing `current_staff_role()` helper.
- Before migration 184, the live idempotency table had the unique `(clinic_id, operation_id)` key and no request_hash column. Migration 184 added the nullable SHA-256 request_hash column and format constraint.
- The live visit/vitals/triage-assessment and prescription/product/batch column definitions were inspected read-only.
- Before deployment, the SQL was tested against a disposable PostgreSQL 17 fixture. GitHub Actions run #107 passed the PostgreSQL integration suite, TypeScript check and production build. The migration was subsequently applied to production after explicit approval.
- The Supabase CLI is not installed in the current working environment, so this file was added directly to the existing numbered-migration repository convention. Do not claim it was generated with `supabase migration new`.

## Production status

This status section records the pre-deployment review state. The migration was later approved and applied; see the production deployment record below.

## Production deployment record — 2026-12-13

Migration `184_offline_sync_rpc_hardening.sql` was applied to the live TotalCareOS Supabase project after explicit user approval.

- Supabase migration version: `20261213144023`.
- Migration Git blob SHA: `2c28778054918897066a3e093a40159657986cf1`.
- The custom `public.schema_migrations` ledger records `184_offline_sync_rpc_hardening.sql`.
- Post-deployment verification confirmed both RPCs exist; `anon` cannot execute either; `authenticated` can execute both; and both functions have the pinned `pg_catalog, public, pg_temp` search path.
- The `request_hash` column and SHA-256 format constraint exist.
- No existing `triage_capture` or `prescription-order` idempotency rows required legacy hash backfill.
- Supabase critical security checks returned no findings.

The migration is additive: it adds one nullable column and installs/restricts two RPCs. It does not modify existing patient rows, prescriptions, stock quantities, or stock movements. The PostgreSQL 17 integration suite passed in GitHub Actions run 107 before deployment. A real authenticated clinic-user end-to-end workflow has not yet been exercised after deployment. The application changes remain in the open draft PR; database deployment does not mean that PR has been merged or the production frontend redeployed.
