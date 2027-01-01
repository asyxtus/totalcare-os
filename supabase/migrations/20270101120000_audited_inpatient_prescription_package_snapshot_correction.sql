-- Audited correction of an active inpatient prescription's package-content snapshot.
-- This is intentionally separate from MAR correction: no administration record is changed.
create or replace function public.correct_inpatient_prescription_package_snapshot(
  p_clinic_id uuid,
  p_prescription_item_id uuid,
  p_corrected_by uuid,
  p_content_quantity numeric,
  p_content_unit text,
  p_administration_quantity numeric,
  p_administration_unit text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_actor record;
  v_item record;
  v_admission_id uuid;
  v_audit_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;

  select s.id, s.clinic_id, coalesce(s.active_role, s.role)::text effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.id <> p_corrected_by then raise exception 'Correcting staff must match the signed-in user'; end if;
  if v_actor.clinic_id <> p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.effective_role not in ('admin', 'doctor') then
    raise exception 'Only a doctor or administrator may correct an inpatient prescription package snapshot';
  end if;
  if p_content_quantity is null or p_content_quantity <= 0
     or nullif(trim(coalesce(p_content_unit, '')), '') is null
     or p_administration_quantity is null or p_administration_quantity <= 0
     or nullif(trim(coalesce(p_administration_unit, '')), '') is null then
    raise exception 'Enter valid package contents and per-dose administration quantity and unit';
  end if;
  if lower(trim(p_content_unit)) <> lower(trim(p_administration_unit)) then
    raise exception 'The per-dose administration unit must match the package-content unit';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'A specific correction reason is required';
  end if;

  select pi.id, pi.prescription_id, pi.product_id, pi.product_content_quantity_snapshot,
         pi.product_content_unit_snapshot, pi.administration_quantity, pi.administration_unit,
         p.name product_name, p.dispensing_content_quantity, p.dispensing_content_unit,
         pr.visit_id, pr.clinic_id
    into v_item
  from public.prescription_items pi
  join public.prescriptions pr on pr.id = pi.prescription_id
  join public.products p on p.id = pi.product_id
  where pi.id = p_prescription_item_id
    and pr.clinic_id = v_actor.clinic_id
    and p.clinic_id = v_actor.clinic_id
    and p.is_active = true
  for update of pi, p;

  if v_item.id is null then raise exception 'Active prescription item and product not found'; end if;

  select a.id into v_admission_id
  from public.admissions a
  where a.visit_id = v_item.visit_id
    and a.clinic_id = v_actor.clinic_id
    and a.status = 'admitted'
  order by a.admitted_at desc
  limit 1
  for update;

  if v_admission_id is null then raise exception 'This correction is limited to a currently admitted patient'; end if;

  if v_item.dispensing_content_quantity <> p_content_quantity
     or lower(trim(v_item.dispensing_content_unit)) <> lower(trim(p_content_unit)) then
    raise exception 'Update the product catalogue package contents first; current catalogue is % % per stock unit',
      v_item.dispensing_content_quantity, v_item.dispensing_content_unit;
  end if;

  if exists (
    select 1 from public.medication_administrations ma
    where ma.prescription_item_id = p_prescription_item_id
      and ma.admission_id = v_admission_id
  ) then
    raise exception 'Package snapshot cannot be corrected after any MAR entry exists; use the prescription amendment workflow';
  end if;

  if not exists (
    select 1 from public.dispensing_records dr
    where dr.prescription_item_id = p_prescription_item_id
      and dr.admission_id = v_admission_id
      and dr.patient_supplied = false
      and dr.quantity_dispensed > 0
  ) then
    raise exception 'No clinic-issued supply is linked to this prescription item';
  end if;

  update public.prescription_items
  set product_content_quantity_snapshot = p_content_quantity,
      product_content_unit_snapshot = trim(p_content_unit),
      administration_quantity = p_administration_quantity,
      administration_unit = trim(p_administration_unit)
  where id = p_prescription_item_id;

  insert into public.audit_log(clinic_id, staff_id, action, entity_type, entity_id, details)
  values (
    v_actor.clinic_id,
    v_actor.id,
    'inpatient.prescription_package_snapshot_corrected',
    'prescription_item',
    p_prescription_item_id,
    jsonb_build_object(
      'admission_id', v_admission_id,
      'product_name', v_item.product_name,
      'previous_content_quantity', v_item.product_content_quantity_snapshot,
      'previous_content_unit', v_item.product_content_unit_snapshot,
      'new_content_quantity', p_content_quantity,
      'new_content_unit', trim(p_content_unit),
      'previous_administration_quantity', v_item.administration_quantity,
      'previous_administration_unit', v_item.administration_unit,
      'new_administration_quantity', p_administration_quantity,
      'new_administration_unit', trim(p_administration_unit),
      'reason', trim(p_reason),
      'stock_and_dispensing_unchanged', true
    )
  )
  returning id into v_audit_id;

  return v_audit_id;
end;
$$;

revoke all on function public.correct_inpatient_prescription_package_snapshot(uuid, uuid, uuid, numeric, text, numeric, text, text) from public, anon;
grant execute on function public.correct_inpatient_prescription_package_snapshot(uuid, uuid, uuid, numeric, text, numeric, text, text) to authenticated;
