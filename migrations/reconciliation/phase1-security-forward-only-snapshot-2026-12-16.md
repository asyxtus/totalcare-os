# Phase 1 security migration reconciliation snapshot

**Snapshot date:** 2026-12-16 (UTC)  
**Supabase project:** TotalCareOS (`qotmftzhffapoohuvbtr`)  
**Database:** PostgreSQL 17.6.1.141, `eu-west-1`  
**Branch:** `security/server-only-admin-client`

## Important classification

This is a **forward-only current-state reconciliation snapshot**, not a copy of the original 14 SQL migration files and not a replayable migration.

Supabase's migration-history listing exposes migration versions and names, but not the original SQL bodies. The exact historical SQL for the 14 Phase 1 migrations was not available from the connected tooling. No historical SQL has been invented or reconstructed and labelled as original.

Use this document to understand the recorded sequence and verified effects. For future changes, write new reviewed forward migrations against the current live state. Do not replay the 14 historical Phase 1 migrations.

## Recorded Phase 1 migration sequence

The following 14 entries are present in the Supabase native migration history:

| Version (UTC timestamp) | Migration |
|---|---|
| 20261216151317 | `phase1_harden_current_staff_clinic_helper` |
| 20261216151414 | `phase1_bind_write_rpcs_to_authenticated_staff` |
| 20261216151442 | `phase1_remove_anonymous_table_write_privileges` |
| 20261216151458 | `phase1_revoke_client_execution_of_trigger_functions` |
| 20261216151602 | `phase1_bind_clinical_and_operations_rpcs_to_actor` |
| 20261216151930 | `phase1_finish_remaining_rpc_actor_checks` |
| 20261216151937 | `phase1_scope_lab_financial_integrity_helper` |
| 20261216151945 | `phase1_restrict_internal_maintenance_rpcs` |
| 20261216152046 | `phase1_lock_platform_admin_audit_log_to_backend` |
| 20261216152531 | `phase1_harden_rls_search_path_and_anon_access` |
| 20261216152610 | `phase1_fix_remaining_invoker_function_search_paths` |
| 20261216152717 | `phase1_restrict_lab_payment_collection_role` |
| 20261216153938 | `phase1_remove_duplicate_audit_select_policy` |
| 20261216154001 | `phase1_standardize_security_definer_search_paths` |

## Effect inventory (summary, not original DDL)

The Phase 1 sequence hardened the active-staff clinic and role helpers; bound write RPCs to the authenticated actor; added actor checks to clinical and operations RPCs; removed anonymous table-write and sequence privileges; revoked client execution of trigger-returning functions; restricted internal maintenance RPCs and platform-admin audit-log access; scoped lab financial-integrity inspection to the caller's clinic; restricted lab payment collection to the intended operational roles; removed an exact duplicate audit SELECT policy; restricted anonymous SELECT access to public reference data; and standardized function search paths, including 45 SECURITY DEFINER functions.

The exact affected function signatures and SQL bodies must be obtained from the live database when a future change needs them. Do not infer their bodies from the migration names.

## Verified current-state inventory (2026-12-16)

The following values were queried from the live database after migrations 190 and 191:

- Public tables: **89**; with RLS enabled: **89**.
- Public views: **10**; with `security_invoker=true`: **10**.
- Anonymous SELECT grants on public tables: **3**, exactly `drug_classes`, `icd10_codes`, and `product_templates`.
- Public SECURITY DEFINER functions: **64**.
- Public SECURITY DEFINER functions executable by `anon`: **0**.
- Public SECURITY DEFINER functions executable by `authenticated`: **51**. These are intended RPCs; the advisor warning is not a reason to revoke them indiscriminately.
- Current public + Storage RLS policy count: **178**.
- Current SECURITY DEFINER function-definition fingerprint (MD5 of ordered `pg_get_functiondef` output): `0bfe9c37cb87f1679c4cc556df8a4cb6`.
- Current public + Storage policy fingerprint (MD5 of ordered policy expressions): `95b254bd7012832a82a2fee4a6a79d23`.

These fingerprints are audit comparison values, not cryptographic signatures and not a substitute for a full SQL export.

## Forward migrations after Phase 1

The following new migrations are committed in the repository and present in Supabase native migration history:

- `190_enforce_tenant_bound_staff_and_lab_attachments.sql` — version `20261216164454`. Enforces one active clinic membership per auth identity, clinic/order-bound lab attachment table and Storage policies, and a 10 MiB allowlist for JPEG, PNG, WebP, and PDF uploads.
- `191_optimize_rls_initplans_and_remove_duplicate_index.sql` — version `20261216164716`. Wraps row-invariant auth/helper calls in initplans in 10 RLS policies and removes the unused duplicate `idx_lab_order_items_readiness`, retaining the identical actively used `idx_lab_order_items_work_queue`.

Both migrations were verified against the live schema after application. Authenticated role simulations showed:
- Test Clinic Douala sees its own 26 patients, 33 visits, 20 attachment rows, and 20 matching Storage objects.
- Total Care Medical Clinic sees no Test Clinic patient, visit, attachment, or lab Storage rows.
- Bonaberi Medical Center sees its own 84 patients, 10 attachment rows, and 11 Storage objects (one existing unregistered object).
- A cross-clinic patient UPDATE affected zero rows.
- A forged cross-clinic lab attachment INSERT was rejected by RLS.
- A forged cross-clinic Storage object INSERT was rejected by RLS.

These are targeted SQL authenticated-role simulations, not a full browser penetration test.

## Migration ledger reconciliation warning

The Supabase native migration history and the application's custom `public.schema_migrations` ledger are separate systems. After verifying migrations 190 and 191 in the Supabase native history and checking their live effects, both filenames were inserted into the custom application ledger. The custom ledger now contains **114 rows**, with migration 191 recorded as the latest filename.

The broader historical mismatch remains: **68 repository migration files remain unrecorded** in the custom ledger and are classified in `migrations/reconciliation-manifest.json`. This is not permission to execute or baseline them. The application migration runner remains fail-closed; do not run the old baseline command or replay historical files just to make counts match. Reconcile each remaining file individually from live evidence before any execution decision.

## Backup and recovery status

The owning Supabase organization is on the **Free** plan. Supabase documentation states that scheduled downloadable daily database backups are for Pro, Team, and Enterprise plans; Free projects should export their data with the Supabase CLI and keep off-site backups. PITR is a paid add-on for Pro, Team, and Enterprise and is not available on this Free plan.

No managed backup or tested restore was verified for this project. Supabase database dumps exclude Storage object bytes, so the private `lab-attachments` bucket must be backed up separately. See `docs/backup-and-recovery.md` for the low-cost manual procedure.

## Operational rule

Before any future schema migration on this shared database:
1. Export roles, schema, and data and separately export Storage objects.
2. Verify the exports exist, are encrypted, and are stored off-site.
3. Apply one reviewed migration.
4. Verify native migration history, RLS, critical workflows, and tenant isolation.
5. Update the custom migration reconciliation manifest and this snapshot as appropriate.

Do not use this document as SQL to replay.
