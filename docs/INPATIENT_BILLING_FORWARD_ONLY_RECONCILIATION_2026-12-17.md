# Inpatient billing forward-only reconciliation — 2026-12-17

## Scope

This note records the final database state for the calendar-night inpatient billing upgrade. It is a forward-only reconciliation record, not executable migration SQL. No missing SQL history has been fabricated.

## Applied Supabase migrations

The following migrations were applied to the existing shared Supabase project:

- `inpatient_calendar_night_billing` — added timestamped bed occupancy intervals, tariff snapshots, immutable occupancy tariff fields, a billing-run audit table, clinic-scoped running-account RPC, and revised assignment/transfer/discharge/accrual logic.
- `inpatient_occupancy_write_hardening` — restricted ledger writes to validated RPCs.
- `inpatient_staff_actor_binding_and_run_log_privacy` — bound assignment, transfer and discharge operations to the authenticated staff actor; restricted billing-run audit visibility.
- `inpatient_ledger_select_only_grants` — made occupancy and accrual ledgers read-only to authenticated staff.
- `inpatient_running_account_use_allocation_payer` — attributes patient/insurer receipts using the payer type on each payment allocation.
- `inpatient_end_of_day_cutoff_and_catchup` — introduced nursing tariff snapshots and catch-up logic; its end-of-day cutoff was superseded by the next migration.
- `inpatient_midnight_cutoff_catchup` — standardized the cutoff to local midnight and added idempotent catch-up of missed nights.
- `inpatient_billing_effective_cutover` — added `billing_effective_from` to prevent retroactive billing of legacy active admissions while enabling catch-up for missed nights after the cut-over.

The source SQL for the last three direct database applications was not committed as standalone files during execution. This document records their applied names and final behavior without pretending to reconstruct the original SQL.

## Final billing rules

- A calendar night is billed when the patient occupies a bed at 00:00 Africa/Douala.
- The nightly Vercel job is configured for 23:05 UTC (00:05 Africa/Douala), shortly after the cutoff.
- The ward/bed occupancy interval containing midnight determines the room tariff.
- One unique accrual row per `(admission_id, accrual_date)` remains the duplicate-charge guard.
- Transfers close the prior occupancy interval and begin a new interval atomically.
- Room and nursing tariffs are snapshotted at the start of each occupancy interval and cannot be rewritten.
- Existing service-charge amounts are not changed. Legacy active admissions begin the new billing policy from the migration cut-over instant; the new catch-up logic does not retroactively create months of charges.
- The scheduler catches up unbilled nights after the cut-over. Discharge performs the same reconciliation before closing occupancy.
- Per-admission failures are recorded in `inpatient_billing_runs`; the cron route retries partial/failed runs up to three times. The unique accrual key makes retries idempotent.
- The itemized inpatient account uses completed payment allocations and each allocation's `payer_type`.

## Verification status

- Existing `inpatient_daily_accruals` unique constraint retained.
- No overlapping occupancy intervals detected in the current data.
- Authenticated staff have SELECT only on occupancy/accrual ledgers; no direct INSERT/UPDATE/DELETE grants.
- Cron execution is restricted to the service role.
- No nightly billing function was manually invoked during the migration because it could create charges for currently admitted patients across clinics.
- Vercel Preview build passed. The configured cron is not active until a Production deployment; no Production deployment was performed as part of this change.
