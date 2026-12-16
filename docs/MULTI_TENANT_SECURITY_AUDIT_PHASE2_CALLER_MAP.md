# Multi-Tenant Security Audit — Phase 2 RPC Caller Map

**Repository:** `asyxtus/totalcare-os`  
**Audited ref:** `audit/offline-sync-hardening`  
**Commit reviewed:** `d94b8c33f88156ab1ab53c946331082e3e97a5f9`  
**Scope:** Static trace from authenticated Next.js server actions to live SECURITY DEFINER RPCs. This is not a penetration test.

## Executive summary

The application generally obtains the current staff member through `getCurrentStaff()` before invoking workflow RPCs. That is useful application-layer defense, but it is not a database authorization boundary: an authenticated user can call exposed RPCs directly, bypassing the server action. The database must independently bind the actor to `auth.uid()`, enforce clinic membership and role, and validate ownership of every affected record.

Several high-impact functions are called by routine clinical and financial workflows but accept a staff UUID supplied by the caller. The corresponding server actions pass the staff UUID returned by `getCurrentStaff()`, but the RPC must still verify that it belongs to the current authenticated user.

## Caller map and findings

| RPC | Application caller | Workflow | Audit concern |
|---|---|---|---|
| `sign_consultation` | `lib/actions/consultationDocumentation.ts` → `signConsultation` | Sign a completed clinical note | DB checks supplied staff ID equals consultation doctor, but does not bind supplied ID to `auth.uid()`. |
| `update_unsigned_consultation_soap` | `lib/actions/consultationDocumentation.ts` → `updateUnsignedSoap` | Edit unsigned completed note | Same caller-supplied doctor ID issue; must also enforce clinic membership. |
| `create_consultation_addendum` | `lib/actions/consultationDocumentation.ts` → `createConsultationAddendum` | Addendum to signed note | Caller supplies staff ID; DB must bind it to authenticated user and verify access to the consultation/visit. |
| `save_consultation_diagnoses` | `lib/actions/consultation.ts` | Save diagnosis and consultation details | Caller supplies clinic and staff IDs; verify both against authenticated staff and consultation ownership. |
| `dispense_prescription_item` | `lib/actions/pharmacy.ts` → `dispensePrescriptionItem` | Pharmacy dispensing and stock/charge mutation | RPC requires direct authenticated actor/role validation; do not rely on server action identity lookup. |
| `record_stock_adjustment` | `lib/actions/pharmacy.ts` → `recordStockAdjustment` | Adjust batch stock | Caller supplies clinic and staff IDs; verify current staff, clinic, role, batch/product ownership, and adjustment direction/quantity. |
| `advance_encounter_status` | `lib/actions/pharmacy.ts`, `lib/actions/lab.ts`, `lib/actions/billing.ts` | Reconcile encounter after dispensing, lab completion, and payment | RPC takes only visit ID; enforce authenticated clinic membership and safe state-transition rules inside DB. Consider making it internal-only if the app can call a guarded wrapper. |
| `create_lab_order` | `lib/actions/consultation.ts` | Create investigations from consultation | Caller supplies clinic, visit, and ordering staff; bind all to authenticated staff and verify visit/patient/clinic consistency. |
| `create_direct_lab_visit` | `lib/actions/directLab.ts` | Direct laboratory visit | Caller supplies clinic and registering staff; bind to authenticated staff and verify patient/catalog ownership. |
| `create_direct_imaging_visit` | `lib/actions/imaging.ts` | Direct imaging visit | Caller supplies clinic and registering staff; bind to authenticated staff and verify patient/catalog ownership. |
| `complete_imaging_order_item` | `lib/actions/imaging.ts` → `completeImagingItem` | Complete imaging and write report | Server action has a role check, but the RPC must repeat authorization and verify item clinic/performer identity. |
| `set_imaging_order_paid` | `lib/actions/imaging.ts` → `markImagingOrderPaid` | Synchronize imaging order paid status | Caller supplies staff ID; DB must verify actor, role, clinic, and actual payment state. |
| `defer_lab_order_item` | `lib/actions/labBilling.ts` | Defer an investigation | Caller supplies staff ID; enforce role, clinic, and order/item ownership. |
| `activate_deferred_lab_order_item` | `lib/actions/labBilling.ts` | Reactivate deferred investigation | Same actor/clinic/role validation requirement. |
| `prepare_selected_lab_payment` | `lib/actions/labBilling.ts` | Prepare invoice for selected lab items | Caller supplies staff ID; validate billing role and clinic ownership of all selected items. |
| `collect_selected_lab_payment` | `lib/actions/labBilling.ts` | Collect payment for selected lab items | Caller supplies `p_received_by`; DB verifies the staff record/role and invoice consistency but does not visibly bind staff to `auth.uid()`. |
| `review_shift_variance` | `lib/actions/billing.ts` | Admin review of cashier variance | DB checks supplied reviewer is an active admin in the same clinic and not the cashier, but does not visibly bind reviewer ID to `auth.uid()`. |
| `register_visit_with_charge` | `lib/actions/checkin.ts` (caller path to confirm against full tree) | Patient check-in and consultation charge | Caller-supplied registering staff ID must be bound to authenticated staff; verify appointment, patient, and clinic together. |

## Additional application-layer authorization gaps

The following server actions in `lib/actions/pharmacy.ts` do not call `getCurrentStaff()` before writing through the user-scoped Supabase client:

- `updateProduct`
- `updateSupplier`
- `toggleSupplierActive`
- `toggleProductActive`

These are not automatically exploitable if RLS correctly enforces clinic and role policies, but they must be reviewed against live table policies. Do not add a service-role client to these paths. Add explicit authenticated staff/role checks at the server-action layer as defense in depth, and keep RLS as the final data boundary.

## Authorization design required for remediation

For each user-callable mutation RPC:

1. Resolve the actor using `auth.uid()` inside PostgreSQL. Never treat a browser-supplied `staff_id`, `clinic_id`, `received_by`, `reviewed_by`, or `performed_by` as proof of identity.
2. Resolve exactly one active staff membership for that auth user. If the data model permits multiple memberships, require an explicit, validated active clinic context rather than selecting an arbitrary row.
3. Derive clinic scope from that membership and require every target record and referenced row to belong to that clinic.
4. Derive effective role from trusted database state (including the validated active role) and enforce the minimum role required for the operation.
5. Write the resolved actor ID into audit and attribution columns. If legacy function signatures must temporarily retain staff UUID parameters for compatibility, reject values that differ from the resolved actor; then remove those parameters in a versioned API when callers are migrated.
6. For encounter status reconciliation, derive the visit clinic from the visit itself and validate the caller's active membership before changing status. Keep transition logic idempotent and based on persisted lab, prescription, and billing facts.
7. Pin `search_path` to a safe path (prefer `pg_catalog, public` only where required) and schema-qualify all application objects in SECURITY DEFINER functions.

## Test matrix required before production remediation is accepted

- Authenticated staff A cannot pass staff B's UUID to any RPC.
- Staff from clinic A cannot read or mutate clinic B records, even when they know UUIDs.
- A non-doctor cannot sign or amend a doctor's consultation.
- A non-pharmacy role cannot dispense or adjust stock.
- A non-billing role cannot collect payments, mark work paid, or review shift variance.
- A user cannot advance an encounter belonging to another clinic.
- Inactive staff and suspended clinics are denied.
- Platform-admin-only operations reject ordinary clinic staff.
- Legitimate existing workflows continue to pass for each authorized role.
- Offline retries remain idempotent and do not duplicate payments, dispensing, or stock movements.

## Limitations and status

- This is a static code-to-database trace at the audited commit plus read-only inspection of live function definitions and privileges.
- No patient rows were queried.
- No exploit payloads were run.
- No production SQL or application source code was changed during this phase.
- Some caller locations and RPC overloads still require a complete repository-wide inventory before implementing a single coordinated migration.
- This report does not certify the system as safe for external clinic onboarding.
