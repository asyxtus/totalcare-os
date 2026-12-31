-- Snapshot the physical package contents on each prescription item so later
-- catalogue edits cannot rewrite the meaning of historical dispensing records.
alter table public.prescription_items
  add column if not exists product_content_quantity_snapshot numeric(12,3),
  add column if not exists product_content_unit_snapshot text;

update public.prescription_items pi
set product_content_quantity_snapshot=p.dispensing_content_quantity,
    product_content_unit_snapshot=p.dispensing_content_unit
from public.products p
where p.id=pi.product_id
  and (pi.product_content_quantity_snapshot is null or pi.product_content_unit_snapshot is null);

create or replace function public.validate_prescription_item_administration_unit()
returns trigger
language plpgsql
set search_path=pg_catalog,public
as $function$
declare v_content_quantity numeric(12,3); v_content_unit text;
begin
  if new.product_id is not null then
    select dispensing_content_quantity,dispensing_content_unit
      into v_content_quantity,v_content_unit
    from public.products where id=new.product_id;
    if v_content_quantity is null or v_content_unit is null then
      raise exception 'Medication product packaging unit is not configured';
    end if;
    if new.administration_unit is not null
       and lower(trim(v_content_unit))<>lower(trim(new.administration_unit)) then
      raise exception 'Administration unit (%) must match the product stock-content unit (%)',new.administration_unit,v_content_unit;
    end if;
    new.product_content_quantity_snapshot:=v_content_quantity;
    new.product_content_unit_snapshot:=v_content_unit;
  end if;
  return new;
end;
$function$;

create or replace function public.guard_medication_administration_supply_capacity()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public
as $function$
declare
  v_content_quantity numeric(12,3); v_content_unit text;
  v_available numeric(14,3); v_used numeric(14,3);
begin
  if new.status<>'administered' then return new; end if;
  select coalesce(pi.product_content_quantity_snapshot,p.dispensing_content_quantity),
         coalesce(pi.product_content_unit_snapshot,p.dispensing_content_unit)
    into v_content_quantity,v_content_unit
  from public.prescription_items pi
  left join public.products p on p.id=pi.product_id
  where pi.id=new.prescription_item_id and pi.product_id is not null;
  if not found then return new; end if;
  if v_content_quantity is null then raise exception 'Product dispensing content is not configured'; end if;
  if lower(trim(coalesce(new.administration_unit,'')))<>lower(trim(v_content_unit)) then
    raise exception 'Administered quantity unit (%) does not match prescribed package-content unit (%)',new.administration_unit,v_content_unit;
  end if;

  select coalesce(sum(dr.quantity_dispensed*v_content_quantity),0) into v_available
  from public.dispensing_records dr
  where dr.prescription_item_id=new.prescription_item_id and dr.admission_id=new.admission_id
    and dr.patient_supplied=false;

  select coalesce(sum(
    case
      when c.correction_kind='void' then 0
      when c.correction_kind='amend' then case when c.corrected_status='administered' then coalesce(c.corrected_quantity,0) else 0 end
      else case when ma.status='administered' then coalesce(ma.administration_quantity,0) else 0 end
    end
  ),0) into v_used
  from public.medication_administrations ma
  left join lateral (
    select c.* from public.medication_administration_corrections c
    where c.medication_administration_id=ma.id
    order by c.created_at desc,c.id desc limit 1
  ) c on true
  where ma.prescription_item_id=new.prescription_item_id and ma.admission_id=new.admission_id;

  if v_used+coalesce(new.administration_quantity,0)>v_available then
    raise exception 'Administered quantity exceeds issued supply: % % used of % % issued',
      v_used+coalesce(new.administration_quantity,0),v_content_unit,v_available,v_content_unit;
  end if;
  return new;
end;
$function$;

create or replace function public.guard_medication_administration_correction_capacity()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public
as $function$
declare
  v_item_id uuid; v_admission_id uuid;
  v_content_quantity numeric(12,3); v_content_unit text;
  v_available numeric(14,3); v_used_other numeric(14,3);
begin
  if new.correction_kind<>'amend' or new.corrected_status<>'administered' then return new; end if;
  select ma.prescription_item_id,ma.admission_id,
         coalesce(pi.product_content_quantity_snapshot,p.dispensing_content_quantity),
         coalesce(pi.product_content_unit_snapshot,p.dispensing_content_unit)
    into v_item_id,v_admission_id,v_content_quantity,v_content_unit
  from public.medication_administrations ma
  join public.prescription_items pi on pi.id=ma.prescription_item_id
  left join public.products p on p.id=pi.product_id
  where ma.id=new.medication_administration_id;
  if v_item_id is null then return new; end if;

  if lower(trim(coalesce(new.corrected_unit,'')))<>lower(trim(v_content_unit)) then
    raise exception 'Corrected administration unit (%) does not match prescribed package-content unit (%)',new.corrected_unit,v_content_unit;
  end if;

  select coalesce(sum(dr.quantity_dispensed*v_content_quantity),0) into v_available
  from public.dispensing_records dr
  where dr.prescription_item_id=v_item_id and dr.admission_id=v_admission_id and dr.patient_supplied=false;

  select coalesce(sum(
    case
      when c.correction_kind='void' then 0
      when c.correction_kind='amend' then case when c.corrected_status='administered' then coalesce(c.corrected_quantity,0) else 0 end
      else case when ma.status='administered' then coalesce(ma.administration_quantity,0) else 0 end
    end
  ),0) into v_used_other
  from public.medication_administrations ma
  left join lateral (
    select c.* from public.medication_administration_corrections c
    where c.medication_administration_id=ma.id
    order by c.created_at desc,c.id desc limit 1
  ) c on true
  where ma.prescription_item_id=v_item_id and ma.admission_id=v_admission_id
    and ma.id<>new.medication_administration_id;

  if v_used_other+new.corrected_quantity>v_available then
    raise exception 'Corrected administered quantity would exceed issued supply';
  end if;
  return new;
end;
$function$;
