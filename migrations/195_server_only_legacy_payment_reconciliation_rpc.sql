-- 195: Keep the privileged reconciliation RPC server-only.
-- The public API must not expose a SECURITY DEFINER reconciliation endpoint
-- to ordinary authenticated clients. Only the server service-role client can
-- execute it; the function independently verifies the actor's active admin role.
REVOKE ALL ON FUNCTION public.resolve_legacy_payment_reconciliation(uuid,text,text,text,public.payment_method,timestamptz,uuid) FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.resolve_legacy_payment_reconciliation(uuid,text,text,text,public.payment_method,timestamptz,uuid);

CREATE OR REPLACE FUNCTION public.resolve_legacy_payment_reconciliation(
  p_service_charge_id uuid,
  p_decision text,
  p_reason text,
  p_evidence_reference text DEFAULT NULL,
  p_payment_method public.payment_method DEFAULT NULL,
  p_historical_received_at timestamptz DEFAULT NULL,
  p_operation_id uuid DEFAULT gen_random_uuid(),
  p_actor_staff_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_staff_id uuid;
  v_clinic_id uuid;
  v_charge public.service_charges%ROWTYPE;
  v_snapshot public.payment_reconciliation_snapshots%ROWTYPE;
  v_event_id uuid;
  v_payment_id uuid;
  v_patient_portion numeric(12,2);
  v_insurer_portion numeric(12,2);
  v_patient_paid numeric(12,2);
  v_insurer_paid numeric(12,2);
  v_due numeric(12,2);
  v_invoice record;
BEGIN
  IF p_actor_staff_id IS NULL THEN
    RAISE EXCEPTION 'Verified staff actor is required';
  END IF;

  SELECT s.id, s.clinic_id
    INTO v_staff_id, v_clinic_id
  FROM public.staff s
  WHERE s.id = p_actor_staff_id
    AND s.is_active = true
    AND coalesce(s.active_role, s.role) = 'admin'::public.staff_role
  LIMIT 1;

  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'Only an active clinic administrator may resolve legacy payment holds';
  END IF;
  IF p_decision NOT IN ('confirmed_paid','confirmed_unpaid','unresolved') THEN
    RAISE EXCEPTION 'Invalid reconciliation decision';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'A reason of at least five characters is required';
  END IF;
  IF p_decision <> 'unresolved'
     AND (p_evidence_reference IS NULL OR length(trim(p_evidence_reference)) < 3) THEN
    RAISE EXCEPTION 'An evidence reference is required to confirm a payment outcome';
  END IF;
  IF p_decision = 'confirmed_paid' AND p_payment_method IS NULL THEN
    RAISE EXCEPTION 'Payment method is required when confirming a historical payment';
  END IF;
  IF p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Idempotency operation ID is required';
  END IF;
  IF p_historical_received_at IS NOT NULL AND p_historical_received_at > now() THEN
    RAISE EXCEPTION 'Historical receipt date cannot be in the future';
  END IF;

  SELECT * INTO v_charge
  FROM public.service_charges
  WHERE id = p_service_charge_id AND clinic_id = v_clinic_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Charge not found in your clinic'; END IF;
  IF NOT v_charge.payment_reconciliation_required THEN
    RAISE EXCEPTION 'This charge is not on a legacy reconciliation hold';
  END IF;

  SELECT * INTO v_snapshot
  FROM public.payment_reconciliation_snapshots
  WHERE service_charge_id = p_service_charge_id AND clinic_id = v_clinic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original reconciliation snapshot is missing; manual finance review required';
  END IF;

  SELECT e.id INTO v_event_id
  FROM public.legacy_payment_reconciliation_events e
  WHERE e.clinic_id = v_clinic_id AND e.operation_id = p_operation_id;
  IF v_event_id IS NOT NULL THEN RETURN v_event_id; END IF;

  SELECT
    coalesce(sum(pa.amount_xaf) FILTER (WHERE pa.payer_type='patient' AND p.status='completed'),0),
    coalesce(sum(pa.amount_xaf) FILTER (WHERE pa.payer_type='insurer' AND p.status='completed'),0)
  INTO v_patient_paid, v_insurer_paid
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id=pa.payment_id
  WHERE pa.service_charge_id=p_service_charge_id;

  IF round(v_patient_paid + v_insurer_paid,2) <> round(v_snapshot.traceable_completed_allocations_xaf,2) THEN
    RAISE EXCEPTION 'Payment allocations changed since the hold was created; manual review required';
  END IF;

  IF p_decision = 'unresolved' THEN
    INSERT INTO public.legacy_payment_reconciliation_events(
      clinic_id, service_charge_id, decision, reason, evidence_reference,
      historical_received_at, payment_method, operation_id, actor_staff_id
    ) VALUES (
      v_clinic_id, p_service_charge_id, p_decision, trim(p_reason),
      nullif(trim(p_evidence_reference),''), p_historical_received_at,
      p_payment_method, p_operation_id, v_staff_id
    ) RETURNING id INTO v_event_id;

    INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
    VALUES(v_clinic_id,v_staff_id,'billing.legacy_payment_reviewed_unresolved',
      'service_charge',p_service_charge_id,
      jsonb_build_object('reconciliation_event_id',v_event_id,'reason',trim(p_reason)));
    RETURN v_event_id;
  END IF;

  v_patient_portion := coalesce(v_charge.patient_portion_xaf,
    greatest(v_charge.amount_xaf-coalesce(v_charge.insurer_portion_xaf,0),0));
  v_insurer_portion := coalesce(v_charge.insurer_portion_xaf,0);

  IF p_decision = 'confirmed_paid' THEN
    v_due := greatest(v_patient_portion-v_patient_paid,0);
    IF v_snapshot.discrepancy_xaf <= 0 OR v_snapshot.discrepancy_xaf > v_due THEN
      RAISE EXCEPTION 'Historical discrepancy does not fit the remaining patient liability; manual finance review required';
    END IF;

    INSERT INTO public.payments(
      clinic_id, invoice_id, patient_id, insurer_id, payer_type,
      total_amount_xaf, received_by, cashier_shift_id, status, unapplied_amount_xaf
    ) VALUES (
      v_clinic_id, NULL, v_charge.patient_id, NULL, 'patient',
      v_snapshot.discrepancy_xaf, v_staff_id, NULL, 'completed', 0
    ) RETURNING id INTO v_payment_id;

    INSERT INTO public.payment_splits(payment_id,method,amount_xaf,provider_transaction_ref)
    VALUES(v_payment_id,p_payment_method,v_snapshot.discrepancy_xaf,NULL);

    INSERT INTO public.payment_allocations(payment_id,service_charge_id,amount_xaf,payer_type)
    VALUES(v_payment_id,p_service_charge_id,v_snapshot.discrepancy_xaf,'patient');
    v_patient_paid := v_patient_paid + v_snapshot.discrepancy_xaf;
  END IF;

  UPDATE public.service_charges
  SET patient_paid_xaf = v_patient_paid,
      insurer_paid_xaf = v_insurer_paid,
      amount_paid_xaf = v_patient_paid + v_insurer_paid,
      status = CASE
        WHEN v_patient_paid >= v_patient_portion AND v_insurer_paid >= v_insurer_portion
          THEN 'paid'::public.service_charge_status
        WHEN v_patient_paid > 0 OR v_insurer_paid > 0
          THEN 'partial'::public.service_charge_status
        ELSE 'pending'::public.service_charge_status
      END,
      payment_reconciliation_required = false,
      payment_reconciliation_reason = NULL
  WHERE id=p_service_charge_id;

  FOR v_invoice IN
    SELECT DISTINCT ii.invoice_id FROM public.invoice_items ii
    WHERE ii.service_charge_id=p_service_charge_id
  LOOP
    UPDATE public.invoices i
    SET patient_paid_xaf = coalesce((
          SELECT sum(pa.amount_xaf) FROM public.payment_allocations pa
          JOIN public.payments p ON p.id=pa.payment_id
          JOIN public.invoice_items ii ON ii.service_charge_id=pa.service_charge_id
          WHERE ii.invoice_id=i.id AND pa.payer_type='patient' AND p.status='completed'
        ),0),
        insurer_paid_xaf = coalesce((
          SELECT sum(pa.amount_xaf) FROM public.payment_allocations pa
          JOIN public.payments p ON p.id=pa.payment_id
          JOIN public.invoice_items ii ON ii.service_charge_id=pa.service_charge_id
          WHERE ii.invoice_id=i.id AND pa.payer_type='insurer' AND p.status='completed'
        ),0)
    WHERE i.id=v_invoice.invoice_id;

    UPDATE public.invoices i
    SET amount_paid_xaf=i.patient_paid_xaf+i.insurer_paid_xaf,
        status=CASE
          WHEN i.patient_paid_xaf>=i.patient_total_xaf AND i.insurer_paid_xaf>=i.insurer_total_xaf
            THEN 'paid'::public.invoice_status
          WHEN i.patient_paid_xaf>0 OR i.insurer_paid_xaf>0 THEN 'partial'::public.invoice_status
          ELSE 'unpaid'::public.invoice_status END
    WHERE i.id=v_invoice.invoice_id;
  END LOOP;

  INSERT INTO public.legacy_payment_reconciliation_events(
    clinic_id, service_charge_id, decision, reason, evidence_reference,
    historical_received_at, payment_method, payment_id, operation_id, actor_staff_id
  ) VALUES (
    v_clinic_id, p_service_charge_id, p_decision, trim(p_reason),
    nullif(trim(p_evidence_reference),''), p_historical_received_at,
    p_payment_method, v_payment_id, p_operation_id, v_staff_id
  ) RETURNING id INTO v_event_id;

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(v_clinic_id,v_staff_id,
    CASE WHEN p_decision='confirmed_paid'
      THEN 'billing.legacy_payment_confirmed_paid'
      ELSE 'billing.legacy_payment_confirmed_unpaid' END,
    'service_charge',p_service_charge_id,
    jsonb_build_object(
      'reconciliation_event_id',v_event_id,'payment_id',v_payment_id,
      'snapshot_discrepancy_xaf',v_snapshot.discrepancy_xaf,
      'evidence_reference',nullif(trim(p_evidence_reference),''),
      'historical_received_at',p_historical_received_at,'reason',trim(p_reason)
    ));
  RETURN v_event_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_legacy_payment_reconciliation(uuid,text,text,text,public.payment_method,timestamptz,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_legacy_payment_reconciliation(uuid,text,text,text,public.payment_method,timestamptz,uuid,uuid) TO service_role;
