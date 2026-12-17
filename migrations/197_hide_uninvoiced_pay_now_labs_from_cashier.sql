-- Keep PAY NOW laboratory charges out of the cashier queue until Reception
-- prepares an invoice. Once invoice_items links the charge to an invoice, it
-- becomes visible to Billing for collection. Deferred tests remain hidden
-- until they are reactivated and invoiced. Other charge categories and
-- Charge to Encounter workflows are unchanged.
CREATE OR REPLACE FUNCTION public.cashier_queue_summary(p_clinic_id uuid)
RETURNS TABLE (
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
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    p.id,
    p.full_name,
    p.patient_code,
    count(sc.id),
    sum(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0))),
    sum(sc.patient_paid_xaf),
    sum(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0)) - sc.patient_paid_xaf),
    bool_or(coalesce(v.is_emergency, false)),
    array_agg(DISTINCT ii.invoice_id) FILTER (WHERE ii.invoice_id IS NOT NULL),
    jsonb_agg(
      jsonb_build_object(
        'id', sc.id,
        'invoice_id', ii.invoice_id,
        'description', sc.description,
        'category', sc.category,
        'amount', coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0)),
        'paid', sc.patient_paid_xaf,
        'balance', coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0)) - sc.patient_paid_xaf,
        'invoiced', (ii.invoice_id IS NOT NULL),
        'visit_date', v.created_at,
        'visit_status', v.status,
        'insurer_owes', greatest(coalesce(sc.insurer_portion_xaf, 0) - sc.insurer_paid_xaf, 0)
      )
      ORDER BY sc.created_at ASC
    )
  FROM public.service_charges sc
  JOIN public.patients p ON p.id = sc.patient_id
  LEFT JOIN public.visits v ON v.id = sc.visit_id
  LEFT JOIN public.invoice_items ii ON ii.service_charge_id = sc.id
  WHERE sc.clinic_id = p_clinic_id
    AND sc.status IN ('pending', 'partial')
    AND NOT sc.payment_reconciliation_required
    AND coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0)) - sc.patient_paid_xaf > 0
    AND NOT EXISTS (
      SELECT 1
      FROM public.lab_order_items loi
      WHERE loi.service_charge_id = sc.id
        AND loi.status = 'pending'
        AND loi.billing_status IN ('pending_payment', 'deferred')
        AND NOT EXISTS (
          SELECT 1
          FROM public.invoice_items lab_ii
          WHERE lab_ii.service_charge_id = sc.id
        )
    )
  GROUP BY p.id, p.full_name, p.patient_code
  HAVING sum(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0)) - sc.patient_paid_xaf) > 0
  ORDER BY sum(coalesce(sc.patient_portion_xaf, greatest(sc.amount_xaf - coalesce(sc.insurer_portion_xaf, 0), 0)) - sc.patient_paid_xaf) DESC
$function$;
