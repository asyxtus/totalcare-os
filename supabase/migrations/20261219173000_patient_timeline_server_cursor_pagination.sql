create or replace function public.get_patient_timeline_page(
  p_patient_id uuid,
  p_before_date timestamptz default null,
  p_before_id text default null,
  p_page_size integer default 30
)
returns table (
  event_id text,
  event_date timestamptz,
  category text,
  title text,
  summary text,
  href text,
  emphasis text
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_clinic_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select s.clinic_id into v_clinic_id
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true
  limit 1;

  if v_clinic_id is null then
    raise exception 'Active clinic staff membership required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.patients p
    where p.id = p_patient_id and p.clinic_id = v_clinic_id
  ) then
    raise exception 'Patient not found in current clinic' using errcode = '42501';
  end if;

  if p_page_size is null or p_page_size < 1 or p_page_size > 100 then
    raise exception 'Page size must be between 1 and 100' using errcode = '22023';
  end if;

  return query
  with patient_visits as (
    select v.id from public.visits v
    where v.patient_id = p_patient_id and v.clinic_id = v_clinic_id
  ),
  events as (
    select ('registration-' || p.id::text) as event_id, p.created_at as event_date, 'registration'::text as category,
      'Patient registered'::text as title, 'Patient record created'::text as summary, null::text as href, null::text as emphasis
    from public.patients p where p.id = p_patient_id and p.clinic_id = v_clinic_id
    union all
    select 'visit-' || v.id::text, v.created_at, 'visit', 'Clinic visit',
      concat_ws(' · ', v.visit_reason, v.encounter_type, case when v.is_emergency then 'Emergency' end, v.status::text),
      '/visits/' || v.id::text || '/consultation-note', null::text
    from public.visits v where v.patient_id = p_patient_id and v.clinic_id = v_clinic_id
    union all
    select 'consultation-' || c.id::text, c.started_at, 'consultation', 'Medical consultation',
      concat_ws(' · ', c.diagnosis, c.treatment_plan,
        case when c.doctor_id is not null then 'Doctor: ' || coalesce(s.full_name,'') end,
        case when c.signed_at is not null then 'Signed' else 'Unsigned' end),
      '/visits/' || c.visit_id::text || '/consultation-note', null::text
    from public.consultations c
    left join public.staff s on s.id = c.doctor_id and s.clinic_id = v_clinic_id
    where c.clinic_id = v_clinic_id and c.visit_id in (select id from patient_visits)
    union all
    select 'vitals-' || v.id::text, v.recorded_at, 'vitals', 'Vitals recorded',
      concat_ws(' · ',
        case when v.systolic_bp is not null and v.diastolic_bp is not null then 'BP ' || v.systolic_bp || '/' || v.diastolic_bp || ' mmHg' end,
        case when v.pulse is not null then 'HR ' || v.pulse || ' bpm' end,
        case when v.temperature is not null then 'T ' || v.temperature || ' °C' end,
        case when v.spo2 is not null then 'SpO₂ ' || v.spo2 || '%' end,
        case when v.respiratory_rate is not null then 'RR ' || v.respiratory_rate || '/min' end,
        case when v.weight_kg is not null then 'Weight ' || v.weight_kg || ' kg' end,
        case when v.height_cm is not null then 'Height ' || v.height_cm || ' cm' end),
      null::text, null::text
    from public.vitals v where v.clinic_id = v_clinic_id and v.visit_id in (select id from patient_visits)
    union all
    select 'triage-' || t.id::text, t.created_at, 'triage', 'Triage assessment', coalesce(t.chief_complaint,''),
      null::text, null::text
    from public.triage_assessments t where t.clinic_id = v_clinic_id and t.visit_id in (select id from patient_visits)
    union all
    select 'lab-order-' || o.id::text, o.ordered_at, 'laboratory', 'Laboratory order',
      coalesce((select string_agg(coalesce(tc.name_en, tc.name_fr, i.external_test_name, lp.name_en, lp.name_fr, 'Laboratory test'), ', ' order by i.created_at)
        from public.lab_order_items i
        left join public.lab_test_catalog tc on tc.id = i.lab_test_catalog_id and tc.clinic_id = v_clinic_id
        left join public.lab_panels lp on lp.id = i.lab_panel_id and lp.clinic_id = v_clinic_id
        where i.lab_order_id = o.id and i.clinic_id = v_clinic_id), ''),
      '/laboratory', null::text
    from public.lab_orders o where o.clinic_id = v_clinic_id and o.visit_id in (select id from patient_visits)
    union all
    select 'lab-result-' || r.id::text, r.recorded_at, 'result',
      coalesce(tc.name_en, tc.name_fr, i.external_test_name, lp.name_en, lp.name_fr, 'Laboratory result'),
      concat_ws(' · ',
        case when r.numeric_value is not null then r.numeric_value::text || coalesce(' ' || tc.unit,'') else coalesce(r.qualitative_value,'Result recorded') end,
        case when r.reference_range_low is not null or r.reference_range_high is not null then 'Reference ' || coalesce(r.reference_range_low::text,'—') || '–' || coalesce(r.reference_range_high::text,'—') end,
        case when r.is_critical then 'CRITICAL' when r.is_abnormal then 'Abnormal' end),
      '/clinical-results', case when r.is_critical then 'critical' when r.is_abnormal then 'warning' else null end
    from public.lab_results r
    join public.lab_order_items i on i.id = r.lab_order_item_id and i.clinic_id = v_clinic_id
    join public.lab_orders o on o.id = i.lab_order_id and o.clinic_id = v_clinic_id
    left join public.lab_test_catalog tc on tc.id = coalesce(r.lab_test_catalog_id, i.lab_test_catalog_id) and tc.clinic_id = v_clinic_id
    left join public.lab_panels lp on lp.id = i.lab_panel_id and lp.clinic_id = v_clinic_id
    where r.clinic_id = v_clinic_id and o.visit_id in (select id from patient_visits)
    union all
    select 'imaging-' || o.id::text, o.ordered_at, 'imaging', 'Imaging order',
      concat_ws(' · ', o.clinical_indication, o.status), '/imaging', null::text
    from public.imaging_orders o where o.clinic_id = v_clinic_id and o.visit_id in (select id from patient_visits)
    union all
    select 'imaging-report-' || i.id::text, coalesce(i.reported_at, i.performed_at, i.created_at), 'imaging',
      coalesce(c.name_en, c.name_fr, 'Imaging report'),
      concat_ws(' · ', c.modality, i.report_text, i.status), '/imaging', null::text
    from public.imaging_order_items i
    join public.imaging_orders o on o.id = i.imaging_order_id and o.clinic_id = v_clinic_id
    left join public.imaging_catalog c on c.id = i.imaging_catalog_id and c.clinic_id = v_clinic_id
    where i.clinic_id = v_clinic_id and o.visit_id in (select id from patient_visits)
    union all
    select 'prescription-' || p.id::text, p.created_at, 'medication', 'Prescription',
      concat_ws(' · ', p.status::text, p.notes), null::text, null::text
    from public.prescriptions p where p.clinic_id = v_clinic_id and p.visit_id in (select id from patient_visits)
    union all
    select 'admission-' || a.id::text, a.admitted_at, 'admission', 'Hospital admission',
      concat_ws(' · ', a.admission_number, a.admission_reason, a.status::text), '/admissions/' || a.id::text, null::text
    from public.admissions a where a.clinic_id = v_clinic_id and a.patient_id = p_patient_id
    union all
    select 'discharge-' || a.id::text, a.discharged_at, 'admission', 'Hospital discharge',
      coalesce(a.discharge_outcome,''), '/admissions/' || a.id::text, null::text
    from public.admissions a where a.clinic_id = v_clinic_id and a.patient_id = p_patient_id and a.discharged_at is not null
    union all
    select 'appointment-' || a.id::text, coalesce(a.scheduled_at,a.created_at), 'appointment', 'Appointment',
      concat_ws(' · ', a.reason, a.status), null::text, null::text
    from public.appointments a where a.clinic_id = v_clinic_id and a.patient_id = p_patient_id
    union all
    select 'referral-' || r.id::text, r.created_at, 'referral', 'External referral',
      concat_ws(' · ', r.specialty, r.specialist_name, r.facility_name, r.urgency), null::text, null::text
    from public.external_referrals r where r.clinic_id = v_clinic_id and r.patient_id = p_patient_id
  ),
  filtered as (
    select e.* from events e
    where e.event_date is not null
      and (p_before_date is null or (e.event_date, e.event_id) < (p_before_date, p_before_id))
  )
  select f.event_id, f.event_date, f.category, f.title, f.summary, f.href, f.emphasis
  from filtered f order by f.event_date desc, f.event_id desc
  limit p_page_size + 1;
end;
$$;

revoke all on function public.get_patient_timeline_page(uuid,timestamptz,text,integer) from public, anon;
grant execute on function public.get_patient_timeline_page(uuid,timestamptz,text,integer) to authenticated;
