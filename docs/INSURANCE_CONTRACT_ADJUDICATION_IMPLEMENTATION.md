# Insurance contract adjudication and billing integration

Status: implementation delivered to the feature branch and existing staging project; production deployment has not been performed.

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


## Implementation delivery record

The seven delivery phases have been implemented on `feature/billing-finance-experience`:

1. **Policy enrollment:** the patient chart now supports insurer, optional contract plan, policy number, policyholder and coverage dates. Enrollment is performed by an atomic database function. A replacement policy is activated only after all validations pass; failed enrollment leaves the prior active policy untouched.
2. **Adjudication:** the service-charge insert trigger now resolves the effective policy, contract, plan and matching rule using the service date. Exact service-code rules outrank category rules; plan-specific rules outrank contract-wide rules; lower priority numbers win; exclusions win ties. The charge stores a calculation snapshot. Legacy policies without a contract plan retain flat-percentage behavior.
3. **Billing:** patient and insurer portions remain separate. Pre-authorisation amounts are held in `insurer_pending_xaf`, not included in insurer receivables or cashier collections. Invoice payer totals are recalculated when authorization is resolved.
4. **Pre-authorisation:** pending requests are created automatically and shown in the Billing → Insurance queue. Authorized, partially authorized and denied decisions are recorded with reference/notes and audited.
5. **Claims:** claim creation now explicitly excludes pending, denied, excluded, non-covered and reconciliation-held balances. It continues to use the existing one-service-charge-per-claim protection.
6. **Insurer remittances:** the existing approved-claim payment RPC and idempotency mechanism are preserved. Remittances remain insurer payer payments and update insurer allocations, service charges, invoices and claim status.
7. **Verification:** rollback-only regression tests are stored at `supabase/tests/insurance_contract_adjudication_regression.sql`. Staging execution covered exact/plan precedence, exclusion tie-breaks, inherited plan deductible/co-pay, pre-authorisation approval/partial approval/denial, invoice payer-total synchronization, atomic policy replacement, invalid-date safety, legacy flat coverage, claim eligibility, insurer ledger separation and duplicate remittance replay.

### Database migrations applied to staging

- `insurance_policy_enrollment`
- `insurance_contract_adjudication`
- `insurance_invoice_sync_and_rule_inheritance`
- `insurance_claim_eligibility`
- `insurance_trigger_security`
- `insurance_adjudication_indexes`
- `insurance_enrollment_context_guard`
- `service_charge_billing_indexes`

The contract foundation and configuration-guard tables/functions were already present in the staging schema when this implementation began. The enrollment RPC is also bound to the selected clinic context; the authorization queue is read-only to clients, and its internal trigger functions cannot be executed directly. Historical service charges, invoices, payments, claim items and patient policies were not bulk-rewritten.

### Verification boundaries and remaining release checks

- The SQL regression scenarios above were executed inside transactions and rolled back; no synthetic patient, insurer, claim or payment rows were retained.
- Vercel preview builds are being used for TypeScript/production-build verification. The Vercel preview build for the latest application-code commit (`9749210`) completed successfully (Next.js production build, lint and TypeScript checks). Subsequent branch commits contain only database migrations and documentation/tests.
- Supabase security-advisor findings include pre-existing project-wide SECURITY DEFINER and RLS warnings. The new public RPC functions require authenticated execution and perform explicit staff/clinic/role checks; internal trigger functions have direct execution revoked. Review the final advisor output before release.
- No production deployment, contract activation, or real patient policy migration was performed.
