-- Restore the simple prescription-linked MAR workflow.
-- Emergency stock remains managed separately; MAR recording no longer requires
-- a stock-location issue, package-content configuration, or a generated schedule.
-- Historical stock, dispensing, schedule, and MAR rows are intentionally retained.

drop trigger if exists medication_administration_supply_capacity_guard on public.medication_administrations;
drop trigger if exists medication_administration_correction_capacity_guard on public.medication_administration_corrections;
drop trigger if exists prescription_item_administration_unit_guard on public.prescription_items;
drop trigger if exists inpatient_fixed_frequency_schedule_guard on public.prescription_items;

create or replace function public.record_medication_administration(
  p_clinic_id uuid,
  p_prescription_item_id uuid,
  p_admission_id uuid,
  p_administered_by uuid,
  p_status text,
  p_notes text,
  p_administered_dose text,
  p_administered_route text,
  p_schedule_id uuid default null,
  p_administration_quantity numeric default null,
  p_administration_unit text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_admission record;
  v_item record;
  v_schedule record;
  v_id uuid;
  v_dose text;
  v_route text;
  v_dispensing_record_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;

  select s.id, s.clinic_id, coalesce(s.active_role, s.role)::text effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id <> p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.id <> p_administered_by then raise exception 'Administering staff must match the signed-in user'; end if;
  if v_actor.effective_role not in ('admin', 'nurse', 'doctor') then
    raise exception 'Only authorized clinical staff may record medication administration';
  end if;
  if p_status not in ('administered', 'refused', 'missed') then raise exception 'Invalid administration status'; end if;

  select * into v_admission
  from public.admissions
  where id = p_admission_id and clinic_id = v_actor.clinic_id and status = 'admitted'
  for update;
  if v_admission.id is null then raise exception 'Admission not found, or the patient is not currently admitted'; end if;

  select pi.id, pi.prescription_id, pi.product_id, pi.dose, pi.route,
         pi.administration_quantity, pi.administration_unit, pr.visit_id, pr.clinic_id
    into v_item
  from public.prescription_items pi
  join public.prescriptions pr on pr.id = pi.prescription_id
  where pi.id = p_prescription_item_id
    and pr.clinic_id = v_actor.clinic_id
    and pr.visit_id = v_admission.visit_id
  for update of pi;
  if v_item.id is null then raise exception 'Medication order does not belong to this admission'; end if;

  -- A schedule may be supplied for older scheduled prescriptions, but it is
  -- never required. New administrations use the direct prescription-linked MAR.
  if p_schedule_id is not null then
    select * into v_schedule
    from public.medication_dose_schedule ds
    where ds.id = p_schedule_id
      and ds.clinic_id = v_actor.clinic_id
      and ds.admission_id = p_admission_id
      and ds.prescription_item_id = p_prescription_item_id
    for update;
    if v_schedule.id is null then raise exception 'Scheduled dose does not belong to this medication and admission'; end if;
    if v_schedule.status <> 'pending' then raise exception 'This scheduled dose has already been recorded or is no longer pending'; end if;
  end if;

  v_dose := nullif(trim(p_administered_dose), '');
  v_route := nullif(trim(p_administered_route), '');

  if p_status = 'administered' then
    if v_dose is null or v_route is null then raise exception 'Record the actual administered dose and route'; end if;
    if v_item.route is not null and lower(trim(v_item.route)) <> lower(v_route) then
      raise exception 'Administration route differs from the prescription; obtain a doctor-authorized prescription change first';
    end if;
  else
    if length(trim(coalesce(p_notes, ''))) < 3 then
      raise exception 'A reason is required for a refused, missed or held dose';
    end if;
  end if;

  -- Link an existing dispensing record when present, without making it a
  -- prerequisite for recording administration.
  select dr.id into v_dispensing_record_id
  from public.dispensing_records dr
  where dr.prescription_item_id = p_prescription_item_id
    and dr.admission_id = p_admission_id
    and dr.patient_supplied = false
  order by dr.dispensed_at asc, dr.id asc
  limit 1
  for update;

  insert into public.medication_administrations(
    clinic_id, prescription_item_id, admission_id, administered_by, status, notes,
    dispensing_record_id, administered_dose, administered_route, schedule_id,
    administration_quantity, administration_unit
  ) values (
    v_actor.clinic_id, p_prescription_item_id, p_admission_id, v_actor.id, p_status,
    nullif(trim(p_notes), ''), case when p_status = 'administered' then v_dispensing_record_id else null end,
    v_dose, v_route, p_schedule_id,
    case when p_status = 'administered' then p_administration_quantity else null end,
    case when p_status = 'administered' then nullif(trim(p_administration_unit), '') else null end
  ) returning id into v_id;

  if p_schedule_id is not null then
    update public.medication_dose_schedule
    set status = p_status, medication_administration_id = v_id
    where id = p_schedule_id;
  end if;

  insert into public.audit_log(clinic_id, staff_id, action, entity_type, entity_id, details)
  values (
    v_actor.clinic_id, v_actor.id, 'inpatient.medication_administration_recorded',
    'medication_administration', v_id,
    jsonb_build_object(
      'admission_id', p_admission_id,
      'prescription_item_id', p_prescription_item_id,
      'schedule_id', p_schedule_id,
      'dispensing_record_id', v_dispensing_record_id,
      'status', p_status,
      'administered_dose', v_dose,
      'administered_route', v_route,
      'administration_quantity', p_administration_quantity,
      'administration_unit', p_administration_unit,
      'notes', p_notes
    )
  );
  return v_id;
end;
$function$;

revoke all on function public.record_medication_administration(uuid, uuid, uuid, uuid, text, text, text, text, uuid, numeric, text) from public, anon;
grant execute on function public.record_medication_administration(uuid, uuid, uuid, uuid, text, text, text, text, uuid, numeric, text) to authenticated;

notify pgrst, 'reload schema';
