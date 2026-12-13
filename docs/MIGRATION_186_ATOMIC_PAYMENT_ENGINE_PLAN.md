# Migration 186 — Atomic patient payment engine (implementation plan)

## Status

Design and schema review only. This document does not change the live database. Migration 186 must be implemented, integration-tested, reviewed, and separately approved before production application.

## Why this is next

The patient-flow audit found a critical integrity defect in `collectChargesDirectly`: the application records a payment and payment split, then marks every selected service charge fully paid without validating that the amount collected equals the selected balances. Charge updates and audit writes are separate requests whose errors are ignored. A partial payment can therefore be represented as a fully settled charge, and a failure can leave a payment without matching allocations.

The cashier UI also distributes one cash handover across invoice groups by making several independent RPC calls. This can create multiple payment records and receipts for one handover; the UI opens only the first receipt.

## Target behavior

Introduce one authenticated, transactional database operation for a patient payment that:

1. Accepts one patient, a set of selected service-charge IDs, the amount tendered, one or more payment-method splits, and a client-generated operation UUID.
2. Resolves the actor from `auth.uid()`; does not trust a caller-supplied staff ID. Requires an active staff membership in the same active clinic and an allowed cashier/collection role.
3. Locks the selected charges and relevant invoices in deterministic order; verifies every charge belongs to the same clinic and patient, is not void, and has a positive outstanding patient balance.
4. Computes the amount due from persisted financial fields on the server. Rejects overpayment, invalid split totals, duplicate charge IDs, foreign-clinic/patient IDs, and stale selections. Partial collection is allowed only when the allocations explicitly reconcile to the amount received; no selected charge is marked paid unless its patient balance is actually settled.
5. Creates exactly one payment, its split rows, and one or more `payment_allocations` in the same transaction. Supports charges attached to one invoice, several invoices, or no invoice, without creating a separate payment for each group.
6. Updates each charge and all affected invoice balances from the actual allocations, preserving the clinic's existing insurance/patient-portion semantics.
7. Writes an attributable audit event and returns one payment ID for one receipt.
8. Reconciles each affected encounter at most once, with failures rolling back the entire payment.
9. Uses a request table with a unique (clinic, operation UUID) key and canonical request hash. A retry with the same actor and same payload returns the original payment; reuse with a different actor or payload is rejected.

## Required financial-model check before implementation

The live schema has both `amount_xaf` and `patient_portion_xaf` / `insurer_portion_xaf` on service charges. Existing invoice collection allocates against `amount_xaf`, while direct-charge and selected-lab collection paths use `patient_portion_xaf` when present. The audit also found that the reception UI's exact `price_xaf` source was not fully traced.

Before changing the allocation formula, trace:
- invoice creation and invoice-item amount calculation;
- the `apply_insurance_split` trigger;
- how `amount_paid_xaf` is intended to represent patient collections versus total charge settlement;
- insurer claim / reimbursement workflow, if present;
- lab queue pricing and selected-lab payment callers.

Do not silently treat an insured charge's gross amount as the patient's payable amount, or vice versa. The final RPC must use one documented, consistent definition and update invoice totals accordingly.

## Application changes

- Add a server action that calls the single payment RPC and obtains the authenticated staff identity server-side.
- Replace the cashier form's per-invoice loop and direct-charge fallback with one RPC call using the selected charge IDs.
- Generate and retain one operation UUID for the submission so retries are idempotent.
- Open one receipt only after the server confirms success. On failure, keep the form open and show the exact blocked reason; never display a success state for a partial/unknown result.
- Keep the legacy invoice-only collection action available until all callers are migrated and verified. Do not remove legacy RPCs in this migration unless caller analysis proves they are unused.

## Security and database requirements

- Pin `search_path` and schema-qualify all objects in any SECURITY DEFINER function.
- Revoke EXECUTE from PUBLIC and anon; grant only the required authenticated role.
- Bind actor to `auth.uid()` inside the database function.
- Enforce same-clinic and same-patient scope in the database, not only in server actions.
- Use row locks and deterministic lock ordering to prevent concurrent over-collection.
- Keep payment, split, allocation, charge, invoice, idempotency, and audit writes in one transaction.
- Preserve and test the existing lab/imaging synchronization and payment-allocation audit triggers.
- Do not query or export patient rows during testing; use synthetic fixtures only.

## Minimum integration test matrix

- unauthenticated and anon callers denied; authenticated authorized actor succeeds;
- caller-supplied staff spoofing denied; inactive staff, inactive clinic, disallowed role denied;
- cross-clinic and cross-patient charge IDs denied;
- empty, duplicate, void, already-settled, or stale charge selections denied;
- split sum mismatch, zero/negative amount, and overpayment denied;
- partial payment produces partial charge/invoice balances and exact allocations;
- exact payment settles only the charges whose patient balances are fully covered;
- one payment and one receipt for charges spanning multiple invoices and uninvoiced charges;
- same operation UUID + same actor + same payload replays the original payment;
- same operation UUID with changed payload or different actor is rejected;
- concurrent attempts cannot over-collect a charge or invoice;
- a forced audit/trigger failure rolls back all payment and balance writes;
- insurance patient/insurer portions reconcile according to the verified financial model;
- lab and imaging synchronization triggers remain correct;
- encounter reconciliation occurs once per affected visit and does not cause duplicate audit events;
- existing invoice-only `create_payment` callers remain compatible during rollout;
- TypeScript, production build, PostgreSQL 17 integration suite, migration manifest validation, and Supabase security checks pass.

## Rollout order

1. Complete the financial-model and caller trace.
2. Implement migration 186 and a disposable PostgreSQL 17 fixture/test suite.
3. Implement the server action and cashier UI changes behind the new RPC.
4. Run CI and review the complete diff; update the reconciliation manifest.
5. Request explicit production approval.
6. Apply migration 186 and verify function ACLs, actor binding, schema state, and critical Supabase security checks.
7. Deploy the application changes only after the database RPC is live; confirm the deployed app version and perform controlled cashier workflow tests before enabling routine use.


## Live schema findings from pre-implementation trace

The live database confirms the insurance mismatch is real and must be resolved before choosing the new payment allocation formula:

- `apply_insurance_split()` sets `insurer_portion_xaf` and `patient_portion_xaf` from the coverage percentage on a new service charge.
- `auto_close_service_charge()` considers a charge paid when `amount_paid_xaf` reaches the patient portion.
- `open_invoice_for_charge()` currently creates the invoice total and invoice-item amount from gross `service_charges.amount_xaf`, not the patient portion.
- `create_payment()` caps collection against gross `invoices.total_amount_xaf` and allocates against gross `service_charges.amount_xaf`.
- The selected-lab payment RPC calculates the patient portion, then delegates to the gross-based `create_payment()`.
- The payment-allocation audit trigger updates the associated lab item to paid when an allocation is inserted.

Therefore the same insured service charge currently has two different balance definitions in the collection path: patient liability for service-charge closure, but gross charge value for invoice totals and standard invoice allocation. Migration 186 must first define and test the canonical patient receivable, insurer receivable, and invoice-total semantics. It must not simply replace `create_payment()` or bulk-mark invoices paid. The migration should include a backwards-compatible reconciliation strategy for existing open invoices, or explicitly limit the new RPC to new/validated invoices until historical balances are reconciled.
