# Migration History Reconciliation — Phase 1

**Audit date:** 2026-12-13  
**Repository:** `asyxtus/totalcare-os`  
**Branch reviewed:** `audit/offline-sync-hardening`  
**Supabase project:** TotalCareOS (`qotmftzhffapoohuvbtr`)  
**Scope:** Read-only metadata/schema inspection. No patient rows queried. No database writes, migration execution, baseline operation, or schema mutation performed.

## Executive finding

The repository migration directory and the live database migration ledger are materially out of sync. A bulk `npm run migrate` or `npm run migrate:baseline` is unsafe.

- Repository contains **171 numbered SQL files**.
- Live `public.schema_migrations` contains **109 rows**, covering the numeric range 23–131.
- The repository contains **62 filenames not recorded** in the live ledger: four same-prefix files within the 23–131 range, plus 58 files numbered after 131.
- Many later migration effects are already present in the live schema, so the missing ledger rows do **not** mean all 62 migrations are unapplied.
- At least three migration effects are demonstrably absent: product duplicate-identity protection (124), consultation documentation event audit (174), and signed-consultation immutability trigger (175).
- The repository's custom migration runner would attempt to execute every unrecorded filename. That would mix already-present changes with genuinely missing changes and can fail or cause unintended data/DDL effects.

## 1. Tracking system

The project uses a custom `public.schema_migrations` table. The standard Supabase CLI history table `supabase_migrations.schema_migrations` is absent in this project.

The custom ledger contains 109 rows. The earliest recorded file is `23_foundation_patch_estimated_age_aging.sql`; the latest is `131_multi_role_staff.sql`. This is consistent with one recorded filename for each numeric prefix from 23 through 131.

The repository contains duplicate numeric prefixes. The current runner sorts by numeric prefix and then filename, but records the full filename. This means multiple files can share a prefix and both be considered pending independently. It is not a safe versioning scheme for long-term concurrent development.

## 2. Same-prefix files not in the ledger

These repository files are not recorded under their own filenames:

| Unrecorded file | Live evidence | Preliminary classification |
|---|---|---|
| `117_patient_insurance_update.sql` | `patient_insurance.updated_at` exists and trigger `patient_insurance_updated_at` is installed | Effect present; ledger filename mismatch |
| `118_cleanup_orphan_duplicate_products.sql` | `cleanup_orphan_duplicate_products(uuid)` exists | Function present; ledger filename mismatch |
| `124_product_duplicate_protection.sql` | `idx_products_active_identity_per_clinic` is absent | **Effect missing** |
| `129_fix_patient_update_rls.sql` | `patients_update_staff` policy exists | Policy present; ledger filename mismatch |

The matching effects do not prove exactly when or by which SQL path they were installed. They do prove that simply rerunning these files is not an appropriate reconciliation method.

For migration 124, a read-only aggregate using the migration's active-product identity expression found **zero active duplicate groups and zero extra active product rows** at audit time. The unique index is nevertheless absent. Recheck immediately before any future application; this aggregate is not permission to apply the migration.

## 3. Unrecorded migrations after 131

All repository migrations numbered 132–183 are absent from the custom ledger. However, numerous corresponding objects are present in the live database. Verified examples include:

- **Consultation diagnoses:** `consultation_diagnoses`, `save_consultation_diagnoses()`, and the legacy-summary synchronization trigger.
- **Laboratory catalog integration:** `clinic_lab_tests` and `clinic_lab_panels`.
- **Direct diagnostics:** direct lab and imaging visit RPCs, imaging catalog, imaging orders and imaging order items.
- **Follow-up workflow:** `consultation_followup_policies` and follow-up policy/scheduling functions.
- **Patient-supplied medication workflow:** patient-supplied fields on `dispensing_records`.
- **Lab billing:** `billing_mode` and `billing_status` on `lab_order_items`, plus billing transition, audit, readiness and encounter-reconciliation triggers.
- **Encounter workflow:** `get_encounter_journey()`, `advance_encounter_status()`, and lab-driven encounter reconciliation.
- **Onboarding:** `onboarding_tours`, `onboarding_steps`, and `staff_onboarding_progress`.
- **Offline idempotency:** `offline_mutation_idempotency` and idempotent patient registration, appointment booking, consultation completion and lab-order RPCs.
- **Lab payment workflow:** selected-item payment preparation/collection functions and lab financial audit helpers.

These are positive schema-presence checks, not proof that every statement in every migration file was applied correctly. Function bodies, policies, indexes, constraints, grants and data backfills still need per-file comparison.

## 4. Confirmed missing effects requiring attention

### 4.1 Migration 124 — active product duplicate protection

The migration's unique index `idx_products_active_identity_per_clinic` is absent. The migration also deactivates duplicate active products before creating the index. The live aggregate found no duplicates under its identity expression, but this must be rechecked immediately before a controlled migration.

### 4.2 Migration 174 — consultation documentation audit events

The table `consultation_documentation_events` is absent. The live definitions of `sign_consultation()` and `create_consultation_addendum()` do not reference or write to that table.

This means the intended append-only event trail for signatures and addenda is not installed. Do not run the historical migration verbatim without reviewing its SECURITY DEFINER functions and strengthening actor authentication as part of the planned authorization remediation.

### 4.3 Migration 175 — signed consultation immutability

The function `prevent_signed_consultation_mutation()` and trigger `trg_prevent_signed_consultation_mutation` are both absent. The `signed_at` and `signed_by` columns do exist, but the database-level guard that prevents direct mutation of a signed SOAP is not installed.

This is a clinical-record integrity gap. The historical migration should be reviewed for update and delete behavior and integrated with the authenticated-actor remediation before deployment.

## 5. Why the current runner must not be used

The custom runner:

1. Reads `public.schema_migrations`.
2. Treats every repository filename absent from that table as pending.
3. Executes all pending files in numeric-prefix/filename order.
4. Records each filename only after execution.

Given the current state, this would attempt 62 files, including later migrations whose principal objects already exist. Some files contain data updates/backfills, function replacements, triggers, or policy changes; rerunning them without exact idempotency and current-definition review is unsafe.

The README's baseline instructions say 121 existing migrations are applied. The live ledger contains 109 rows, not 121. More importantly, the runner's `--baseline` mode marks every current repository file as applied without executing SQL. That would conceal the confirmed missing effects above and is not an acceptable repair.

## 6. Recommended reconciliation method

Do not bulk-run or blanket-baseline.

1. Build a per-file manifest with three states: **verified present**, **verified missing**, and **unresolved**. For each file, compare its complete SQL effects against live functions, tables, columns, indexes, constraints, policies, triggers, grants and relevant data invariants.
2. For a file whose complete effect is verified present, record that exact filename as applied in the custom ledger only after review. This is a history-only repair, not a schema change.
3. For a file with missing effects, prepare a reviewed, tested forward migration. Do not blindly replay historical files if their SECURITY DEFINER logic, actor checks, search paths or data backfills need hardening.
4. Resolve the 124/174/175 gaps as explicit reviewed changes, with clinical and pharmacy workflow regression tests.
5. Replace the unsafe blanket baseline behavior with a guarded process. Add a runner preflight that refuses to execute old unrecorded files or ambiguous same-prefix sequences.
6. Regenerate and verify the schema snapshot from the live database after the reconciliation. The repository snapshot is stale and is not a reliable representation of the current live state.
7. Only after local testing, backup/rollback planning and explicit approval should any production migration or ledger repair be performed.

## 7. Evidence and limitations

- Live queries inspected metadata and schema objects only; no patient records or clinical note contents were queried.
- No exploit attempts were made.
- No production SQL was changed during this reconciliation.
- The object checks above are a first-pass reconciliation, not a complete statement-by-statement proof for all 171 migration files.
- The next phase must compare every unrecorded migration's full SQL with the live schema, especially any migration that modifies existing functions or performs data backfills.
