-- 184_offline_sync_rpc_hardening.sql
-- Restore offline triage and prescription synchronization using current
-- staff active-role semantics, tenant checks, payload-bound idempotency and
-- serialized first submissions. Prescription creation never dispenses stock.

ALTER TABLE public.offline_mutation_idempotency
  ADD COLUMN IF NOT EXISTS request_hash text;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'offline_mutation_idempotency_request_hash_sha256_check'
      AND conrelid = 'public.offline_mutation_idempotency'::regclass
  ) THEN
    ALTER TABLE public.offline_mutation_idempotency
      ADD CONSTRAINT offline_mutation_idempotency_request_hash_sha256_check
      CHECK (request_hash IS NULL OR request_hash ~ '^[0-9a-f]{64}$');
  END IF;
END
$migration$;

CREATE OR REPLACE FUNCTION public.save_triage_idempotent(
  p_operation_id uuid,
  p_clinic_id uuid,
  p_staff_id uuid,
  p_visit_id uuid,
  p_systolic_bp numeric DEFAULT NULL,
  p_diastolic_bp numeric DEFAULT NULL,
  p_pulse numeric DEFAULT NULL,
  p_temperature numeric DEFAULT NULL,
  p_spo2 numeric DEFAULT NULL,
  p_respiratory_rate numeric DEFAULT NULL,
  p_weight_kg numeric DEFAULT NULL,
  p_height_cm numeric DEFAULT NULL,
  p_chief_complaint text DEFAULT NULL,
  p_medical_history text DEFAULT NULL,
  p_social_history text DEFAULT NULL,
  p_triage_priority text DEFAULT 'routine',
  p_priority_note text DEFAULT NULL
)
RETURNS TABLE (
  saved boolean,
  completed boolean,
  requires_review boolean,
  flags jsonb,
  idempotent_replay boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_staff record;
  v_saved public.offline_mutation_idempotency%ROWTYPE;
  v_payload jsonb;
  v_request_hash text;
  v_flags jsonb := '[]'::jsonb;
  v_has_critical boolean := false;
  v_completed boolean := false;
BEGIN
  IF p_operation_id IS NULL OR p_clinic_id IS NULL OR p_staff_id IS NULL OR p_visit_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID, clinic, staff and visit are required';
  END IF;

  SELECT s.id,
         s.clinic_id,
         COALESCE(s.active_role, s.role) AS effective_role
    INTO v_staff
  FROM public.staff AS s
  JOIN public.clinics AS c ON c.id = s.clinic_id
  WHERE s.id = p_staff_id
    AND s.clinic_id = p_clinic_id
    AND s.auth_user_id = auth.uid()
    AND s.is_active = true
    AND c.is_active = true
  FOR SHARE OF s, c;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Action restricted: your staff account or clinic is inactive, or this record belongs to another clinic or staff session';
  END IF;

  IF v_staff.effective_role NOT IN ('nurse'::public.staff_role, 'admin'::public.staff_role) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Action restricted: your active role must be Nurse or Administrator to submit triage';
  END IF;

  IF p_triage_priority IS NULL OR p_triage_priority NOT IN ('routine', 'urgent', 'critical') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid triage priority';
  END IF;

  -- Validate integer-valued observations before the assignment to integer columns.
  IF p_systolic_bp IS NOT NULL AND (p_systolic_bp < 30 OR p_systolic_bp > 350 OR p_systolic_bp <> pg_catalog.trunc(p_systolic_bp)) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid systolic blood pressure'; END IF;
  IF p_diastolic_bp IS NOT NULL AND (p_diastolic_bp < 20 OR p_diastolic_bp > 250 OR p_diastolic_bp <> pg_catalog.trunc(p_diastolic_bp)) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid diastolic blood pressure'; END IF;
  IF p_pulse IS NOT NULL AND (p_pulse < 10 OR p_pulse > 300 OR p_pulse <> pg_catalog.trunc(p_pulse)) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid pulse'; END IF;
  IF p_temperature IS NOT NULL AND (p_temperature < 20 OR p_temperature > 50) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid temperature'; END IF;
  IF p_spo2 IS NOT NULL AND (p_spo2 < 1 OR p_spo2 > 100 OR p_spo2 <> pg_catalog.trunc(p_spo2)) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid oxygen saturation'; END IF;
  IF p_respiratory_rate IS NOT NULL AND (p_respiratory_rate < 1 OR p_respiratory_rate > 150 OR p_respiratory_rate <> pg_catalog.trunc(p_respiratory_rate)) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid respiratory rate'; END IF;
  IF p_weight_kg IS NOT NULL AND (p_weight_kg <= 0 OR p_weight_kg > 1000) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid weight'; END IF;
  IF p_height_cm IS NOT NULL AND (p_height_cm <= 0 OR p_height_cm > 300) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid height'; END IF;

  v_payload := pg_catalog.jsonb_build_object(
    'clinic_id', p_clinic_id,
    'staff_id', p_staff_id,
    'visit_id', p_visit_id,
    'systolic_bp', p_systolic_bp,
    'diastolic_bp', p_diastolic_bp,
    'pulse', p_pulse,
    'temperature', p_temperature,
    'spo2', p_spo2,
    'respiratory_rate', p_respiratory_rate,
    'weight_kg', p_weight_kg,
    'height_cm', p_height_cm,
    'chief_complaint', NULLIF(pg_catalog.btrim(p_chief_complaint), ''),
    'medical_history', NULLIF(pg_catalog.btrim(p_medical_history), ''),
    'social_history', NULLIF(pg_catalog.btrim(p_social_history), ''),
    'triage_priority', p_triage_priority,
    'priority_note', NULLIF(pg_catalog.btrim(p_priority_note), '')
  );
  v_request_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload::text, 'UTF8')),
    'hex'
  );

  -- A row lock alone cannot serialize two first submissions because neither
  -- transaction can see the other's not-yet-committed idempotency row.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text || ':' || p_operation_id::text, 0)
  );

  SELECT *
    INTO v_saved
  FROM public.offline_mutation_idempotency
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_saved.operation_type <> 'triage_capture' THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Operation ID is already used for another operation';
    END IF;
    IF v_saved.staff_id <> p_staff_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Operation ID belongs to another staff member';
    END IF;
    IF v_saved.request_hash IS NULL OR v_saved.request_hash <> v_request_hash THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID payload does not match the original triage request; manual review is required';
    END IF;

    RETURN QUERY
    SELECT true,
           COALESCE((v_saved.response->>'completed')::boolean, false),
           COALESCE((v_saved.response->>'requires_review')::boolean, false),
           COALESCE(v_saved.response->'flags', '[]'::jsonb),
           true;
    RETURN;
  END IF;

  INSERT INTO public.offline_mutation_idempotency (
    clinic_id, operation_id, operation_type, staff_id, status, response, request_hash
  ) VALUES (
    p_clinic_id, p_operation_id, 'triage_capture', p_staff_id, 'completed', '{}'::jsonb, v_request_hash
  );

  PERFORM 1
  FROM public.visits AS v
  WHERE v.id = p_visit_id
    AND v.clinic_id = p_clinic_id
    AND v.status = 'triage'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Visit is invalid, already triaged, or belongs to another clinic';
  END IF;

  INSERT INTO public.vitals (
    clinic_id, visit_id, recorded_by, systolic_bp, diastolic_bp, pulse,
    temperature, spo2, respiratory_rate, weight_kg, height_cm
  ) VALUES (
    p_clinic_id, p_visit_id, p_staff_id, p_systolic_bp, p_diastolic_bp,
    p_pulse, p_temperature, p_spo2, p_respiratory_rate, p_weight_kg, p_height_cm
  )
  RETURNING flags INTO v_flags;

  v_flags := COALESCE(v_flags, '[]'::jsonb);
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(v_flags) AS f(value)
    WHERE f.value->>'severity' = 'critical'
  ) INTO v_has_critical;

  UPDATE public.visits
  SET triage_priority = p_triage_priority,
      priority_note = NULLIF(pg_catalog.btrim(p_priority_note), ''),
      priority_flagged_by = p_staff_id,
      priority_flagged_at = pg_catalog.now()
  WHERE id = p_visit_id
    AND clinic_id = p_clinic_id
    AND status = 'triage';

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Visit changed while triage was being saved; review the encounter';
  END IF;

  INSERT INTO public.triage_assessments (
    clinic_id, visit_id, recorded_by, chief_complaint, medical_history, social_history
  ) VALUES (
    p_clinic_id, p_visit_id, p_staff_id,
    NULLIF(pg_catalog.btrim(p_chief_complaint), ''),
    NULLIF(pg_catalog.btrim(p_medical_history), ''),
    NULLIF(pg_catalog.btrim(p_social_history), '')
  );

  -- Critical observations stay in triage for clinician review.
  IF NOT v_has_critical THEN
    PERFORM public.complete_triage(p_visit_id, p_staff_id);
    v_completed := true;
  END IF;

  UPDATE public.offline_mutation_idempotency
  SET response = pg_catalog.jsonb_build_object(
        'completed', v_completed,
        'requires_review', v_has_critical,
        'flags', v_flags
      ),
      updated_at = pg_catalog.now()
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id;

  RETURN QUERY SELECT true, v_completed, v_has_critical, v_flags, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_triage_idempotent(
  uuid, uuid, uuid, uuid, numeric, numeric, numeric, numeric, numeric,
  numeric, numeric, numeric, text, text, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_triage_idempotent(
  uuid, uuid, uuid, uuid, numeric, numeric, numeric, numeric, numeric,
  numeric, numeric, numeric, text, text, text, text, text
) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_prescription_idempotent(
  p_operation_id uuid,
  p_clinic_id uuid,
  p_staff_id uuid,
  p_visit_id uuid,
  p_consultation_id uuid,
  p_items jsonb
)
RETURNS TABLE (
  saved boolean,
  prescription_id uuid,
  idempotent_replay boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_staff record;
  v_saved public.offline_mutation_idempotency%ROWTYPE;
  v_visit record;
  v_consultation record;
  v_item jsonb;
  v_product record;
  v_payload jsonb;
  v_request_hash text;
  v_prescription_id uuid;
  v_product_id uuid;
  v_freetext text;
  v_quantity integer;
  v_duration integer;
  v_product_text text;
  v_quantity_text text;
  v_duration_text text;
  v_quantity_bigint bigint;
  v_duration_bigint bigint;
  v_dose text;
  v_frequency text;
  v_total_quantity bigint;
  v_checked_products uuid[] := ARRAY[]::uuid[];
BEGIN
  IF p_operation_id IS NULL OR p_clinic_id IS NULL OR p_staff_id IS NULL
     OR p_visit_id IS NULL OR p_consultation_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID, clinic, staff, visit and consultation are required';
  END IF;

  SELECT s.id,
         s.clinic_id,
         COALESCE(s.active_role, s.role) AS effective_role
    INTO v_staff
  FROM public.staff AS s
  JOIN public.clinics AS c ON c.id = s.clinic_id
  WHERE s.id = p_staff_id
    AND s.clinic_id = p_clinic_id
    AND s.auth_user_id = auth.uid()
    AND s.is_active = true
    AND c.is_active = true
  FOR SHARE OF s, c;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Action restricted: your staff account or clinic is inactive, or this record belongs to another clinic or staff session';
  END IF;

  IF v_staff.effective_role NOT IN ('doctor'::public.staff_role, 'admin'::public.staff_role) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Action restricted: your active role must be Doctor or Administrator to create a prescription';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
     OR pg_catalog.jsonb_array_length(p_items) = 0
     OR pg_catalog.jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid prescription items data: provide between 1 and 100 medication items';
  END IF;

  -- Validate the entire payload before any stock lookup or write.
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid prescription item';
    END IF;

    v_product_text := NULLIF(pg_catalog.btrim(v_item->>'productId'), '');
    IF v_product_text IS NOT NULL AND v_product_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
  END LOOP;

  v_payload := pg_catalog.jsonb_build_object(
    'clinic_id', p_clinic_id,
    'staff_id', p_staff_id,
    'visit_id', p_visit_id,
    'consultation_id', p_consultation_id,
    'items', p_items
  );
  v_request_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload::text, 'UTF8')),
    'hex'
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text || ':' || p_operation_id::text, 0)
  );

  SELECT *
    INTO v_saved
  FROM public.offline_mutation_idempotency
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_saved.operation_type <> 'prescription-order' THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Operation ID is already used for another operation';
    END IF;
    IF v_saved.staff_id <> p_staff_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Operation ID belongs to another staff member';
    END IF;
    IF v_saved.request_hash IS NULL OR v_saved.request_hash <> v_request_hash THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID payload does not match the original prescription request; manual review is required';
    END IF;

    RETURN QUERY
    SELECT true, NULLIF(v_saved.response->>'prescription_id', '')::uuid, true;
    RETURN;
  END IF;

  INSERT INTO public.offline_mutation_idempotency (
    clinic_id, operation_id, operation_type, staff_id, status, response, request_hash
  ) VALUES (
    p_clinic_id, p_operation_id, 'prescription-order', p_staff_id, 'completed', '{}'::jsonb, v_request_hash
  );

  SELECT v.*
    INTO v_visit
  FROM public.visits AS v
  WHERE v.id = p_visit_id
    AND v.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Visit is invalid or belongs to another clinic';
  END IF;

  SELECT c.*
    INTO v_consultation
  FROM public.consultations AS c
  WHERE c.id = p_consultation_id
    AND c.visit_id = p_visit_id
    AND c.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Consultation is invalid or belongs to another clinic';
  END IF;

  IF v_staff.effective_role <> 'admin'::public.staff_role
     AND v_consultation.doctor_id IS DISTINCT FROM p_staff_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Action restricted: only the assigned doctor or an Administrator may prescribe for this consultation';
  END IF;

  -- Validate available stock once per catalogue product, summing repeated
  -- lines for the same product. No stock is reserved or decremented here.
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;

    IF v_product_id IS NOT NULL AND NOT (v_product_id = ANY(v_checked_products)) THEN
      SELECT p.id,
             p.is_active,
             COALESCE((
               SELECT SUM(public.batch_quantity_on_hand(b.id))
               FROM public.batches AS b
               WHERE b.product_id = p.id
                 AND b.clinic_id = p_clinic_id
                 AND b.status = 'active'
             ), 0)::integer AS on_hand
        INTO v_product
      FROM public.products AS p
      WHERE p.id = v_product_id
        AND p.clinic_id = p_clinic_id
      FOR UPDATE;

      IF NOT FOUND OR NOT v_product.is_active THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Medication product is invalid or inactive';
      END IF;

      SELECT COALESCE(SUM(pg_catalog.btrim(x.item->>'quantity')::bigint), 0)
        INTO v_total_quantity
      FROM pg_catalog.jsonb_array_elements(p_items) AS x(item)
      WHERE NULLIF(x.item->>'productId', '')::uuid = v_product_id;

      IF v_product.on_hand < v_total_quantity THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Insufficient current stock for prescribed medication';
      END IF;

      v_checked_products := pg_catalog.array_append(v_checked_products, v_product_id);
    END IF;
  END LOOP;

  INSERT INTO public.prescriptions (
    clinic_id, visit_id, consultation_id, doctor_id
  ) VALUES (
    p_clinic_id, p_visit_id, p_consultation_id, p_staff_id
  ) RETURNING id INTO v_prescription_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;
    v_freetext := NULLIF(pg_catalog.btrim(v_item->>'freetextName'), '');
    v_quantity := pg_catalog.btrim(v_item->>'quantity')::integer;
    v_duration := NULLIF(pg_catalog.btrim(v_item->>'durationDays'), '')::integer;
    v_dose := NULLIF(pg_catalog.btrim(v_item->>'dose'), '');
    v_frequency := NULLIF(pg_catalog.btrim(v_item->>'frequency'), '');

    INSERT INTO public.prescription_items (
      prescription_id, product_id, drug_name_freetext, dose, frequency,
      duration_days, quantity_prescribed
    ) VALUES (
      v_prescription_id, v_product_id, v_freetext, v_dose, v_frequency,
      v_duration, v_quantity
    );
  END LOOP;

  UPDATE public.offline_mutation_idempotency
  SET response = pg_catalog.jsonb_build_object('prescription_id', v_prescription_id),
      updated_at = pg_catalog.now()
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id;

  RETURN QUERY SELECT true, v_prescription_id, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) TO authenticated;
 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Medication product identifier is invalid';
    END IF;
    v_product_id := v_product_text::uuid;
    v_freetext := NULLIF(pg_catalog.btrim(v_item->>'freetextName'), '');

    IF (v_product_id IS NULL) = (v_freetext IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'Each medication must be either a catalog product or free-text medication';
    END IF;

    IF v_freetext IS NOT NULL AND pg_catalog.length(v_freetext) > 500 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Free-text medication name is too long';
    END IF;

    v_quantity_text := pg_catalog.btrim(COALESCE(v_item->>'quantity', ''));
    IF v_quantity_text !~ '^[0-9]{1,10}
  END LOOP;

  v_payload := pg_catalog.jsonb_build_object(
    'clinic_id', p_clinic_id,
    'staff_id', p_staff_id,
    'visit_id', p_visit_id,
    'consultation_id', p_consultation_id,
    'items', p_items
  );
  v_request_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload::text, 'UTF8')),
    'hex'
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text || ':' || p_operation_id::text, 0)
  );

  SELECT *
    INTO v_saved
  FROM public.offline_mutation_idempotency
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_saved.operation_type <> 'prescription-order' THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Operation ID is already used for another operation';
    END IF;
    IF v_saved.staff_id <> p_staff_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Operation ID belongs to another staff member';
    END IF;
    IF v_saved.request_hash IS NULL OR v_saved.request_hash <> v_request_hash THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID payload does not match the original prescription request; manual review is required';
    END IF;

    RETURN QUERY
    SELECT true, NULLIF(v_saved.response->>'prescription_id', '')::uuid, true;
    RETURN;
  END IF;

  INSERT INTO public.offline_mutation_idempotency (
    clinic_id, operation_id, operation_type, staff_id, status, response, request_hash
  ) VALUES (
    p_clinic_id, p_operation_id, 'prescription-order', p_staff_id, 'completed', '{}'::jsonb, v_request_hash
  );

  SELECT v.*
    INTO v_visit
  FROM public.visits AS v
  WHERE v.id = p_visit_id
    AND v.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Visit is invalid or belongs to another clinic';
  END IF;

  SELECT c.*
    INTO v_consultation
  FROM public.consultations AS c
  WHERE c.id = p_consultation_id
    AND c.visit_id = p_visit_id
    AND c.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Consultation is invalid or belongs to another clinic';
  END IF;

  IF v_staff.effective_role <> 'admin'::public.staff_role
     AND v_consultation.doctor_id IS DISTINCT FROM p_staff_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Action restricted: only the assigned doctor or an Administrator may prescribe for this consultation';
  END IF;

  -- Validate available stock once per catalogue product, summing repeated
  -- lines for the same product. No stock is reserved or decremented here.
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;

    IF v_product_id IS NOT NULL AND NOT (v_product_id = ANY(v_checked_products)) THEN
      SELECT p.id,
             p.is_active,
             COALESCE((
               SELECT SUM(public.batch_quantity_on_hand(b.id))
               FROM public.batches AS b
               WHERE b.product_id = p.id
                 AND b.clinic_id = p_clinic_id
                 AND b.status = 'active'
             ), 0)::integer AS on_hand
        INTO v_product
      FROM public.products AS p
      WHERE p.id = v_product_id
        AND p.clinic_id = p_clinic_id
      FOR UPDATE;

      IF NOT FOUND OR NOT v_product.is_active THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Medication product is invalid or inactive';
      END IF;

      SELECT COALESCE(SUM(pg_catalog.btrim(x.item->>'quantity')::bigint), 0)
        INTO v_total_quantity
      FROM pg_catalog.jsonb_array_elements(p_items) AS x(item)
      WHERE NULLIF(x.item->>'productId', '')::uuid = v_product_id;

      IF v_product.on_hand < v_total_quantity THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Insufficient current stock for prescribed medication';
      END IF;

      v_checked_products := pg_catalog.array_append(v_checked_products, v_product_id);
    END IF;
  END LOOP;

  INSERT INTO public.prescriptions (
    clinic_id, visit_id, consultation_id, doctor_id
  ) VALUES (
    p_clinic_id, p_visit_id, p_consultation_id, p_staff_id
  ) RETURNING id INTO v_prescription_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;
    v_freetext := NULLIF(pg_catalog.btrim(v_item->>'freetextName'), '');
    v_quantity := pg_catalog.btrim(v_item->>'quantity')::integer;
    v_duration := NULLIF(pg_catalog.btrim(v_item->>'durationDays'), '')::integer;
    v_dose := NULLIF(pg_catalog.btrim(v_item->>'dose'), '');
    v_frequency := NULLIF(pg_catalog.btrim(v_item->>'frequency'), '');

    INSERT INTO public.prescription_items (
      prescription_id, product_id, drug_name_freetext, dose, frequency,
      duration_days, quantity_prescribed
    ) VALUES (
      v_prescription_id, v_product_id, v_freetext, v_dose, v_frequency,
      v_duration, v_quantity
    );
  END LOOP;

  UPDATE public.offline_mutation_idempotency
  SET response = pg_catalog.jsonb_build_object('prescription_id', v_prescription_id),
      updated_at = pg_catalog.now()
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id;

  RETURN QUERY SELECT true, v_prescription_id, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) TO authenticated;
 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Medication quantity must be a positive integer';
    END IF;
    v_quantity_bigint := v_quantity_text::bigint;
    IF v_quantity_bigint <= 0 OR v_quantity_bigint > 2147483647 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Medication quantity must be a positive integer';
    END IF;

    v_duration_text := NULLIF(pg_catalog.btrim(v_item->>'durationDays'), '');
    IF v_duration_text IS NOT NULL THEN
      IF v_duration_text !~ '^[0-9]{1,10}
  END LOOP;

  v_payload := pg_catalog.jsonb_build_object(
    'clinic_id', p_clinic_id,
    'staff_id', p_staff_id,
    'visit_id', p_visit_id,
    'consultation_id', p_consultation_id,
    'items', p_items
  );
  v_request_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload::text, 'UTF8')),
    'hex'
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text || ':' || p_operation_id::text, 0)
  );

  SELECT *
    INTO v_saved
  FROM public.offline_mutation_idempotency
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_saved.operation_type <> 'prescription-order' THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Operation ID is already used for another operation';
    END IF;
    IF v_saved.staff_id <> p_staff_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Operation ID belongs to another staff member';
    END IF;
    IF v_saved.request_hash IS NULL OR v_saved.request_hash <> v_request_hash THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID payload does not match the original prescription request; manual review is required';
    END IF;

    RETURN QUERY
    SELECT true, NULLIF(v_saved.response->>'prescription_id', '')::uuid, true;
    RETURN;
  END IF;

  INSERT INTO public.offline_mutation_idempotency (
    clinic_id, operation_id, operation_type, staff_id, status, response, request_hash
  ) VALUES (
    p_clinic_id, p_operation_id, 'prescription-order', p_staff_id, 'completed', '{}'::jsonb, v_request_hash
  );

  SELECT v.*
    INTO v_visit
  FROM public.visits AS v
  WHERE v.id = p_visit_id
    AND v.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Visit is invalid or belongs to another clinic';
  END IF;

  SELECT c.*
    INTO v_consultation
  FROM public.consultations AS c
  WHERE c.id = p_consultation_id
    AND c.visit_id = p_visit_id
    AND c.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Consultation is invalid or belongs to another clinic';
  END IF;

  IF v_staff.effective_role <> 'admin'::public.staff_role
     AND v_consultation.doctor_id IS DISTINCT FROM p_staff_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Action restricted: only the assigned doctor or an Administrator may prescribe for this consultation';
  END IF;

  -- Validate available stock once per catalogue product, summing repeated
  -- lines for the same product. No stock is reserved or decremented here.
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;

    IF v_product_id IS NOT NULL AND NOT (v_product_id = ANY(v_checked_products)) THEN
      SELECT p.id,
             p.is_active,
             COALESCE((
               SELECT SUM(public.batch_quantity_on_hand(b.id))
               FROM public.batches AS b
               WHERE b.product_id = p.id
                 AND b.clinic_id = p_clinic_id
                 AND b.status = 'active'
             ), 0)::integer AS on_hand
        INTO v_product
      FROM public.products AS p
      WHERE p.id = v_product_id
        AND p.clinic_id = p_clinic_id
      FOR UPDATE;

      IF NOT FOUND OR NOT v_product.is_active THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Medication product is invalid or inactive';
      END IF;

      SELECT COALESCE(SUM(pg_catalog.btrim(x.item->>'quantity')::bigint), 0)
        INTO v_total_quantity
      FROM pg_catalog.jsonb_array_elements(p_items) AS x(item)
      WHERE NULLIF(x.item->>'productId', '')::uuid = v_product_id;

      IF v_product.on_hand < v_total_quantity THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Insufficient current stock for prescribed medication';
      END IF;

      v_checked_products := pg_catalog.array_append(v_checked_products, v_product_id);
    END IF;
  END LOOP;

  INSERT INTO public.prescriptions (
    clinic_id, visit_id, consultation_id, doctor_id
  ) VALUES (
    p_clinic_id, p_visit_id, p_consultation_id, p_staff_id
  ) RETURNING id INTO v_prescription_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;
    v_freetext := NULLIF(pg_catalog.btrim(v_item->>'freetextName'), '');
    v_quantity := pg_catalog.btrim(v_item->>'quantity')::integer;
    v_duration := NULLIF(pg_catalog.btrim(v_item->>'durationDays'), '')::integer;
    v_dose := NULLIF(pg_catalog.btrim(v_item->>'dose'), '');
    v_frequency := NULLIF(pg_catalog.btrim(v_item->>'frequency'), '');

    INSERT INTO public.prescription_items (
      prescription_id, product_id, drug_name_freetext, dose, frequency,
      duration_days, quantity_prescribed
    ) VALUES (
      v_prescription_id, v_product_id, v_freetext, v_dose, v_frequency,
      v_duration, v_quantity
    );
  END LOOP;

  UPDATE public.offline_mutation_idempotency
  SET response = pg_catalog.jsonb_build_object('prescription_id', v_prescription_id),
      updated_at = pg_catalog.now()
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id;

  RETURN QUERY SELECT true, v_prescription_id, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) TO authenticated;
 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Medication duration must be a positive integer';
      END IF;
      v_duration_bigint := v_duration_text::bigint;
      IF v_duration_bigint <= 0 OR v_duration_bigint > 2147483647 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Medication duration must be a positive integer';
      END IF;
    END IF;
  END LOOP;

  v_payload := pg_catalog.jsonb_build_object(
    'clinic_id', p_clinic_id,
    'staff_id', p_staff_id,
    'visit_id', p_visit_id,
    'consultation_id', p_consultation_id,
    'items', p_items
  );
  v_request_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload::text, 'UTF8')),
    'hex'
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text || ':' || p_operation_id::text, 0)
  );

  SELECT *
    INTO v_saved
  FROM public.offline_mutation_idempotency
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_saved.operation_type <> 'prescription-order' THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Operation ID is already used for another operation';
    END IF;
    IF v_saved.staff_id <> p_staff_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Operation ID belongs to another staff member';
    END IF;
    IF v_saved.request_hash IS NULL OR v_saved.request_hash <> v_request_hash THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Operation ID payload does not match the original prescription request; manual review is required';
    END IF;

    RETURN QUERY
    SELECT true, NULLIF(v_saved.response->>'prescription_id', '')::uuid, true;
    RETURN;
  END IF;

  INSERT INTO public.offline_mutation_idempotency (
    clinic_id, operation_id, operation_type, staff_id, status, response, request_hash
  ) VALUES (
    p_clinic_id, p_operation_id, 'prescription-order', p_staff_id, 'completed', '{}'::jsonb, v_request_hash
  );

  SELECT v.*
    INTO v_visit
  FROM public.visits AS v
  WHERE v.id = p_visit_id
    AND v.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Visit is invalid or belongs to another clinic';
  END IF;

  SELECT c.*
    INTO v_consultation
  FROM public.consultations AS c
  WHERE c.id = p_consultation_id
    AND c.visit_id = p_visit_id
    AND c.clinic_id = p_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Consultation is invalid or belongs to another clinic';
  END IF;

  IF v_staff.effective_role <> 'admin'::public.staff_role
     AND v_consultation.doctor_id IS DISTINCT FROM p_staff_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Action restricted: only the assigned doctor or an Administrator may prescribe for this consultation';
  END IF;

  -- Validate available stock once per catalogue product, summing repeated
  -- lines for the same product. No stock is reserved or decremented here.
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;

    IF v_product_id IS NOT NULL AND NOT (v_product_id = ANY(v_checked_products)) THEN
      SELECT p.id,
             p.is_active,
             COALESCE((
               SELECT SUM(public.batch_quantity_on_hand(b.id))
               FROM public.batches AS b
               WHERE b.product_id = p.id
                 AND b.clinic_id = p_clinic_id
                 AND b.status = 'active'
             ), 0)::integer AS on_hand
        INTO v_product
      FROM public.products AS p
      WHERE p.id = v_product_id
        AND p.clinic_id = p_clinic_id
      FOR UPDATE;

      IF NOT FOUND OR NOT v_product.is_active THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Medication product is invalid or inactive';
      END IF;

      SELECT COALESCE(SUM(pg_catalog.btrim(x.item->>'quantity')::bigint), 0)
        INTO v_total_quantity
      FROM pg_catalog.jsonb_array_elements(p_items) AS x(item)
      WHERE NULLIF(x.item->>'productId', '')::uuid = v_product_id;

      IF v_product.on_hand < v_total_quantity THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Insufficient current stock for prescribed medication';
      END IF;

      v_checked_products := pg_catalog.array_append(v_checked_products, v_product_id);
    END IF;
  END LOOP;

  INSERT INTO public.prescriptions (
    clinic_id, visit_id, consultation_id, doctor_id
  ) VALUES (
    p_clinic_id, p_visit_id, p_consultation_id, p_staff_id
  ) RETURNING id INTO v_prescription_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'productId', '')::uuid;
    v_freetext := NULLIF(pg_catalog.btrim(v_item->>'freetextName'), '');
    v_quantity := pg_catalog.btrim(v_item->>'quantity')::integer;
    v_duration := NULLIF(pg_catalog.btrim(v_item->>'durationDays'), '')::integer;
    v_dose := NULLIF(pg_catalog.btrim(v_item->>'dose'), '');
    v_frequency := NULLIF(pg_catalog.btrim(v_item->>'frequency'), '');

    INSERT INTO public.prescription_items (
      prescription_id, product_id, drug_name_freetext, dose, frequency,
      duration_days, quantity_prescribed
    ) VALUES (
      v_prescription_id, v_product_id, v_freetext, v_dose, v_frequency,
      v_duration, v_quantity
    );
  END LOOP;

  UPDATE public.offline_mutation_idempotency
  SET response = pg_catalog.jsonb_build_object('prescription_id', v_prescription_id),
      updated_at = pg_catalog.now()
  WHERE clinic_id = p_clinic_id
    AND operation_id = p_operation_id;

  RETURN QUERY SELECT true, v_prescription_id, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_prescription_idempotent(
  uuid, uuid, uuid, uuid, uuid, jsonb
) TO authenticated;
