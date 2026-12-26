# TotalCareOS Finance Control and Medication Operations Programme

Status: initial financial-close and ward/emergency medication-supply foundations implemented on the feature branch and applied to staging. Vercel preview build is READY; user acceptance is pending.

## Programme objective

Build a clinic-wide operating system for financial accountability and safe medication supply. Owners need timely visibility and approval control without becoming a bottleneck for routine work. Frontline staff should complete their legitimate work with the fewest possible steps, while the system preserves traceability, segregation of duties, and clinical safety.

Currency remains XAF. Existing clinic, staff, and role boundaries remain mandatory.

## Audit findings from the current feature branch and connected staging schema

### Existing financial foundation

The current system already has:
- Patient charges, invoices and invoice items.
- Payments, payment splits, payment allocations and atomic patient-payment collection.
- Patient deposit ledger and deposit application.
- Cashier shifts with opening float, closing cash, expected cash, variance and review fields.
- Discount approval, payment reversal, legacy payment reconciliation and insurer receivables.
- Purchase orders, purchase-order items, supplier invoices, supplier payments, supplier returns and suppliers.
- Inpatient daily accruals with room/ward snapshots and nightly cutoff timestamps.

The billing interface is currently organised into cashier/patient accounts, insurance, controls and a limited finance/revenue area.

### Financial gaps / risks observed

1. The existing close_cashier_shift function calculates expected cash from opening float plus completed cash payment splits. It does not perform a complete tender-by-tender close for MoMo, Orange Money, bank transfer or card, nor does it constitute a clinic-wide business-day close.
2. The close-shift UI currently collects counted cash and optional notes only. It does not guide the cashier through denomination count, non-cash settlement confirmation, cash paid-outs, safe drops or handover.
3. The existing finance tab exposes revenue reporting, but the inspected schema inventory did not show a chart of accounts, general ledger journal/lines, bank-account register, bank statement reconciliation or general-purpose expense workflow.
4. Supplier invoices/payments exist, but purchasing, goods receipt, accounts payable, approval and settlement need to be joined into a controlled procure-to-pay workflow and accounting ledger.
5. Patient deposits are already separate and must remain liabilities until applied; deposit application must not be counted as new cash revenue.
6. Insurer receivables and patient receivables must remain separate. Pending authorisations must never be treated as collected cash or confirmed insurer receivables.
7. Historical payments, charges, invoices, supplier balances and inpatient accruals must not be rewritten during implementation.

### Existing pharmacy / inpatient foundation

The current system already has:
- Products, batches, batch recalls and FEFO stock dispensing.
- Stock movements and adjustments.
- Prescription and prescription-item workflows.
- Dispensing records with batch allocation snapshots.
- Medication administration records.
- Controlled-drug ledger and review thresholds.
- Wards, admissions and inpatient daily billing.

### Medication workflow gap observed

The current record_medication_administration RPC refuses an administered dose when the medication has not first been dispensed by the pharmacy. This creates a real after-hours dependency: a nurse cannot complete the intended administration workflow using an authorized ward/emergency supply unless that supply is first represented by a valid dispensing record.

The inspected stock model is batch-centred and does not yet expose a first-class stock-location ledger for central pharmacy, ward cupboards, emergency kits, procedure rooms or theatre. A location-aware extension is required; do not create a parallel stock quantity that can drift from batch movements.

## Design principles

1. One source of truth: every financial or inventory balance must be derived from traceable ledger entries, not manually editable totals.
2. Double-entry accounting: posted journals balance; source transactions remain linked to journal lines.
3. No silent mutation: corrections use reversals/credit notes/adjustments with reason, actor, timestamp and approval.
4. Segregation of duties: requesting, approving, paying, receiving and reconciling are distinct permissions where practical.
5. Configurable approval matrix: thresholds, approvers, budgets and escalation paths are clinic-configurable; routine low-risk actions should not require owner approval.
6. Owner visibility: owners can see all material balances, exceptions, approvals, audit trails and performance indicators, with read-only visibility by default and explicit authorization for actions.
7. Operational continuity: emergency care must not stop because pharmacy or finance is closed, but every emergency issue must be traceable and reconciled.
8. No duplicate accounting: dispensing, administration, payment collection, deposit application and stock transfer are distinct events.
9. Tenant isolation: every read/write is constrained by clinic and staff authorization; no client-supplied clinic/staff IDs are trusted without server-side validation.
10. Forward-only and backwards-compatible: preserve existing workflows and historical data; add migrations without rewriting historical migration files.

## Workstream A — Financial control engine

### A1. Cashier shift close (first implementation priority)
- Capture opening float and approved float movements.
- Calculate expected cash from completed cash tender splits, reversals and authorized cash movements.
- Reconcile each tender separately: cash, MTN MoMo, Orange Money, bank transfer, card and other configured methods.
- Record counted cash by denomination, non-cash provider/reference/settlement status, safe drops, paid-outs and handover.
- Explain variances; supervisor review and escalation.
- Prevent a shift from closing with unresolved high-risk discrepancies unless an authorized override is recorded.
- Keep cashier shift close distinct from departmental close and final business-day close.

### A2. Daily close / finance control centre
- Department and cashier close checklist.
- Consolidated daily revenue, collections by tender, refunds, discounts, voids, deposits, insurer receipts, receivables and cash movements.
- Pending/unmatched mobile money and bank settlements.
- Unclosed shifts, unexplained variances, unapproved expenses and unposted supplier invoices.
- Final day-close with role-based sign-off, locked reporting period and controlled reopening through an adjustment/audit process.
- Printable daily close pack and owner summary.

### A3. Chart of accounts and general ledger
- Clinic-specific chart of accounts with controlled account types and parent/child structure.
- Journal header and journal lines; debits equal credits.
- Posting rules for charges/invoices, patient receipts, deposits, deposit applications, insurer receipts, supplier invoices/payments, expenses, stock receipts/issues, refunds and bank charges.
- Source reference, posting period, actor, approval and reversal links.
- Trial balance, income statement, balance sheet, cash flow and general ledger.
- Avoid treating cash collections as revenue when accrual accounting requires a receivable/liability or when the receipt is a deposit.

### A4. Banking and treasury
- Multiple bank, cash, mobile-money and clearing accounts.
- Transfers, deposits, withdrawals and bank charges.
- Statement import (CSV initially), manual statement entry and transaction matching.
- Unmatched/partially matched transactions, duplicate detection, reconciliation sign-off and period lock.
- Cash-in-safe and petty-cash balances, cash count and replenishment.

### A5. Expenses and procure-to-pay
- Expense request, department/budget coding, supporting document, approval, payment and ledger posting.
- Recurring expenses, petty cash, staff advances and settlement.
- Purchase request → approval → purchase order → goods receipt → supplier invoice → three-way match → payment.
- Supplier statement and ageing, due dates, partial payments, credit notes and returns.
- Configurable approval matrix by amount, category and department; requester cannot approve their own request/payment.
- Emergency purchase route with reason, capped authority and retrospective review.

### A6. Owner control and reporting
- Cash and bank position; revenue vs collections; receivables and payables ageing.
- Daily/weekly/monthly profit and loss and cash-flow view.
- Department/service profitability and pharmacy gross margin.
- Expense budget vs actual, supplier commitments, refunds, discounts and write-offs.
- Exception inbox: unexplained variances, duplicate receipts, unallocated payments, overdue insurer claims, unapproved purchases, stock adjustments and reconciliation failures.
- Drill-through from every KPI to its underlying source documents.
- Role-based owner/admin/finance/cashier/department-manager access.

## Workstream B — Pharmacy and inpatient medication supply

### B1. First-class stock locations
- Central pharmacy, each ward/nursing station, emergency trolley/kit, theatre/procedure room and other authorized stores.
- Batch-level stock balance by location, derived from immutable stock movements.
- Transfer request → approval (where required) → dispatch → receipt confirmation.
- In-transit stock is not available at either location until confirmed.
- No negative stock; concurrency-safe reservations and transfers.
- FEFO across eligible batches within each location.

### B2. Patient-specific inpatient supply
- Medication order is visible to the nurse and pharmacy.
- Pharmacy dispenses to patient or transfers an approved quantity to the ward.
- A ward nurse can issue from ward stock against a valid active order when pharmacy is closed, within authorized role and policy.
- Emergency issue records patient, admission, prescription item, product, batch, expiry, quantity, reason, source/destination, issuer, receiver, witness where required and timestamps.
- Issue/dispense, administration, omission/refusal and return are distinct events.
- Patient charge is generated once under the defined billing policy; stock transfer alone is not a patient charge.
- Reconcile any difference between supplied, administered, returned and wasted quantities.

### B3. Emergency supply controls
- Approved emergency-kit formularies and par levels.
- Sealed kits with seal number, opening reason, check schedule and restocking workflow.
- After-hours authorization based on role and emergency policy, not pharmacy opening hours.
- Controlled drugs require stricter access, balance, witness and discrepancy controls; no routine nurse self-approval.
- Batch/expiry/recall block applies across every location.
- Patient-supplied medicines remain a separate, documented pathway and must not reduce clinic inventory.

### B4. Ward administration experience
- Medication administration record grouped by patient and due time.
- One-tap documented administered / refused / omitted / held / unavailable outcomes with reason and escalation.
- Due/overdue doses, allergy warnings, order changes and discontinued orders.
- Nurse handover and missed-dose report.
- Pharmacy reconciliation queue for all after-hours issues and returns.

### B5. Downtime and reconciliation
- Numbered paper emergency issue/administration forms for outages.
- Back-entry with original event time, entered-by, verifier and reason.
- Duplicate detection and reconciliation queue.
- No fabricated timestamps or deletion of paper-record references.

## Recommended implementation order

1. Complete schema/function/RLS audit and baseline regression inventory.
2. Strengthen cashier shift close and introduce tender reconciliation.
3. Build daily close and owner exception dashboard.
4. Establish chart of accounts and double-entry posting architecture.
5. Add banking and bank reconciliation.
6. Add expense controls and procure-to-pay.
7. Add location-aware inventory ledger and transfer workflows.
8. Add after-hours ward/emergency medication issue integrated with medication administration.
9. Add owner dashboards, financial statements and pharmacy/department profitability.
10. Run cross-module regression, security, role, concurrency, reversal and reconciliation tests.

## First acceptance gates

### Cashier/day close
- Opening float plus tendered cash movements reconciles exactly to expected cash.
- Each non-cash tender is reconciled separately and not counted as physical cash.
- Reversed/failed payments are excluded correctly.
- Deposit application is not counted as new revenue or new cash.
- A shift close cannot silently close another cashier's shift.
- Variance, override and approval are fully audited.
- Daily close cannot be finalized while required shifts/critical exceptions remain unresolved without an authorized, documented override.

### Ward/emergency medication supply
- A ward can receive and hold stock by batch without changing total clinic stock.
- A transfer cannot be received twice or exceed dispatched quantity.
- An authorized nurse can issue eligible stock against a valid inpatient order after pharmacy hours.
- The same stock cannot be issued twice under concurrent requests.
- Administration requires an appropriate supply record but does not itself deduct stock a second time.
- Refused/missed doses do not masquerade as administered doses.
- Returns and waste reconcile to issued quantity.
- Controlled medicines, expired/recall batches and tenant boundaries remain protected.

## Explicit non-goals for the first iterations

- Do not replace the existing billing/insurance workflows wholesale.
- Do not rewrite historical financial transactions or inpatient daily accruals.
- Do not let users edit posted ledger balances directly.
- Do not make pharmacy closure a hard block to urgent clinical care.
- Do not let a ward stock transfer automatically charge the patient.
- Do not deploy to production without explicit authorization.

## Implementation record — 22 December 2026

### Delivered in the first implementation slice

#### Financial close
- Extended cashier shift closing to reconcile cash, MTN MoMo and Orange Money separately.
- Expected tender amounts are calculated from completed payment splits attached to the shift. Cash expected includes the opening float; patient-deposit funding remains represented by its original payment split and is not double-counted when a deposit is later applied.
- Each shift stores expected, declared and variance amounts plus transaction counts and optional provider references.
- Any non-cash mismatch is flagged; cash variance uses the clinic's configured review threshold.
- Legacy cash-only close RPC execution was revoked for authenticated clients. The new authenticated RPC checks the active staff identity, clinic, shift owner/admin authority and shift state.
- Added a separate clinic business-day close restricted to administrators. It blocks on open cashier shifts, missing tender reconciliation rows, unreviewed cashier variances and unreconciled POS sales.
- The printable end-of-day report now shows tender-level cashier reconciliation, clinic sign-off and POS tender reconciliation.
- Pharmacy POS daily reconciliation now calculates expected cash, MTN MoMo and Orange Money totals on the server, records each tender variance, requires an explanation for any variance and prevents direct authenticated table writes. Final business-day sign-off is blocked if POS sales are unreconciled or sales changed after the reconciliation.
- POS reconciliation now stores server-calculated expected totals and per-method variances. An explanation is required for any POS tender variance. A later POS sale invalidates the saved expected totals and requires reconciliation again before day sign-off.

#### Ward and emergency medication supply
- Added central pharmacy, per-ward and emergency stock locations.
- Historic stock movements and clinic-supplied dispensing records were attributed to central pharmacy without changing existing total stock quantities.
- Batch balances by location are derived from the existing stock movement ledger; no second editable stock balance was introduced.
- Pharmacist/admin can dispatch batch stock from central pharmacy to a ward or emergency location. The receiving nurse/pharmacist/admin must confirm receipt before the stock becomes available at the destination.
- The inpatient medication chart can issue a prescribed quantity from an authorized ward/emergency location. The issue creates a patient-specific dispensing record and a single service charge, and the existing MAR can then record administration.
- Nurse issue is restricted to authorized ward/emergency locations; ward stock must match the patient's admitted ward.
- Controlled medication issue is restricted to pharmacist/admin authority and requires a different active staff witness. Nursing staff cannot issue controlled medicines through this pathway.
- Stock movement guards serialize batch movements, prevent negative location stock, and block recalled, expired or inactive batches from being issued/received.
- Historical patient-supplied dispensing remains outside clinic inventory.

### Staging migrations applied
- `20261222220000_cashier_tender_and_business_day_close.sql`
- `20261222230000_location_aware_ward_medication_supply.sql`
- `20261222240000_stock_location_batch_lookup.sql`
- `20261222250000_stock_location_movement_guard.sql`
- `20261222260000_dispensing_location_and_recall_filters.sql`
- `20261222270000_business_day_close_hardening.sql`
- `20261222280000_expired_batch_location_guard.sql`
- `20261222290000_pos_reconciliation_day_close.sql`
- `20261222300000_cashier_shift_receipt_assignment.sql`

### Rollback-only staging verification completed
- Cashier shift close with exact cash/MTN MoMo/Orange Money counts created three tender reconciliation records and no variance.
- Mixed deposit-plus-cash payment testing confirmed that only the physical cash portion is counted in the cashier shift; a new physical receipt without an open shift was rejected.
- Central pharmacy → ward transfer deducted from the source location; nurse receipt added stock to the ward.
- Nurse issue from ward stock created a dispensing record and a patient service charge, and reduced ward stock once.
- The existing MAR accepted the ward-issued supply; administration did not deduct stock a second time.
- POS sales without a daily reconciliation blocked business-day close.
- A POS reconciliation with exact tender totals allowed final close and preserved POS totals in the day-close snapshot.
- An unexplained POS tender variance was rejected; a documented variance was preserved in the final close snapshot.
- POS reconciliation variance tests verified that tender variances which cancel out in the overall total are still individually flagged, and that a documented shortfall is retained in the final close snapshot.
- Sensitive close and medication issue RPCs are executable by authenticated staff but not anonymous users.
- Current staging audit found zero stock movements without a location and zero clinic-supplied dispensing records without a location.
- These functional tests ran inside transactions and were rolled back; they did not leave test stock movements, charges, cashier shifts or POS sales in staging.

### Not yet complete / next work

1. Vercel preview build is READY for commit 91c7381. Next.js production build, lint and TypeScript checks passed. User acceptance is still required. No production deployment has been made. Preview: https://totalcare-7sxmfa8f9-asyxtus-projects.vercel.app
2. Cashier closing still needs denomination counting, safe drops, authorized cash paid-outs, float movements, cashier handover and supervisor sign-off UX.
3. Banking/mobile-money statement imports, bank reconciliation and bank account management are not yet implemented.
4. The first business-day close snapshot covers cashier tender reconciliations and POS. Accounting journals, deposits/receivables, insurer remittances, supplier payables and full department-level reconciliation will be added with the accounting foundation.
5. Ward stock needs par levels, automated replenishment requests, cycle counts, sealed emergency-kit checks, transfer cancellation/return, waste/return reconciliation and downtime paper capture.
6. A real user acceptance pass is still required for cashier, owner, pharmacist and nurse roles before these workflows are considered accepted.

### Compatibility and release boundaries
- Existing insurance adjudication and claims workflows were not changed.
- Existing patient payments, deposits, invoices and inpatient daily accruals were not rewritten.
- Historical stock quantities were not changed; historic stock movements were mapped to central pharmacy as the existing stock source.
- New stock balances are derived from the existing movement ledger.
- All schema changes are forward-only.
- Production deployment remains out of scope until explicitly authorized.
