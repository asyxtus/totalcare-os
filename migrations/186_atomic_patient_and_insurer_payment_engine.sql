-- 186_atomic_patient_and_insurer_payment_engine.sql
-- One patient handover -> one payment, one receipt, many charge allocations.
-- Patient and insurer receivables are tracked independently. Existing gross
-- invoice totals remain historical gross amounts; new split columns expose
-- the patient and insurer portions without rewriting old invoice faces.

ALTER TABLE public.service_charges
  ADD COLUMN IF NOT EXISTS patient_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insurer_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_reconciliation_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_reconciliation_reason text;

-- Preserve the exact legacy paid figures that cannot be matched to completed
-- payment allocations before the balance recomputation below. This private
-- snapshot is append-only for the migration and is not exposed to API roles.
CREATE TABLE IF NOT EXISTS public.payment_reconciliation_snapshots (
  service_charge_id uuid PRIMARY KEY REFERENCES public.service_charges(id),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  original_amount_paid_xaf numeric(12,2) NOT NULL,
  traceable_completed_allocations_xaf numeric(12,2) NOT NULL,
  discrepancy_xaf numeric(12,2) NOT NULL,
  original_status text NOT NULL,
  reconciliation_reason text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  migration_name text NOT NULL DEFAULT '186_atomic_patient_and_insurer_payment_engine'
);
ALTER TABLE public.payment_reconciliation_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_reconciliation_snapshots FROM PUBLIC, anon, authenticated;

INSERT INTO public.payment_reconciliation_snapshots (
  service_charge_id, clinic_id, original_amount_paid_xaf,
  traceable_completed_allocations_xaf, discrepancy_xaf, original_status,
  reconciliation_reason
)
SELECT sc.id, sc.clinic_id, sc.amount_paid_xaf, coalesce(alloc.traceable_paid_xaf,0),
       sc.amount_paid_xaf-coalesce(alloc.traceable_paid_xaf,0), sc.status::text,
       'unreconciled_legacy_paid_amount'
FROM public.service_charges sc
LEFT JOIN LATERAL (
  SELECT sum(pa.amount_xaf) AS traceable_paid_xaf
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id=pa.payment_id AND p.status='completed'
  WHERE pa.service_charge_id=sc.id
) alloc ON true
WHERE abs(sc.amount_paid_xaf-coalesce(alloc.traceable_paid_xaf,0))>0.005
ON CONFLICT (service_charge_id) DO NOTHING;

-- Service-charge status is patient-facing. Gross amount_paid_xaf includes both
-- payers, so the trigger must use patient_paid_xaf or insurer remittances could
-- incorrectly close a patient's balance.
CREATE OR REPLACE FUNCTION public.auto_close_service_charge()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $auto_close$
DECLARE
  v_patient_owes numeric(12,2);
BEGIN
  IF NEW.status='void' THEN RETURN NEW; END IF;
  v_patient_owes:=coalesce(
    NEW.patient_portion_xaf,
    greatest(NEW.amount_xaf-coalesce(NEW.insurer_portion_xaf,0),0)
  );
  IF NEW.patient_paid_xaf>=v_patient_owes THEN
    NEW.status:='paid'::public.service_charge_status;
  ELSIF NEW.patient_paid_xaf>0 THEN
    NEW.status:='partial'::public.service_charge_status;
  ELSE
    NEW.status:='pending'::public.service_charge_status;
  END IF;
  RETURN NEW;
END;
$auto_close$;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS patient_total_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insurer_total_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS patient_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insurer_paid_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unapplied_amount_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_reconciliation_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_reconciliation_reason text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payer_type text NOT NULL DEFAULT 'patient',
  ADD COLUMN IF NOT EXISTS insurer_id uuid REFERENCES public.insurers(id),
  ADD COLUMN IF NOT EXISTS unapplied_amount_xaf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES public.staff(id),
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz;

ALTER TABLE public.payments ALTER COLUMN patient_id DROP NOT NULL;

ALTER TABLE public.payment_allocations
  ADD COLUMN IF NOT EXISTS payer_type text NOT NULL DEFAULT 'patient';

ALTER TABLE public.service_charges
  DROP CONSTRAINT IF EXISTS service_charges_payer_paid_nonnegative_check;
ALTER TABLE public.service_charges
  ADD CONSTRAINT service_charges_payer_paid_nonnegative_check
  CHECK (patient_paid_xaf >= 0 AND insurer_paid_xaf >= 0);

ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_payer_balances_nonnegative_check;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_payer_balances_nonnegative_check
  CHECK (patient_total_xaf >= 0 AND insurer_total_xaf >= 0
    AND patient_paid_xaf >= 0 AND insurer_paid_xaf >= 0 AND unapplied_amount_xaf >= 0);

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS payments_unapplied_nonnegative_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_unapplied_nonnegative_check
  CHECK (unapplied_amount_xaf >= 0);


ALTER TABLE public.payment_allocations
  DROP CONSTRAINT IF EXISTS payment_allocations_payer_type_check;
ALTER TABLE public.payment_allocations
  ADD CONSTRAINT payment_allocations_payer_type_check
  CHECK (payer_type IN ('patient','insurer'));

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS payments_payer_type_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_payer_type_check
  CHECK (
    (payer_type = 'patient' AND patient_id IS NOT NULL AND insurer_id IS NULL)
    OR (payer_type = 'insurer' AND patient_id IS NULL AND insurer_id IS NOT NULL)
  );

CREATE TABLE IF NOT EXISTS public.payment_operation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  operation_type text NOT NULL CHECK (operation_type IN ('patient_collection','insurer_claim_collection','payment_reversal','deposit_funding','deposit_application')),
  actor_staff_id uuid NOT NULL REFERENCES public.staff(id),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  payment_id uuid NOT NULL REFERENCES public.payments(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, operation_id)
);
ALTER TABLE public.payment_operation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_operation_requests FROM PUBLIC, anon, authenticated;

-- During historical backfill, lab-item synchronization must not invoke the
-- authenticated encounter RPC as the migration owner. The trigger checks this
-- transaction-local flag; the collection RPC performs one reconciliation per
-- affected visit after all allocations are written.
SELECT pg_catalog.set_config('app.skip_encounter_reconcile','on',true);

CREATE OR REPLACE FUNCTION public.audit_lab_payment_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE v_clinic_id uuid; v_received_by uuid;
BEGIN
  SELECT sc.clinic_id,p.received_by
    INTO v_clinic_id,v_received_by
  FROM public.service_charges sc
  JOIN public.payments p ON p.id=NEW.payment_id
  WHERE sc.id=NEW.service_charge_id;

  IF v_clinic_id IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(
    v_clinic_id,v_received_by,
    CASE WHEN NEW.payer_type='insurer'
      THEN 'insurance.insurer_payment_allocated'
      ELSE 'billing.patient_payment_allocated' END,
    'service_charge',NEW.service_charge_id,
    jsonb_build_object('payment_id',NEW.payment_id,'amount_xaf',NEW.amount_xaf,'payer_type',NEW.payer_type)
  );
  -- Do not update lab_order_items here. The canonical service-charge update
  -- trigger synchronizes lab billing state; the encounter trigger is batched
  -- by app.skip_encounter_reconcile and called once by the payment RPC.
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_encounter_after_lab_item_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE v_visit_id uuid;
BEGIN
  IF coalesce(current_setting('app.skip_encounter_reconcile',true),'off')='on' THEN
    RETURN NEW;
  END IF;
  SELECT lo.visit_id INTO v_visit_id
  FROM public.lab_orders lo
  WHERE lo.id=NEW.lab_order_id;
  IF v_visit_id IS NOT NULL THEN
    PERFORM public.advance_encounter_status(v_visit_id);
  END IF;
  RETURN NEW;
END;
$function$;


REVOKE ALL ON FUNCTION public.audit_lab_payment_allocation() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.reconcile_encounter_after_lab_item_change() FROM PUBLIC,anon,authenticated;

-- Old allocations were generated by create_payment. Insurance claim collection
-- historically used the insurance split method; classify only unambiguously
-- insurance-only payments as insurer allocations.
DO $guard_legacy_payer_classification$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payment_splits ps
    GROUP BY ps.payment_id
    HAVING bool_or(ps.method::text='insurance') AND bool_or(ps.method::text<>'insurance')
  ) THEN
    RAISE EXCEPTION 'Migration 186 stopped: mixed patient/insurance legacy payment splits require manual payer allocation before migration';
  END IF;

  IF EXISTS (
    SELECT p.id
    FROM public.payments p
    JOIN public.payment_splits ps ON ps.payment_id=p.id
    LEFT JOIN public.payment_allocations pa ON pa.payment_id=p.id
    LEFT JOIN public.service_charges sc ON sc.id=pa.service_charge_id
    GROUP BY p.id
    HAVING bool_and(ps.method::text='insurance') AND count(DISTINCT sc.insurer_id)<>1
  ) THEN
    RAISE EXCEPTION 'Migration 186 stopped: an insurance-only legacy payment does not resolve to exactly one insurer';
  END IF;
END;
$guard_legacy_payer_classification$;

UPDATE public.payment_allocations pa
SET payer_type = 'insurer'
FROM public.payments p
WHERE p.id = pa.payment_id
  AND EXISTS (
    SELECT 1 FROM public.payment_splits ps
    WHERE ps.payment_id = p.id AND ps.method::text = 'insurance'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.payment_splits ps
    WHERE ps.payment_id = p.id AND ps.method::text <> 'insurance'
  );

UPDATE public.payments p
SET payer_type = 'insurer',
    patient_id = NULL,
    insurer_id = (
      SELECT sc.insurer_id
      FROM public.payment_allocations pa
      JOIN public.service_charges sc ON sc.id = pa.service_charge_id
      WHERE pa.payment_id = p.id AND pa.payer_type = 'insurer'
      GROUP BY sc.insurer_id
      HAVING count(DISTINCT sc.insurer_id) = 1
      LIMIT 1
    )
WHERE EXISTS (
  SELECT 1 FROM public.payment_allocations pa
  WHERE pa.payment_id = p.id AND pa.payer_type = 'insurer'
);

-- Seed the separated balances from the traceable allocation ledger.
UPDATE public.service_charges sc
SET patient_paid_xaf = least(COALESCE((
      SELECT sum(pa.amount_xaf)
      FROM public.payment_allocations pa
      JOIN public.payments p ON p.id=pa.payment_id
      WHERE pa.service_charge_id = sc.id AND pa.payer_type = 'patient' AND p.status='completed'
    ), 0),coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))),
    insurer_paid_xaf = least(COALESCE((
      SELECT sum(pa.amount_xaf)
      FROM public.payment_allocations pa
      JOIN public.payments p ON p.id=pa.payment_id
      WHERE pa.service_charge_id = sc.id AND pa.payer_type = 'insurer' AND p.status='completed'
    ), 0),coalesce(sc.insurer_portion_xaf,0));

-- Reconstruct historical direct-charge receipts where both the payment row
-- and the audit event identify the exact charge set. Allocate in the original
-- submitted order, capped at each charge's patient liability.
DO $backfill_direct$
DECLARE
  v_event record;
  v_charge_id uuid;
  v_payment record;
  v_remaining numeric(12,2);
  v_due numeric(12,2);
  v_alloc numeric(12,2);
  v_patient_portion numeric(12,2);
BEGIN
  FOR v_event IN
    SELECT al.clinic_id, al.staff_id, al.details
    FROM public.audit_log al
    WHERE al.action = 'billing.direct_charge_collection'
      AND al.details ? 'payment_id'
      AND al.details ? 'charge_ids'
      AND jsonb_typeof(al.details->'charge_ids') = 'array'
    ORDER BY al.created_at, al.id
  LOOP
    SELECT p.id, p.total_amount_xaf, p.status
      INTO v_payment
    FROM public.payments p
    WHERE p.id = (v_event.details->>'payment_id')::uuid
      AND p.clinic_id = v_event.clinic_id
      AND p.status = 'completed';

    IF v_payment.id IS NULL OR EXISTS (
      SELECT 1 FROM public.payment_allocations pa WHERE pa.payment_id = v_payment.id
    ) THEN
      CONTINUE;
    END IF;

    v_remaining := v_payment.total_amount_xaf;
    FOR v_charge_id IN
      SELECT value::uuid
      FROM jsonb_array_elements_text(v_event.details->'charge_ids') WITH ORDINALITY AS x(value, ord)
      ORDER BY ord
    LOOP
      EXIT WHEN v_remaining <= 0;
      SELECT greatest(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0)) - sc.patient_paid_xaf, 0),
             coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))
        INTO v_due, v_patient_portion
      FROM public.service_charges sc
      WHERE sc.id = v_charge_id
        AND sc.clinic_id = v_event.clinic_id
      FOR UPDATE;

      IF NOT FOUND OR v_due <= 0 THEN CONTINUE; END IF;
      v_alloc := least(v_due, v_remaining);
      INSERT INTO public.payment_allocations(payment_id, service_charge_id, amount_xaf, payer_type)
      VALUES (v_payment.id, v_charge_id, v_alloc, 'patient');

      UPDATE public.service_charges
      SET patient_paid_xaf = patient_paid_xaf + v_alloc
      WHERE id = v_charge_id;
      v_remaining := v_remaining - v_alloc;
    END LOOP;

    UPDATE public.payments SET unapplied_amount_xaf = v_remaining WHERE id = v_payment.id;
  END LOOP;
END;
$backfill_direct$;

-- Reconstruct the three legacy invoice payments that have no allocation rows.
-- The invoice and payment record provide a deterministic charge set; any
-- amount that cannot be assigned to patient liability is retained as credit.
DO $backfill_invoice$
DECLARE
  v_payment record;
  v_charge record;
  v_remaining numeric(12,2);
  v_due numeric(12,2);
  v_alloc numeric(12,2);
BEGIN
  FOR v_payment IN
    SELECT p.id, p.invoice_id, p.total_amount_xaf
    FROM public.payments p
    WHERE p.status = 'completed'
      AND p.invoice_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.payment_id = p.id)
    ORDER BY p.created_at, p.id
  LOOP
    v_remaining := v_payment.total_amount_xaf;
    FOR v_charge IN
      SELECT sc.id, greatest(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0)) - sc.patient_paid_xaf, 0) AS due
      FROM public.invoice_items ii
      JOIN public.service_charges sc ON sc.id = ii.service_charge_id
      WHERE ii.invoice_id = v_payment.invoice_id
      ORDER BY sc.created_at, sc.id
      FOR UPDATE OF sc
    LOOP
      EXIT WHEN v_remaining <= 0;
      v_due := v_charge.due;
      IF v_due <= 0 THEN CONTINUE; END IF;
      v_alloc := least(v_due, v_remaining);
      INSERT INTO public.payment_allocations(payment_id, service_charge_id, amount_xaf, payer_type)
      VALUES (v_payment.id, v_charge.id, v_alloc, 'patient');
      UPDATE public.service_charges
      SET patient_paid_xaf = patient_paid_xaf + v_alloc
      WHERE id = v_charge.id;
      v_remaining := v_remaining - v_alloc;
    END LOOP;
    UPDATE public.payments SET unapplied_amount_xaf = v_remaining WHERE id = v_payment.id;
  END LOOP;
END;
$backfill_invoice$;

-- Legacy events without a payment ID cannot be converted into receipts or
-- safely attributed to individual charges. Put those charges on a visible
-- reconciliation hold instead of charging patients a second time.
UPDATE public.service_charges sc
SET payment_reconciliation_required = true,
    payment_reconciliation_reason = concat_ws('; ',payment_reconciliation_reason,'untraceable_direct_payment')
WHERE EXISTS (
  SELECT 1
  FROM public.audit_log al
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(al.details->'charge_ids') = 'array'
         THEN al.details->'charge_ids' ELSE '[]'::jsonb END
  ) AS ids(charge_id)
  WHERE al.action = 'billing.direct_charge_collection'
    AND NOT (al.details ? 'payment_id')
    AND ids.charge_id = sc.id::text
);

-- A payment whose allocation rows exceed its receipt total is not safe to
-- split automatically; hold every affected charge for manual reconciliation.
UPDATE public.service_charges sc
SET payment_reconciliation_required=true,
    payment_reconciliation_reason=concat_ws('; ',payment_reconciliation_reason,'overallocated_payment')
WHERE EXISTS (
  SELECT 1
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id=pa.payment_id AND p.status='completed'
  WHERE pa.service_charge_id=sc.id
  GROUP BY p.id,p.total_amount_xaf
  HAVING sum(pa.amount_xaf)>p.total_amount_xaf+0.005
);

-- Any residual legacy paid amount that cannot be explained by a completed
-- payment allocation is held for review. Overpayments that are fully traceable
-- are not discarded: they are trimmed to the payer's liability and retained as
-- unapplied patient/insurer credit on the originating payment.
UPDATE public.service_charges sc
SET payment_reconciliation_required = true,
    payment_reconciliation_reason=concat_ws('; ',payment_reconciliation_reason,'unreconciled_legacy_paid_amount')
WHERE abs(sc.amount_paid_xaf - COALESCE((
  SELECT sum(pa.amount_xaf)
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id=pa.payment_id
  WHERE pa.service_charge_id=sc.id AND p.status='completed'
),0)) > 0.005;

-- A charge linked to multiple invoices cannot safely be billed or reversed
-- until the invoice history is reconciled. Keep its traceable payment ledger,
-- but hold both the charge and every affected invoice from cashier actions.
UPDATE public.service_charges sc
SET payment_reconciliation_required=true,
    payment_reconciliation_reason=concat_ws('; ',payment_reconciliation_reason,'duplicate_invoice_link')
WHERE EXISTS (
  SELECT 1 FROM public.invoice_items ii
  WHERE ii.service_charge_id=sc.id
  GROUP BY ii.service_charge_id
  HAVING count(*)>1
);

UPDATE public.invoices i
SET payment_reconciliation_required=true,
    payment_reconciliation_reason='One or more service charges are linked to multiple invoices; manual reconciliation is required.'
WHERE EXISTS (
  SELECT 1
  FROM public.invoice_items ii
  JOIN public.service_charges sc ON sc.id=ii.service_charge_id
  WHERE ii.invoice_id=i.id
    AND sc.payment_reconciliation_reason LIKE '%duplicate_invoice_link%'
);

-- Hold every other charge on an affected invoice as well; collecting only
-- part of an invoice whose line linkage is ambiguous would still distort it.
UPDATE public.service_charges sc
SET payment_reconciliation_required=true,
    payment_reconciliation_reason=concat_ws('; ',payment_reconciliation_reason,'invoice_reconciliation_hold')
WHERE NOT sc.payment_reconciliation_required
  AND EXISTS (
    SELECT 1
    FROM public.invoice_items ii
    JOIN public.invoices i ON i.id=ii.invoice_id
    WHERE ii.service_charge_id=sc.id
      AND i.payment_reconciliation_required
  );

CREATE TEMP TABLE migration_186_allocation_adjustments ON COMMIT DROP AS
WITH ranked AS (
  SELECT pa.id,pa.payment_id,pa.service_charge_id,pa.amount_xaf AS original_amount,
    CASE WHEN pa.payer_type='patient'
      THEN coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))
      ELSE coalesce(sc.insurer_portion_xaf,0) END AS payer_limit,
    coalesce(sum(pa.amount_xaf) OVER (
      PARTITION BY pa.service_charge_id,pa.payer_type
      ORDER BY p.created_at,p.id,pa.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ),0) AS prior_amount
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id=pa.payment_id AND p.status='completed'
  JOIN public.service_charges sc ON sc.id=pa.service_charge_id
  WHERE NOT sc.payment_reconciliation_required OR sc.payment_reconciliation_reason IN ('duplicate_invoice_link','invoice_reconciliation_hold')
), adjusted AS (
  SELECT id,payment_id,service_charge_id,original_amount,
    greatest(least(original_amount,payer_limit-prior_amount),0) AS recognized_amount
  FROM ranked
)
SELECT id,payment_id,service_charge_id,original_amount,recognized_amount,
       original_amount-recognized_amount AS unapplied_credit
FROM adjusted
WHERE original_amount>recognized_amount+0.005;

UPDATE public.payment_allocations pa
SET amount_xaf=a.recognized_amount
FROM migration_186_allocation_adjustments a
WHERE pa.id=a.id AND a.recognized_amount>0;

DELETE FROM public.payment_allocations pa
USING migration_186_allocation_adjustments a
WHERE pa.id=a.id AND a.recognized_amount<=0;

INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
SELECT p.clinic_id,p.received_by,'billing.legacy_payment_overpayment_reclassified','payment',p.id,
  jsonb_build_object('service_charge_id',a.service_charge_id,
    'original_allocation_xaf',a.original_amount,
    'recognized_allocation_xaf',a.recognized_amount,
    'unapplied_credit_xaf',a.unapplied_credit)
FROM migration_186_allocation_adjustments a
JOIN public.payments p ON p.id=a.payment_id
WHERE a.unapplied_credit>0;

-- Recompute payer balances from the trimmed, completed allocation ledger.
-- Held charges remain at zero recognized paid balance until a human reconciles
-- their untraceable historical amount.
UPDATE public.service_charges sc
SET patient_paid_xaf=CASE
      WHEN sc.payment_reconciliation_required
       AND sc.payment_reconciliation_reason NOT IN ('duplicate_invoice_link','invoice_reconciliation_hold') THEN 0
      ELSE coalesce((
        SELECT sum(pa.amount_xaf) FROM public.payment_allocations pa
        JOIN public.payments p ON p.id=pa.payment_id AND p.status='completed'
        WHERE pa.service_charge_id=sc.id AND pa.payer_type='patient'
      ),0) END,
    insurer_paid_xaf=CASE
      WHEN sc.payment_reconciliation_required
       AND sc.payment_reconciliation_reason<>'duplicate_invoice_link' THEN 0
      ELSE coalesce((
        SELECT sum(pa.amount_xaf) FROM public.payment_allocations pa
        JOIN public.payments p ON p.id=pa.payment_id AND p.status='completed'
        WHERE pa.service_charge_id=sc.id AND pa.payer_type='insurer'
      ),0) END;

-- Keep the legacy gross-paid field aligned to both payer ledgers while
-- service-charge status continues to represent patient-side settlement.
UPDATE public.service_charges
SET amount_paid_xaf = patient_paid_xaf + insurer_paid_xaf,
    status = CASE
      WHEN patient_paid_xaf >= coalesce(patient_portion_xaf,greatest(amount_xaf-coalesce(insurer_portion_xaf,0),0))
        THEN 'paid'::public.service_charge_status
      WHEN patient_paid_xaf > 0 THEN 'partial'::public.service_charge_status
      ELSE 'pending'::public.service_charge_status
    END
WHERE status <> 'void';

UPDATE public.invoices i
SET patient_total_xaf = COALESCE(x.patient_total, 0),
    insurer_total_xaf = COALESCE(x.insurer_total, 0),
    patient_paid_xaf = COALESCE(x.patient_paid, 0),
    insurer_paid_xaf = COALESCE(x.insurer_paid, 0),
    unapplied_amount_xaf = greatest(
      i.amount_paid_xaf - COALESCE(x.patient_paid, 0) - COALESCE(x.insurer_paid, 0), 0
    ),
    status = CASE
      WHEN COALESCE(x.patient_paid,0)>=COALESCE(x.patient_total,0)
       AND COALESCE(x.insurer_paid,0)>=COALESCE(x.insurer_total,0) THEN 'paid'::public.invoice_status
      WHEN COALESCE(x.patient_paid,0)>0 OR COALESCE(x.insurer_paid,0)>0 THEN 'partial'::public.invoice_status
      ELSE 'unpaid'::public.invoice_status
    END
FROM (
  SELECT ii.invoice_id,
         sum(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))) AS patient_total,
         sum(coalesce(sc.insurer_portion_xaf, 0)) AS insurer_total,
         sum(sc.patient_paid_xaf) AS patient_paid,
         sum(sc.insurer_paid_xaf) AS insurer_paid
  FROM public.invoice_items ii
  JOIN public.service_charges sc ON sc.id = ii.service_charge_id
  GROUP BY ii.invoice_id
) x
WHERE x.invoice_id = i.id;

UPDATE public.payments p
SET unapplied_amount_xaf = greatest(
  p.total_amount_xaf - COALESCE((
    SELECT sum(pa.amount_xaf) FROM public.payment_allocations pa JOIN public.service_charges sc ON sc.id=pa.service_charge_id WHERE pa.payment_id = p.id AND sc.payment_reconciliation_required=false
  ), 0), 0
)
WHERE p.status = 'completed';

-- One patient collection can now span invoices and uninvoiced charges.
CREATE OR REPLACE FUNCTION public.collect_patient_payment(
  p_patient_id uuid,
  p_service_charge_ids uuid[],
  p_total_amount_xaf numeric,
  p_splits jsonb,
  p_operation_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_clinic_id uuid;
  v_staff_id uuid;
  v_role text;
  v_payment_id uuid;
  v_shift_id uuid;
  v_charge record;
  v_invoice record;
  v_split jsonb;
  v_method text;
  v_split_total numeric(12,2) := 0;
  v_remaining numeric(12,2);
  v_due numeric(12,2);
  v_alloc numeric(12,2);
  v_payload jsonb;
  v_hash text;
  v_existing public.payment_operation_requests%ROWTYPE;
  v_expected_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to collect payment' USING ERRCODE='42501';
  END IF;
  IF p_patient_id IS NULL OR p_operation_id IS NULL
     OR p_total_amount_xaf IS NULL OR p_total_amount_xaf <= 0
     OR p_service_charge_ids IS NULL OR cardinality(p_service_charge_ids)=0
     OR p_splits IS NULL OR jsonb_typeof(p_splits) <> 'array'
     OR jsonb_array_length(p_splits)=0 THEN
    RAISE EXCEPTION 'Patient, charges, positive amount, payment splits and operation ID are required';
  END IF;
  IF cardinality(p_service_charge_ids) <> (
    SELECT count(DISTINCT x.id) FROM unnest(p_service_charge_ids) AS x(id)
  ) THEN
    RAISE EXCEPTION 'Duplicate service charge IDs are not allowed';
  END IF;

  SELECT clinic_id INTO v_clinic_id
  FROM public.patients WHERE id=p_patient_id;
  IF v_clinic_id IS NULL THEN RAISE EXCEPTION 'Patient not found' USING ERRCODE='42501'; END IF;

  SELECT s.id, coalesce(s.active_role,s.role)::text
    INTO v_staff_id, v_role
  FROM public.staff s
  JOIN public.clinics c ON c.id=s.clinic_id
  WHERE s.auth_user_id=v_uid AND s.clinic_id=v_clinic_id
    AND s.is_active=true AND c.is_active=true
  ORDER BY s.id LIMIT 1 FOR SHARE OF s,c;
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'No active staff membership in this clinic' USING ERRCODE='42501';
  END IF;
  IF v_role IS NULL OR v_role NOT IN ('admin','receptionist','billing_clerk') THEN
    RAISE EXCEPTION 'Your active role is not authorized to collect patient payments' USING ERRCODE='42501';
  END IF;

  FOR v_split IN SELECT value FROM jsonb_array_elements(p_splits)
  LOOP
    v_method := v_split->>'method';
    IF v_method IS NULL OR v_method NOT IN ('cash','momo','orange_money','deposit') THEN
      RAISE EXCEPTION 'Unsupported patient payment method: %', v_method;
    END IF;
    IF v_method='deposit'
       AND coalesce(current_setting('app.allow_deposit_split',true),'off')<>'on' THEN
      RAISE EXCEPTION 'Deposit tender can only be used by the atomic deposit-application workflow' USING ERRCODE='42501';
    END IF;
    IF coalesce((v_split->>'amount')::numeric,0) <= 0 THEN
      RAISE EXCEPTION 'Every payment split must have a positive amount';
    END IF;
    v_split_total := v_split_total + (v_split->>'amount')::numeric;
  END LOOP;
  IF round(v_split_total,2) <> round(p_total_amount_xaf,2) THEN
    RAISE EXCEPTION 'Payment splits must sum exactly to the collected amount';
  END IF;

  SELECT jsonb_build_object(
    'operation_type','patient_collection',
    'patient_id',p_patient_id,
    'charge_ids',(SELECT jsonb_agg(id ORDER BY id) FROM unnest(p_service_charge_ids) AS x(id)),
    'amount',round(p_total_amount_xaf,2),
    'splits',(SELECT jsonb_agg(jsonb_build_object(
        'method',s.value->>'method',
        'amount',round((s.value->>'amount')::numeric,2),
        'reference',nullif(trim(s.value->>'provider_transaction_ref'), '')
      ) ORDER BY s.value->>'method', (s.value->>'amount')::numeric, coalesce(s.value->>'provider_transaction_ref',''))
      FROM jsonb_array_elements(p_splits) AS s(value))
  ) INTO v_payload;
  v_hash := encode(pg_catalog.sha256(convert_to(v_payload::text,'UTF8')),'hex');

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_clinic_id::text || ':' || p_operation_id::text,0)
  );
  SELECT * INTO v_existing
  FROM public.payment_operation_requests
  WHERE clinic_id=v_clinic_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF v_existing.operation_type <> 'patient_collection'
       OR v_existing.actor_staff_id <> v_staff_id
       OR v_existing.request_hash <> v_hash THEN
      RAISE EXCEPTION 'Operation ID was already used with a different actor or payment payload';
    END IF;
    RETURN v_existing.payment_id;
  END IF;

  SELECT count(*) INTO v_expected_count
  FROM public.service_charges sc
  WHERE sc.id=ANY(p_service_charge_ids)
    AND sc.clinic_id=v_clinic_id AND sc.patient_id=p_patient_id;
  IF v_expected_count <> cardinality(p_service_charge_ids) THEN
    RAISE EXCEPTION 'One or more selected charges do not belong to this patient and clinic' USING ERRCODE='42501';
  END IF;

  -- Deterministic lock order prevents two cashiers deadlocking on overlapping
  -- selections; allocation order remains oldest charge first.
  PERFORM 1 FROM public.service_charges sc
  WHERE sc.id=ANY(p_service_charge_ids)
  ORDER BY sc.id FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.service_charges sc
    WHERE sc.id=ANY(p_service_charge_ids)
      AND (sc.status='void' OR sc.payment_reconciliation_required
        OR greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)<=0)
  ) THEN
    RAISE EXCEPTION 'A selected charge is void, already settled, or held for legacy payment reconciliation';
  END IF;

  SELECT coalesce(sum(greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)),0)
    INTO v_due
  FROM public.service_charges sc WHERE sc.id=ANY(p_service_charge_ids);
  IF p_total_amount_xaf > v_due THEN
    RAISE EXCEPTION 'Collected amount exceeds the selected patient balance of % FCFA',v_due;
  END IF;

  -- Applying an existing deposit is an internal balance transfer, not new
  -- money received into today's cash drawer. Keep its receipt, but do not
  -- attach it to a cashier shift or count it as a second collection.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_splits) AS split(value)
    WHERE split.value->>'method'='deposit'
  ) THEN
    v_shift_id:=NULL;
  ELSE
    SELECT id INTO v_shift_id FROM public.cashier_shifts
    WHERE staff_id=v_staff_id AND status='open'
    ORDER BY opened_at DESC LIMIT 1;
  END IF;

  INSERT INTO public.payments(
    clinic_id,invoice_id,patient_id,insurer_id,payer_type,total_amount_xaf,received_by,cashier_shift_id,status
  ) VALUES (v_clinic_id,NULL,p_patient_id,NULL,'patient',p_total_amount_xaf,v_staff_id,v_shift_id,'completed')
  RETURNING id INTO v_payment_id;

  FOR v_split IN SELECT value FROM jsonb_array_elements(p_splits)
  LOOP
    INSERT INTO public.payment_splits(payment_id,method,amount_xaf,provider_transaction_ref)
    VALUES (v_payment_id,(v_split->>'method')::public.payment_method,
      (v_split->>'amount')::numeric,nullif(trim(v_split->>'provider_transaction_ref'),''));
  END LOOP;

  -- Suppress per-lab-item encounter reconciliation triggers while this RPC
  -- updates multiple charges; this function reconciles each affected visit once.
  PERFORM pg_catalog.set_config('app.skip_encounter_reconcile','on',true);
  v_remaining := p_total_amount_xaf;
  FOR v_charge IN
    SELECT sc.id,sc.visit_id,sc.created_at,
      greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0) AS outstanding
    FROM public.service_charges sc
    WHERE sc.id=ANY(p_service_charge_ids)
    ORDER BY sc.created_at,sc.id
  LOOP
    EXIT WHEN v_remaining<=0;
    v_alloc := least(v_charge.outstanding,v_remaining);
    IF v_alloc<=0 THEN CONTINUE; END IF;

    UPDATE public.service_charges
    SET patient_paid_xaf=patient_paid_xaf+v_alloc,
        amount_paid_xaf=amount_paid_xaf+v_alloc,
        status=CASE
          WHEN patient_paid_xaf+v_alloc>=coalesce(patient_portion_xaf,greatest(amount_xaf-coalesce(insurer_portion_xaf,0),0)) THEN 'paid'::public.service_charge_status
          ELSE 'partial'::public.service_charge_status
        END
    WHERE id=v_charge.id;

    INSERT INTO public.payment_allocations(payment_id,service_charge_id,amount_xaf,payer_type)
    VALUES(v_payment_id,v_charge.id,v_alloc,'patient');
    v_remaining:=v_remaining-v_alloc;
  END LOOP;

  FOR v_invoice IN
    SELECT ii.invoice_id,sum(pa.amount_xaf) AS allocated
    FROM public.payment_allocations pa
    JOIN public.invoice_items ii ON ii.service_charge_id=pa.service_charge_id
    WHERE pa.payment_id=v_payment_id
    GROUP BY ii.invoice_id
    ORDER BY ii.invoice_id
  LOOP
    UPDATE public.invoices i
    SET patient_paid_xaf=i.patient_paid_xaf+v_invoice.allocated,
        amount_paid_xaf=i.amount_paid_xaf+v_invoice.allocated,
        status=CASE
          WHEN i.patient_paid_xaf+v_invoice.allocated>=i.patient_total_xaf
           AND i.insurer_paid_xaf>=i.insurer_total_xaf THEN 'paid'::public.invoice_status
          WHEN i.patient_paid_xaf+v_invoice.allocated>0 OR i.insurer_paid_xaf>0
            THEN 'partial'::public.invoice_status
          ELSE 'unpaid'::public.invoice_status END
    WHERE i.id=v_invoice.invoice_id;
  END LOOP;

  INSERT INTO public.payment_operation_requests(
    clinic_id,operation_id,operation_type,actor_staff_id,request_hash,payment_id
  ) VALUES(v_clinic_id,p_operation_id,'patient_collection',v_staff_id,v_hash,v_payment_id);

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(v_clinic_id,v_staff_id,'billing.patient_payment_collected','payment',v_payment_id,
    jsonb_build_object('patient_id',p_patient_id,'charge_ids',p_service_charge_ids,
      'amount_xaf',p_total_amount_xaf,'operation_id',p_operation_id));

  -- Reconcile each affected encounter exactly once inside this transaction.
  FOR v_invoice IN
    SELECT DISTINCT visit_id FROM public.service_charges
    WHERE id=ANY(p_service_charge_ids) AND visit_id IS NOT NULL
    ORDER BY visit_id
  LOOP
    PERFORM public.advance_encounter_status(v_invoice.visit_id);
  END LOOP;

  RETURN v_payment_id;
END;
$function$;

-- One insurer remittance for a claim creates one insurer payment and one
-- receipt, with allocations spread over all claim items.
CREATE OR REPLACE FUNCTION public.record_insurance_claim_payment(
  p_claim_id uuid,
  p_amount_received_xaf numeric,
  p_operation_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_claim record;
  v_staff_id uuid;
  v_role text;
  v_payment_id uuid;
  v_hash text;
  v_payload jsonb;
  v_existing public.payment_operation_requests%ROWTYPE;
  v_due numeric(12,2);
  v_approved_remaining numeric(12,2);
  v_remaining numeric(12,2);
  v_alloc numeric(12,2);
  v_item record;
  v_invoice record;
BEGIN
  IF v_uid IS NULL OR p_claim_id IS NULL OR p_operation_id IS NULL
     OR p_amount_received_xaf IS NULL OR p_amount_received_xaf<=0 THEN
    RAISE EXCEPTION 'Authenticated actor, claim, positive amount and operation ID are required' USING ERRCODE='42501';
  END IF;

  SELECT ic.* INTO v_claim
  FROM public.insurance_claims ic
  WHERE ic.id=p_claim_id
  FOR UPDATE;
  IF v_claim.id IS NULL THEN RAISE EXCEPTION 'Insurance claim not found' USING ERRCODE='42501'; END IF;

  SELECT s.id,coalesce(s.active_role,s.role)::text
    INTO v_staff_id,v_role
  FROM public.staff s
  JOIN public.clinics c ON c.id=s.clinic_id
  WHERE s.auth_user_id=v_uid AND s.clinic_id=v_claim.clinic_id
    AND s.is_active AND c.is_active
  ORDER BY s.id LIMIT 1 FOR SHARE OF s,c;
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'No active staff membership in this clinic' USING ERRCODE='42501'; END IF;

  v_payload:=jsonb_build_object('operation_type','insurer_claim_collection',
    'claim_id',p_claim_id,'amount',round(p_amount_received_xaf,2));
  v_hash:=encode(pg_catalog.sha256(convert_to(v_payload::text,'UTF8')),'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_claim.clinic_id::text||':'||p_operation_id::text,0)
  );
  SELECT * INTO v_existing FROM public.payment_operation_requests
  WHERE clinic_id=v_claim.clinic_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF v_existing.operation_type<>'insurer_claim_collection'
       OR v_existing.actor_staff_id<>v_staff_id OR v_existing.request_hash<>v_hash THEN
      RAISE EXCEPTION 'Operation ID was already used with a different actor or remittance';
    END IF;
    RETURN v_existing.payment_id;
  END IF;

  IF v_claim.status NOT IN ('approved','partially_approved') THEN
    RAISE EXCEPTION 'Only approved insurance claims can receive remittances';
  END IF;
  IF v_role IS NULL OR v_role NOT IN ('admin','billing_clerk') THEN
    RAISE EXCEPTION 'Your active role is not authorized to record insurer remittances' USING ERRCODE='42501';
  END IF;

  PERFORM 1 FROM public.service_charges sc
  JOIN public.insurance_claim_items ici ON ici.service_charge_id=sc.id
  WHERE ici.claim_id=p_claim_id
  ORDER BY sc.id FOR UPDATE OF sc;

  IF EXISTS (
    SELECT 1
    FROM public.insurance_claim_items ici
    JOIN public.service_charges sc ON sc.id=ici.service_charge_id
    WHERE ici.claim_id=p_claim_id
      AND (sc.clinic_id<>v_claim.clinic_id OR sc.insurer_id<>v_claim.insurer_id)
  ) THEN
    RAISE EXCEPTION 'Claim contains a service charge outside its clinic or insurer' USING ERRCODE='42501';
  END IF;

  SELECT coalesce(sum(greatest(least(
    coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf
  )-sc.insurer_paid_xaf,0)),0)
  INTO v_due
  FROM public.insurance_claim_items ici
  JOIN public.service_charges sc ON sc.id=ici.service_charge_id
  WHERE ici.claim_id=p_claim_id AND sc.status<>'void' AND NOT sc.payment_reconciliation_required;

  -- Remittances cannot exceed the insurer's approved amount, net of prior
  -- completed remittances. Unapproved/disputed claim value remains outstanding.
  SELECT coalesce(sum(pa.amount_xaf),0) INTO v_approved_remaining
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id=pa.payment_id AND p.status='completed'
  JOIN public.insurance_claim_items ici ON ici.service_charge_id=pa.service_charge_id
  WHERE ici.claim_id=p_claim_id AND pa.payer_type='insurer';
  v_approved_remaining:=greatest(
    least(coalesce(v_claim.total_approved_xaf,v_claim.total_claimed_xaf),v_claim.total_claimed_xaf)
      -v_approved_remaining,0
  );
  v_due:=least(v_due,v_approved_remaining);
  IF p_amount_received_xaf>v_due THEN
    RAISE EXCEPTION 'Remittance exceeds the outstanding insurer claim balance of % FCFA',v_due;
  END IF;

  INSERT INTO public.payments(
    clinic_id,invoice_id,patient_id,insurer_id,payer_type,total_amount_xaf,received_by,status
  ) VALUES(v_claim.clinic_id,NULL,NULL,v_claim.insurer_id,'insurer',
    p_amount_received_xaf,v_staff_id,'completed')
  RETURNING id INTO v_payment_id;

  INSERT INTO public.payment_splits(payment_id,method,amount_xaf,provider_transaction_ref)
  VALUES(v_payment_id,'insurance',p_amount_received_xaf,v_claim.claim_number);

  v_remaining:=p_amount_received_xaf;
  FOR v_item IN
    SELECT sc.id,sc.created_at,
      greatest(least(coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf)-sc.insurer_paid_xaf,0) AS outstanding
    FROM public.insurance_claim_items ici
    JOIN public.service_charges sc ON sc.id=ici.service_charge_id
    WHERE ici.claim_id=p_claim_id AND sc.status<>'void' AND NOT sc.payment_reconciliation_required
    ORDER BY sc.created_at,sc.id
  LOOP
    EXIT WHEN v_remaining<=0;
    v_alloc:=least(v_item.outstanding,v_remaining);
    IF v_alloc<=0 THEN CONTINUE; END IF;
    UPDATE public.service_charges
    SET insurer_paid_xaf=insurer_paid_xaf+v_alloc,
        amount_paid_xaf=patient_paid_xaf+insurer_paid_xaf+v_alloc
    WHERE id=v_item.id;
    INSERT INTO public.payment_allocations(payment_id,service_charge_id,amount_xaf,payer_type)
    VALUES(v_payment_id,v_item.id,v_alloc,'insurer');
    v_remaining:=v_remaining-v_alloc;
  END LOOP;

  FOR v_invoice IN
    SELECT ii.invoice_id,sum(pa.amount_xaf) allocated
    FROM public.payment_allocations pa
    JOIN public.invoice_items ii ON ii.service_charge_id=pa.service_charge_id
    WHERE pa.payment_id=v_payment_id
    GROUP BY ii.invoice_id ORDER BY ii.invoice_id
  LOOP
    UPDATE public.invoices i
    SET insurer_paid_xaf=i.insurer_paid_xaf+v_invoice.allocated,
        amount_paid_xaf=i.amount_paid_xaf+v_invoice.allocated,
        status=CASE
          WHEN i.patient_paid_xaf>=i.patient_total_xaf
           AND i.insurer_paid_xaf+v_invoice.allocated>=i.insurer_total_xaf THEN 'paid'::public.invoice_status
          WHEN i.patient_paid_xaf>0 OR i.insurer_paid_xaf+v_invoice.allocated>0
            THEN 'partial'::public.invoice_status
          ELSE 'unpaid'::public.invoice_status END
    WHERE i.id=v_invoice.invoice_id;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM public.insurance_claim_items ici
    JOIN public.service_charges sc ON sc.id=ici.service_charge_id
    WHERE ici.claim_id=p_claim_id AND sc.status<>'void'
      AND greatest(least(coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf)-sc.insurer_paid_xaf,0)>0
  ) THEN
    UPDATE public.insurance_claims SET status='paid',
      total_approved_xaf=coalesce(total_approved_xaf,p_amount_received_xaf)
    WHERE id=p_claim_id;
  END IF;

  INSERT INTO public.payment_operation_requests(
    clinic_id,operation_id,operation_type,actor_staff_id,request_hash,payment_id
  ) VALUES(v_claim.clinic_id,p_operation_id,'insurer_claim_collection',v_staff_id,v_hash,v_payment_id);

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(v_claim.clinic_id,v_staff_id,'insurance.claim_remittance_received','insurance_claim',p_claim_id,
    jsonb_build_object('payment_id',v_payment_id,'amount_xaf',p_amount_received_xaf,'operation_id',p_operation_id));
  RETURN v_payment_id;
END;
$function$;

-- Reversals must unwind the same payer-specific allocation ledger. This
-- operation is admin-only, actor-bound, idempotent, and handles payments
-- spanning multiple invoices.
CREATE OR REPLACE FUNCTION public.reverse_payment_atomic(
  p_payment_id uuid,
  p_reason text,
  p_operation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_payment record;
  v_staff_id uuid;
  v_role text;
  v_payload jsonb;
  v_hash text;
  v_existing public.payment_operation_requests%ROWTYPE;
  v_invoice record;
  v_visit record;
  v_allocation record;
  v_deposit_application_amount numeric(12,2):=0;
  v_deposit_funding_amount numeric(12,2):=0;
BEGIN
  IF v_uid IS NULL OR p_payment_id IS NULL OR p_operation_id IS NULL
     OR nullif(trim(p_reason),'') IS NULL THEN
    RAISE EXCEPTION 'Authentication, payment, reason and operation ID are required' USING ERRCODE='42501';
  END IF;

  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id;
  IF v_payment.id IS NULL THEN RAISE EXCEPTION 'Payment not found' USING ERRCODE='42501'; END IF;

  -- Deposit workflows lock the patient deposit ledger before payment rows and
  -- service charges, matching the apply-deposit lock order.
  SELECT coalesce(sum(amount_xaf),0) INTO v_deposit_application_amount
  FROM public.patient_deposit_ledger
  WHERE payment_id=p_payment_id AND entry_type='application';
  SELECT coalesce(sum(amount_xaf),0) INTO v_deposit_funding_amount
  FROM public.patient_deposit_ledger
  WHERE payment_id=p_payment_id AND entry_type='deposit';
  IF v_deposit_application_amount>0 OR v_deposit_funding_amount>0 THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('deposit:'||v_payment.clinic_id::text||':'||v_payment.patient_id::text,0)
    );
    PERFORM 1 FROM public.patient_deposit_ledger
    WHERE clinic_id=v_payment.clinic_id AND patient_id=v_payment.patient_id
    ORDER BY created_at,id FOR UPDATE;
    SELECT coalesce(sum(amount_xaf),0) INTO v_deposit_application_amount
    FROM public.patient_deposit_ledger
    WHERE payment_id=p_payment_id AND entry_type='application';
    SELECT coalesce(sum(amount_xaf),0) INTO v_deposit_funding_amount
    FROM public.patient_deposit_ledger
    WHERE payment_id=p_payment_id AND entry_type='deposit';
  END IF;

  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;

  SELECT s.id,coalesce(s.active_role,s.role)::text
    INTO v_staff_id,v_role
  FROM public.staff s
  JOIN public.clinics c ON c.id=s.clinic_id
  WHERE s.auth_user_id=v_uid AND s.clinic_id=v_payment.clinic_id
    AND s.is_active AND c.is_active
  ORDER BY s.id LIMIT 1 FOR SHARE OF s,c;
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'No active staff membership in this clinic' USING ERRCODE='42501'; END IF;

  v_payload:=jsonb_build_object('operation_type','payment_reversal',
    'payment_id',p_payment_id,'reason',trim(p_reason));
  v_hash:=encode(pg_catalog.sha256(convert_to(v_payload::text,'UTF8')),'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_payment.clinic_id::text||':'||p_operation_id::text,0)
  );
  SELECT * INTO v_existing FROM public.payment_operation_requests
  WHERE clinic_id=v_payment.clinic_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF v_existing.operation_type<>'payment_reversal'
       OR v_existing.actor_staff_id<>v_staff_id OR v_existing.request_hash<>v_hash
       OR v_existing.payment_id<>p_payment_id THEN
      RAISE EXCEPTION 'Operation ID was already used with a different actor or reversal request';
    END IF;
    RETURN;
  END IF;

  IF v_role IS NULL OR v_role<>'admin' THEN
    RAISE EXCEPTION 'Only an active clinic administrator may reverse a payment' USING ERRCODE='42501';
  END IF;

  IF v_payment.status<>'completed' THEN
    RAISE EXCEPTION 'Only completed payments can be reversed';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.payment_allocations pa
    JOIN public.service_charges sc ON sc.id=pa.service_charge_id
    WHERE pa.payment_id=p_payment_id AND sc.payment_reconciliation_required
  ) THEN
    RAISE EXCEPTION 'This payment touches a charge on reconciliation hold; resolve the charge before reversing it';
  END IF;
  IF v_deposit_funding_amount>0
     AND coalesce(v_payment.unapplied_amount_xaf,0)<>v_payment.total_amount_xaf THEN
    RAISE EXCEPTION 'Reverse all deposit applications before reversing the original deposit receipt';
  END IF;
  IF v_payment.payer_type NOT IN ('patient','insurer') THEN
    RAISE EXCEPTION 'Payment payer type is not reconcilable';
  END IF;

  -- Match insurer remittance lock order (claim, then charges) to avoid
  -- deadlocks with a concurrent remittance against the same claim.
  IF v_payment.payer_type='insurer' THEN
    PERFORM 1 FROM public.insurance_claims ic
    JOIN public.insurance_claim_items ici ON ici.claim_id=ic.id
    JOIN public.payment_allocations pa ON pa.service_charge_id=ici.service_charge_id
    WHERE pa.payment_id=p_payment_id
    ORDER BY ic.id FOR UPDATE OF ic;
  END IF;

  PERFORM 1 FROM public.service_charges sc
  JOIN public.payment_allocations pa ON pa.service_charge_id=sc.id
  WHERE pa.payment_id=p_payment_id
  ORDER BY sc.id FOR UPDATE OF sc;

  IF v_payment.payer_type='patient' THEN
    IF EXISTS (
      SELECT 1 FROM public.payment_allocations pa
      WHERE pa.payment_id=p_payment_id AND pa.payer_type<>'patient'
    ) THEN RAISE EXCEPTION 'Payment allocations do not match the patient payer'; END IF;

    PERFORM pg_catalog.set_config('app.skip_encounter_reconcile','on',true);
    FOR v_allocation IN
      SELECT pa.service_charge_id,pa.amount_xaf,sc.patient_paid_xaf,
             coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0)) AS patient_due
      FROM public.payment_allocations pa
      JOIN public.service_charges sc ON sc.id=pa.service_charge_id
      WHERE pa.payment_id=p_payment_id
      ORDER BY sc.id
    LOOP
      IF v_allocation.patient_paid_xaf<v_allocation.amount_xaf THEN
        RAISE EXCEPTION 'Patient allocation ledger is inconsistent; manual reconciliation is required';
      END IF;
      UPDATE public.service_charges sc
      SET patient_paid_xaf=sc.patient_paid_xaf-v_allocation.amount_xaf,
          amount_paid_xaf=greatest(sc.amount_paid_xaf-v_allocation.amount_xaf,0),
          status=CASE
            WHEN sc.patient_paid_xaf-v_allocation.amount_xaf>=coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))
              THEN 'paid'::public.service_charge_status
            WHEN sc.patient_paid_xaf-v_allocation.amount_xaf>0 THEN 'partial'::public.service_charge_status
            ELSE 'pending'::public.service_charge_status
          END
      WHERE sc.id=v_allocation.service_charge_id;
    END LOOP;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.payment_allocations pa
      WHERE pa.payment_id=p_payment_id AND pa.payer_type<>'insurer'
    ) THEN RAISE EXCEPTION 'Payment allocations do not match the insurer payer'; END IF;

    FOR v_allocation IN
      SELECT pa.service_charge_id,pa.amount_xaf,sc.insurer_paid_xaf
      FROM public.payment_allocations pa
      JOIN public.service_charges sc ON sc.id=pa.service_charge_id
      WHERE pa.payment_id=p_payment_id
      ORDER BY sc.id
    LOOP
      IF v_allocation.insurer_paid_xaf<v_allocation.amount_xaf THEN
        RAISE EXCEPTION 'Insurer allocation ledger is inconsistent; manual reconciliation is required';
      END IF;
      UPDATE public.service_charges sc
      SET insurer_paid_xaf=sc.insurer_paid_xaf-v_allocation.amount_xaf,
          amount_paid_xaf=greatest(sc.amount_paid_xaf-v_allocation.amount_xaf,0)
      WHERE sc.id=v_allocation.service_charge_id;
    END LOOP;
  END IF;

  FOR v_invoice IN
    SELECT ii.invoice_id,
      coalesce(sum(pa.amount_xaf) FILTER(WHERE pa.payer_type='patient'),0) AS patient_amount,
      coalesce(sum(pa.amount_xaf) FILTER(WHERE pa.payer_type='insurer'),0) AS insurer_amount
    FROM public.payment_allocations pa
    JOIN public.invoice_items ii ON ii.service_charge_id=pa.service_charge_id
    WHERE pa.payment_id=p_payment_id
    GROUP BY ii.invoice_id
    ORDER BY ii.invoice_id
  LOOP
    UPDATE public.invoices i
    SET patient_paid_xaf=greatest(i.patient_paid_xaf-v_invoice.patient_amount,0),
        insurer_paid_xaf=greatest(i.insurer_paid_xaf-v_invoice.insurer_amount,0),
        amount_paid_xaf=greatest(i.amount_paid_xaf-v_invoice.patient_amount-v_invoice.insurer_amount,0),
        status=CASE
          WHEN greatest(i.patient_paid_xaf-v_invoice.patient_amount,0)>=i.patient_total_xaf
           AND greatest(i.insurer_paid_xaf-v_invoice.insurer_amount,0)>=i.insurer_total_xaf
            THEN 'paid'::public.invoice_status
          WHEN greatest(i.patient_paid_xaf-v_invoice.patient_amount,0)>0
            OR greatest(i.insurer_paid_xaf-v_invoice.insurer_amount,0)>0
            THEN 'partial'::public.invoice_status
          ELSE 'unpaid'::public.invoice_status
        END
    WHERE i.id=v_invoice.invoice_id;
  END LOOP;

  IF v_payment.invoice_id IS NOT NULL AND coalesce(v_payment.unapplied_amount_xaf,0)>0 THEN
    UPDATE public.invoices i
    SET unapplied_amount_xaf=greatest(i.unapplied_amount_xaf-v_payment.unapplied_amount_xaf,0),
        amount_paid_xaf=greatest(i.amount_paid_xaf-v_payment.unapplied_amount_xaf,0),
        status=CASE
          WHEN i.patient_paid_xaf>=i.patient_total_xaf AND i.insurer_paid_xaf>=i.insurer_total_xaf
            THEN 'paid'::public.invoice_status
          WHEN i.patient_paid_xaf>0 OR i.insurer_paid_xaf>0 THEN 'partial'::public.invoice_status
          ELSE 'unpaid'::public.invoice_status
        END
    WHERE i.id=v_payment.invoice_id;
  END IF;

  UPDATE public.payments
  SET status='reversed',reversed_by=v_staff_id,reversed_at=pg_catalog.now(),reversed_reason=trim(p_reason),unapplied_amount_xaf=0
  WHERE id=p_payment_id;

  IF v_deposit_application_amount>0 THEN
    INSERT INTO public.patient_deposit_ledger(
      clinic_id,patient_id,entry_type,amount_xaf,method,staff_id,notes,payment_id
    ) VALUES(v_payment.clinic_id,v_payment.patient_id,'application_reversal',v_deposit_application_amount,
      'deposit',v_staff_id,'Restored deposit after reversal of payment '||p_payment_id::text,p_payment_id);
  ELSIF v_deposit_funding_amount>0 THEN
    INSERT INTO public.patient_deposit_ledger(
      clinic_id,patient_id,entry_type,amount_xaf,method,staff_id,notes,payment_id
    ) VALUES(v_payment.clinic_id,v_payment.patient_id,'application',v_deposit_funding_amount,
      'deposit',v_staff_id,'Deposit receipt reversed',p_payment_id);
  END IF;

  IF v_deposit_application_amount>0 OR v_deposit_funding_amount>0 THEN
    WITH deposits AS (
      SELECT id,payment_id,amount_xaf,
        sum(amount_xaf) OVER(ORDER BY created_at,id) AS cumulative_end,
        coalesce(sum(amount_xaf) OVER(ORDER BY created_at,id
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS cumulative_start
      FROM public.patient_deposit_ledger
      WHERE clinic_id=v_payment.clinic_id AND patient_id=v_payment.patient_id AND entry_type='deposit'
    ), applied AS (
      SELECT coalesce(sum(CASE WHEN entry_type='application' THEN amount_xaf
                               WHEN entry_type='application_reversal' THEN -amount_xaf
                               ELSE 0 END),0) total_applied
      FROM public.patient_deposit_ledger
      WHERE clinic_id=v_payment.clinic_id AND patient_id=v_payment.patient_id

    ), remaining AS (
      SELECT payment_id,
        greatest(cumulative_end-applied.total_applied,0)
         -greatest(cumulative_start-applied.total_applied,0) AS balance
      FROM deposits CROSS JOIN applied
      WHERE payment_id IS NOT NULL
    )
    UPDATE public.payments p SET unapplied_amount_xaf=remaining.balance
    FROM remaining WHERE p.id=remaining.payment_id AND p.status='completed';
  END IF;

  IF v_payment.payer_type='insurer' THEN
    UPDATE public.insurance_claims ic
    SET status='approved'
    WHERE ic.status='paid'
      AND EXISTS (
        SELECT 1 FROM public.insurance_claim_items ici
        JOIN public.service_charges sc ON sc.id=ici.service_charge_id
        JOIN public.payment_allocations pa ON pa.service_charge_id=sc.id
        WHERE pa.payment_id=p_payment_id AND ici.claim_id=ic.id AND sc.status<>'void'
          AND greatest(least(coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf)-sc.insurer_paid_xaf,0)>0
      );
  ELSE
    FOR v_visit IN
      SELECT DISTINCT sc.visit_id
      FROM public.payment_allocations pa
      JOIN public.service_charges sc ON sc.id=pa.service_charge_id
      WHERE pa.payment_id=p_payment_id AND sc.visit_id IS NOT NULL
      ORDER BY sc.visit_id
    LOOP
      PERFORM public.advance_encounter_status(v_visit.visit_id);
    END LOOP;
  END IF;

  INSERT INTO public.payment_operation_requests(
    clinic_id,operation_id,operation_type,actor_staff_id,request_hash,payment_id
  ) VALUES(v_payment.clinic_id,p_operation_id,'payment_reversal',v_staff_id,v_hash,p_payment_id);

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(v_payment.clinic_id,v_staff_id,'billing.payment_reversed','payment',p_payment_id,
    jsonb_build_object('payer_type',v_payment.payer_type,'reason',trim(p_reason),
      'operation_id',p_operation_id));
END;
$function$;

-- Backward-compatible signature; authorization and balance updates are still
-- performed by the auth.uid()-bound atomic reversal function.
CREATE OR REPLACE FUNCTION public.reverse_payment(
  p_payment_id uuid,p_reversed_by uuid,p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=pg_catalog,public,auth,pg_temp
AS $function$
BEGIN
  PERFORM public.reverse_payment_atomic(p_payment_id,p_reason,gen_random_uuid());
END;
$function$;

-- Compatibility for the deposit application path. It now allocates only to
-- the patient portion and uses the same actor-verified transactional engine.
-- Deposit balance supports compensating application reversals while
-- retaining an auditable append-only ledger.
CREATE OR REPLACE FUNCTION public.get_patient_deposit_balance(p_clinic_id uuid,p_patient_id uuid)
RETURNS numeric
LANGUAGE sql STABLE
SET search_path=pg_catalog,public
AS $deposit_balance$
  SELECT coalesce(sum(
    CASE
      WHEN entry_type='deposit' THEN amount_xaf
      WHEN entry_type='application' THEN -amount_xaf
      WHEN entry_type='application_reversal' THEN amount_xaf
      ELSE 0
    END
  ),0)
  FROM public.patient_deposit_ledger
  WHERE clinic_id=p_clinic_id AND patient_id=p_patient_id
$deposit_balance$;
REVOKE ALL ON FUNCTION public.get_patient_deposit_balance(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_patient_deposit_balance(uuid,uuid) TO authenticated;

-- Deposit funding is a patient payment held as unapplied credit until it
-- is applied to a patient-liability invoice.
CREATE OR REPLACE FUNCTION public.record_patient_deposit_atomic(
  p_clinic_id uuid,
  p_patient_id uuid,
  p_amount_xaf numeric,
  p_method text,
  p_notes text,
  p_operation_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public,auth,pg_temp
AS $function$
DECLARE
  v_uid uuid:=auth.uid();
  v_staff_id uuid;
  v_role text;
  v_payment_id uuid;
  v_shift_id uuid;
  v_payload jsonb;
  v_hash text;
  v_existing public.payment_operation_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR p_clinic_id IS NULL OR p_patient_id IS NULL
     OR p_operation_id IS NULL OR p_amount_xaf IS NULL OR p_amount_xaf<=0
     OR p_method NOT IN ('cash','momo','orange_money') THEN
    RAISE EXCEPTION 'Authenticated actor, patient, positive deposit, supported method and operation ID are required' USING ERRCODE='42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('deposit:'||p_clinic_id::text||':'||p_patient_id::text,0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text||':'||p_operation_id::text,0)
  );

  SELECT s.id,coalesce(s.active_role,s.role)::text
    INTO v_staff_id,v_role
  FROM public.staff s JOIN public.clinics c ON c.id=s.clinic_id
  WHERE s.auth_user_id=v_uid AND s.clinic_id=p_clinic_id
    AND s.is_active AND c.is_active
  ORDER BY s.id LIMIT 1 FOR SHARE OF s,c;
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'No active staff membership in this clinic' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.patients WHERE id=p_patient_id AND clinic_id=p_clinic_id) THEN
    RAISE EXCEPTION 'Patient does not belong to this clinic' USING ERRCODE='42501';
  END IF;

  v_payload:=jsonb_build_object('operation_type','deposit_funding','patient_id',p_patient_id,
    'amount',round(p_amount_xaf,2),'method',p_method,'notes',nullif(trim(p_notes),''));
  v_hash:=encode(pg_catalog.sha256(convert_to(v_payload::text,'UTF8')),'hex');
  SELECT * INTO v_existing FROM public.payment_operation_requests
  WHERE clinic_id=p_clinic_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF v_existing.operation_type<>'deposit_funding' OR v_existing.actor_staff_id<>v_staff_id
       OR v_existing.request_hash<>v_hash THEN
      RAISE EXCEPTION 'Operation ID was already used with a different actor or deposit';
    END IF;
    RETURN v_existing.payment_id;
  END IF;
  IF v_role NOT IN ('admin','receptionist','billing_clerk') THEN
    RAISE EXCEPTION 'Your active role is not authorized to record patient deposits' USING ERRCODE='42501';
  END IF;

  SELECT id INTO v_shift_id FROM public.cashier_shifts
  WHERE staff_id=v_staff_id AND status='open'
  ORDER BY opened_at DESC LIMIT 1;

  INSERT INTO public.payments(
    clinic_id,invoice_id,patient_id,insurer_id,payer_type,total_amount_xaf,
    unapplied_amount_xaf,received_by,cashier_shift_id,status
  ) VALUES(p_clinic_id,NULL,p_patient_id,NULL,'patient',p_amount_xaf,p_amount_xaf,v_staff_id,v_shift_id,'completed')
  RETURNING id INTO v_payment_id;

  INSERT INTO public.payment_splits(payment_id,method,amount_xaf)
  VALUES(v_payment_id,p_method::public.payment_method,p_amount_xaf);

  INSERT INTO public.patient_deposit_ledger(
    clinic_id,patient_id,entry_type,amount_xaf,payment_id,method,staff_id,notes
  ) VALUES(p_clinic_id,p_patient_id,'deposit',p_amount_xaf,v_payment_id,p_method,v_staff_id,nullif(trim(p_notes),''));

  INSERT INTO public.payment_operation_requests(
    clinic_id,operation_id,operation_type,actor_staff_id,request_hash,payment_id
  ) VALUES(p_clinic_id,p_operation_id,'deposit_funding',v_staff_id,v_hash,v_payment_id);

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(p_clinic_id,v_staff_id,'billing.patient_deposit_received','payment',v_payment_id,
    jsonb_build_object('patient_id',p_patient_id,'amount_xaf',p_amount_xaf,'method',p_method,
      'operation_id',p_operation_id));
  RETURN v_payment_id;
END;
$function$;

-- Applying a deposit creates exactly one ordinary patient payment with one
-- receipt and multiple allocations, then consumes the deposit ledger balance.
CREATE OR REPLACE FUNCTION public.apply_patient_deposit_atomic(
  p_clinic_id uuid,
  p_patient_id uuid,
  p_invoice_id uuid,
  p_amount_xaf numeric,
  p_operation_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public,auth,pg_temp
AS $function$
DECLARE
  v_uid uuid:=auth.uid();
  v_staff_id uuid;
  v_role text;
  v_invoice record;
  v_charge_ids uuid[];
  v_available numeric(12,2);
  v_payment_id uuid;
  v_payload jsonb;
  v_hash text;
  v_existing public.payment_operation_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR p_clinic_id IS NULL OR p_patient_id IS NULL OR p_invoice_id IS NULL
     OR p_operation_id IS NULL OR p_amount_xaf IS NULL OR p_amount_xaf<=0 THEN
    RAISE EXCEPTION 'Authenticated actor, patient, invoice, positive amount and operation ID are required' USING ERRCODE='42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('deposit:'||p_clinic_id::text||':'||p_patient_id::text,0)
  );
  PERFORM 1 FROM public.patient_deposit_ledger
  WHERE clinic_id=p_clinic_id AND patient_id=p_patient_id
  ORDER BY created_at,id FOR UPDATE;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text||':'||p_operation_id::text,0)
  );

  SELECT s.id,coalesce(s.active_role,s.role)::text
    INTO v_staff_id,v_role
  FROM public.staff s JOIN public.clinics c ON c.id=s.clinic_id
  WHERE s.auth_user_id=v_uid AND s.clinic_id=p_clinic_id
    AND s.is_active AND c.is_active
  ORDER BY s.id LIMIT 1 FOR SHARE OF s,c;
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'No active staff membership in this clinic' USING ERRCODE='42501'; END IF;

  v_payload:=jsonb_build_object('operation_type','deposit_application','patient_id',p_patient_id,
    'invoice_id',p_invoice_id,'amount',round(p_amount_xaf,2));
  v_hash:=encode(pg_catalog.sha256(convert_to(v_payload::text,'UTF8')),'hex');
  SELECT * INTO v_existing FROM public.payment_operation_requests
  WHERE clinic_id=p_clinic_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF v_existing.operation_type<>'deposit_application' OR v_existing.actor_staff_id<>v_staff_id
       OR v_existing.request_hash<>v_hash THEN
      RAISE EXCEPTION 'Operation ID was already used with a different actor or deposit application';
    END IF;
    RETURN v_existing.payment_id;
  END IF;
  IF v_role NOT IN ('admin','receptionist','billing_clerk') THEN
    RAISE EXCEPTION 'Your active role is not authorized to apply patient deposits' USING ERRCODE='42501';
  END IF;

  SELECT i.id,i.clinic_id,i.patient_id INTO v_invoice
  FROM public.invoices i
  WHERE i.id=p_invoice_id AND i.clinic_id=p_clinic_id AND i.patient_id=p_patient_id
  FOR UPDATE;
  IF v_invoice.id IS NULL THEN RAISE EXCEPTION 'Invoice does not belong to this patient in this clinic' USING ERRCODE='42501'; END IF;

  v_available:=public.get_patient_deposit_balance(p_clinic_id,p_patient_id);
  IF p_amount_xaf>v_available THEN
    RAISE EXCEPTION 'Cannot apply % FCFA; only % FCFA is available in deposit',p_amount_xaf,v_available;
  END IF;

  SELECT array_agg(sc.id ORDER BY sc.created_at,sc.id) INTO v_charge_ids
  FROM public.invoice_items ii
  JOIN public.service_charges sc ON sc.id=ii.service_charge_id
  WHERE ii.invoice_id=p_invoice_id AND sc.clinic_id=p_clinic_id AND sc.patient_id=p_patient_id
    AND sc.status<>'void' AND NOT sc.payment_reconciliation_required
    AND greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)>0;
  IF coalesce(cardinality(v_charge_ids),0)=0 THEN
    RAISE EXCEPTION 'Invoice has no eligible outstanding patient balance';
  END IF;

  PERFORM pg_catalog.set_config('app.allow_deposit_split','on',true);
  v_payment_id:=public.collect_patient_payment(
    p_patient_id,v_charge_ids,p_amount_xaf,
    jsonb_build_array(jsonb_build_object('method','deposit','amount',p_amount_xaf)),
    gen_random_uuid()
  );
  PERFORM pg_catalog.set_config('app.allow_deposit_split','off',true);

  INSERT INTO public.patient_deposit_ledger(
    clinic_id,patient_id,entry_type,amount_xaf,invoice_id,payment_id,method,staff_id,notes
  ) VALUES(p_clinic_id,p_patient_id,'application',p_amount_xaf,p_invoice_id,v_payment_id,
    'deposit',v_staff_id,'Applied to invoice from patient deposit');

  -- Allocate historical deposit consumption FIFO to the source deposit
  -- receipts so their unapplied-credit balances always equal the ledger.
  WITH deposits AS (
    SELECT id,payment_id,amount_xaf,
      sum(amount_xaf) OVER(ORDER BY created_at,id) AS cumulative_end,
      coalesce(sum(amount_xaf) OVER(ORDER BY created_at,id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS cumulative_start
    FROM public.patient_deposit_ledger
    WHERE clinic_id=p_clinic_id AND patient_id=p_patient_id AND entry_type='deposit'
  ), applied AS (
    SELECT coalesce(sum(CASE WHEN entry_type='application' THEN amount_xaf
                             WHEN entry_type='application_reversal' THEN -amount_xaf
                             ELSE 0 END),0) total_applied
    FROM public.patient_deposit_ledger
    WHERE clinic_id=p_clinic_id AND patient_id=p_patient_id

  ), remaining AS (
    SELECT payment_id,
      greatest(cumulative_end-applied.total_applied,0)
       -greatest(cumulative_start-applied.total_applied,0) AS balance
    FROM deposits CROSS JOIN applied
    WHERE payment_id IS NOT NULL
  )
  UPDATE public.payments p SET unapplied_amount_xaf=remaining.balance
  FROM remaining WHERE p.id=remaining.payment_id;

  INSERT INTO public.payment_operation_requests(
    clinic_id,operation_id,operation_type,actor_staff_id,request_hash,payment_id
  ) VALUES(p_clinic_id,p_operation_id,'deposit_application',v_staff_id,v_hash,v_payment_id);

  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(p_clinic_id,v_staff_id,'billing.patient_deposit_applied','payment',v_payment_id,
    jsonb_build_object('patient_id',p_patient_id,'invoice_id',p_invoice_id,
      'amount_xaf',p_amount_xaf,'operation_id',p_operation_id));
  RETURN v_payment_id;
END;
$function$;

-- Preserve old RPC signatures while routing them through the authenticated
-- deposit transactions. Legacy callers receive no caller-selected staff power.
CREATE OR REPLACE FUNCTION public.record_patient_deposit(
  p_clinic_id uuid,p_patient_id uuid,p_amount_xaf numeric,p_method text,p_received_by uuid,p_notes text DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,auth,pg_temp
AS $function$
BEGIN
  RETURN public.record_patient_deposit_atomic(p_clinic_id,p_patient_id,p_amount_xaf,p_method,p_notes,gen_random_uuid());
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_deposit_to_invoice(
  p_clinic_id uuid,p_patient_id uuid,p_invoice_id uuid,p_amount_xaf numeric,p_applied_by uuid
)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public,auth,pg_temp
AS $function$
BEGIN
  RETURN public.apply_patient_deposit_atomic(p_clinic_id,p_patient_id,p_invoice_id,p_amount_xaf,gen_random_uuid());
END;
$function$;

-- A deposit application is not a second cash receipt. Exclude its
-- internal 'deposit' tender from revenue; the original funding receipt is
-- already recognized under the actual cash/mobile-money method.
CREATE OR REPLACE VIEW public.daily_revenue_by_method
WITH (security_invoker=true)
AS
SELECT clinic_id,revenue_date,method,sum(total_xaf) AS total_xaf
FROM (
  SELECT p.clinic_id,
    date(timezone('Africa/Douala',p.created_at)) AS revenue_date,
    ps.method,
    ps.amount_xaf AS total_xaf
  FROM public.payments p
  JOIN public.payment_splits ps ON ps.payment_id=p.id
  WHERE p.status='completed' AND ps.method<>'deposit'
  UNION ALL
  SELECT pos.clinic_id,
    date(timezone('Africa/Douala',pos.created_at)) AS revenue_date,
    pos.payment_method AS method,
    pos.total_amount_xaf AS total_xaf
  FROM public.pos_sales pos
  WHERE pos.status::text='completed'
) combined
GROUP BY clinic_id,revenue_date,method;

REVOKE ALL ON public.daily_revenue_by_method FROM PUBLIC,anon;
GRANT SELECT ON public.daily_revenue_by_method TO authenticated;

-- Cashier queue is a patient-receivable queue. Insurer remittances must
-- never reduce what the patient owes; held legacy charges stay out of collection.
CREATE OR REPLACE FUNCTION public.cashier_queue_summary(p_clinic_id uuid)
RETURNS TABLE(
  patient_id uuid,
  patient_name text,
  patient_code text,
  item_count bigint,
  total_xaf numeric,
  paid_xaf numeric,
  balance_xaf numeric,
  has_emergency boolean,
  invoice_ids uuid[],
  charges_json jsonb
)
LANGUAGE sql STABLE
SET search_path=pg_catalog,public
AS $cashier_queue$
  SELECT
    p.id,
    p.full_name,
    p.patient_code,
    count(sc.id),
    sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))),
    sum(sc.patient_paid_xaf),
    sum(greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)),
    bool_or(coalesce(v.is_emergency,false)),
    array_agg(DISTINCT ii.invoice_id) FILTER (WHERE ii.invoice_id IS NOT NULL),
    jsonb_agg(
      jsonb_build_object(
        'id',sc.id,
        'invoice_id',ii.invoice_id,
        'description',sc.description,
        'category',sc.category,
        'amount',coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0)),
        'paid',sc.patient_paid_xaf,
        'balance',greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0),
        'invoiced',(ii.invoice_id IS NOT NULL),
        'visit_date',v.created_at,
        'visit_status',v.status,
        'insurer_owes',greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0),
        'payment_reconciliation_required',coalesce(sc.payment_reconciliation_required,false)
      ) ORDER BY sc.created_at ASC
    )
  FROM public.service_charges sc
  JOIN public.patients p ON p.id=sc.patient_id
  LEFT JOIN public.visits v ON v.id=sc.visit_id
  LEFT JOIN public.invoice_items ii ON ii.service_charge_id=sc.id
  WHERE sc.clinic_id=p_clinic_id
    AND sc.status IN ('pending','partial')
    AND NOT coalesce(sc.payment_reconciliation_required,false)
    AND greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)>0
  GROUP BY p.id,p.full_name,p.patient_code
  HAVING sum(greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0))>0
  ORDER BY sum(greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)) DESC
$cashier_queue$;

REVOKE ALL ON FUNCTION public.cashier_queue_summary(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cashier_queue_summary(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_payment(
  p_invoice_id uuid,
  p_total_amount_xaf numeric,
  p_received_by uuid,
  p_splits jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, auth, pg_temp
AS $function$
DECLARE
  v_patient_id uuid;
  v_charge_ids uuid[];
BEGIN
  SELECT i.patient_id,array_agg(ii.service_charge_id ORDER BY ii.service_charge_id)
    INTO v_patient_id,v_charge_ids
  FROM public.invoices i
  JOIN public.invoice_items ii ON ii.invoice_id=i.id
  JOIN public.service_charges sc ON sc.id=ii.service_charge_id
  WHERE i.id=p_invoice_id AND NOT sc.payment_reconciliation_required
    AND greatest(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,0)>0
  GROUP BY i.patient_id;
  IF v_patient_id IS NULL OR coalesce(cardinality(v_charge_ids),0)=0 THEN
    RAISE EXCEPTION 'Invoice has no payable service charges';
  END IF;
  RETURN public.collect_patient_payment(
    v_patient_id,v_charge_ids,p_total_amount_xaf,p_splits,gen_random_uuid()
  );
END;
$function$;

-- Legacy insurance entry point is retained as a safe wrapper for any older
-- server action, but the updated app sends its stable operation UUID directly.
CREATE OR REPLACE FUNCTION public.record_claim_payment(
  p_clinic_id uuid,p_claim_id uuid,p_amount_received_xaf numeric,p_received_by uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, auth, pg_temp
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.insurance_claims
    WHERE id=p_claim_id AND clinic_id=p_clinic_id
  ) THEN RAISE EXCEPTION 'Insurance claim not found in this clinic'; END IF;
  PERFORM public.record_insurance_claim_payment(p_claim_id,p_amount_received_xaf,gen_random_uuid());
END;
$function$;

-- Invoice creation remains gross for transparent statements, while the
-- patient/insurer receivable split is stored explicitly at invoice level.
CREATE OR REPLACE FUNCTION public.open_invoice_for_charge(p_service_charge_id uuid,p_created_by uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE
  v_charge public.service_charges%ROWTYPE;
  v_invoice_id uuid;
  v_existing_invoice_id uuid;
  v_link_count integer;
  v_patient numeric(12,2);
  v_insurer numeric(12,2);
  v_gross numeric(12,2);
  v_patient_paid numeric(12,2);
  v_insurer_paid numeric(12,2);
BEGIN
  SELECT * INTO v_charge FROM public.service_charges WHERE id=p_service_charge_id FOR UPDATE;
  IF NOT FOUND OR v_charge.status='void' THEN RAISE EXCEPTION 'Service charge not found or void'; END IF;
  SELECT count(*),min(invoice_id::text)::uuid INTO v_link_count,v_existing_invoice_id
  FROM public.invoice_items WHERE service_charge_id=p_service_charge_id;
  IF v_link_count>1 THEN RAISE EXCEPTION 'Service charge is linked to multiple invoices; manual reconciliation is required'; END IF;
  IF v_link_count=1 THEN RETURN v_existing_invoice_id; END IF;
  IF v_charge.payment_reconciliation_required THEN
    RAISE EXCEPTION 'This charge is held for legacy payment reconciliation';
  END IF;

  v_insurer:=coalesce(v_charge.insurer_portion_xaf,0);
  v_patient:=coalesce(v_charge.patient_portion_xaf,greatest(v_charge.amount_xaf-v_insurer,0));
  v_gross:=v_patient+v_insurer;
  v_patient_paid:=coalesce(v_charge.patient_paid_xaf,0);
  v_insurer_paid:=coalesce(v_charge.insurer_paid_xaf,0);
  IF v_gross<=0 THEN RAISE EXCEPTION 'Service charge has no billable amount'; END IF;

  INSERT INTO public.invoices(
    clinic_id,patient_id,visit_id,total_amount_xaf,amount_paid_xaf,status,
    patient_total_xaf,insurer_total_xaf,patient_paid_xaf,insurer_paid_xaf,created_by
  ) VALUES (
    v_charge.clinic_id,v_charge.patient_id,v_charge.visit_id,v_gross,v_patient_paid+v_insurer_paid,
    CASE WHEN v_patient_paid>=v_patient AND v_insurer_paid>=v_insurer THEN 'paid'::public.invoice_status
         WHEN v_patient_paid>0 OR v_insurer_paid>0 THEN 'partial'::public.invoice_status
         ELSE 'unpaid'::public.invoice_status END,
    v_patient,v_insurer,v_patient_paid,v_insurer_paid,p_created_by
  ) RETURNING id INTO v_invoice_id;
  INSERT INTO public.invoice_items(invoice_id,service_charge_id,amount_xaf)
  VALUES(v_invoice_id,p_service_charge_id,v_gross);
  RETURN v_invoice_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.open_invoice_for_charges(p_service_charge_ids uuid[],p_created_by uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE
  v_invoice_id uuid;
  v_clinic_id uuid;
  v_patient_id uuid;
  v_visit_id uuid;
  v_gross numeric(12,2);
  v_patient numeric(12,2);
  v_insurer numeric(12,2);
  v_patient_paid numeric(12,2);
  v_insurer_paid numeric(12,2);
  v_count integer;
  v_link_count integer;
  v_linked_invoice_count integer;
  v_existing_invoice_id uuid;
BEGIN
  IF p_service_charge_ids IS NULL OR cardinality(p_service_charge_ids)=0 THEN
    RAISE EXCEPTION 'No charges provided';
  END IF;
  IF cardinality(p_service_charge_ids)<>(SELECT count(DISTINCT id) FROM unnest(p_service_charge_ids) x(id)) THEN
    RAISE EXCEPTION 'Duplicate service charge IDs are not allowed';
  END IF;
  PERFORM 1 FROM public.service_charges sc WHERE sc.id=ANY(p_service_charge_ids) ORDER BY sc.id FOR UPDATE;
  SELECT count(*),count(DISTINCT invoice_id),min(invoice_id::text)::uuid
    INTO v_link_count,v_linked_invoice_count,v_existing_invoice_id
  FROM public.invoice_items WHERE service_charge_id=ANY(p_service_charge_ids);
  IF v_link_count>0 THEN
    IF v_link_count=cardinality(p_service_charge_ids) AND v_linked_invoice_count=1 THEN
      RETURN v_existing_invoice_id;
    END IF;
    RAISE EXCEPTION 'Selected charges are only partially linked or span multiple invoices; manual reconciliation is required';
  END IF;
  IF EXISTS(
    SELECT 1 FROM public.service_charges sc
    WHERE sc.id=ANY(p_service_charge_ids) AND sc.payment_reconciliation_required
  ) THEN RAISE EXCEPTION 'One or more charges are held for legacy payment reconciliation'; END IF;

  SELECT min(sc.clinic_id::text)::uuid,min(sc.patient_id::text)::uuid,min(sc.visit_id::text)::uuid,
         sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))
             +coalesce(sc.insurer_portion_xaf,0)),
         sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))),
         sum(coalesce(sc.insurer_portion_xaf,0)),
         sum(coalesce(sc.patient_paid_xaf,0)),sum(coalesce(sc.insurer_paid_xaf,0)),count(*)
    INTO v_clinic_id,v_patient_id,v_visit_id,v_gross,v_patient,v_insurer,v_patient_paid,v_insurer_paid,v_count
  FROM public.service_charges sc
  WHERE sc.id=ANY(p_service_charge_ids) AND sc.status<>'void'
  HAVING count(*)=cardinality(p_service_charge_ids)
     AND count(DISTINCT sc.clinic_id)=1 AND count(DISTINCT sc.patient_id)=1
     AND count(DISTINCT sc.visit_id)<=1
     AND (count(sc.visit_id)=0 OR count(sc.visit_id)=count(*));
  IF v_count IS NULL THEN RAISE EXCEPTION 'All charges must belong to one patient, clinic and encounter'; END IF;
  IF v_gross<=0 THEN RAISE EXCEPTION 'Selected charges have no billable amount'; END IF;

  INSERT INTO public.invoices(
    clinic_id,patient_id,visit_id,total_amount_xaf,amount_paid_xaf,status,
    patient_total_xaf,insurer_total_xaf,patient_paid_xaf,insurer_paid_xaf,created_by
  ) VALUES(v_clinic_id,v_patient_id,v_visit_id,v_gross,v_patient_paid+v_insurer_paid,
    CASE WHEN v_patient_paid>=v_patient AND v_insurer_paid>=v_insurer THEN 'paid'::public.invoice_status
         WHEN v_patient_paid>0 OR v_insurer_paid>0 THEN 'partial'::public.invoice_status
         ELSE 'unpaid'::public.invoice_status END,
    v_patient,v_insurer,v_patient_paid,v_insurer_paid,p_created_by)
  RETURNING id INTO v_invoice_id;
  INSERT INTO public.invoice_items(invoice_id,service_charge_id,amount_xaf)
  SELECT v_invoice_id,sc.id,
    coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))
      +coalesce(sc.insurer_portion_xaf,0)
  FROM public.service_charges sc
  WHERE sc.id=ANY(p_service_charge_ids);
  RETURN v_invoice_id;
END;
$function$;

-- New claims include only the remaining insurer receivable, not the original
-- insurer portion already paid.
CREATE OR REPLACE FUNCTION public.create_insurance_claim(
  p_clinic_id uuid,p_insurer_id uuid,p_created_by uuid
)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE v_claim_id uuid; v_claim_number text; v_total numeric(12,2);
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.insurers WHERE id=p_insurer_id AND clinic_id=p_clinic_id) THEN
    RAISE EXCEPTION 'Insurer does not belong to this clinic';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text||'_claim',0)
  );
  SELECT coalesce(sum(greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)),0)
    INTO v_total
  FROM public.service_charges sc
  WHERE sc.clinic_id=p_clinic_id AND sc.insurer_id=p_insurer_id AND sc.status<>'void'
    AND NOT sc.payment_reconciliation_required
    AND greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)>0
    AND NOT EXISTS(SELECT 1 FROM public.insurance_claim_items ici WHERE ici.service_charge_id=sc.id);
  IF v_total<=0 THEN RAISE EXCEPTION 'No unclaimed insurer balance exists for this insurer'; END IF;
  v_claim_number:=public.generate_next_claim_number(p_clinic_id);
  INSERT INTO public.insurance_claims(clinic_id,insurer_id,claim_number,total_claimed_xaf,created_by)
  VALUES(p_clinic_id,p_insurer_id,v_claim_number,v_total,p_created_by) RETURNING id INTO v_claim_id;
  INSERT INTO public.insurance_claim_items(claim_id,service_charge_id,amount_xaf)
  SELECT v_claim_id,sc.id,greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)
  FROM public.service_charges sc
  WHERE sc.clinic_id=p_clinic_id AND sc.insurer_id=p_insurer_id AND sc.status<>'void'
    AND NOT sc.payment_reconciliation_required
    AND greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)>0
    AND NOT EXISTS(SELECT 1 FROM public.insurance_claim_items ici WHERE ici.service_charge_id=sc.id);
  INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  VALUES(p_clinic_id,p_created_by,'insurance.claim_created','insurance_claim',v_claim_id,
    jsonb_build_object('claim_number',v_claim_number,'total_xaf',v_total));
  RETURN v_claim_id;
END;
$function$;

-- Lab allocations only clear the patient-facing test when the patient portion
-- is fully settled; a partial payment must not mark the test as paid.

-- Insurance aging is based on unpaid insurer liability, not the original
-- coverage amount.
CREATE OR REPLACE FUNCTION public.insurance_aging_summary(p_clinic_id uuid)
RETURNS TABLE(insurer_id uuid,insurer_name text,claimed_xaf numeric,unclaimed_xaf numeric,
 total_owed_xaf numeric,bucket_0_30 numeric,bucket_31_60 numeric,bucket_61_90 numeric,
 bucket_90_plus numeric,oldest_days integer)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $function$
WITH receivables AS (
  SELECT claim.insurer_id,
    greatest(least(coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf)-sc.insurer_paid_xaf,0) AS amount,
    'claimed'::text kind,
    greatest(0,current_date-date(timezone('Africa/Douala',coalesce(claim.submitted_at,claim.created_at)))) AS age_days
  FROM public.insurance_claim_items ici
  JOIN public.insurance_claims claim ON claim.id=ici.claim_id
  JOIN public.service_charges sc ON sc.id=ici.service_charge_id
  WHERE claim.clinic_id=p_clinic_id AND claim.status IN ('submitted','under_review','approved','partially_approved')
    AND sc.status<>'void' AND NOT sc.payment_reconciliation_required
  UNION ALL
  SELECT sc.insurer_id,greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0),
    'unclaimed'::text,
    greatest(0,current_date-date(timezone('Africa/Douala',sc.created_at)))
  FROM public.service_charges sc
  WHERE sc.clinic_id=p_clinic_id AND sc.insurer_id IS NOT NULL AND NOT sc.payment_reconciliation_required AND coalesce(sc.insurer_portion_xaf,0)>0
    AND greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)>0
    AND NOT EXISTS(SELECT 1 FROM public.insurance_claim_items ici WHERE ici.service_charge_id=sc.id)
)
SELECT i.id,i.name,
  coalesce(sum(r.amount) FILTER(WHERE r.kind='claimed'),0),
  coalesce(sum(r.amount) FILTER(WHERE r.kind='unclaimed'),0),
  coalesce(sum(r.amount),0),
  coalesce(sum(r.amount) FILTER(WHERE r.age_days<=30),0),
  coalesce(sum(r.amount) FILTER(WHERE r.age_days BETWEEN 31 AND 60),0),
  coalesce(sum(r.amount) FILTER(WHERE r.age_days BETWEEN 61 AND 90),0),
  coalesce(sum(r.amount) FILTER(WHERE r.age_days>90),0),
  coalesce(max(r.age_days),0)
FROM public.insurers i JOIN receivables r ON r.insurer_id=i.id
WHERE i.clinic_id=p_clinic_id
GROUP BY i.id,i.name HAVING coalesce(sum(r.amount),0)>0
ORDER BY coalesce(sum(r.amount),0) DESC
$function$;

CREATE OR REPLACE FUNCTION public.insurance_aging_detail(p_clinic_id uuid,p_insurer_id uuid)
RETURNS TABLE(service_charge_id uuid,patient_name text,patient_code text,description text,
 category text,insurer_owes_xaf numeric,kind text,claim_number text,claim_status text,
 age_days integer,charge_date timestamptz)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $function$
  SELECT sc.id,p.full_name,p.patient_code,sc.description,sc.category::text,
    greatest(least(coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf)-sc.insurer_paid_xaf,0),
    'claimed'::text,claim.claim_number,claim.status,
    greatest(0,current_date-date(timezone('Africa/Douala',coalesce(claim.submitted_at,claim.created_at)))),
    sc.created_at
  FROM public.insurance_claim_items ici
  JOIN public.insurance_claims claim ON claim.id=ici.claim_id
  JOIN public.service_charges sc ON sc.id=ici.service_charge_id
  JOIN public.patients p ON p.id=sc.patient_id
  WHERE claim.clinic_id=p_clinic_id AND claim.insurer_id=p_insurer_id
    AND claim.status IN ('submitted','under_review','approved','partially_approved')
    AND sc.status<>'void' AND NOT sc.payment_reconciliation_required
    AND greatest(least(coalesce(sc.insurer_portion_xaf,0),ici.amount_xaf)-sc.insurer_paid_xaf,0)>0
  UNION ALL
  SELECT sc.id,p.full_name,p.patient_code,sc.description,sc.category::text,
    greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0),
    'unclaimed'::text,null,null,
    greatest(0,current_date-date(timezone('Africa/Douala',sc.created_at))),sc.created_at
  FROM public.service_charges sc
  JOIN public.patients p ON p.id=sc.patient_id
  WHERE sc.clinic_id=p_clinic_id AND sc.insurer_id=p_insurer_id AND NOT sc.payment_reconciliation_required
    AND greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)>0
    AND NOT EXISTS(SELECT 1 FROM public.insurance_claim_items ici WHERE ici.service_charge_id=sc.id)
  ORDER BY 10 DESC
$function$;

CREATE OR REPLACE FUNCTION public.cashier_queue_summary(p_clinic_id uuid)
RETURNS TABLE(
 patient_id uuid,patient_name text,patient_code text,item_count bigint,total_xaf numeric,
 paid_xaf numeric,balance_xaf numeric,has_emergency boolean,invoice_ids uuid[],charges_json jsonb
)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $function$
SELECT p.id,p.full_name,p.patient_code,count(sc.id),
 sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))),sum(sc.patient_paid_xaf),
 sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf),
 bool_or(coalesce(v.is_emergency,false)),
 array_agg(DISTINCT ii.invoice_id) FILTER(WHERE ii.invoice_id IS NOT NULL),
 jsonb_agg(jsonb_build_object(
   'id',sc.id,'invoice_id',ii.invoice_id,'description',sc.description,'category',sc.category,
   'amount',coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0)),'paid',sc.patient_paid_xaf,
   'balance',coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf,
   'invoiced',(ii.invoice_id IS NOT NULL),'visit_date',v.created_at,'visit_status',v.status,
   'insurer_owes',greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)
 ) ORDER BY sc.created_at ASC)
FROM public.service_charges sc
JOIN public.patients p ON p.id=sc.patient_id
LEFT JOIN public.visits v ON v.id=sc.visit_id
LEFT JOIN public.invoice_items ii ON ii.service_charge_id=sc.id
WHERE sc.clinic_id=p_clinic_id AND sc.status IN ('pending','partial')
 AND NOT sc.payment_reconciliation_required
 AND coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf>0
GROUP BY p.id,p.full_name,p.patient_code
HAVING sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf)>0
ORDER BY sum(coalesce(sc.patient_portion_xaf,greatest(sc.amount_xaf-coalesce(sc.insurer_portion_xaf,0),0))-sc.patient_paid_xaf) DESC
$function$;

REVOKE ALL ON FUNCTION public.collect_patient_payment(uuid,uuid[],numeric,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.collect_patient_payment(uuid,uuid[],numeric,jsonb,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_insurance_claim_payment(uuid,numeric,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_insurance_claim_payment(uuid,numeric,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.reverse_payment_atomic(uuid,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reverse_payment_atomic(uuid,text,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.reverse_payment(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reverse_payment(uuid,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.record_patient_deposit_atomic(uuid,uuid,numeric,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_patient_deposit_atomic(uuid,uuid,numeric,text,text,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.apply_patient_deposit_atomic(uuid,uuid,uuid,numeric,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.apply_patient_deposit_atomic(uuid,uuid,uuid,numeric,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_patient_deposit(uuid,uuid,numeric,text,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_patient_deposit(uuid,uuid,numeric,text,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.apply_deposit_to_invoice(uuid,uuid,uuid,numeric,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.apply_deposit_to_invoice(uuid,uuid,uuid,numeric,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_payment(uuid,numeric,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_payment(uuid,numeric,uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.record_claim_payment(uuid,uuid,numeric,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_claim_payment(uuid,uuid,numeric,uuid) TO authenticated;

COMMENT ON FUNCTION public.collect_patient_payment(uuid,uuid[],numeric,jsonb,uuid) IS
'Atomic patient collection: one payment, one receipt, multiple same-patient charge allocations; actor bound to auth.uid; idempotent by clinic and operation UUID.';
COMMENT ON FUNCTION public.record_insurance_claim_payment(uuid,numeric,uuid) IS
'Atomic insurer claim remittance: one insurer payment and receipt with multiple insurer allocations; actor bound to auth.uid; idempotent by clinic and operation UUID.';
COMMENT ON FUNCTION public.record_patient_deposit_atomic(uuid,uuid,numeric,text,text,uuid) IS
'Atomic, actor-bound and idempotent patient deposit funding; records one payment receipt and matching deposit ledger credit.';
COMMENT ON FUNCTION public.apply_patient_deposit_atomic(uuid,uuid,uuid,numeric,uuid) IS
'Atomic, actor-bound and idempotent patient deposit application; creates one patient payment with multiple invoice allocations and consumes deposit credit FIFO.';

NOTIFY pgrst,'reload schema';
