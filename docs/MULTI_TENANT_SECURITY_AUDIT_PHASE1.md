# TotalCare OS — Multi-tenant security audit (Phase 1)

**Scope:** Static review of the GitHub branch `audit/offline-sync-hardening` at commit `3f710c9b743f690dec95b457b0ab570601431afa`. This is a repository review, not a live Supabase assessment or penetration test.

**Release status: NOT CLEARED for external clinic onboarding.** No database changes were applied during this review.

## Executive summary

The repository contains deliberate multi-tenant controls: clinic-scoped data models, RLS repair migrations, explicit cross-clinic foreign-key checks in selected clinical/procurement RPCs, and a platform-admin layer. However, the current evidence is insufficient to certify tenant isolation. Several database privilege and SECURITY DEFINER details need verification and hardening, and the checked-in schema snapshot is not current enough to serve as proof of the live database state.

## Findings

### P1 — Platform-wide summary RPC has no explicit EXECUTE restriction in its migration

**Evidence:** `migrations/128_platform_admin_console.sql` creates `platform_clinic_summary()`, whose result includes clinic identifiers/names, patient counts, active staff counts, and 30-day revenue. The migration says it is called using the service-role client and describes the application-layer platform-admin gate, but does not revoke EXECUTE from PUBLIC/anon/authenticated or grant it only to a deliberately authorized role.

**Risk:** PostgreSQL functions commonly receive EXECUTE for PUBLIC by default unless privileges are changed. RLS may constrain underlying rows for invoker execution, but this must not be assumed to protect platform-wide aggregates. The actual live ACL and behavior under anon and ordinary authenticated sessions must be tested.

**Required action:** Inspect `pg_proc.proacl` and effective privileges in the live Supabase database. Unless a later migration already closes this, add a new migration that revokes PUBLIC/anon/authenticated and grants only the intended service-role execution path. Add negative RPC tests using ordinary clinic users.

### P1 — SECURITY DEFINER functions require a complete search_path and authorization audit

**Evidence:** The checked-in schema snapshot identifies SECURITY DEFINER functions including `current_staff_clinic_id()`, `current_staff_role()`, `is_platform_admin()`, `is_platform_owner()`, `has_active_support_grant(uuid)`, and `onboard_clinic_with_admin(...)`. In the snapshot, several do not pin `search_path`; `accrue_nightly_inpatient_charges()` and `provision_clinic(...)` do pin it to `public`.

**Risk:** SECURITY DEFINER functions execute with the function owner's privileges. An unpinned search_path can make name resolution unsafe if an attacker can influence schemas/object resolution. Every definer function also needs a clear caller authorization rule and minimal EXECUTE grants.

**Required action:** Enumerate every live SECURITY DEFINER routine, inspect owner, body, search_path, volatility, ACL, and every referenced object. Pin a safe search_path (normally `pg_catalog, public`, with schema-qualified references where practical), revoke default PUBLIC execution where not intentionally public, and test unauthorized callers. Do not bulk-change routines without reviewing dependencies and signatures.

### P1 — The schema snapshot is not a reliable current-state attestation

**Evidence:** `schema/schema.sql` labels itself generated `2026-07-21`, while the branch contains migrations through `183_fix_lab_payment_prepare_uuid.sql` and later platform-admin/security migrations. The migration README describes this snapshot as the current live schema source of truth.

**Risk:** Reviewers cannot safely infer current live policies, grants, functions, or table definitions from a stale snapshot. The migration history alone is also insufficient where functions are redefined multiple times.

**Required action:** Regenerate the snapshot from the actual production Supabase database after checking migration history and drift. Keep the output read-only and commit it only after confirming it represents the intended environment. Do not run the snapshot SQL against production.

### P2 — RPCs accept clinic and staff identifiers supplied by the caller

**Evidence:** `migrations/64_multi_tenant_hardening.sql` and `65_multi_tenant_hardening_part2.sql` add explicit clinic ownership checks for selected supplier/product/batch/patient/visit references. Their functions still accept parameters such as `p_clinic_id`, `p_registered_by`, `p_ordered_by`, and `p_staff_id`; the migration bodies do not consistently derive the acting staff identity from `auth.uid()` or explicitly validate that the caller is an active member of the supplied clinic.

**Risk:** RLS may prevent cross-tenant writes for invoker functions, but caller-controlled actor IDs can still create attribution/authorization weaknesses if policies or nested SECURITY DEFINER functions trust those values. The existing checks cover selected references, not necessarily every RPC and every relationship.

**Required action:** For every authenticated RPC, derive the actor from `auth.uid()` where possible; verify active clinic membership and role server-side; validate every referenced row belongs to the same clinic; and test attempts to spoof another staff ID or clinic ID. Preserve service-role-only jobs as a separate explicit trust path.

### P2 — Platform-admin onboarding and service-role routes need an end-to-end trust-boundary review

**Evidence:** `app/api/admin/provision-clinic/route.ts` gates provisioning with `PLATFORM_ADMIN_SECRET`; `app/api/cron/accrue-inpatient-charges/route.ts` gates a service-role operation with `CRON_SECRET`. `migrations/99_tenant_onboarding.sql` revokes normal-role EXECUTE on `provision_clinic(text, uuid)`. Migration `130_platform_admin_accounts.sql` enables RLS on `platform_admins` with no authenticated policies, relying on service-role access after server-side checks.

**Risk:** A shared secret is a powerful cross-tenant capability. Its protection depends on secret entropy, storage, rotation, request handling, rate limiting, audit logging, and ensuring no alternate route or client bundle exposes the service-role key. The route's current code returns internal error details to the caller; review whether those details expose database information.

**Required action:** Audit all service-role imports and API routes. Require authentication/authorization per action, least privilege, rate limiting, secret rotation, redacted errors, and immutable platform-admin audit events. Verify service-role secrets exist only in server-side environment variables and never in NEXT_PUBLIC variables or browser bundles.

## Positive controls observed

- The admin Supabase client is explicitly documented as server-only and uses `SUPABASE_SERVICE_ROLE_KEY`; the browser client uses the anon key and relies on RLS.
- `migrations/129_platform_admin_audit_log.sql` and `130_platform_admin_accounts.sql` enable RLS without authenticated policies for platform-admin records.
- `migrations/99_tenant_onboarding.sql` explicitly revokes normal-role execution of `provision_clinic(text, uuid)`.
- `migrations/64` and `65` add cross-clinic reference checks in selected procurement and clinical functions.
- The offline-vault CI run for commit `3f710c9b743f690dec95b457b0ab570601431afa` completed successfully; this is build validation, not a security test.

## Required live Supabase evidence before a release decision

1. Full inventory of tables, views, materialized views, partitions, functions, triggers, storage buckets, grants, and RLS policies.
2. For every tenant-owned table: RLS enabled (and FORCE where appropriate), policies for SELECT/INSERT/UPDATE/DELETE, and correct clinic-membership derivation.
3. For every view: verify invoker/definer behavior and whether underlying RLS is respected.
4. For every RPC: effective EXECUTE grants, SECURITY DEFINER owner/search_path, actor/role checks, clinic scoping, and nested calls.
5. Negative tests using two clinics and multiple roles: Clinic A must not read, insert, update, delete, export, or infer Clinic B patient, visit, consultation, lab, pharmacy, billing, inventory, staff, reporting, or audit data.
6. Test storage object paths and signed URL issuance across clinic boundaries.
7. Confirm migration ledger against actual schema; investigate drift before applying any migration.

## Important limitation

This review only establishes what is present in the GitHub branch. It does not prove the live Supabase project has applied these migrations, that its grants/policies match the repository, or that two-tenant isolation works in production. No live database credentials or Supabase schema inspection were available in this review. Do not interpret this document as a penetration-test certificate or production approval.
