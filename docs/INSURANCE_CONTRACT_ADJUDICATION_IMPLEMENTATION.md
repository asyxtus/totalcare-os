# Insurance contract adjudication and billing integration

Status: implementation specification; no production data or existing billing behavior changed.

## Why this is the next priority

The repository already contains an insurer claim workflow (draft, submitted, under review, approved/partially approved, denied, paid), claim printing, patient traceability, and insurer payment recording. Rebuilding those pieces would duplicate working functionality.

The new contract foundation currently stores contracts, plans, rules, and an optional `patient_insurance.contract_plan_id`. The existing charge-splitting trigger in migration 89 still reads only the insurer's legacy flat `coverage_percentage`; the patient-insurance write action also does not yet assign a contract plan. Consequently, configured contract rules are not yet the source of truth for service-charge payer splits.

## Scope

Connect patient enrollment, contract rules, service-charge adjudication, invoices, and the existing claims workflow. Keep XAF as the currency and preserve the legacy flat-coverage path for policies that have no contract plan.

## Non-negotiable safety constraints

- Forward-only database migrations; do not rewrite or renumber historical migrations.
- Do not update historical service charges, invoices, payments, claim items, or patient policies as part of activation.
- Do not mutate active contract configuration. Changes require a new contract version, consistent with the existing guard.
- Resolve coverage using the service date and the policy's effective dates, not today's date.
- Enforce clinic/tenant boundaries in every lookup and write.
- Never infer that a patient paid the insurer portion. Patient and insurer liabilities remain distinct.
- Preserve the existing claims lifecycle, payment allocation, reconciliation holds, and idempotent payment operations.
- Do not deploy to production as part of this work.

## Delivery sequence

### 1. Policy enrollment and eligibility
- Add contract-plan selection to patient insurance enrollment and editing.
- Validate that the selected plan belongs to the selected insurer and clinic, is active, and belongs to an active contract whose effective dates cover the policy period.
- Keep existing policies without a plan valid and on the legacy coverage path.
- Prevent multiple active coverages and reject invalid policy date ranges.

### 2. Contract-aware adjudication
- Add a single database-owned adjudication function used by the service-charge creation path.
- Resolve the active patient policy and its contract plan for the charge's service date.
- Apply the most specific eligible rule deterministically: exact service code before category-wide rule, plan-specific before contract-wide, then explicit priority. Exclusions must win at the same specificity/priority.
- Apply plan/contract default coverage only when no matching rule overrides it.
- Calculate deductible, percentage/fixed co-payment, per-visit limit, and annual benefit limit without allowing insurer liability to exceed the eligible charge amount.
- Mark pre-authorization-required items as pending authorization; do not silently treat them as payable insurer liability.
- Persist a calculation snapshot (rule/plan/contract identifiers and calculation inputs/results) with the charge so later contract changes cannot rewrite historical billing.

### 3. Billing and workflow integration
- Keep the patient portion in the cashier queue and the insurer portion in insurer receivables.
- Ensure invoices and receipts show patient liability separately from insurer liability.
- Keep excluded and pre-authorization-pending amounts visible with clear explanations.
- Make claim creation include only eligible, unclaimed insurer liabilities; preserve the existing unique service-charge-per-claim protection.
- Ensure claim approval/partial approval/denial and receipts reconcile to the actual approved amount, not simply the original submitted total.

### 4. Verification before activation
- Add SQL tests for policy/plan tenant mismatch, expired policy, inactive contract/plan, date boundaries, rule precedence, exclusions, co-pay, deductible, limits, annual accumulation, and pre-authorization.
- Add regression tests for legacy flat-coverage policies and all existing charge-creation pathways.
- Verify claim creation, partial approval, denial, insurer receipts, reversals, duplicate-operation protection, and patient/insurer ledger separation.
- Run typecheck, lint, build, and staging workflow tests. Review the migration diff before applying it to the shared staging database.

## Acceptance criteria

1. A policy can be enrolled against a valid contract plan, with tenant and date validation.
2. New service charges use contract rules when a plan is linked and retain legacy behavior when it is not.
3. The charge records a reproducible adjudication snapshot.
4. The patient and insurer portions always reconcile to the original charge, with no negative or over-100% allocation.
5. Exclusions and pre-authorization requirements cannot accidentally enter payable claims.
6. Existing historical balances and claims remain unchanged.
7. Existing billing, claim, and payment regression tests pass before the feature is enabled in staging.
