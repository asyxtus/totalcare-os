-- Configure the physical contents of each stock unit and enforce cumulative dose capacity.
alter table public.products
  add column if not exists dispensing_content_quantity numeric(12,3) not null default 1,
  add column if not exists dispensing_content_unit text not null default 'unit';

update public.products
set dispensing_content_unit = coalesce(nullif(trim(unit),''),'unit')
where dispensing_content_unit='unit';

alter table public.products
  drop constraint if exists products_dispensing_content_quantity_check;
alter table public.products
  add constraint products_dispensing_content_quantity_check
  check (dispensing_content_quantity > 0 and length(trim(dispensing_content_unit)) > 0);

create or replace function public.validate_prescription_item_administration_unit()
returns trigger
language plpgsql
set search_path=pg_catalog,public
as $function$
declare v_content_unit text;
begin
  if new.product_id is not null and new.administration_unit is not null then
    select dispensing_content_unit into v_content_unit
    from public.products where id=new.product_id;
    if v_content_unit is null then raise exception 'Medication product packaging unit is not configured'; end if;
    if lower(trim(v_content_unit))<>lower(trim(new.administration_unit)) then
      raise exception 'Administration unit (%) must match the product stock-content unit (%)',new.administration_unit,v_content_unit;
    end if;
  end if;
  return new;
end;
$function$;
drop trigger if exists prescription_item_administration_unit_guard on public.prescription_items;
create trigger prescription_item_administration_unit_guard
before insert or update of product_id,administration_unit on public.prescription_items
for each row execute function public.validate_prescription_item_administration_unit();

create or replace function public.guard_medication_administration_supply_capacity()
returns trigger
language plpgsql
security definer
set search_path=pg_catalog,public
as $function$
declare
  v_product_id uuid;
  v_content_quantity numeric(12,3);
  v_content_unit text;
  v_available numeric(14,3);
  v_used numeric(14,3);
begin
  if new.status<>'administered' then return new; end if;
  select pi.product_id into v_product_id
  from public.prescription_items pi where pi.id=new.prescription_item_id;
  if v_product_id is null then return new; end if;

  select p.dispensing_content_quantity,p.dispensing_content_unit
    into v_content_quantity,v_content_unit
  from public.products p where p.id=v_product_id and p.clinic_id=new.clinic_id;
  if v_content_quantity is null then raise exception 'Product dispensing content is not configured'; end if;
  if lower(trim(coalesce(new.administration_unit,'')))<>lower(trim(v_content_unit)) then
    raise exception 'Administered quantity unit (%) does not match product content unit (%)',new.administration_unit,v_content_unit;
  end if;

  select coalesce(sum(dr.quantity_dispensed*v_content_quantity),0)
    into v_available
  from public.dispensing_records dr
  where dr.prescription_item_id=new.prescription_item_id
    and dr.admission_id=new.admission_id
    and dr.patient_supplied=false;

  select coalesce(sum(
    case
      when c.correction_kind='void' then 0
      when c.correction_kind='amend' then case when c.corrected_status='administered' then coalesce(c.corrected_quantity,0) else 0 end
      else case when ma.status='administered' then coalesce(ma.administration_quantity,0) else 0 end
    end
  ),0)
  into v_used
  from public.medication_administrations ma
  left join lateral (
    select c.* from public.medication_administration_corrections c
    where c.medication_administration_id=ma.id
    order by c.created_at desc,c.id desc limit 1
  ) c on true
  where ma.prescription_item_id=new.prescription_item_id
    and ma.admission_id=new.admission_id;

  if v_used+coalesce(new.administration_quantity,0)>v_available then
    raise exception 'Administered quantity exceeds issued supply: % % used of % % issued',
      v_used+coalesce(new.administration_quantity,0),v_content_unit,v_available,v_content_unit;
  end if;
  return new;
end;
$function$;
drop trigger if exists medication_administration_supply_capacity_guard on public.medication_administrations;
create trigger medication_administration_supply_capacity_guard
before insert on public.medication_administrations
for each row execute function public.guard_medication_administration_supply_capacity();

create or replace function public.guard_medication_administration_correction_capacity()
returns trigger
language plpgsql
security definer
set search_path=pg_catalog,public
as $function$
declare
  v_item_id uuid;
  v_admission_id uuid;
  v_clinic_id uuid;
  v_product_id uuid;
  v_content_quantity numeric(12,3);
  v_content_unit text;
  v_available numeric(14,3);
  v_used_other numeric(14,3);
begin
  if new.correction_kind<>'amend' or new.corrected_status<>'administered' then return new; end if;
  select ma.prescription_item_id,ma.admission_id,ma.clinic_id,pi.product_id
    into v_item_id,v_admission_id,v_clinic_id,v_product_id
  from public.medication_administrations ma
  join public.prescription_items pi on pi.id=ma.prescription_item_id
  where ma.id=new.medication_administration_id;
  if v_product_id is null then return new; end if;

  select dispensing_content_quantity,dispensing_content_unit
    into v_content_quantity,v_content_unit
  from public.products where id=v_product_id and clinic_id=v_clinic_id;
  if lower(trim(coalesce(new.corrected_unit,'')))<>lower(trim(v_content_unit)) then
    raise exception 'Corrected administration unit (%) does not match product content unit (%)',new.corrected_unit,v_content_unit;
  end if;

  select coalesce(sum(dr.quantity_dispensed*v_content_quantity),0)
    into v_available
  from public.dispensing_records dr
  where dr.prescription_item_id=v_item_id and dr.admission_id=v_admission_id
    and dr.patient_supplied=false;

  select coalesce(sum(
    case
      when c.correction_kind='void' then 0
      when c.correction_kind='amend' then case when c.corrected_status='administered' then coalesce(c.corrected_quantity,0) else 0 end
      else case when ma.status='administered' then coalesce(ma.administration_quantity,0) else 0 end
    end
  ),0)
  into v_used_other
  from public.medication_administrations ma
  left join lateral (
    select c.* from public.medication_administration_corrections c
    where c.medication_administration_id=ma.id
    order by c.created_at desc,c.id desc limit 1
  ) c on true
  where ma.prescription_item_id=v_item_id
    and ma.admission_id=v_admission_id
    and ma.id<>new.medication_administration_id;

  if v_used_other+new.corrected_quantity>v_available then
    raise exception 'Corrected administered quantity would exceed issued supply';
  end if;
  return new;
end;
$function$;
drop trigger if exists medication_administration_correction_capacity_guard on public.medication_administration_corrections;
create trigger medication_administration_correction_capacity_guard
before insert on public.medication_administration_corrections
for each row execute function public.guard_medication_administration_correction_capacity();

create or replace function public.correct_medication_administration(
  p_clinic_id uuid,
  p_administration_id uuid,
  p_corrected_by uuid,
  p_correction_kind text,
  p_corrected_status text,
  p_corrected_dose text,
  p_corrected_route text,
  p_corrected_quantity numeric,
  p_corrected_unit text,
  p_corrected_notes text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path=pg_catalog,public,auth
as $function$
declare
  v_actor record;
  v_original record;
  v_previous_correction_id uuid;
  v_previous_kind text;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text effective_role
    into v_actor from public.staff s
    where s.auth_user_id=auth.uid() and s.is_active=true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id<>p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.id<>p_corrected_by then raise exception 'Correcting staff must match the signed-in user'; end if;
  if v_actor.effective_role not in ('admin','doctor') then
    raise exception 'Only a doctor or administrator may amend or void a medication administration record';
  end if;
  if length(trim(coalesce(p_reason,'')))<5 then raise exception 'A specific correction reason is required'; end if;
  if p_correction_kind not in ('amend','void') then raise exception 'Invalid correction type'; end if;

  select ma.* into v_original from public.medication_administrations ma
  where ma.id=p_administration_id and ma.clinic_id=v_actor.clinic_id
  for update;
  if v_original.id is null then raise exception 'Medication administration record not found'; end if;
  if not exists(select 1 from public.admissions a where a.id=v_original.admission_id and a.clinic_id=v_actor.clinic_id) then
    raise exception 'Admission does not belong to this clinic';
  end if;

  select c.id,c.correction_kind into v_previous_correction_id,v_previous_kind
  from public.medication_administration_corrections c
  where c.medication_administration_id=p_administration_id
  order by c.created_at desc,c.id desc limit 1;
  if v_previous_kind='void' then raise exception 'This administration record has already been voided'; end if;

  if p_correction_kind='amend' then
    if p_corrected_status not in ('administered','refused','missed') then raise exception 'Select a valid corrected status'; end if;
    if p_corrected_status='administered' and (
      nullif(trim(p_corrected_dose),'') is null or nullif(trim(p_corrected_route),'') is null
      or p_corrected_quantity is null or p_corrected_quantity<=0
      or nullif(trim(p_corrected_unit),'') is null
    ) then raise exception 'An administered correction requires dose, route, quantity and unit'; end if;
    if p_corrected_status<>'administered' and length(trim(coalesce(p_corrected_notes,'')))<3 then
      raise exception 'A reason is required for a corrected refused or missed dose';
    end if;
  end if;

  insert into public.medication_administration_corrections(
    clinic_id,admission_id,medication_administration_id,correction_kind,
    corrected_status,corrected_dose,corrected_route,corrected_quantity,
    corrected_unit,corrected_notes,reason,corrected_by
  ) values(
    v_actor.clinic_id,v_original.admission_id,p_administration_id,p_correction_kind,
    case when p_correction_kind='void' then null else p_corrected_status end,
    case when p_correction_kind='void' then null else nullif(trim(p_corrected_dose),'') end,
    case when p_correction_kind='void' then null else nullif(trim(p_corrected_route),'') end,
    case when p_correction_kind='void' then null else p_corrected_quantity end,
    case when p_correction_kind='void' then null else nullif(trim(p_corrected_unit),'') end,
    case when p_correction_kind='void' then null else nullif(trim(p_corrected_notes),'') end,
    trim(p_reason),v_actor.id
  ) returning id into v_id;

  if v_original.schedule_id is not null then
    update public.medication_dose_schedule ds
    set status=case when p_correction_kind='void' then 'pending' else p_corrected_status end,
        medication_administration_id=case when p_correction_kind='void' then null else p_administration_id end
    where ds.id=v_original.schedule_id
      and ds.medication_administration_id=p_administration_id;
  end if;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_actor.clinic_id,v_actor.id,'inpatient.medication_administration_corrected',
    'medication_administration',p_administration_id,
    jsonb_build_object('correction_id',v_id,'correction_kind',p_correction_kind,
      'corrected_status',p_corrected_status,'reason',p_reason,
      'previous_correction_id',v_previous_correction_id));
  return v_id;
end;
$function$;

revoke all on function public.validate_prescription_item_administration_unit() from public,anon,authenticated;
revoke all on function public.guard_medication_administration_supply_capacity() from public,anon,authenticated;
revoke all on function public.guard_medication_administration_correction_capacity() from public,anon,authenticated;
revoke all on function public.correct_medication_administration(uuid,uuid,uuid,text,text,text,text,numeric,text,text,text) from public,anon;
grant execute on function public.correct_medication_administration(uuid,uuid,uuid,text,text,text,text,numeric,text,text,text) to authenticated;
