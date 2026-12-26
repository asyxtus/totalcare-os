# TotalCare OS Billing & Finance Experience Redesign

Status: Phase 1 navigation accepted by Test Clinic user. Phase 2 contract/plan/rule administration UI and configuration lifecycle guard implemented on the feature branch and staging; coverage adjudication remains pending.
Branch: `feature/billing-finance-experience`
Scope: Test/Preview and existing staging project only. No Production database or deployment changes.

## Product objective

Make billing understandable to a new cashier, actionable for an insurance officer, and trustworthy for a clinic owner. Organise the experience around staff jobs and financial outcomes rather than a flat list of database-oriented tabs.

## Phase 1 — workflow-led navigation

The Billing & Cashier workspace is grouped into four areas:

1. **Cashier & patients** — payment queue, emergency queue, patient accounts, receipts.
2. **Insurance** — insurers and claims, insurer receivables ageing.
3. **Controls** — approvals, cash variances, legacy payment reconciliation (when enabled).
4. **Finance** — revenue reporting.

The existing page components, server actions, RPCs, payment allocation rules, permissions and reconciliation safeguards are retained. This phase changes navigation and orientation only; it does not claim to implement a new accounting or insurance engine.

## User experience principles

- Cashier tasks are the default landing area.
- The primary navigation uses plain-language work areas.
- Each work area explains its purpose before showing its relevant sub-navigation.
- Emergency queue remains available within cashier operations.
- Financial controls and legacy reconciliation are separated from routine collection.
- Insurance receivables are presented alongside claims work, not mixed into cashier tasks.
- Navigation changes do not bypass existing role permissions or server-side checks.
- English and French labels are provided.

## Phase 2 — insurance contract and coverage engine

### Staging schema foundation implemented

Migration source: `supabase/migrations/20261222110000_insurance_contract_foundation.sql`.

New tables:

- `insurance_contracts`: insurer-linked contract identity, contract code, status, effective dates, currency and default coverage percentage.
- `insurance_contract_plans`: named plans under a contract, default coverage, visit deductible, annual/per-visit benefit ceilings, default co-pay and member-card requirement.
- `insurance_contract_rules`: contract- or plan-level service-category/service-code rules, exclusion, coverage percentage, co-pay, deductible, per-visit/annual limits and pre-authorisation requirement.
- `patient_insurance.contract_plan_id`: optional tenant-safe link from a member policy to a plan.

Security foundation:

- RLS enabled on all three new tables.
- Clinic-scoped SELECT for authenticated clinic staff.
- INSERT/UPDATE restricted to clinic administrators and billing clerks.
- No DELETE privilege; anonymous/public access revoked.
- Composite foreign keys enforce that insurer, contract, plan and policy links belong to the same clinic.
- Existing policies and financial records were not backfilled or altered.

**Important:** this is a configuration data foundation only. It does not yet calculate coverage, alter service-charge payer splits, change invoices, or affect claims. Existing patient policies remain unlinked until a clinic administrator deliberately assigns a plan.

### Contract administration UI and lifecycle guard implemented

- Administration now includes an **Insurance contracts** workspace for clinic administrators.
- Create insurer contracts as drafts, edit draft metadata and effective dates, and view contract status and reference details.
- Define and edit named plans, including default coverage, per-visit deductible, annual/per-visit ceilings, percentage/fixed co-pay and member-card requirement.
- Define contract-wide or plan-specific rules by service category and optional exact service code. Rules support exclusion, coverage percentage, co-pay, deductible, limits, priority, effective dates and pre-authorisation.
- End a draft rule with an effective-to date rather than deleting it.
- Review the contract, its effective dates, active plans and coverage rules before activation.
- Activation is blocked unless at least one active plan exists.
- Database triggers enforce draft-first creation, activation prerequisites and immutable active contract versions. Active contracts may be suspended or terminated; plan/rule changes require a new contract version.
- Server actions derive the clinic and staff identity from the authenticated session and require the clinic administrator role. RLS remains clinic-scoped.

Migration source: `supabase/migrations/20261222120000_insurance_contract_configuration_guard.sql`.

**Scope boundary:** the UI configures rules but does not yet adjudicate a patient charge, update payer portions or change claims. Existing patient policies remain unchanged. Contract activation does not automatically link patients to a plan.

### Audit findings that drive the next implementation steps

The current legacy model has one `insurers.coverage_percentage` per insurer. The `apply_insurance_split` trigger uses that single percentage when a patient has an active policy; it does not evaluate service-specific exclusions, deductibles, ceilings or pre-authorisation.

The current `patient_insurance` table has a partial unique index allowing only one active policy per patient. The contract foundation intentionally does not remove this restriction. Multiple active policies and coordination-of-benefits require a separate, explicit design and payer-priority workflow; they must not be enabled by simply dropping the index.

Existing claim status values are limited to `draft`, `submitted`, `under_review`, `approved`, `partially_approved`, `denied`, and `paid`. The richer claims lifecycle remains a later phase.

The legacy create/submit/status RPCs accept caller-supplied staff IDs. Before those workflows are expanded, their actor identity and role checks must be hardened to derive the actor from the authenticated session. The insurer remittance RPC already has stronger session-derived actor and idempotency checks; preserve those safeguards.

### Next Phase 2 implementation

1. Build contract/plan/rule administration screens with draft-first editing and controlled activation.
2. Add a deterministic coverage evaluator with precedence: exact service rule → category rule → plan default → contract default → legacy insurer percentage fallback.
3. Evaluate exclusions, co-pay, deductible, per-visit limit, annual limit and pre-authorisation before posting a charge.
4. Require a human-readable explanation of the calculation and a documented override workflow.
5. Persist an immutable coverage decision snapshot against each service charge, including contract/plan/rule versions and the patient/insurer split at the time of service.
6. Only then integrate the evaluator into new service-charge creation. Never silently recalculate already-posted charges.
7. Add benefit accumulator accounting and multi-policy coordination only after the single-policy workflow is verified.

### Financial invariants

- Never silently change a patient's liability after a charge is posted.
- Store a coverage-rule snapshot with each adjudicated charge.
- Contract changes apply prospectively unless an authorised adjustment is explicitly recorded.
- Do not treat an unknown payer split as patient debt.
- Do not collect the insurer portion from the patient unless an authorised, documented reclassification is made.
- Every override records actor, reason, timestamp and before/after values.
- Claims, invoices, payments and allocations remain traceable to original service charges.
- Reversal and correction must be auditable; do not delete posted financial records.

## Phase 3 — claims lifecycle (not yet implemented)

Proposed lifecycle:
Draft → Ready for submission → Submitted → Acknowledged → Under review → (Query / Disputed / Rejected / Approved / Partially approved) → Partially paid → Paid / Closed.

Required features:
- Claim batch and line-level patient/service detail.
- Submission channel, batch reference, submission timestamp and supporting documents.
- Insurer acknowledgement/reference and received timestamp.
- Query reason, responsible staff, response deadline, evidence and response history.
- Rejection reason and appeal/re-submission history.
- Approved, disallowed, patient-liable and insurer-payable amounts at line level.
- Remittance advice and payment allocation to claims/claim lines.
- Ageing and escalation reminders.
- Duplicate-submission prevention and idempotent status/payment operations.
- Claim history timeline with immutable audit events.

Do not add new statuses in UI until database constraints, RPC transitions, reports and existing claims are migrated and tested together.

## Phase 4 — accounting and treasury (not yet implemented)

A proper accounting layer requires double-entry journals, not merely dashboard totals.

Minimum scope:
- Chart of accounts and accounting periods.
- Journal entries and balanced debit/credit lines.
- Posting rules for invoices, receipts, insurer remittances, refunds, discounts, deposits, supplier bills, expenses and inventory costs.
- Cash, bank and mobile-money accounts.
- Daily cashbook and bank/mobile-money reconciliation.
- Accounts receivable by patient and insurer.
- Accounts payable and supplier balances.
- Expense capture and approval.
- Trial balance, general ledger, income statement, balance sheet and cash-flow report.
- Department/service profitability with cost-allocation methodology.
- Period close, controlled adjustments and audit trail.

Do not derive accounting balances by summing operational tables ad hoc. Use a controlled posting layer with source references, idempotency and reversal entries.

## Phase 5 — insurer connectivity (future, partnership-dependent)

Potential capabilities:
- Electronic claim submission and status exchange.
- Pre-authorisation requests.
- Eligibility verification.
- Remittance advice ingestion.
- Insurer partner portal.

These require insurer agreements, supported formats/APIs and security review. Do not advertise integrations before they are operational.

## Acceptance criteria for Phase 1

- All existing billing tabs remain reachable.
- Default view is cashier queue.
- Cashier, Insurance, Controls and Finance areas show only relevant sub-tabs.
- Legacy reconciliation is hidden unless the server says it should be available.
- Existing patient collection, receipts, claims, ageing, approvals, cash variance and revenue components render unchanged.
- English and French navigation is correct.
- No payment, invoice, claim, allocation or patient data is modified by navigation.
- Preview build passes and Test Clinic users validate the workflows.

## Safety and rollout

- Work on the existing feature branch and existing staging project.
- Do not run broad financial RPCs or seed synthetic financial transactions against shared clinic data.
- Do not alter Production database or deploy to Production without explicit approval.
- Verify contract rules and coverage calculation with synthetic, isolated test fixtures before integrating with live staging charges.
- Test coverage edge cases, authenticated actor binding and cross-clinic isolation before accepting contract-engine changes.
