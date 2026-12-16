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
CREATE FUNCTION public.auto_close_service_charge()
RETURNS trigger LANGUAGE plpgsql AS 'BEGIN
  IF NEW.amount_paid_xaf>=coalesce(NEW.patient_portion_xaf,NEW.amount_xaf)
     AND NEW.status NOT IN (''paid'',''void'') THEN
    NEW.status:=''paid'';
  END IF;
  RETURN NEW;
END;';
CREATE TRIGGER trg_auto_close_service_charge
BEFORE INSERT OR UPDATE ON public.service_charges
FOR EACH ROW EXECUTE FUNCTION public.auto_close_service_charge();
CREATE TABLE public.invoices(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 patient_id uuid NOT NULL REFERENCES public.patients(id),visit_id uuid REFERENCES public.visits(id),
 invoice_number text NOT NULL,total_amount_xaf numeric(12,2) NOT NULL DEFAULT 0,
 amount_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,status public.invoice_status NOT NULL DEFAULT 'unpaid',
 created_by uuid,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.generate_invoice_number()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.invoice_number := coalesce(NEW.invoice_number,'TEST-'||substr(NEW.id::text,1,8));
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_invoice_number BEFORE INSERT ON public.invoices
FOR EACH ROW WHEN (NEW.invoice_number IS NULL)
EXECUTE FUNCTION public.generate_invoice_number();
CREATE TABLE public.invoice_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid NOT NULL REFERENCES public.invoices(id),
 service_charge_id uuid NOT NULL REFERENCES public.service_charges(id),amount_xaf numeric(12,2) NOT NULL,
 UNIQUE(invoice_id,service_charge_id)
);
CREATE TABLE public.payments(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 invoice_id uuid REFERENCES public.invoices(id),patient_id uuid NOT NULL REFERENCES public.patients(id),
 total_amount_xaf numeric(12,2) NOT NULL,received_by uuid REFERENCES public.staff(id),
 status text NOT NULL DEFAULT 'completed',cashier_shift_id uuid,reversed_by uuid,reversed_at timestamptz,reversed_reason text,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.payment_splits(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),payment_id uuid NOT NULL REFERENCES public.payments(id),
 method public.payment_method NOT NULL,amount_xaf numeric(12,2) NOT NULL,
 provider_transaction_ref text
);
CREATE TABLE public.pos_sales(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 payment_method public.payment_method NOT NULL,
 total_amount_xaf numeric(12,2) NOT NULL,
 status text NOT NULL DEFAULT 'completed'
);
CREATE TABLE public.patient_deposit_ledger(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 clinic_id uuid NOT NULL REFERENCES public.clinics(id),
 patient_id uuid NOT NULL REFERENCES public.patients(id),
 entry_type text NOT NULL,
 amount_xaf numeric(12,2) NOT NULL,
 invoice_id uuid REFERENCES public.invoices(id),
 payment_id uuid REFERENCES public.payments(id),
 method text,
 staff_id uuid REFERENCES public.staff(id),
 notes text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.get_patient_deposit_balance(p_clinic_id uuid,p_patient_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS 'SELECT coalesce(sum(CASE WHEN entry_type=''deposit'' THEN amount_xaf ELSE -amount_xaf END),0) FROM public.patient_deposit_ledger WHERE clinic_id=p_clinic_id AND patient_id=p_patient_id';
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
CREATE TABLE public.lab_orders(id uuid PRIMARY KEY,visit_id uuid REFERENCES public.visits(id));
CREATE TABLE public.lab_order_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lab_order_id uuid REFERENCES public.lab_orders(id),
 service_charge_id uuid,clinic_id uuid,status text DEFAULT 'pending',
 billing_status text DEFAULT 'pending_payment',authorization_status text DEFAULT 'pending'
);
CREATE TABLE public.encounter_reconcile_calls(id bigserial PRIMARY KEY,visit_id uuid,called_at timestamptz DEFAULT now());
CREATE TABLE public.audit_log(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clinic_id uuid,staff_id uuid,action text NOT NULL,
 entity_type text,entity_id uuid,details jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION public.advance_encounter_status(p_visit_id uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.encounter_reconcile_calls(visit_id) VALUES(p_visit_id);
  RETURN (SELECT jsonb_build_object('visit_id',id,'status',status) FROM public.visits WHERE id=p_visit_id);
END
$$;
CREATE FUNCTION public.sync_lab_order_item_from_service_charge()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='paid' THEN
    UPDATE public.lab_order_items SET billing_status='paid',authorization_status='paid'
    WHERE service_charge_id=NEW.id AND billing_status NOT IN ('deferred','cancelled','paid');
  END IF;
  RETURN NEW;
END
$$;
CREATE FUNCTION public.reconcile_encounter_after_lab_item_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.advance_encounter_status((SELECT visit_id FROM public.lab_orders WHERE id=NEW.lab_order_id));
  RETURN NEW;
END
$$;
CREATE FUNCTION public.audit_lab_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;

CREATE TRIGGER trg_sync_lab_order_item_from_service_charge
AFTER UPDATE OF status,amount_paid_xaf,patient_portion_xaf ON public.service_charges
FOR EACH ROW EXECUTE FUNCTION public.sync_lab_order_item_from_service_charge();
CREATE TRIGGER trg_reconcile_encounter_after_lab_item_change
AFTER UPDATE OF status,billing_status,service_charge_id ON public.lab_order_items
FOR EACH ROW WHEN (
 OLD.status IS DISTINCT FROM NEW.status OR
 OLD.billing_status IS DISTINCT FROM NEW.billing_status OR
 OLD.service_charge_id IS DISTINCT FROM NEW.service_charge_id
) EXECUTE FUNCTION public.reconcile_encounter_after_lab_item_change();
CREATE TRIGGER trg_audit_lab_payment_allocation
AFTER INSERT ON public.payment_allocations
FOR EACH ROW EXECUTE FUNCTION public.audit_lab_payment_allocation();
CREATE FUNCTION public.generate_next_claim_number(p_clinic_id uuid)
RETURNS text LANGUAGE sql AS $$ SELECT 'CLM-00001'::text $$;
GRANT USAGE ON SCHEMA public TO anon,authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO anon,authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO anon,authenticated;
