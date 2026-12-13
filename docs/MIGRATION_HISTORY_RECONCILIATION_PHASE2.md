# Migration History Reconciliation — Phase 2

**Audit date:** 2026-12-13  
**Repository:** `asyxtus/totalcare-os`  
**Branch:** `audit/offline-sync-hardening`  
**Live database:** TotalCareOS, `public.schema_migrations`  
**Scope:** Read-only database metadata/schema checks plus repository migration and caller inspection. No production SQL was executed.

## Executive summary

The reconciliation classified the 62 historical repository migration files absent from the live ledger. The manifest now also tracks the newly prepared migration 184 separately as `prepared_not_applied` and `not_approved`. It is deliberately evidence-based and does not treat a missing ledger filename as proof that the migration's SQL is unapplied.

| Classification | Files | Meaning |
|---|---:|---|
| `effect_present` | 29 | Principal object/effect checked is present |
| `effect_present_superseded` | 11 | Principal object exists but later migrations redefine it |
| `partial` | 15 | Some effects exist; semantic equivalence, grants, authorization or other statements remain unverified |
| `effect_missing` | 5 | Specific expected database effects are absent |
| `effect_present_with_clinical_review` | 1 | Catalogue data exists, but clinical content needs validation |
| `unresolved_data_backfill` | 1 | One-time data backfill cannot be inferred from current schema metadata |
| **Total** | **62** | |

The detailed manifest is `migrations/reconciliation-manifest.json`. It contains 63 entries: the 62 historical reconciliation entries plus migration 184. Every entry includes the filename, Git blob SHA, evidence classification and the specific evidence checked. The runner validates those blob SHAs so a reviewed migration cannot silently change after review.

## 1. Confirmed missing effects

Five historical migration files have specific missing effects:

| File | Missing effect | Operational significance |
|---|---|---|
| `124_product_duplicate_protection.sql` | `idx_products_active_identity_per_clinic` | Duplicate active product identities are not prevented by the intended unique index. Zero duplicate groups were found in the read-only aggregate at audit time. |
| `174_harden_soap_audit_trail.sql` | `consultation_documentation_events` and signature/addendum event writes | The intended append-only clinical documentation event trail is absent. |
| `175_enforce_signed_consultation_immutability.sql` | `prevent_signed_consultation_mutation()` and its trigger | The database-level signed SOAP immutability guard is absent. |
| `177_offline_triage_idempotency.sql` | `save_triage_idempotent()` | Offline triage synchronization RPC is absent. |
| `179_offline_prescription_idempotency.sql` | `create_prescription_idempotent()` | Offline prescription synchronization RPC is absent. |

Note that the other file sharing prefix 175, `175_offline_patient_registration_idempotency.sql`, has its principal effect present: the idempotency table and patient registration RPC exist.

## 2. Offline synchronization impact: migrations 177 and 179

This is not merely a missing optional feature. The current application calls both missing RPCs:

- `lib/actions/triageOffline.ts` calls `save_triage_idempotent`.
- `lib/actions/prescriptionOffline.ts` calls `create_prescription_idempotent`.
- `components/OfflineSyncManager.tsx` processes `triage-capture` and `prescription-order` queue entries through those actions.

The two RPCs were confirmed absent using exact PostgreSQL function-signature lookups. The application treats unrecognized RPC errors as retryable failures. A missing-function/PostgREST schema-cache error is not included in the permanent-error classifiers, so these queue items may remain in a failed/retry cycle instead of being clearly identified as a server configuration problem.

**Operational risk:** an offline triage or prescription may remain encrypted in the local outbox and fail to reach the server. The app must not display it as synchronized or completed. The later remediation should:
1. Install hardened, reviewed equivalents of the two missing RPCs.
2. Classify missing-RPC/schema-cache errors as blocked configuration errors, not transient network failures.
3. Explain the reason to staff, retain the local encrypted record, and offer a safe retry only after the backend is repaired.
4. Verify replay/idempotency and cross-clinic rejection using separate staff accounts.

The migration source for both RPCs checks `auth.uid()` against an active staff row and validates clinic/visit ownership. Preserve and strengthen these checks when producing forward migrations.



## 2A. Hardening required before restoring the missing offline RPCs

The historical source files for migrations 177 and 179 should not be replayed verbatim:

- The live `current_staff_role()` helper returns `coalesce(active_role, role)`, but the historical offline triage and prescription RPCs authorize against `staff.role` alone. This does not consistently enforce the staff member's selected active role in the multi-role staff model. The prescription function's admin override also checks the base role rather than the active role.
- `offline_mutation_idempotency` has a unique key on `(clinic_id, operation_id)`, but no request/payload hash. The functions should reject reuse of the same operation ID with a different payload and serialize concurrent first submissions (for example with a transaction-scoped advisory lock) so a retry cannot create a duplicate or become a misleading permanent failure.
- Hardened replacements should keep the authenticated-user binding, active-staff check, clinic/visit/consultation ownership checks, and no-stock-decrement behavior for prescription creation. Use a tightly pinned search path and schema-qualified objects.

## 2B. Staff-facing handling for missing offline RPCs

The current actions previously classified unknown RPC/schema-cache errors as transient, which could leave an operation retrying indefinitely. The branch now changes `triageOffline.ts` and `prescriptionOffline.ts` to recognize missing-function/schema-cache errors as blocked configuration failures in English and French. The message states that the record remains encrypted on the device and has not synchronized, and directs staff to the clinic administrator. The existing Sync Center displays blocked operations and their last error, while retaining the local outbox record. This does not install the missing database functions; it prevents the app from misrepresenting or endlessly retrying the failure.

## 3. GRIX laboratory catalogue and clinical range caveat

Read-only aggregate checks show:

- Three clinics in the database.
- 234 catalogue rows with a GRIX `lab_code`.
- 234 corresponding clinic catalogue links.
- All three clinics have GRIX-coded catalogue entries.
- 66 catalogue rows have starter reference-range values.

The catalogue and range effects from migrations 140–141 are present. However, migration 141 installs standard adult starter ranges, and the migration itself says they must be checked against the actual analyser/method. These values must be clinically validated by each laboratory before automated abnormal/critical flags are relied upon, particularly for paediatric patients and method-dependent assays.

## 4. Seed data and other verified effects

Additional aggregate checks confirmed:

- Phase 2 onboarding: 7 tours, 21 steps.
- Phase 3 onboarding: 5 tours, 19 steps.
- Competency framework: 5 training scenarios, 15 scenario steps.
- Imaging catalogue, orders and order-item tables and their principal RPCs/policies exist.
- Lab billing fields, selected-payment RPCs, billing transition/audit triggers and encounter reconciliation triggers exist.
- Consultation diagnosis table, principal indexes/policies, diagnosis RPC and legacy-summary synchronization trigger exist.
- Follow-up entitlement tables and principal workflow functions exist.
- Patient registration, appointment booking, consultation completion and lab-order idempotency RPCs exist.

These checks confirm principal object presence, not complete equivalence of every historical SQL statement.

## 5. Unresolved migration 165 backfill

Migration 165 iterates over visits in selected statuses and calls `advance_encounter_status`. Current status counts cannot prove whether historical eligible rows were processed at the time of migration. A read-only re-evaluation of the current transition logic found 5 of 14 currently waiting_lab/waiting_pharmacy/billing encounters that would transition now (1 billing→discharged, 2 waiting_lab→billing, 1 waiting_lab→discharged, 1 waiting_pharmacy→discharged). New visits can naturally enter those statuses after a successful backfill.

Do not replay migration 165. Before deciding whether it was applied, design a controlled, read-only candidate query using timestamps, linked lab/pharmacy state and the migration's exact transition logic. Any repair should be a new reviewed forward migration, not a blind replay.



## 5A. High-priority authorization issue in encounter advancement

The current `advance_encounter_status(uuid)` implementation is SECURITY DEFINER and executable by `authenticated`. A read-only catalog/function inspection confirmed that its body contains neither an `auth.uid()` check nor a current-clinic membership check. It accepts only a visit UUID, locks and may update that visit, then returns the encounter journey.

This means the application-level call to the RPC is not sufficient tenant isolation: an authenticated caller who can invoke the function may attempt to advance a visit outside their clinic by supplying its UUID. This is a high-priority cross-tenant workflow mutation risk. Do not solve this by revoking the RPC blindly because legitimate workflow callers depend on it. The forward fix must derive the caller's active staff identity and clinic from trusted database state, verify visit ownership and role/workflow eligibility, and test cross-clinic negative cases. No exploit attempt was made and no data was changed.

## 6. Migration runner hardened

The old runner had two unsafe behaviours:

- `npm run migrate` attempted every filename missing from the custom ledger, including historical files whose effects may already exist.
- `npm run migrate:baseline` marked every repository migration as applied without executing or verifying its SQL effects.

The runner has now been changed to fail closed:

- `npm run migrate:status` is read-only and does not create the ledger table.
- `npm run migrate -- --check-manifest` validates the 62 audited Git blob SHAs.
- Blanket baseline is disabled.
- Automatic apply-all is disabled.
- A single migration can only execute when the manifest explicitly contains `execution: "approved_to_apply"`, the file hash matches, the caller supplies `--confirm-apply`, and the file is not already recorded.
- SQL and ledger insertion run in one transaction with an advisory transaction lock and bounded lock/statement timeouts.
- The manifest currently approves **zero** migrations for execution.

The migration README was rewritten to remove the incorrect 121-migration baseline instruction and to document the safe commands.

## 7. CI validation

The GitHub Actions workflow now runs:

- `node --check scripts/migrate.mjs`
- `node scripts/migrate.mjs --check-manifest`
- TypeScript check
- Production build

The migration syntax and manifest-validation step passed in workflow run **#27**. At the time this report was prepared, TypeScript/build were still running; their final result must be checked before treating CI as green.

## 8. Remaining work

1. Finish semantic comparison for the 15 partial and 11 superseded files, including current function bodies, overloads, grants, RLS policies, constraints and data effects.
2. Design the controlled migration-165 backfill audit.
3. Prepare hardened forward migrations for missing effects 124, 174, 175, 177 and 179. Do not replay the historical files verbatim.
4. Add offline queue handling for missing RPC/schema-cache errors so staff see a clear blocked reason and local work remains preserved.
5. Only after review, regression tests, backup/rollback planning and explicit approval should production DDL or ledger-only history repair be proposed.

## Safety boundary

No production schema, function, policy, trigger, index, table, data, or migration ledger was changed during Phase 2. No patient rows or clinical note contents were queried. No migration was executed, no baseline was run, and no exploit attempts were made.


## 9. Migration 184 prepared — offline sync RPC restoration

A new forward migration, `migrations/184_offline_sync_rpc_hardening.sql`, has been added to the feature branch. It restores both offline RPCs already called by the application:

- `save_triage_idempotent`
- `create_prescription_idempotent`

It does not replay historical migrations 177 or 179. The migration adds SHA-256 request hashes to the existing idempotency table, serializes first submissions with a transaction advisory lock, binds actor identity to `auth.uid()`, derives authorization from `COALESCE(active_role, role)`, checks active clinic membership and clinic-scoped records, and rejects operation-ID reuse with changed payloads or a different staff identity.

Triage preserves critical-vital review behavior. Prescription creation checks aggregate quantities for repeated product lines and explicitly does not dispense or decrement stock. Both functions pin their search paths, revoke execution from PUBLIC/anon and grant only authenticated execution.

The triage and prescription server actions now provide immediate English/French role-restriction messages and explain server-side staff/clinic, assigned-doctor, and idempotency conflicts. Blocked work remains in the encrypted outbox and is not represented as synchronized.

Detailed acceptance tests and review caveats are in `docs/MIGRATION_184_REVIEW.md`. The migration is recorded in the manifest as `prepared_not_applied` with `execution: not_approved`.

**No production SQL has been executed for migration 184.** It remains pending CI and isolated PostgreSQL validation; do not apply it to the live database yet.
