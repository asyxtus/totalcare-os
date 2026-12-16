-- 185_harden_encounter_status_transition.sql
-- Bind the privileged encounter reconciliation RPC to the authenticated,
-- active clinic staff member. Preserve its existing derived-state behavior.

CREATE OR REPLACE FUNCTION public.advance_encounter_status(p_visit_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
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

  -- Resolve the target clinic first. A single auth user may legitimately
  -- have staff memberships in more than one clinic; never choose an arbitrary
  -- membership when authorizing a visit-scoped operation.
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

  -- Terminal encounters are idempotent. A later activation of a deferred
  -- laboratory item can still reopen a discharged encounter below.
  IF v_old_status = 'cancelled' THEN
    RETURN public.get_encounter_journey(p_visit_id);
  END IF;

  -- Only authorized/paid, non-cancelled laboratory items represent active work.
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

  -- A deferred investigation may be activated after the original encounter
  -- was discharged. Re-open only when there is now authorized laboratory work.
  IF v_old_status = 'discharged' AND v_lab_count > v_lab_completed THEN
    v_new_status := 'waiting_lab';

  ELSIF v_old_status = 'waiting_lab' THEN
    IF v_lab_count > v_lab_completed THEN
      v_new_status := 'waiting_lab';
    ELSIF v_lab_count = 0 OR v_lab_completed = v_lab_count THEN
      IF v_prescription_count > 0 AND v_remaining_quantity > 0 THEN
        v_new_status := 'waiting_pharmacy';
      ELSIF v_outstanding > 0 THEN
        v_new_status := 'billing';
      ELSE
        v_new_status := 'discharged';
      END IF;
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
        'reason', 'derived_from_laboratory_pharmacy_and_billing_state'
      )
    );
  END IF;

  RETURN public.get_encounter_journey(p_visit_id);
END;
$function$;

REVOKE ALL PRIVILEGES ON FUNCTION public.advance_encounter_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_encounter_status(uuid) TO authenticated;

COMMENT ON FUNCTION public.advance_encounter_status(uuid) IS
'Authenticated active clinic staff only. Reconciles a same-clinic encounter from persisted laboratory, pharmacy and billing state and audits every status transition.';

NOTIFY pgrst, 'reload schema';
