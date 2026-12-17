-- Payer attribution belongs to each allocation (a payment may contain split
-- allocations); use payment_allocations.payer_type for the running account.
create or replace function public.get_inpatient_running_account(p_clinic_id uuid,p_admission_id uuid)
returns table(
 service_charge_id uuid,service_date date,created_at timestamptz,category text,description text,
 amount_xaf numeric,patient_paid_xaf numeric,insurer_paid_xaf numeric,outstanding_xaf numeric,status text
) language sql stable security invoker set search_path=pg_catalog,public,auth as $$
 select sc.id,sc.service_date,sc.created_at,sc.category,sc.description,sc.amount_xaf,
  coalesce(pa.patient_paid,0)::numeric,coalesce(pa.insurer_paid,0)::numeric,
  greatest(0,sc.amount_xaf-coalesce(pa.patient_paid,0)-coalesce(pa.insurer_paid,0))::numeric,sc.status::text
 from public.admissions a
 join public.service_charges sc on sc.clinic_id=a.clinic_id and sc.patient_id=a.patient_id and sc.visit_id=a.visit_id
 left join lateral (
  select sum(case when al.payer_type='patient' then al.amount_xaf else 0 end) patient_paid,
   sum(case when al.payer_type='insurer' then al.amount_xaf else 0 end) insurer_paid
  from public.payment_allocations al join public.payments p on p.id=al.payment_id
  where al.service_charge_id=sc.id and p.status='completed'
 ) pa on true
 where a.id=p_admission_id and a.clinic_id=p_clinic_id
  and p_clinic_id=public.current_staff_clinic_id()
  and sc.created_at>=coalesce(a.admitted_at,a.bed_assigned_at,a.recommended_at)
 order by sc.created_at,sc.id;
$$;
revoke all on function public.get_inpatient_running_account(uuid,uuid) from public,anon;
grant execute on function public.get_inpatient_running_account(uuid,uuid) to authenticated;
