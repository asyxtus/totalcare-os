# Abnormal-result accountability — forward-only staging reconciliation

Date: 2026-12-19

Target: existing Supabase staging project `qotmftzhffapoohuvbtr` only.

This note records the live staging changes made for Phase 1 abnormal-result accountability. The database changes were applied directly through the Supabase migration API; this note is a forward-only reconciliation record and does not claim to be the original SQL migration source or fabricate local migration history.

## Ownership policy

- Initial owner: the ordering doctor recorded on the originating `lab_orders` row, if that staff member is active and holds the doctor role (primary, active, or granted secondary role).
- Fallback: the central clinical results queue when the ordering doctor is unavailable or no eligible ordering doctor can be resolved.
- Critical results remain visible in the central queue even when assigned to an individual ordering doctor.
- Assignment never removes critical-result central visibility.

## Staging migrations applied

1. `abnormal_result_accountability_foundation`
   - Added `abnormal_result_work_items`, unique per source lab result.
   - Added append-only `clinical_result_work_item_events`.
   - Added `patient_contact_attempts` to preserve every contact attempt.
   - Added clinic-scoped RLS read policies and denied direct browser writes.
   - Added an idempotent trigger to create/update work items when lab results are flagged abnormal/critical or become verified.
   - Backfilled existing abnormal/critical lab results without changing source result rows.

2. `abnormal_result_accountability_actions`
   - Added authenticated RPCs for assignment/reassignment, clinical review, contact-attempt recording and closure.
   - Action RPCs derive the actor from `auth.uid()` and active same-clinic staff records; browser-supplied actor IDs are not trusted.

3. `abnormal_result_actor_and_queue_hardening`
   - Updated the critical-result queue to use open work items and central visibility, not the legacy acknowledgement timestamp.
   - Bound critical-result acknowledgement and lab verification attribution to the authenticated staff actor.

4. `abnormal_result_verification_and_closure_guard`
   - Ensured verification advances a work item out of `awaiting_verification`.
   - Required clinical review before closure and patient communication completion or an explicit documented exception.

5. `abnormal_result_acknowledgement_actor_binding`
   - Kept the legacy acknowledgement RPC signature for compatibility while ignoring the caller-supplied staff ID and deriving the actor from the authenticated session.

6. `abnormal_result_rpc_execute_grants`
   - Revoked anonymous/public execution on the critical-result queue, verification and acknowledgement RPCs; granted execution only to authenticated users.

7. `abnormal_result_communication_closure_safeguard`
   - Added a separate, doctor/admin-only communication-waiver action requiring a documented clinical reason.
   - A work item cannot be closed after an unsuccessful contact attempt; contact attempts leave it open.
   - Closure now requires documented clinical review and either completed communication or an explicit prior waiver.

8. `critical_result_queue_verification_timestamp`
   - Corrected the critical-result queue to return the actual laboratory verification timestamp rather than the result-recording timestamp.

## Verified staging state

At the time of verification:
- 89 work items existed.
- 89 detection events existed (one per work item).
- 25 open critical work items were visible in the central queue.
- 37 open work items had central fallback ownership.
- The lab-result trigger was installed.
- All three accountability tables had RLS enabled and clinic-scoped SELECT policies.
- Four work-item action RPCs were installed.

## Application changes

- Added the authenticated `/clinical-results` queue page.
- Added server actions that call the database RPCs.
- Added a Clinical Results navigation entry for admin, doctor and nurse roles.
- The page requires laboratory verification before exposing the clinical-review form.
- The UI prioritises critical, then urgent, then routine items.

## Explicitly not yet complete / release gates

- Imaging reports are not yet automatically converted into accountability work items; imaging is limited to the previously specified manual follow-up path and remains to be implemented.
- No clinical response-time SLA has been hardcoded. Due dates remain unset until clinic governance approves severity-specific targets.
- Browser-level authenticated role tests, cross-clinic denial tests and a Preview build of this application commit remain pending.
- The population-health dashboard, preventive-care rules, patient timeline and missed-follow-up engine remain later Phase 1/Phase 2 work and are not represented as completed here.
- Do not promote this change to Production until Preview build and authenticated Test Clinic end-to-end tests pass.
