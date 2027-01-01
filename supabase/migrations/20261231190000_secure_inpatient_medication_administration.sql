-- Secure inpatient prescribing and medication administration from ward/emergency stock.
-- The existing stock-transfer and issue RPCs remain the source of stock movements.

alter table public.medication_administrations
  add column if not exists dispensing_record_id uuid
    references public.dispensing_records(id) on delete restrict,
  add column if not exists administered_dose text,
  add column if not exists administered_route text;

create index if not exists medication_administrations_dispensing_record_idx
  on public.medication_administrations (dispensing_record_id)
  where dispensing_record_id is not null;

-- Existing historical rows may predate the dispensing link. Enforce the link
-- for all new administered rows without invalidating historical records.
alter table public.medication_administrations
  drop constraint if exists medication_administrations_administered_supply_required;
alter table public.medication_administrations
  add constraint medication_administrations_administered_supply_required
  check (status <> 'administered' or dispensing_record_id is not null) not valid;

-- Only the authenticated RPC may write a MAR entry. This prevents a client
-- from spoofing administered_by or bypassing the supply-quantity checks.
revoke insert, update, delete on public.medication_administrations from anon, authenticated;
grant select on public.medication_administrations to authenticated;

drop function if exists public.record_medication_administration(uuid,uuid,uuid,uuid,text,text);

create or replace function public.record_medication_administration(
  p_clinic_id uuid,
  p_prescription_item_id uuid,
  p_admission_id uuid,
  p_administered_by uuid,
  p_status text,
  p_notes text,
  p_administered_dose text,
  p_administered_route text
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
  v_supply record;
  v_locked_supply record;
  v_administered_count integer;
  v_supply_administered_count integer;
  v_dispensing_record_id uuid;
  v_id uuid;
  v_dose text;
  v_route text;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;

  select s.id, s.clinic_id, coalesce(s.active_role,s.role)::text as effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id <> p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.id <> p_administered_by then raise exception 'Administering staff must match the signed-in user'; end if;
  if v_actor.effective_role not in ('admin','nurse','doctor') then
    raise exception 'Only authorized clinical staff may record medication administration';
  end if;

  if p_status not in ('administered','refused','missed') then
    raise exception 'Invalid administration status: %', p_status;
  end if;

  select a.* into v_admission
  from public.admissions a
  where a.id = p_admission_id
    and a.clinic_id = v_actor.clinic_id
    and a.status = 'admitted'
  for update;

  if v_admission.id is null then
    raise exception 'Admission not found, or the patient is not currently admitted';
  end if;

  select pi.id, pi.prescription_id, pi.product_id, pi.dose, pi.route,
         pr.visit_id, pr.clinic_id
    into v_item
  from public.prescription_items pi
  join public.prescriptions pr on pr.id = pi.prescription_id
  where pi.id = p_prescription_item_id
    and pr.clinic_id = v_actor.clinic_id
    and pr.visit_id = v_admission.visit_id
  for update of pi;

  if v_item.id is null then
    raise exception 'Medication order does not belong to this admission';
  end if;

  if p_status = 'administered' then
    v_dose := nullif(trim(p_administered_dose),'');
    v_route := nullif(trim(p_administered_route),'');

    if v_dose is null then raise exception 'Record the actual administered dose'; end if;
    if v_route is null then raise exception 'Record the actual administration route'; end if;
    if v_item.route is not null and lower(trim(v_item.route)) <> lower(v_route) then
      raise exception 'Administration route differs from the prescription; obtain a doctor-authorized prescription change first';
    end if;

    select count(*) into v_administered_count
    from public.medication_administrations ma
    where ma.prescription_item_id = p_prescription_item_id
      and ma.status = 'administered';

    for v_supply in
      select dr.id
      from public.dispensing_records dr
      where dr.prescription_item_id = p_prescription_item_id
        and dr.admission_id = p_admission_id
        and dr.patient_supplied = false
      order by dr.dispensed_at asc, dr.id asc
    loop
      select dr.* into v_locked_supply
      from public.dispensing_records dr
      where dr.id = v_supply.id
      for update;

      select count(*) into v_supply_administered_count
      from public.medication_administrations ma
      where ma.dispensing_record_id = v_locked_supply.id
        and ma.status = 'administered';

      if v_supply_administered_count < v_locked_supply.quantity_dispensed then
        v_dispensing_record_id := v_locked_supply.id;
        exit;
      end if;
    end loop;

    if v_dispensing_record_id is null then
      raise exception 'No unconsumed medication supply is available for this prescription. Issue medication from ward or emergency stock first.';
    end if;
  else
    if length(trim(coalesce(p_notes,''))) < 3 then
      raise exception 'A reason is required for a refused or missed dose';
    end if;
    v_dose := nullif(trim(p_administered_dose),'');
    v_route := nullif(trim(p_administered_route),'');
  end if;

  insert into public.medication_administrations (
    clinic_id, prescription_item_id, admission_id, administered_by,
    status, notes, dispensing_record_id, administered_dose, administered_route
  ) values (
    v_actor.clinic_id, p_prescription_item_id, p_admission_id, v_actor.id,
    p_status, nullif(trim(p_notes),''), v_dispensing_record_id, v_dose, v_route
  )
  returning id into v_id;

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (
    v_actor.clinic_id, v_actor.id, 'inpatient.medication_administration_recorded',
    'medication_administration', v_id,
    jsonb_build_object(
      'admission_id', p_admission_id,
      'prescription_item_id', p_prescription_item_id,
      'dispensing_record_id', v_dispensing_record_id,
      'status', p_status,
      'administered_dose', v_dose,
      'administered_route', v_route,
      'notes', p_notes
    )
  );

  return v_id;
end;
$function$;

revoke all on function public.record_medication_administration(uuid,uuid,uuid,uuid,text,text,text,text) from public, anon;
grant execute on function public.record_medication_administration(uuid,uuid,uuid,uuid,text,text,text,text) to authenticated;

-- A MAR entry is a clinical record, not an editable stock counter. Corrections
-- must be appended as a separate audited workflow rather than overwriting history.
create or replace function public.prevent_medication_administration_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  raise exception 'Medication administration records are immutable; record a correction through an audited correction workflow';
end;
$function$;

drop trigger if exists medication_administration_immutable on public.medication_administrations;
create trigger medication_administration_immutable
before update or delete on public.medication_administrations
for each row execute function public.prevent_medication_administration_mutation();

revoke all on function public.prevent_medication_administration_mutation() from public, anon, authenticated;

-- Bind inpatient prescription authorship to the authenticated doctor/admin.
create or replace function public.create_inpatient_prescription(
  p_clinic_id uuid,
  p_admission_id uuid,
  p_prescribed_by uuid,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_admission record;
  v_consultation_id uuid;
  v_prescription_id uuid;
  v_item jsonb;
  v_product_id uuid;
  v_quantity integer;
  v_name text;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;

  select s.id, s.clinic_id, coalesce(s.active_role,s.role)::text as effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id <> p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.id <> p_prescribed_by then raise exception 'Prescribing doctor must match the signed-in user'; end if;
  if v_actor.effective_role not in ('admin','doctor') then
    raise exception 'Only a doctor or administrator may create an inpatient prescription';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    raise exception 'Prescription must contain between 1 and 30 medication items';
  end if;

  select * into v_admission
  from public.admissions
  where id = p_admission_id
    and clinic_id = v_actor.clinic_id
    and status = 'admitted'
  for update;

  if v_admission.id is null then
    raise exception 'Admission not found, or the patient is not currently admitted';
  end if;

  select id into v_consultation_id
  from public.consultations
  where visit_id = v_admission.visit_id
  order by started_at desc
  limit 1;

  insert into public.prescriptions (clinic_id, visit_id, consultation_id, doctor_id)
  values (v_actor.clinic_id, v_admission.visit_id, v_consultation_id, v_actor.id)
  returning id into v_prescription_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_product_id := nullif(v_item->>'product_id','')::uuid;
    v_name := nullif(trim(v_item->>'freetext_name'),'');
    v_quantity := nullif(v_item->>'quantity','')::integer;

    if v_product_id is null and v_name is null then
      raise exception 'Each prescription item requires a product or free-text medication name';
    end if;
    if v_quantity is null or v_quantity <= 0 then
      raise exception 'Each prescription item requires a positive quantity';
    end if;

    if v_product_id is not null and not exists (
      select 1 from public.products p
      where p.id = v_product_id and p.clinic_id = v_actor.clinic_id and p.is_active = true
    ) then
      raise exception 'Selected medication product is inactive or does not belong to this clinic';
    end if;

    insert into public.prescription_items (
      prescription_id, product_id, drug_name_freetext, dose, route,
      frequency, duration_days, instructions, quantity_prescribed
    ) values (
      v_prescription_id, v_product_id, v_name,
      nullif(trim(v_item->>'dose'),''), nullif(trim(v_item->>'route'),''),
      nullif(trim(v_item->>'frequency'),''),
      nullif(v_item->>'duration_days','')::integer,
      nullif(trim(v_item->>'instructions'),''), v_quantity
    );
  end loop;

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (
    v_actor.clinic_id, v_actor.id, 'admission.prescription_ordered',
    'admission', p_admission_id,
    jsonb_build_object('prescription_id', v_prescription_id, 'item_count', jsonb_array_length(p_items))
  );

  return v_prescription_id;
end;
$function$;

revoke all on function public.create_inpatient_prescription(uuid,uuid,uuid,jsonb) from public, anon;
grant execute on function public.create_inpatient_prescription(uuid,uuid,uuid,jsonb) to authenticated;
