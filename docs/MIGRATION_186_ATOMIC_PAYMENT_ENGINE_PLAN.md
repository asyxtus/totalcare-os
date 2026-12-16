# Migration 186 — Atomic patient and insurer payment engine

## Status

<badge>Prepared — not applied to production</badge>

Implementation is on `audit/offline-sync-hardening`. Migration 186, application changes, a synthetic PostgreSQL 17 fixture, and an integration test script are committed to PR #4. The latest CI run must pass and the diff must be reviewed before requesting production approval. No production database schema or data has been changed by migration 186.

## 1. Payment caller and invoice trace

### Invoice creation
- `open_invoice_for_charge(uuid,uuid)` creates a gross invoice and a gross invoice item.
- `open_invoice_for_charges(uuid[],uuid)` creates one invoice for a same-patient/same-clinic/same-encounter set of charges. The old implementation did not robustly validate that all selected charges belonged to the same patient, clinic, and encounter.
- The selected-laboratory preparation workflow calls `open_invoice_for_charges`.
- No other live public function that directly inserts patient invoices was found in the database function-body scan.

### Payment writers and callers
- `create_payment(invoice_id, amount, staff_id, splits)` was the common invoice payment writer. It capped against gross invoice total and allocated against gross service-charge amount.
- `collectPayment` served invoice-based patient collection.
- `collectChargesDirectly` served uninvoiced patient collection. It wrote a payment then marked all selected charges paid without allocating the actual amount charge-by-charge; separate audit and balance writes were not atomic.
- `collect_selected_lab_payment` calculated the patient portion but delegated to gross-based `create_payment`.
- `apply_deposit_to_invoice` calls `create_payment` with the deposit method.
- `record_claim_payment` looped claim items and created a separate payment for each item, even though one insurer remittance may cover many items. It also marked the claim paid after any positive remittance.
- `CashierCollectForm` split one handover into multiple invoice RPC calls and a direct-charge fallback; the UI opened only the first receipt.
- The reception laboratory cashier had a separate selected-item payment caller. It now routes through the common patient collection RPC.
- Payment receipt rendering previously assumed one invoice. It now renders all payment allocations, including insurer remittances.

### Insurance calculations and existing balance semantics
- `apply_insurance_split()` derives `patient_portion_xaf` and `insurer_portion_xaf` from coverage.
- `auto_close_service_charge()` originally compared the gross `amount_paid_xaf` to the patient portion; migration 186 replaces it so patient-facing status is derived only from `patient_paid_xaf`.
- The old invoice and `create_payment` path used gross charge value. The selected-lab path used patient liability. The old insurer remittance path also called `create_payment`, so payer type was not represented independently in the allocation ledger.
- The `payment_method` enum in the live database supports `cash`, `momo`, `orange_money`, `mixed`, `deposit`, and `insurance`. The cashier UI no longer offers unsupported card/transfer methods.

## 2. Canonical financial model

The migration adopts a gross statement with two independently reconciled receivables:

| Field | Meaning |
|---|---|
| `service_charges.amount_xaf` | Gross charge value |
| `patient_portion_xaf` | Amount owed by the patient |
| `insurer_portion_xaf` | Amount owed by the insurer |
| `patient_paid_xaf` | Receipts allocated to the patient share only |
| `service_charges.amount_paid_xaf` | Legacy gross-paid mirror: patient paid plus insurer paid; never use it to calculate patient balance or patient-facing status |
| `service_charges.status` | Patient-facing settlement status, derived only from `patient_paid_xaf` |
| `insurer_paid_xaf` | Remittances allocated to the insurer share only |
| `invoices.total_amount_xaf` | Gross invoice face value; preserved for historical/audit continuity |
| `invoices.patient_total_xaf` / `insurer_total_xaf` | Invoice's patient and insurer receivable components |
| `invoices.patient_paid_xaf` / `insurer_paid_xaf` | Payer-specific amounts received |
| `invoices.amount_paid_xaf` | Total money received from both payers; invoice status remains based on gross face value |

Patient collection reduces only patient receivables. Insurer remittance reduces only insurer receivables. A patient can be fully settled while the insurer balance remains outstanding; the gross invoice remains partially settled until both payer portions are received. New multi-charge patient payments are not attached to one invoice; each allocation updates its associated invoice's patient-paid and total-paid balances.

The allocation ledger now has `payer_type` (`patient` or `insurer`). Insurer remittances are represented as one payment with `patient_id=NULL`, an `insurer_id`, one insurance split, and multiple insurer allocations.

## 3. Historical unpaid invoice and payment reconciliation

The production read-only audit used aggregate-only queries; no patient names or clinical rows were exported.

Observed at audit time:
- 135 invoices; no invoice without invoice items and no gross invoice-item total mismatch.
- 25 invoices were open at the latest open-invoice check; none lacked items or had a gross item-total mismatch. Across all 135 invoices with items, invoice face value equals the sum of invoice-item values and the sum of patient/insurer portions. One linked service-charge gross field is stale relative to its invoice-item amount, but its payer split matches the invoice line; the revised invoice creator derives new invoice gross from payer portions and prevents duplicate invoicing of an already linked charge.
- 152 completed payment records totalling 1,000,170 XAF.
- 28 completed payments had no allocation rows (295,850 XAF): 25 direct/no-invoice payments (258,850 XAF) and 3 invoice-linked payments (37,000 XAF).
- 168 existing allocation rows totalled 704,320 XAF. Existing payment splits were cash/deposit; no completed payment had an insurance split in the audited snapshot.
- 36 direct-collection audit events were found. 25 include both a payment ID and charge IDs; 11 lack a payment ID and total 76,600 XAF.
- A separate duplicate-link audit found 9 service charges linked to multiple invoices (20 duplicate invoice-item links) across 6 affected invoices. Those invoices contain 10 distinct charges and 21 invoice-item rows; 8 of the 9 duplicate charges have traceable payment allocations. Migration 186 holds all 10 charges and all 6 invoices, preserves traceable allocations, blocks collection/reversal, and does not guess which invoice should be retained or delete historical invoice links.
- The live dataset includes insured service charges, so gross and patient portions are materially different.

Migration 186:
1. Backfills payer-specific balances from existing allocation rows.
2. Reconstructs allocation rows for historical direct payments only where the payment record and audit event both identify the payment and ordered charge IDs.
3. Reconstructs the three invoice-linked payments with missing allocation rows from their invoice-item charge set.
4. Preserves unallocated residual money on the payment/invoice as `unapplied_amount_xaf`; it does not invent allocations beyond the patient liability.
5. Stops the migration before writes if any historical payment mixes insurance and patient splits, or an insurance-only payment cannot be tied to exactly one insurer. The live read-only audit found zero mixed or insurance-only legacy payments, so this guard passes the current dataset.
6. Places legacy charges on `payment_reconciliation_required` hold when the audit trail has no payment ID, the old paid field cannot be reconciled to traceable receipts, or the charge is linked to multiple invoices. Duplicate-linked invoices and every other charge on those invoices are also held. Traceable allocations on held invoice charges are preserved; all held charges are excluded from cashier collection and reversal and displayed with a clear block reason. They must be manually reconciled before collection resumes.
7. Preserves historical gross invoice totals; patient/insurer components are stored separately. No bulk rewrite of invoice face values occurs.

This is intentionally conservative: the system must not charge a patient twice, and it must not fabricate a receipt to make old totals appear to reconcile.

## 4. Migration 186 implementation

- Adds payer-specific charge, invoice, payment, and allocation fields.
- Adds `payment_operation_requests`, unique by clinic and operation UUID, with actor and SHA-256 request hash for patient collection, insurer remittance, and payment reversal.
- Adds `collect_patient_payment(patient_id, charge_ids, amount, splits, operation_id)`: actor bound to `auth.uid()`; active same-clinic staff; cashier-role allowlist; deterministic row locks; one payment; split rows; multiple FIFO allocations; invoice/charge updates; audit; encounter reconciliation; idempotent replay.
- Adds `record_insurance_claim_payment(claim_id, amount, operation_id)`: one insurer payment and receipt across all claim items; separate insurer allocations; actor bound to `auth.uid()`; idempotent replay; remittances are capped at the approved claim amount net of completed remittances. A partially approved claim remains open for its disputed/unapproved balance rather than being marked paid prematurely.
- Adds `reverse_payment_atomic(payment_id, reason, operation_id)`: admin-only, auth.uid()-bound, idempotent reversal across all allocations/invoices; patient reversals restore patient balances and reconcile each encounter once, insurer reversals restore insurer balances and reopen claims where money is now outstanding.
- Replaces the patient deposit writer/application path with `record_patient_deposit_atomic` and `apply_patient_deposit_atomic`. Deposit funding creates one payment and receipt; applying a deposit creates one ordinary patient payment with multiple allocations and a `deposit` tender split. Both operations are actor-bound and idempotent. Funding receipts attach to the active cashier shift; applying an existing deposit keeps a receipt but is excluded from the cash shift to avoid counting the same money twice. Reversal records a compensating `application_reversal` ledger entry so the original deposit receipt's remaining credit is restored correctly; reversing the funding receipt is blocked until all of its credit is unused.
- Keeps `create_payment`, `record_claim_payment`, and the legacy `reverse_payment` signature as compatibility wrappers into the new actor-verified engine. Deposit application remains a patient-side payment.
- Updates invoice creation to snapshot gross, patient, and insurer totals from the payer split, and rejects duplicate invoice creation or charges on reconciliation hold.
- Updates insurer claim creation and aging calculations to use outstanding insurer balance, not the original coverage amount.
- Replaces `auto_close_service_charge()` so insurer receipts cannot mark a patient's balance paid; updates the cashier queue to use patient allocations and keep held charges out. The daily revenue view excludes deposit applications so the same funds are not recognized twice. The lab allocation audit trigger prevents a partial patient allocation from marking a laboratory item fully paid.
- Revokes PUBLIC/anon execution from the new RPCs and grants authenticated execution only; pins SECURITY DEFINER search paths.

## 5. Application changes

- Cashier collection now calls one patient-payment action with the full selected charge set; it no longer loops over invoice groups or separately collects uninvoiced charges.
- One payment UUID is retained for retries while the payload remains unchanged. Changing amount, method, or reference resets the operation UUID.
- Patient billing accounts calculate patient balances from patient-specific totals and paid amounts; insurer payments do not reduce the patient's balance.
- Legacy reconciliation holds are visible and block collection with an explicit reason.
- Reception lab collection and the consultation check-in payment gate use the same patient-payment RPC and patient portion balance. The check-in flow reuses the operation UUID if collection succeeds but visit advancement fails.
- Patient account totals and history use payer-specific payment allocations, including payments that span multiple invoices. Held duplicate invoices are displayed as requiring reconciliation and cannot be collected. The legacy gross `amount_paid_xaf` mirror remains patient plus insurer paid for reports that still read it. Deposit applications are excluded from daily new-revenue totals.
- Insurance claim remittance now uses the one-payment insurer RPC and opens one receipt.
- The receipt displays all allocations and identifies whether each allocation is patient or insurer money. New deposit receipts link to their payment record; applying a deposit prints the single resulting payment receipt.
- Patient invoice history is now derived from allocation rows, so a single payment spanning several invoices appears against each invoice with its allocated amount and the same receipt link. Patient-side reversals use the atomic reversal RPC.

## 6. PostgreSQL 17 test coverage

`tests/migrations/186_fixture.sql` and `scripts/test-migration-186.mjs` use synthetic data only. The suite covers:
- legacy invoice/direct-payment allocation backfill, exclusion of reversed historical payments, and untraceable legacy holds;
- anon denied / authenticated allowed ACLs;
- actor identity, same-clinic membership, role restrictions, cross-clinic rejection;
- invalid split totals, overpayment, duplicate IDs, held charges;
- one patient payment and one receipt across multiple invoices, with partial FIFO allocations;
- payer-specific invoice and charge balances;
- idempotent replay and rejection of changed payload/different actor;
- deposit funding and application, one receipt per transaction, protected deposit tender, FIFO credit balances, replay protection, application reversal and subsequent funding-receipt reversal, and no double-counting in cashier shifts;
- one insurer payment with multiple claim allocations and no reduction of patient balance; partial-approval cap, over-remittance rejection, claim settlement only after full liability is paid, and reopening on reversal;
- admin-only idempotent patient and insurer reversals, invoice/charge balance restoration, and insurer claim reopening;
- lab item synchronization and one encounter reconciliation per affected visit even when several allocations are written;
- forced audit failure rollback;
- concurrent cashiers cannot over-collect.

The workflow runs the migration 186 integration suite on PostgreSQL 17, alongside migrations 184/185, TypeScript, and production build.

## 7. Remaining review and rollout gates

- The final migration and application changes have been reviewed against the live table/function definitions and aggregate invoice-link findings.
- GitHub Actions run #570 passed migration runner/manifest validation, PostgreSQL 17 integration suites for migrations 184/185/186, TypeScript, and production build.
- Review npm audit findings separately; installation previously reported three high and one critical dependency vulnerability, including the existing Next.js 14.2.5 finding.
- Vercel reported the free-plan daily deployment quota was exceeded on recent attempts; the frontend is not confirmed deployed. PR #4 remains open, draft, and unmerged.
- Migration 186 has **not** been applied to production. Explicit approval is required before any production DDL or data backfill.
- After approval, apply the migration and deploy the matching frontend in one controlled maintenance window. Pause cashier/billing writes until the new frontend is live and smoke-tested.
- After application, verify function/view ACLs, idempotency, payer-specific balances, the 6 held invoices/10 held charges identified by the audit, and Supabase critical security checks.
- See `docs/MIGRATION_186_REVIEW.md` for the full review and rollout checklist.
