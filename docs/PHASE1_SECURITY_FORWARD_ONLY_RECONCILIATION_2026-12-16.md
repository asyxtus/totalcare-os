# Phase 1 Security Migration Reconciliation Snapshot

**Classification:** Forward-only reconciliation snapshot; NOT recovered historical SQL; NOT executable.
**Captured:** 2026-12-16
**Supabase project:** TotalCareOS (`qotmftzhffapoohuvbtr`)
**Repository branch:** `security/server-only-admin-client`

## Why this file exists

The 14 Phase 1 security migrations were applied to the live database, but their original SQL files are not present in the repository. The live Supabase migration history records their names and versions. The database does not retain the original SQL text in a form available through the connected tooling.

This document records the migration identities and the effective database state verified from PostgreSQL catalogs and Supabase security/performance checks. It does **not** recreate, approximate, or claim to preserve the original SQL statements. Do not run this Markdown document as SQL, do not use it to baseline migrations, and do not mark any historical migration as applied solely because an object described here exists.

For future changes, create new forward-only migrations from the verified current state. Keep the original migration identities below as immutable history references.

## Phase 1 migration history

All 14 entries below were found in `supabase_migrations.schema_migrations` on the live project:

| Version | Migration | Recorded purpose / current evidence |
|---|---|---|
| 20261216151317 | `phase1_harden_current_staff_clinic_helper` | Hardened `current_staff_clinic_id()` as SECURITY DEFINER with an empty search_path, schema-qualified staff lookup, `auth.uid()`, and active-staff filtering. |
| 20261216151414 | `phase1_bind_write_rpcs_to_authenticated_staff` | Hardened `current_staff_role()`; bound visit registration, direct lab/imaging visit creation, lab payment collection, consultation signing, legacy lab ordering and stock adjustment to the authenticated active staff actor. |
| 20261216151442 | `phase1_remove_anonymous_table_write_privileges` | Revoked anonymous table DML and sequence write privileges; changed default privileges to prevent future anonymous writes. |
| 20261216151458 | `phase1_revoke_client_execution_of_trigger_functions` | Revoked PUBLIC/anon/authenticated EXECUTE on public trigger-returning functions. |
| 20261216151602 | `phase1_bind_clinical_and_operations_rpcs_to_actor` | Added authenticated-actor checks to 12 clinical/operations RPCs. Exact historical function list is not reconstructed here. |
| 20261216151930 | `phase1_finish_remaining_rpc_actor_checks` | Added actor checks to deferred lab activation, imaging catalogue creation, lab deferral, legacy lab-payment preparation and consultation follow-up policy resolution. |
| 20261216151937 | `phase1_scope_lab_financial_integrity_helper` | Scoped `lab_financial_integrity_exceptions(uuid)` to the authenticated staff member's clinic and pinned its search_path. |
| 20261216151945 | `phase1_restrict_internal_maintenance_rpcs` | Removed client EXECUTE from `cleanup_orphan_duplicate_products(uuid)`, `sync_consultation_legacy_diagnosis_summary(uuid)` and `sync_lab_item_payment_status(uuid)`. |
| 20261216152046 | `phase1_lock_platform_admin_audit_log_to_backend` | Revoked table privileges on `platform_admin_audit_log` from anon and authenticated roles. |
| 20261216152531 | `phase1_harden_rls_search_path_and_anon_access` | Removed broad stock-movement insertion; replaced conflicting patient UPDATE access with clinic/role-scoped access; restricted payment-allocation insertion; limited anonymous SELECT to public reference data; hardened selected helper search paths. |
| 20261216152610 | `phase1_fix_remaining_invoker_function_search_paths` | Pinned search_path on remaining invoker functions that lacked an explicit path. |
| 20261216152717 | `phase1_restrict_lab_payment_collection_role` | Removed the doctor role from selected laboratory payment collection; retained admin, receptionist and billing-clerk access. |
| 20261216153938 | `phase1_remove_duplicate_audit_select_policy` | Removed an exact duplicate audit-log SELECT policy. |
| 20261216154001 | `phase1_standardize_security_definer_search_paths` | Standardized search_path on 45 SECURITY DEFINER functions. |

## Effective database state verified on 2026-12-16

### Authentication and tenant context

The live definitions were read with `pg_get_functiondef`:

- `public.current_staff_clinic_id()` is SQL, STABLE, SECURITY DEFINER, and `SET search_path TO ''`. It resolves the active staff row matching `auth.uid()`.
- `public.current_staff_role()` is SQL, STABLE, SECURITY DEFINER, and `SET search_path TO ''`. It resolves `coalesce(active_role, role)` for the active authenticated staff row.
- The partial unique index `staff_one_active_clinic_per_auth_user` exists on `staff(auth_user_id)` for non-null, active identities. The preflight found no duplicate active clinic identities.

### Function security

- Catalog inspection found 64 public SECURITY DEFINER functions; all 64 had an explicit pinned search_path at the time of capture.
- The Security Advisor still reports 51 SECURITY DEFINER functions executable by authenticated users. These are not automatically vulnerabilities: they include intended RPC entry points. Do not revoke them wholesale. Continue checking each function's actor, clinic, role, input validation and grants.
- No anonymous EXECUTE grant on SECURITY DEFINER functions was reported in the preceding security review.
- Trigger-returning functions are not intended as client-callable RPCs.

### Table privileges and RLS

- Anonymous SELECT is limited to the three public reference tables: `icd10_codes`, `drug_classes`, and `product_templates`.
- Anonymous INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privileges on public tables and anonymous sequence write privileges were revoked.
- The broad `stock_movements_insert` policy is absent.
- Patient UPDATE access is handled by the clinic-scoped, role-restricted staff policy.
- Payment-allocation INSERT is restricted to clinic-owned payments and authorized roles.
- `platform_admin_audit_log` is not accessible to anon/authenticated clients.
- The duplicate audit-log SELECT policy is absent.

### Laboratory financial helper

The live `lab_financial_integrity_exceptions(uuid)` definition was read from the catalog. It is SECURITY DEFINER, has an empty search_path, schema-qualifies its relations, and requires the supplied clinic ID to equal `current_staff_clinic_id()`.

## Subsequent related migrations (not part of the 14 Phase 1 entries)

The live migration history also records:

- `190_enforce_tenant_bound_staff_and_lab_attachments` — applied at version `20261216164454`; also present in the custom `public.schema_migrations` ledger. The active-staff unique index, lab attachment table policies, storage policies and private bucket restrictions were verified present.
- `191_optimize_rls_initplans_and_remove_duplicate_index` — applied at version `20261216164716`; changed selected RLS predicates to scalar subqueries and removed the duplicate lab-order-item index.
- `192_split_all_policies_into_command_specific_policies` — applied at version `20261216165257`; replaced broad ALL policies with command-specific write policies while retaining SELECT policies.

Migration 193 (`20261216172750`) consolidated the final two overlapping policy groups while preserving their complete OR semantics: clinic UPDATE still allows clinic admin or platform admin; patient SELECT still allows platform owner, own-clinic staff or authorized support access. The Performance Advisor now reports no warning-level performance findings. Informational findings about unindexed foreign keys and unused indexes remain; they are not RLS warnings and require workload-aware review before adding or dropping indexes.

## Known limitations and next reconciliation work

1. The original SQL text for the 14 Phase 1 migrations has not been recovered. This file is deliberately not represented as their source.
2. This is a forward-only inventory, not a full schema dump. It does not contain every function body, trigger definition, policy expression, grant, or data migration effect.
3. Before a clean-room restore or new-clinic database bootstrap, produce a full schema/role/data export and separately preserve Storage objects and Auth/Storage customizations.
4. The project is on the Supabase Free plan. Supabase's managed daily backups are not included. Manual off-site database exports and a tested restore are required; their existence is not yet verified.
5. Do not run historical migration files or blanket-baseline the custom migration ledger. Use reviewed forward-only migrations from the live state.

## Reproducible catalog extraction

For a future full SQL snapshot, use the Supabase CLI against the live project and store the output in encrypted off-site storage. Supabase's CLI dump excludes managed schemas such as `auth` and `storage`; separately export any custom Auth/Storage schema changes and Storage objects. The default schema dump does not include table data or custom roles, so those require separate `--data-only` and `--role-only` exports. A dump is not a verified backup until its files are checked and a restore has been successfully rehearsed.
