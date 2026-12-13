DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END
$roles$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE TYPE public.staff_role AS ENUM (
  'admin', 'doctor', 'nurse', 'pharmacist',
  'lab_technician', 'receptionist', 'billing_clerk', 'auditor'
);
CREATE TYPE public.visit_status AS ENUM ('triage', 'waiting_consultation', 'discharged');

CREATE TABLE public.clinics (
  id uuid PRIMARY KEY,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.staff (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  auth_user_id uuid NOT NULL,
  role public.staff_role NOT NULL,
  active_role public.staff_role,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.offline_mutation_idempotency (
  clinic_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  operation_type text NOT NULL,
  staff_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('duplicate_warning', 'completed')),
  patient_id uuid,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clinic_id, operation_id)
);
CREATE TABLE public.visits (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  status public.visit_status NOT NULL DEFAULT 'triage',
  triage_priority text NOT NULL DEFAULT 'routine',
  priority_note text,
  priority_flagged_by uuid,
  priority_flagged_at timestamptz
);
CREATE TABLE public.vitals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  recorded_by uuid,
  systolic_bp integer,
  diastolic_bp integer,
  pulse integer,
  temperature numeric,
  spo2 integer,
  respiratory_rate integer,
  weight_kg numeric,
  height_cm numeric,
  flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.evaluate_vitals_flags()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.flags := '[]'::jsonb;
  IF NEW.spo2 IS NOT NULL AND NEW.spo2 < 90 THEN
    NEW.flags := '[{"severity":"critical"}]'::jsonb;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_vitals_flags
BEFORE INSERT OR UPDATE ON public.vitals
FOR EACH ROW EXECUTE FUNCTION public.evaluate_vitals_flags();

CREATE TABLE public.triage_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  recorded_by uuid,
  chief_complaint text,
  medical_history text,
  social_history text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE FUNCTION public.complete_triage(p_visit_id uuid, p_staff_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_visit public.visits%ROWTYPE;
BEGIN
  SELECT * INTO v_visit
  FROM public.visits
  WHERE id = p_visit_id
  FOR UPDATE;

  IF NOT FOUND OR v_visit.status <> 'triage' THEN
    RAISE EXCEPTION 'Visit is not in triage status';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vitals WHERE visit_id = p_visit_id) THEN
    RAISE EXCEPTION 'Cannot complete triage: no vitals';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.triage_assessments WHERE visit_id = p_visit_id) THEN
    RAISE EXCEPTION 'Cannot complete triage: no assessment';
  END IF;

  UPDATE public.visits
  SET status = 'waiting_consultation'
  WHERE id = p_visit_id;

  INSERT INTO public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  VALUES (v_visit.clinic_id, p_staff_id, 'visit.triage_completed', 'visit', p_visit_id, '{}'::jsonb);
END;
$$;

CREATE TABLE public.consultations (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  doctor_id uuid
);
CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.batches (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL,
  product_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active'
);
CREATE TABLE public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  movement_type text NOT NULL,
  quantity integer NOT NULL
);
CREATE FUNCTION public.batch_quantity_on_hand(p_batch_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(SUM(
    CASE
      WHEN movement_type IN ('receipt','release_from_quarantine','adjustment_increase') THEN quantity
      WHEN movement_type IN ('dispense','sale','adjustment','quarantine','return_to_supplier') THEN -quantity
      ELSE 0
    END
  ), 0)::integer
  FROM public.stock_movements
  WHERE batch_id = p_batch_id
$$;
CREATE TABLE public.prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  consultation_id uuid,
  doctor_id uuid,
  status text NOT NULL DEFAULT 'pending'
);
CREATE TABLE public.prescription_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL,
  product_id uuid,
  drug_name_freetext text,
  dose text,
  frequency text,
  duration_days integer,
  quantity_prescribed integer NOT NULL,
  quantity_dispensed integer NOT NULL DEFAULT 0
);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
