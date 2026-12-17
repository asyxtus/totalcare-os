-- Remove the routine second-person verification gate from laboratory results.
-- Critical-result alerts must become visible as soon as a result is recorded.
-- Keep the existing RPC return shape (verified_at) for API compatibility, but
-- return the actual recorded_at timestamp. The function remains invoker-security.
CREATE OR REPLACE FUNCTION public.critical_results_pending_review(p_clinic_id uuid)
RETURNS TABLE (
  result_id uuid,
  patient_id uuid,
  patient_name text,
  test_name text,
  result_display text,
  verified_at timestamptz,
  is_admitted boolean,
  admission_id uuid
)
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    lr.id,
    p.id,
    p.full_name,
    COALESCE(lp.name_fr, ltc.name_fr, loi.external_test_name, 'Test'),
    COALESCE(lr.numeric_value::text, lr.qualitative_value),
    lr.recorded_at,
    (a.id IS NOT NULL),
    a.id
  FROM public.lab_results lr
  JOIN public.lab_order_items loi ON loi.id = lr.lab_order_item_id
  JOIN public.lab_orders lo ON lo.id = loi.lab_order_id
  JOIN public.visits v ON v.id = lo.visit_id
  JOIN public.patients p ON p.id = v.patient_id
  LEFT JOIN public.lab_panels lp ON lp.id = loi.lab_panel_id
  LEFT JOIN public.lab_test_catalog ltc ON ltc.id = loi.lab_test_catalog_id
  LEFT JOIN public.admissions a ON a.visit_id = v.id AND a.status = 'admitted'
  WHERE lr.clinic_id = p_clinic_id
    AND lr.is_critical = true
    AND lr.acknowledged_at IS NULL
  ORDER BY lr.recorded_at ASC
$function$;
