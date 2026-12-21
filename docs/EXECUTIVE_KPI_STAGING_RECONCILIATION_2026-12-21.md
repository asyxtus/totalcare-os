# Executive KPI and longitudinal-care staging reconciliation — 2026-12-21

## Scope and environment

- Supabase project: existing TotalCare OS staging project `qotmftzhffapoohuvbtr`.
- Vercel/GitHub branch: `security/server-only-admin-client`.
- No Production database migration or Production deployment was performed.
- No historical patient records were backfilled into the new feedback or chronic-care registries.

## Migration history

The following migrations were applied directly through the connected Supabase migration interface:

- `20261220232653 executive_kpi_foundations_and_summary`
- `20261220232705 executive_kpi_summary_service_revenue_fix`
- `20261220232725 executive_kpi_summary_grouping_correction`
- `20261220232747 executive_kpi_margin_coverage_and_productivity_fix`
- `20261220232914 patient_feedback_status_lookup` (temporary lookup function; superseded and removed by the column-scoped read migration)
- `20261220234032 patient_feedback_column_scoped_read`
- `20261220234226 executive_kpi_billed_revenue_and_cash_collected`
- `20261220234303 executive_kpi_pos_partial_cost_coverage_fix`
- `20261220233140 executive_kpi_response_coverage_and_lab_tat`
- `20261220233238 service_cost_capture_for_lab_and_imaging`
- `20261220233347 executive_kpi_service_cost_joining`
- `20261220233444 patient_feedback_explicit_consent`
- `20261220233618 executive_kpi_use_existing_vitals_and_hba1c_results`
- `20261220233837 executive_kpi_write_audit_triggers`
- `20261220233933 executive_kpi_unclassified_insurance_balances`
- `20261221000633 patient_timeline_show_prescription_items`

The original migration SQL was executed directly in the connected staging project and is not represented here as if it were recovered verbatim. This document is a forward-only reconciliation record of the resulting schema and behavior; it does not fabricate migration history.

## New data foundations

### Patient experience

`patient_experience_feedback` stores one voluntary staff-assisted survey per patient visit:

- Overall rating 1–5.
- Optional waiting-time, communication and cleanliness ratings.
- Optional comment, capped at 2,000 characters.
- Explicit consent confirmation and timestamp.
- Clinic, patient, visit and recording staff attribution.

Only authorised reception, nursing, billing and admin staff can insert feedback. Admin/doctor read access is clinic-scoped. Anonymous access is revoked. A database trigger writes a non-comment audit event with the staff actor, visit and rating dimensions. The patient chart checks for an existing survey through clinic-scoped RLS and column-level SELECT on `visit_id`; no separate feedback lookup helper function remains. Comments and attribution/internal columns are not client-readable through that path.

### Chronic disease registry

`patient_chronic_conditions` records explicitly registered hypertension and diabetes cohorts, patient-specific targets, status and assigned clinician. Diagnoses are not inferred from free text.

`chronic_care_assessments` supports externally obtained HbA1c values and source notes. Routine BP is reused from existing outpatient `vitals` and inpatient `vital_signs`; the KPI does not require staff to enter BP a second time. HbA1c is read from existing laboratory results, with a manually documented external result as fallback.

Clinic-scoped RLS is enabled. Doctors/admins can manage the registry; doctors, admins and nurses can add measurements. Anonymous access is revoked. Insertions and registry updates are written to the audit log by a pinned-search-path trigger that derives the actor from the authenticated session; the trigger function is not directly executable by clients.

## Direct-cost capture

Nullable `direct_cost_xaf` fields were added to:

- `service_prices` — consultations and other priced services.
- `clinic_lab_tests` and `clinic_lab_panels` — individual tests and panels.
- `imaging_catalog` — imaging services.

The administration pricing screens now capture these costs. Pharmacy costs continue to use product purchase cost. Missing costs remain unknown; they are never treated as zero.

## KPI function

`public.executive_kpi_summary(uuid,date,date)` is SECURITY INVOKER, clinic-bound to `current_staff_clinic_id()`, restricted to administrators, and executable by authenticated users only (PUBLIC/anon revoked).

It returns:

- Patient experience average, positive-rating rate, response count and response coverage.
- Documentation completeness for completed consultations with subjective/chief complaint, examination, diagnosis, treatment plan and signature.
- Matured follow-up obligation completion; cancelled and patient-declined obligations are excluded from the denominator.
- Hypertension control using the latest existing BP in 90 days and patient-specific targets.
- Diabetes control using the latest HbA1c in 180 days and patient-specific targets.
- Kept appointment rate for past scheduled/arrived appointments; cancellations excluded.
- Mean laboratory turnaround from order time to the last result timestamp for completed in-house items with results.
- Billed revenue by service date, cash collected by payment date, and contribution margin by category, including known-cost coverage.
- Current patient and insurer outstanding balances separately, with unclassified insurer receivables shown separately instead of being mislabelled as patient debt.
- Completed consultations by clinician over the selected period.

A null percentage means no eligible denominator/data. Missing BP/HbA1c measurements remain in the active chronic-care denominator and are not counted as controlled. Contribution margin is shown only for the portion of revenue with known direct cost; cost coverage is displayed alongside it.

## Patient timeline prescription detail

The timeline previously displayed only prescription status and general prescription notes. The `20261221000633 patient_timeline_show_prescription_items` migration updates `public.get_patient_timeline_page(uuid,timestamptz,text,integer)` to include the linked prescription items in each prescription event.

Each item now contributes the medication/product name (or free-text drug name), strength, dose, route, frequency, duration, prescribed quantity and instructions when present. Product names are joined only to products belonging to the current clinic. Prescription status and prescription-level notes remain visible. The timeline function remains SECURITY INVOKER; verification confirmed anon EXECUTE=false and authenticated EXECUTE=true. Existing prescription rows were not changed.

## Verification performed

- The KPI RPC executed successfully under an authenticated Test Clinic administrator context.
- Function ACL check: `executive_kpi_summary` is SECURITY INVOKER, anon EXECUTE=false, authenticated EXECUTE=true.
- The temporary `patient_feedback_visit_ids` helper was removed. Patient feedback is now read through clinic-scoped RLS and column-level grants; comment and attribution columns are not client-readable.
- New feedback and chronic-care tables have RLS enabled and no anon table privileges.
- The summary query returned existing staging metrics without inserting or changing patient data. A rolled-back test temporarily populated direct-cost values inside a transaction and confirmed that consultation, laboratory and pharmacy cost-coverage/margin calculations populated correctly; the transaction was rolled back.
- No patient feedback or chronic disease registry rows were seeded during this audit.
- Prescription timeline verification: all 62 existing staging prescriptions had at least one linked prescription item (62 with items, 0 without). The updated timeline function references `prescription_items`, strength, duration and quantity; it remains SECURITY INVOKER with anon execution revoked.
- UI/E2E validation remains pending a manual Test Clinic walkthrough after the Preview build is READY.

## Known limitations / next improvements

- Patient feedback is voluntary and may be subject to response bias; always show response count/coverage.
- General appointment no-show is currently represented as a past appointment that remains scheduled; the kept-appointment KPI is an appointment-based proxy, not a unique-patient retention cohort.
- Admission service costs are not yet captured, so admission contribution margin remains unavailable until direct costs are modelled.
- The dashboard's wait-time cards continue to use the existing wait-time analytics rather than duplicate those measures in this summary.
- No Production release is authorised by this reconciliation.


## Anthropometry and obesity-risk measurements — 2026-12-21

Staging schema and workflow update:
- Extended `public.vitals` with nullable `waist_cm` and `hip_cm`; existing `weight_kg` and `height_cm` remain the single source of truth.
- Added positive-value/range constraints (0–300 cm) for waist and hip.
- Added authenticated-only SECURITY DEFINER RPC overload `save_triage_idempotent_v2`, derived from the existing hardened triage RPC. It preserves the staff/clinic checks, idempotency, triage state transition and critical-value handling while incorporating waist/hip into validation, stored measurements and request hash. The original RPC remains for backward compatibility.
- Updated the patient timeline RPC to include waist/hip and derived BMI, waist-to-height ratio and waist-to-hip ratio in the existing vitals event.
- Added a legacy request-hash fallback for already-synced offline triage operations retried by an older encrypted outbox payload. It is accepted only when both new anthropometry values are null; newly captured values remain part of the full idempotency hash. The timeline remains SECURITY INVOKER and authenticated-only.
- Online and offline triage forms now capture waist and optional hip circumference. Offline triage uses the v2 RPC; old queued payloads remain compatible because the new fields default to null.
- Patient chart displays latest anthropometry and recent trend rows. Adult BMI categories are displayed only when age is at least 18; paediatric BMI-for-age is not calculated.
- Documentation added in English and French, including measurement landmarks and clinical caveats.

No historical values were backfilled and no patient clinical records were changed. Waist thresholds are not hardcoded because sex-, age- and population-specific cut-offs require an explicitly validated policy. Ratios are screening aids, not diagnoses. Pregnancy-related interpretation requires clinician context; current pregnancy status is not inferred by this feature.

Verification:
- Confirmed both new columns exist.
- Confirmed the offline v2 RPC includes waist/hip in the insert and idempotency payload, validates both values, and permits legacy replay only for null waist/hip values.
- Confirmed `save_triage_idempotent_v2` EXECUTE is granted to authenticated and denied to anon.
- Confirmed timeline function includes waist-to-height and waist-to-hip calculations.
- Formula spot-check: 80 kg / 1.70 m gives BMI 27.7; 88 cm / 170 cm gives waist-to-height ratio 0.52; 88 cm / 102 cm gives waist-to-hip ratio 0.86.
- Application Preview build and interactive acceptance tests remain pending at the time of this note.
