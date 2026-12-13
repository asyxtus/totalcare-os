DO $roles$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END
$roles$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated;
GRANT USAGE ON SCHEMA public TO anon,authenticated;

CREATE TYPE public.payment_method AS ENUM('cash','momo','orange_money','mixed','deposit','insurance');
CREATE TYPE public.service_charge_status AS ENUM('pending','partial','paid','void');
CREATE TYPE public.invoice_status AS ENUM('unpaid','partial','paid');

CREATE TABLE public.clinics(id uuid PRIMARY KEY,is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.patients(id uuid PRIMARY KEY,clinic_id uuid NOT NULL REFERENCES public.clinics(id),full_name text NOT NULL,patient_code text NOT NULL);
CREATE TABLE public.staff(
 id uuid PRIMARY KEY,clinic_id uuid NOT NULL REFERENCES public.clinics(id),auth_user_id uuid NOT NULL,
 role text NOT NULL,active_role text,is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.visits(
 id uuid PRIMARY KEY,clinic_id uuid NOT NULL REFERENCES public.clinics(id),patient_id uuid,
 status text NOT NULL DEFAULT 'billing',is_emergency boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.insurers(
 id uuid PRIMARY KEY,clinic_id uuid NOT NULL REFERENCES public.clinics(id),name text NOT NULL,
 is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.patient_insurance(patient_id uuid,insurer_id uuid,is_active boolean DEFAULT true);
CREATE TABLE public.service_charges(
 id uuid PRIMARY KEY,clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 patient_id uuid NOT NULL REFERENCES public.patients(id),visit_id uuid REFERENCES public.visits(id),
 category text NOT NULL DEFAULT 'lab',description text NOT NULL,amount_xaf numeric(12,2) NOT NULL,
 amount_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,status public.service_charge_status NOT NULL DEFAULT 'pending',
 patient_portion_xaf numeric(12,2),insurer_portion_xaf numeric(12,2),insurer_id uuid REFERENCES public.insurers(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.invoices(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 patient_id uuid NOT NULL REFERENCES public.patients(id),visit_id uuid REFERENCES public.visits(id),
 invoice_number text NOT NULL,total_amount_xaf numeric(12,2) NOT NULL DEFAULT 0,
 amount_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,status public.invoice_status NOT NULL DEFAULT 'unpaid',
 created_by uuid,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.invoice_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid NOT NULL REFERENCES public.invoices(id),
 service_charge_id uuid NOT NULL REFERENCES public.service_charges(id),amount_xaf numeric(12,2) NOT NULL,
 UNIQUE(invoice_id,service_charge_id)
);
CREATE TABLE public.payments(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 invoice_id uuid REFERENCES public.invoices(id),patient_id uuid NOT NULL REFERENCES public.patients(id),
 total_amount_xaf numeric(12,2) NOT NULL,received_by uuid REFERENCES public.staff(id),
 status text NOT NULL DEFAULT 'completed',cashier_shift_id uuid,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.payment_splits(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),payment_id uuid NOT NULL REFERENCES public.payments(id),
 method public.payment_method NOT NULL,amount_xaf numeric(12,2) NOT NULL,
 provider_transaction_ref text
);
CREATE TABLE public.payment_allocations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),payment_id uuid NOT NULL REFERENCES public.payments(id),
 service_charge_id uuid NOT NULL REFERENCES public.service_charges(id),amount_xaf numeric(12,2) NOT NULL
);
CREATE TABLE public.cashier_shifts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),staff_id uuid NOT NULL REFERENCES public.staff(id),
 status text NOT NULL DEFAULT 'open',opened_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.insurance_claims(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 insurer_id uuid NOT NULL REFERENCES public.insurers(id),claim_number text,
 status text NOT NULL DEFAULT 'draft',total_claimed_xaf numeric(12,2) NOT NULL DEFAULT 0,
 total_approved_xaf numeric(12,2),submitted_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid
);
CREATE TABLE public.insurance_claim_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),claim_id uuid NOT NULL REFERENCES public.insurance_claims(id),
 service_charge_id uuid NOT NULL UNIQUE REFERENCES public.service_charges(id),amount_xaf numeric(12,2) NOT NULL
);
CREATE TABLE public.lab_order_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),service_charge_id uuid,clinic_id uuid,
 billing_status text DEFAULT 'pending_payment',authorization_status text DEFAULT 'pending'
);
CREATE TABLE public.audit_log(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid,staff_id uuid,action text NOT NULL,
 entity_type text,entity_id uuid,details jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION public.advance_encounter_status(p_visit_id uuid)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('visit_id',id,'status',status) FROM public.visits WHERE id=p_visit_id
$$;
CREATE FUNCTION public.generate_next_claim_number(p_clinic_id uuid)
RETURNS text LANGUAGE sql AS $$ SELECT 'CLM-00001'::text $$;
GRANT USAGE ON SCHEMA public TO anon,authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO anon,authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO anon,authenticated;
