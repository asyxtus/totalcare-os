# Migration 185 — Harden encounter status reconciliation

**File:** `migrations/185_harden_encounter_status_transition.sql`  
**Branch:** `audit/offline-sync-hardening`  
**Status:** Applied to live Supabase production on 2026-12-13 after explicit user approval. Supabase migration version: `20261213162253`.

## Purpose

Secure the existing `public.advance_encounter_status(uuid)` RPC. The live implementation was a `SECURITY DEFINER` function that accepted only a visit ID and did not verify the caller's authenticated identity, active staff membership, clinic status, or visit-clinic ownership.

The signature is unchanged so existing application callers and the laboratory reconciliation trigger remain compatible.

## Authorization contract

- Requires a non-null `auth.uid()`.
- Resolves the target visit's clinic first, then finds the matching `public.staff` membership with `auth_user_id = auth.uid()` and that clinic ID. This supports a single auth user with separate staff memberships in multiple clinics without selecting an arbitrary clinic.
- Requires active staff membership and an active clinic.
- Uses the staff member's selected role: `COALESCE(active_role, role)`.
- Allows operational roles: admin, doctor, nurse, pharmacist, lab_technician, receptionist and billing_clerk. Auditor is explicitly excluded.
- Locks the actor's staff row and clinic row against concurrent deactivation while the transition runs.
- Locks the target visit only when its `clinic_id` matches the actor's clinic. Cross-clinic and unknown visit IDs fail closed.
- Pins `search_path` to `pg_catalog, public, pg_temp` and schema-qualifies application objects.
- Revokes EXECUTE from PUBLIC and anon; grants it to authenticated only.

## Transition and audit behavior

The existing state-derived transition behavior is retained:

- Only authorized/paid, non-cancelled lab items count as active laboratory work.
- Remaining prescribed quantity determines whether pharmacy work remains.
- Outstanding non-void service charges determine whether billing remains.
- Deferred laboratory work can reopen a discharged encounter only after it becomes authorized/paid active work.
- Cancelled encounters remain terminal.
- Every actual status change writes one `visit.encounter_status_reconciled` audit event containing the previous status, new status, actor role and reconciliation reason.
- Repeated calls that do not change status do not add duplicate transition events.

## Laboratory trigger compatibility

The live database has `trg_reconcile_encounter_after_lab_item_change`, which calls `advance_encounter_status` after changes to lab item status, billing status or service-charge linkage. The migration preserves the RPC signature and derives the actor from the JWT context, including when invoked through the SECURITY DEFINER trigger function.

The integration test includes a trigger-path test to ensure a lab item status change can reconcile the encounter under an authenticated staff session. Production workflows using a service-role or non-user database context must be tested separately before rollout; the function intentionally rejects calls with no authenticated staff identity.

## Tests added

- `tests/migrations/185_fixture.sql`
- `scripts/test-migration-185.mjs`
- CI runs the migration 185 PostgreSQL 17 integration suite after the migration 184 suite in a disposable database.

Coverage includes missing authentication, anon/authenticated ACLs, cross-clinic visit IDs, auditor role, inactive staff, inactive clinic, valid lab-to-billing transition, pharmacy completion, billing discharge, deferred-lab reopening, cancelled encounter behavior, trigger invocation and idempotent repeat calls.

## Scope boundaries

This migration does not repair payment allocation, invoice duplication, lab order authorization, consultation atomicity, or result-entry partial writes. Those are separate patient-flow audit findings and should be addressed in their own reviewed migrations and application changes.

## Production application and verification (2026-12-13)

Migration 185 was applied to the live TotalCareOS Supabase project after explicit user approval. Post-apply catalog verification confirmed the function definition, `SECURITY DEFINER`, pinned `search_path = pg_catalog, public, pg_temp`, no EXECUTE for `PUBLIC` or `anon`, and EXECUTE for `authenticated`. The Supabase migration history records version `20261213162253` (`harden_encounter_status_transition`). The application ledger `public.schema_migrations` was also updated to record `185_harden_encounter_status_transition.sql` (111 rows total), keeping the app's migration status in sync with Supabase's migration history.

The critical Supabase security issue check returned no findings after application. This is not a full production workflow certification. The integration tests ran against a disposable PostgreSQL 17 database; authenticated browser workflows and production trigger paths still require operational validation. Calls made without an end-user JWT (for example, service-role/background contexts) are intentionally rejected and must be reviewed before those contexts rely on this RPC.
