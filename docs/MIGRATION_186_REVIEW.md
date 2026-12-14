# Migration 186 — Atomic Patient and Insurer Payment Engine

**Status:** Prepared on `audit/offline-sync-hardening`; not applied to production.  
**PR:** [#4 — Secure offline patient data and harden synchronization](https://github.com/asyxtus/totalcare-os/pull/4) (open, draft, unmerged).  
**Production approval:** Required before execution.

## Review conclusion

The migration and application changes now implement one transaction-level payment operation for a patient collection or insurer remittance, with one payment record, one receipt, multiple charge allocations, actor verification, request hashing, retry-safe idempotency, and atomic reversal. The cashier queue and invoice screens use separate patient and insurer receivables. Historical anomalies are held for manual reconciliation rather than automatically reassigned.

The changes have passed the PostgreSQL 17 migration test suites for migrations 184, 185, and 186, plus TypeScript validation in GitHub Actions run [#570](https://github.com/asyxtus/totalcare-os/actions/runs/49264788669). The production build was still running at the time of this review; update this document when its final result is available.

## Canonical balance model

| Record/field | Meaning |
|---|---|
| `service_charges.amount_xaf` | Gross charge |
| `patient_portion_xaf` | Amount owed by the patient |
| `insurer_portion_xaf` | Amount owed by the insurer |
| `patient_paid_xaf` | Completed patient allocations only |
| `insurer_paid_xaf` | Completed insurer allocations only |
| `service_charges.amount_paid_xaf` | Legacy gross-paid mirror: patient paid plus insurer paid |
| `service_charges.status` | Patient-facing settlement status; derived only from patient-paid balance |
| `invoices.total_amount_xaf` | Gross invoice face value |
| `invoices.patient_total_xaf` / `insurer_total_xaf` | Separate payer liabilities |
| `invoices.patient_paid_xaf` / `insurer_paid_xaf` | Separate payer receipts |
| `payments.unapplied_amount_xaf` | Receipt value not yet allocated to a charge or invoice |

The cashier queue calculates patient due from patient portion less patient allocations. Insurer remittances cannot reduce a patient's balance or mark the patient's service charge paid. Invoice status is paid only when both payer balances are settled; it can remain partial when the patient is fully paid but the insurer still owes money.

## Existing invoices and historical reconciliation

- Existing invoice gross face values are retained. Traceable completed payments are classified by payer and reflected in the corresponding patient/insurer balances.
- Unpaid invoices remain unpaid. Part-paid invoices are recalculated from traceable payer allocations. A traceable overpayment becomes unapplied credit rather than being silently applied to another charge.
- Charges with untraceable legacy payment history, unexplained paid-field residuals, or overallocated receipts are held from further collection and reversal.
- The live aggregate audit found **9 service charges linked to multiple invoices**, represented by **20 duplicate invoice-item links** across **6 invoices**. Those invoices contain **10 distinct charges and 21 invoice-item rows**; 8 of the 9 duplicate-linked charges have traceable payment allocations.
- Migration 186 flags all 6 affected invoices and all 10 charges for manual reconciliation. Traceable allocations are preserved. It does not guess which historical invoice should survive or delete invoice history. Collection and reversal remain blocked until a human reconciles those records.

## Database changes

- `collect_patient_payment(...)`: actor-bound patient collection, one payment and receipt, multiple patient allocations, operation UUID/request hash, advisory lock, payer-balance validation, and visit reconciliation once per payment.
- `record_insurance_claim_payment(...)`: one insurer remittance and receipt across multiple claim items, capped at the approved claim amount, with same-clinic/same-insurer charge validation.
- `record_patient_deposit_atomic(...)` and `apply_patient_deposit_atomic(...)`: idempotent deposit funding and application. Funding is attached to the active cashier shift; applying an existing deposit is an internal transfer and is excluded from cash-shift and revenue totals. Reversal restores deposit credit through a compensating ledger entry.
- `reverse_payment_atomic(...)`: actor-authorized, idempotent reversal; blocks payments touching reconciliation-held charges.
- `auto_close_service_charge()`: status now derives from patient-paid amounts, not gross paid amounts.
- `cashier_queue_summary(uuid)`: patient-only balances, insurer receivable shown separately, held charges excluded.
- `daily_revenue_by_method`: deposit applications excluded from recognized revenue to prevent double counting the original deposit funding.
- Sensitive RPCs/views have PUBLIC/anon access revoked and authenticated access granted where required. Search paths are pinned on new security-sensitive functions.

## Application changes

- Cashier collection submits one operation for the selected outstanding charges; it no longer loops through invoices creating separate payments.
- Consultation check-in and reception/lab payment flows use the same patient payment RPC and stable operation UUID on retry.
- Patient account totals and payment history use payer-specific allocations, including receipts spanning multiple invoices.
- Insurance claim rows show received remittances and the remaining approved amount; collection is disabled once the approved balance is exhausted.
- Deposit funding/application and payment receipts return a single payment ID and open one receipt.
- Invoice-level and charge-level reconciliation holds are shown to staff and prevent collection.

## Validation

- Migration runner and reconciliation-manifest integrity: passed in run #570.
- PostgreSQL 17 integration tests for migrations 184, 185, and 186: passed in run #570.
- TypeScript check: passed in run #570.
- Production build: pending at review time; do not mark ready until the final CI conclusion is successful.
- Tests use disposable PostgreSQL fixtures; no real patient rows were queried or modified. The production audit queries used aggregate counts only.

Migration 186 remains `prepared_not_applied` in `migrations/reconciliation-manifest.json`. The live custom migration ledger was checked before this review and did not contain migration 186. No production schema or patient data was changed by this work.

## Remaining risks and rollout gate

1. The 6 duplicate-linked invoices and 10 associated charges require a controlled manual reconciliation process. They must not be collected or reversed until resolved.
2. Browser-level cashier, check-in, deposit, insurance, and shared-workstation tests have not been run against a deployed frontend.
3. The dependency audit still reports three high and one critical vulnerability (including the existing Next.js 14.2.5 finding); dependency remediation remains separate work.
4. Vercel reported the free-plan daily deployment quota was exceeded on the recent deployment attempts. The frontend has not been confirmed deployed.
5. The PR remains draft and unmerged. Passing CI does not certify production RLS, end-to-end clinical workflows, payment gateway settlement, or commercial readiness.

**Rollout sequence:** after explicit user approval, apply migration 186 and deploy the matching frontend in the same controlled maintenance window. Keep cashier/billing writes paused until the new frontend is live and smoke-tested; the currently deployed frontend still has the older multi-payment workflow.

**Production application is not authorized by this review. A separate explicit approval is required.**
