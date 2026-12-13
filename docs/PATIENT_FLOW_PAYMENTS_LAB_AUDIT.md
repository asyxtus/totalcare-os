# TotalCare OS — Patient-flow, payments and laboratory audit

**Audit date:** 13 December 2026  
**Repository:** `asyxtus/totalcare-os`  
**Reviewed branch:** `audit/offline-sync-hardening`  
**Database inspected:** live TotalCareOS Supabase project, read-only except the already-approved migration 184 deployment.  
**Scope:** patient registration/check-in, consultation completion, lab order creation, lab payment, specimen collection, result entry, encounter progression, cashier collection and patient balance display.

## Executive assessment

The system has the foundations of a useful encounter-centred workflow: a visit, service charges, invoices, payments, lab orders/items and a journey resolver. The main problem is not that it lacks workflow features. It is that several generations of billing and laboratory workflows coexist.

The result is multiple ways to perform the same financial action, extra invoice-preparation steps, multi-request writes that can partially succeed, and multiple places that try to advance the same encounter. These increase staff training burden and create avoidable reconciliation work.

**Recommended direction:** make the service-charge ledger the single source of truth for what the patient/insurer owes; use one atomic payment-allocation service for all charges; make the laboratory queue depend on a clear authorization state; and let one database-owned transition mechanism reconcile encounters. Keep emergency/credit and deferred testing as explicit exceptions rather than separate ordinary workflows.

This is a static source review plus read-only live function/schema/trigger inspection. No patient rows were queried for this audit, no exploit attempts were made, and no payment, invoice, patient, or lab data was modified.

## 1. Current patient journey reconstructed

### A. Registration and first payment

1. `components/CheckInPanel.tsx` collects consultation type, visit reason and appointment.
2. `lib/actions/checkin.ts:startCheckIn` calls `register_visit_with_charge`.
3. That RPC creates the visit and consultation service charge.
4. The action then separately calls `open_invoice_for_charge`.
5. The cashier collects payment using `create_payment`.
6. The action separately calls `advance_past_reception` to move the visit to triage.

**Confirmed issue:** visit/charge creation and invoice creation are two separate RPC transactions. If invoice creation fails, the visit and charge already exist. The UI explicitly has to display a missing-invoice recovery message. Payment and reception advancement are also separate transactions; the UI has a special recovery path for a payment that succeeded but did not advance the visit.

**Recommendation:** one registration RPC should create the visit, consultation charge and initial invoice atomically. One payment RPC should record the payment and the reception transition atomically, or write a durable pending transition that is safely retried. Emergency bypass must remain explicit and audited.

### B. Consultation completion

`lib/actions/consultation.ts:completeConsultation` currently performs a sequence of separate operations:

1. Save consultation diagnoses and notes.
2. Create prescription header directly.
3. Insert prescription items directly.
4. Create lab order through an RPC.
5. Add each procedure charge through separate RPC calls.
6. Create an admission recommendation if requested.
7. Complete the consultation through another RPC.
8. Schedule follow-up in another RPC.

**Confirmed issue:** a failure at step 4, 5, 6, 7 or 8 can leave earlier records committed. A prescription header can exist even if inserting its items fails. A lab order or procedure charge can exist while the consultation completion RPC fails. A follow-up failure can be reported after the consultation itself is already completed.

**Recommendation:** replace the multi-write action with one `complete_consultation_workflow` transaction RPC. It should validate the active doctor, visit ownership, all catalogue IDs and billing modes first, then commit diagnoses, prescription, lab orders, procedure charges, admission recommendation and consultation completion together. Follow-up appointment creation should either be part of that transaction or be a clearly separate optional action that does not make the completed consultation appear to have failed.

### C. Laboratory ordering

The consultation flow calls `create_lab_order`. The database supports multiple billing modes, including `pay_now`, `charge_to_encounter` and `deferred`; emergency visits are forced to `charge_to_encounter` in the consultation action.

There is also a separate direct-laboratory pathway:

- `lib/actions/directLab.ts:createDirectLabVisit`
- `public.create_direct_lab_visit(...)`

That pathway creates a new visit, lab order, service charges and invoice for a patient who does not have an active encounter. It correctly rejects a second active visit and supports direct lab services without a consultation.

**Assessment:** direct lab is a legitimate different clinical pathway, not necessarily redundant. However, it should reuse the same shared order, charge, invoice and payment services as consultation-originated laboratory work. The patient should not experience two different billing systems depending on how the lab request was initiated.

### D. Laboratory payment

The current selected-lab payment journey is:

1. Reception selects eligible lab items in `components/ReceptionLabPaymentQueue.tsx`.
2. The UI totals item prices.
3. `prepareSelectedLabPayment` calls `prepare_selected_lab_payment` to prepare or locate an invoice.
4. Staff then chooses a payment method and confirms.
5. `collectLabPayment` calls `collect_selected_lab_payment`.
6. The database verifies the invoice, exact selected item set, encounter, service-charge linkage, staff role and exact outstanding amount.
7. `create_payment` records the payment and allocations; triggers synchronize lab billing status.

The general cashier has a separate route:

- `CollectPaymentForm` uses `collectPayment` for invoices.
- If charges have no invoice, it calls `collectChargesDirectly`.
- `CashierCollectForm` distributes one entered amount across invoice groups and uninvoiced charges, sequentially invoking a separate payment action for each group.

**Confirmed complexity:** there are multiple payment entry points and a separate prepare-then-collect step for selected lab investigations. The general cashier may create several payment records for one amount handed over by one patient.

**Critical financial-integrity issue:** `collectChargesDirectly` creates the payment and split, then updates service charges in separate client-side requests. It does not check every charge-update result, does not create `payment_allocations`, and marks each selected charge as fully paid regardless of the amount actually collected. It does not validate that the entered amount equals the selected charge balance. In the multi-invoice cashier form, a partial amount can therefore be recorded as a payment while the entire uninvoiced charge group is marked paid. A failed update can also leave the payment and charge ledger inconsistent. Replace this path with one database transaction that validates the exact amount and writes payment, splits, allocations and charge/invoice balance updates atomically.

**High-priority authorization concern:** the live `create_payment` function body accepts `p_received_by` and uses it to select a cashier shift and attribute the payment, but does not itself bind that staff ID to `auth.uid()` or verify active staff membership. The function is not SECURITY DEFINER, so actual exploitability depends on table grants/RLS and must be tested. The selected-lab SECURITY DEFINER payment function checks that the supplied staff row is active and has an allowed role in the invoice clinic, but the inspected body does not bind that staff row to `auth.uid()`. These are direct-RPC authorization gaps to fix in the next financial-integrity work.

**Potential insurance mismatch requiring a focused test:** the selected-lab UI computes its total from the `price_xaf` field, while the database computes outstanding from `COALESCE(service_charges.patient_portion_xaf, amount_xaf) - amount_paid_xaf`. Confirm that the queue's `price_xaf` is always the patient portion when insurance applies. If it is the gross test price, insured patients can see a total that the database correctly rejects.

### E. Laboratory work and results

The laboratory queue groups tests by order, which is a useful usability improvement. It distinguishes pending samples, results awaiting verification and completed tests. External tests are shown as sent outside and do not require in-house result entry.

The result action `lib/actions/lab.ts:saveResultsAndComplete`:

1. Reads the lab item and order to resolve the visit.
2. Loops over test IDs and individually inserts or updates each result.
3. Calls `complete_lab_order_item`.
4. Writes an application audit event.
5. Calls `advance_encounter_status` again.

**Confirmed issues:**

- Result rows are saved in separate requests. If the third of four results fails, earlier results remain committed, but the item may not be completed. Retrying requires the application to reconcile existing result rows.
- The action attempts to write `laboratory.item_performed` to the audit log but ignores the insert error. The live database trigger `audit_lab_order_item_transition` also attempts to write the event, but sets `staff_id = auth.uid()`. The live `audit_log.staff_id` foreign key references `staff.id`, and a read-only aggregate check found all 13 existing staff rows have different `id` and `auth_user_id` values. The trigger catches and suppresses all errors, so its completion audit insert is currently rejected and silently lost. A separate billing-transition trigger writes `staff_id = NULL`, so it records the transition without actor attribution.
- The live trigger `trg_reconcile_encounter_after_lab_item_change` already calls `advance_encounter_status` after status, billing-status or service-charge-linkage changes. The result action then calls the same reconciliation RPC again. That second call is redundant for this trigger-covered path.
- `complete_lab_order_item` also contains manual encounter-status handling after it updates the lab item. Because the AFTER UPDATE trigger runs as part of that update and may already move the visit, this creates overlapping transition ownership.

**Recommendation:** save all results for one lab item and complete the item in one transaction RPC. Let the database trigger or a single explicit transaction routine own encounter reconciliation—not both. Keep one authoritative audit event per clinical action. Retain result verification as a distinct action only when clinic policy requires a second person to verify results.

### F. Encounter progression and patient balance

The live `advance_encounter_status(uuid)` function calculates the next stage from active laboratory items, remaining prescription quantities and outstanding service charges. Migration 185 is being prepared to secure this function at the database boundary.

The journey resolver is useful because it separates patient-level outstanding balance from the current active encounter. However, the app has accumulated both explicit calls and triggers that reconcile encounter state. This is why one lab completion can prompt multiple status-reconciliation attempts.

**Recommendation:** establish one rule: clinical/financial records are the source of truth; encounter status is a derived operational summary. Use database triggers for the small set of events that must always reconcile, or call one transaction-level workflow RPC. Do not mix trigger-driven and repeated application-driven reconciliation for the same event.

## 2. Redundant steps and simplifications

| Current step or pattern | Assessment | Recommended simplification |
|---|---|---|
| Create visit/charge, then open invoice in another RPC | Separate transactions; recoverable partial state | One atomic check-in RPC creates visit, charge and invoice |
| Collect consultation payment, then separately advance reception | Payment can succeed while visit remains registered | One payment-and-transition transaction or durable retry |
| Prepare selected lab invoice, then collect it | Extra cashier step and temporary UI state | One collect-selected-lab-items RPC prepares invoice/allocation and records payment atomically |
| Multiple payment records for one patient handover | More receipts and reconciliation complexity | One patient-level payment with multiple allocations |
| Separate invoiced and uninvoiced charge collection | Two financial paths for same obligation | All billable items use service-charge allocations; invoice is a document/grouping layer |
| Lab completion trigger plus action-level advance call | Confirmed duplicate reconciliation call | Keep one transition owner |
| Lab completion audit trigger plus action-level audit insert | Trigger uses auth user ID where staff ID is required and suppresses FK errors; app insert errors are ignored | One authoritative database audit event with resolved staff identity |
| Result-by-result network writes | Partial saves and retry complexity | One atomic save-results-and-complete RPC per lab item |
| Consultation completion split across many RPC/table writes | Partial clinical/financial state | One atomic consultation completion RPC |
| Patient-level cashier amount distributed across invoices in browser | Sequential requests; partial collection possible; only first receipt opened | One server-side payment allocation RPC, one receipt |

## 3. Recommended target workflow

### Routine consultation

1. Reception searches or registers the patient.
2. One check-in action creates the visit, consultation charge and invoice.
3. Patient pays once, or an authorized emergency/credit exception is recorded.
4. Triage is completed.
5. Doctor completes the consultation once: diagnoses, prescription, lab orders, procedures and admission decision are saved atomically.
6. Encounter journey directs the patient to the next required service.

### Laboratory investigations

1. Doctor orders a panel/tests in the consultation.
2. Each item receives one explicit financial state:
   - **Awaiting payment** — not yet available to the lab work queue.
   - **Authorized** — may proceed under clinic credit/emergency policy.
   - **Paid** — payment confirmed.
   - **Deferred** — intentionally postponed; not active lab work until reactivated.
   - **Cancelled** — no work or charge should remain collectible.
3. Reception/cashier selects the items the patient can pay for now and confirms one total.
4. One atomic RPC validates the item set, calculates the amount server-side, records one payment and allocations, and changes the selected items to paid.
5. Authorized/paid items appear in the lab work queue.
6. Lab staff record specimen collection.
7. Results are saved together and the item is completed; verification is added if required.
8. The encounter returns to the doctor when all active in-house investigations are complete, or proceeds to pharmacy/billing/discharge based on the remaining work.

### Direct laboratory patient

Use the same lab order and financial services, but create a `direct_lab` encounter type. Do not build a second invoice/payment engine for direct laboratory visits.

## 4. Financial architecture recommended

### One financial source of truth

Use `service_charges` as the source of what is owed and `payment_allocations` as the source of what has been paid against each charge. Keep invoices for formal billing documents and grouping, not as a prerequisite for every payment path.

A single server-side payment function should:

1. Resolve the authenticated staff member and active clinic from `auth.uid()`.
2. Validate that every selected charge belongs to the same clinic and patient.
3. Lock the selected charges and relevant invoices.
4. Calculate the exact outstanding patient portion on the server.
5. Reject overpayment, duplicate allocation and invalid payment methods.
6. Create one payment and one or more payment splits.
7. Allocate the payment across the selected charges.
8. Update charge and invoice balances/statuses consistently.
9. Write one audit event.
10. Reconcile all affected encounters once.
11. Return one receipt ID and a complete allocation breakdown.

The UI should not calculate the authoritative total or distribute the amount across invoices. It may display an estimate, but the database must calculate and return the final amount.

### Lab-specific payment should become a thin wrapper

The current prepare/collect pair should be replaced by one action that accepts selected lab item IDs, payment method, transaction reference and an optional split. The database resolves each item's charge, calculates the total, creates or reuses invoice documentation, allocates payment and updates lab billing state atomically.

The app should not ask the cashier to prepare an invoice as a separate workflow step.

### Keep emergency and deferred semantics

Do not remove the ability to treat an emergency patient without upfront payment, or to defer non-urgent tests. These are important low-resource operational controls. Simplify their presentation:
- routine: pay now;
- authorized credit/emergency: proceed under explicit authorization;
- deferred: postponed, with a reason and a clear reactivation path.

Do not treat a deferred item as an unpaid item that is already ready for specimen collection.

## 5. Priority remediation plan

### P0 — before expanding to other clinics

1. Secure `advance_encounter_status` (migration 185).
2. Replace `collectChargesDirectly` with a single atomic database transaction. Do not ignore individual charge update errors.
2. Bind payment staff identity to `auth.uid()` in `create_payment` and `collect_selected_lab_payment`; validate active membership, clinic and payment role inside the database.
4. Add idempotency to payment collection so a timeout/retry cannot create duplicate receipts.
5. Add integration tests for mixed invoices, partial payment, overpayment, insurance patient portion, duplicate mobile-money references, reversed payments and retry after lost response.

### P1 — reduce patient-flow complexity

1. Combine visit/charge/invoice creation.
2. Combine selected lab preparation and collection into one RPC.
3. Combine consultation completion writes into one transaction.
4. Combine result save and lab item completion into one transaction.
5. Remove duplicate encounter advancement and repair the lab audit triggers so actor attribution resolves `auth.uid()` to `staff.id`; never swallow audit failures without a durable fallback.
6. Ensure one receipt is generated for one patient handover, even when allocated to multiple charges.

### P2 — improve day-to-day usability

1. A single patient journey screen showing clinical stage, tests waiting, what is payable now, what is deferred, payment status and next action.
2. A single cashier queue with itemized charges, patient/insurer split and one collection action.
3. Lab work queue shows only authorized/paid work, with deferred/unpaid items in a separate worklist.
4. A clear result state: draft → submitted → verified (when required) → released to clinician.
5. Reduce repeated patient search and navigation by carrying the encounter context across reception, billing, consultation and laboratory.

## 6. Required test scenarios

- Consultation check-in: visit, charge and invoice either all exist or none do.
- Payment succeeds but client loses connection: retry returns the same payment, not a second receipt.
- Partial payment across multiple charges: exact allocation and remaining balance are correct.
- One patient pays for tests from more than one order: one payment, correct per-item allocations and one receipt.
- Insured patient: patient portion, insurer portion and outstanding patient balance reconcile.
- Deferred test is not in the active lab queue until activated.
- Emergency test is authorized without payment only with an auditable reason/actor.
- Lab item cannot be collected before it is paid/authorized.
- Multiple results save atomically; no half-saved item.
- Lab completion creates one audit event and one encounter transition.
- Cross-clinic staff/charge/item IDs are rejected at the database boundary.
- Reversed payment restores the correct balances and lab authorization state according to policy.

## 7. What this audit does not establish

- No real patient/payment records were inspected or changed.
- The exact source of the UI `price_xaf` field in the reception lab queue was not fully traced to confirm whether it always represents the insured patient's portion.
- RLS policies for every direct table write in the consultation and lab actions still need a dedicated table-policy review.
- Real Mobile Money settlement verification is not proven by recording a provider transaction reference; a reference string alone is not confirmation from MTN/Orange.
- The proposed unified payment architecture needs a receipt/reporting compatibility review before implementation.
- This is not a penetration test or a financial/accounting certification.

## Files and live objects inspected

Application:
- `lib/actions/checkin.ts`
- `lib/actions/consultation.ts`
- `lib/actions/directLab.ts`
- `lib/actions/lab.ts`
- `lib/actions/labBilling.ts`
- `lib/actions/billing.ts`
- `lib/actions/encounterJourney.ts`
- `lib/encounter/journey.ts`
- `components/CheckInPanel.tsx`
- `components/ReceptionLabPaymentQueue.tsx`
- `components/CollectPaymentForm.tsx`
- `components/CashierCollectForm.tsx`
- `components/LaboratoryQueueTabs.tsx`
- `components/LabResultsForm.tsx`

Live database functions/triggers:
- `register_visit_with_charge`
- `open_invoice_for_charge`
- `create_payment`
- `collect_selected_lab_payment`
- `prepare_selected_lab_payment`
- `create_lab_order`
- `create_direct_lab_visit`
- `complete_lab_order_item`
- `mark_sample_collected`
- `advance_encounter_status`
- `get_encounter_journey`
- `reconcile_encounter_after_lab_item_change`
- `audit_lab_order_item_transition`
- `trg_reconcile_encounter_after_lab_item_change`
