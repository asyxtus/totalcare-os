DO $role$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $role$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;

CREATE TYPE public.staff_role AS ENUM (
  'admin', 'doctor', 'nurse', 'pharmacist',
  'lab_technician', 'receptionist', 'billing_clerk', 'auditor'
);
CREATE TYPE public.visit_status AS ENUM (
  'registered', 'triage', 'waiting_consultation', 'in_consultation',
  'waiting_lab', 'waiting_pharmacy', 'billing', 'admitted',
  'discharged', 'cancelled'
);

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
CREATE TABLE public.visits (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  patient_id uuid,
  status public.visit_status NOT NULL,
  is_emergency boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.lab_orders (
  id uuid PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES public.visits(id)
);
CREATE TABLE public.lab_order_items (
  id uuid PRIMARY KEY,
  lab_order_id uuid NOT NULL REFERENCES public.lab_orders(id),
  status text NOT NULL,
  billing_status text NOT NULL
);
CREATE TABLE public.prescriptions (
  id uuid PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES public.visits(id),
  status text NOT NULL DEFAULT 'pending'
);
CREATE TABLE public.prescription_items (
  id uuid PRIMARY KEY,
  prescription_id uuid NOT NULL REFERENCES public.prescriptions(id),
  quantity_prescribed integer NOT NULL,
  quantity_dispensed integer NOT NULL DEFAULT 0
);
CREATE TABLE public.service_charges (
  id uuid PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES public.visits(id),
  amount_xaf numeric NOT NULL,
  amount_paid_xaf numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending'
);
CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.audit_log TO authenticated;
GRANT SELECT, UPDATE ON public.lab_order_items TO authenticated;

CREATE FUNCTION public.get_encounter_journey(p_visit_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object('visit_id', id, 'status', status::text)
  FROM public.visits WHERE id = p_visit_id
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
