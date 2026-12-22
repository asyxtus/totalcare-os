# TotalCare OS Billing & Finance Experience Redesign

Status: Phase 1 UX foundation implemented on a feature branch; later phases are specifications, not yet implemented.
Branch: `feature/billing-finance-experience`
Scope: Test/Preview only. No Production database or deployment changes.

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

## Phase 2 — insurance contract and coverage engine (not yet implemented)

Introduce a versioned, effective-dated insurance contract model:

- Insurer and contract identity, status, start/end dates.
- Plans and policy-level eligibility.
- Service/category-specific coverage rules.
- Exclusions and non-covered items.
- Co-payments, deductibles and per-visit limits.
- Annual/period ceilings and remaining-benefit tracking.
- Multiple active policies where allowed.
- Coordination-of-benefits rules and explicit payer priority.
- Pre-authorisation requirements and reference tracking.
- Coverage calculation explanation stored with each charge.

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
- Before Phase 2 schema changes, audit existing insurance constraints, claims, charge snapshots, payment allocations and RPC callers.
- Test coverage edge cases and cross-clinic isolation before accepting contract-engine changes.
