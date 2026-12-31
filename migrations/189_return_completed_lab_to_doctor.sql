-- Migration 189: return completed laboratory encounters to the ordering doctor.
-- Laboratory completion is a clinical hand-back, not a discharge decision.
-- The doctor must review results and decide whether pharmacy, billing, admission,
-- further investigations, or discharge is appropriate.

CREATE OR REPLACE FUNCTION public.advance_encounter_status(p_visit_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_staff_id uuid;
  v_actor_clinic_id uuid;
  v_actor_role text;
  v_target_clinic_id uuid;
  v_visit record;
  v_old_status text;
  v_new_status text;
  v_lab_count integer := 0;
  v_lab_completed integer := 0;
  v_prescription_count integer := 0;
  v_remaining_quantity integer := 0;
  v_outstanding numeric := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to reconcile an encounter'
      USING ERRCODE = '42501';
  END IF;

  SELECT v.clinic_id
    INTO v_target_clinic_id
  FROM public.visits AS v
  WHERE v.id = p_visit_id;

  IF v_target_clinic_id IS NULL THEN
    RAISE EXCEPTION 'Encounter not found'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.id, s.clinic_id, COALESCE(s.active_role, s.role)::text
    INTO v_actor_staff_id, v_actor_clinic_id, v_actor_role
  FROM public.staff AS s
  JOIN public.clinics AS c ON c.id = s.clinic_id
  WHERE s.auth_user_id = auth.uid()
    AND s.clinic_id = v_target_clinic_id
    AND s.is_active = true
    AND c.is_active = true
  FOR SHARE OF s, c;

  IF v_actor_staff_id IS NULL THEN
    RAISE EXCEPTION 'No active staff membership exists for this user in an active clinic'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_role NOT IN (
    'admin', 'doctor', 'nurse', 'pharmacist',
    'lab_technician', 'receptionist', 'billing_clerk'
  ) THEN
    RAISE EXCEPTION 'Your selected staff role is not authorized to reconcile encounters'
      USING ERRCODE = '42501';
  END IF;

  SELECT v.id, v.status::text AS status, v.clinic_id, v.patient_id
    INTO v_visit
  FROM public.visits AS v
  WHERE v.id = p_visit_id
    AND v.clinic_id = v_actor_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Encounter not found in your active clinic'
      USING ERRCODE = '42501';
  END IF;

  v_old_status := v_visit.status;
  v_new_status := v_old_status;

  IF v_old_status = 'cancelled' THEN
    RETURN public.get_encounter_journey(p_visit_id);
  END IF;

  SELECT count(*), count(*) FILTER (WHERE loi.status::text = 'completed')
    INTO v_lab_count, v_lab_completed
  FROM public.lab_orders AS lo
  JOIN public.lab_order_items AS loi ON loi.lab_order_id = lo.id
  WHERE lo.visit_id = p_visit_id
    AND loi.status::text <> 'cancelled'
    AND loi.billing_status::text IN ('authorized', 'paid');

  SELECT count(*),
         COALESCE(
           sum(greatest(pi.quantity_prescribed - COALESCE(pi.quantity_dispensed, 0), 0)),
           0
         )
    INTO v_prescription_count, v_remaining_quantity
  FROM public.prescriptions AS p
  JOIN public.prescription_items AS pi ON pi.prescription_id = p.id
  WHERE p.visit_id = p_visit_id
    AND p.status <> 'cancelled';

  SELECT COALESCE(
           sum(greatest(sc.amount_xaf - COALESCE(sc.amount_paid_xaf, 0), 0)),
           0
         )
    INTO v_outstanding
  FROM public.service_charges AS sc
  WHERE sc.visit_id = p_visit_id
    AND sc.status <> 'void';

  IF v_old_status = 'discharged' AND v_lab_count > v_lab_completed THEN
    v_new_status := 'waiting_lab';

  ELSIF v_old_status = 'waiting_lab' THEN
    IF v_lab_count > v_lab_completed THEN
      v_new_status := 'waiting_lab';
    ELSE
      -- Always hand back to the ordering doctor first. The doctor, not the
      -- laboratory trigger, determines the next clinical/financial destination.
      v_new_status := 'waiting_consultation';
    END IF;

  ELSIF v_old_status = 'waiting_pharmacy' THEN
    IF v_remaining_quantity = 0 THEN
      IF v_outstanding > 0 THEN
        v_new_status := 'billing';
      ELSE
        v_new_status := 'discharged';
      END IF;
    END IF;

  ELSIF v_old_status = 'billing' THEN
    IF v_outstanding <= 0 THEN
      v_new_status := 'discharged';
    END IF;
  END IF;

  IF v_new_status <> v_old_status THEN
    UPDATE public.visits
    SET status = v_new_status::public.visit_status,
        updated_at = pg_catalog.now()
    WHERE id = p_visit_id
      AND clinic_id = v_actor_clinic_id;

    INSERT INTO public.audit_log (
      clinic_id, staff_id, action, entity_type, entity_id, details
    ) VALUES (
      v_actor_clinic_id,
      v_actor_staff_id,
      'visit.encounter_status_reconciled',
      'visit',
      p_visit_id,
      pg_catalog.jsonb_build_object(
        'from_status', v_old_status,
        'to_status', v_new_status,
        'actor_role', v_actor_role,
        'reason', 'completed_laboratory_work_returned_to_ordering_doctor_for_review'
      )
    );
  END IF;

  RETURN public.get_encounter_journey(p_visit_id);
END;
$function$;

COMMENT ON FUNCTION public.advance_encounter_status(uuid) IS
'Authenticated, same-clinic encounter reconciliation. Completion of laboratory work returns the patient to waiting_consultation for doctor review; it never directly triggers discharge or billing.';
