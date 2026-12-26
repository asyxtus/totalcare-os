-- Attribute legacy and future pharmacy dispensing to the correct stock location.
-- Patient-supplied items remain outside clinic inventory.

update public.dispensing_records dr
set stock_location_id = sl.id
from public.stock_locations sl
where sl.clinic_id = dr.clinic_id
  and sl.code = 'CENTRAL_PHARMACY'
  and dr.patient_supplied = false
  and dr.stock_location_id is null;

create or replace function public.assign_dispensing_stock_location()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_location_id uuid;
begin
  if new.patient_supplied then
    new.stock_location_id := null;
    new.supply_source := 'patient_supplied';
    return new;
  end if;

  if new.stock_location_id is null then
    select sl.id into v_location_id
    from public.stock_locations sl
    where sl.clinic_id = new.clinic_id
      and sl.code = 'CENTRAL_PHARMACY'
      and sl.is_active = true;
    if v_location_id is null then
      raise exception 'Central pharmacy location is not configured for this clinic';
    end if;
    new.stock_location_id := v_location_id;
    new.supply_source := coalesce(new.supply_source,'central_pharmacy');
  end if;

  if not exists (
    select 1 from public.stock_locations sl
    where sl.id = new.stock_location_id
      and sl.clinic_id = new.clinic_id
      and sl.is_active = true
  ) then
    raise exception 'Dispensing stock location does not belong to this clinic or is inactive';
  end if;

  return new;
end;
$function$;

drop trigger if exists dispensing_stock_location_assignment on public.dispensing_records;
create trigger dispensing_stock_location_assignment
before insert or update of stock_location_id, clinic_id, patient_supplied, supply_source
on public.dispensing_records
for each row execute function public.assign_dispensing_stock_location();

revoke all on function public.assign_dispensing_stock_location() from public, anon, authenticated;

create or replace function public.get_stock_location_inventory(
  p_clinic_id uuid,
  p_product_ids uuid[] default null
)
returns table (
  location_id uuid,
  location_name text,
  location_type text,
  ward_id uuid,
  allow_nurse_issue boolean,
  product_id uuid,
  product_name text,
  available_quantity integer,
  sale_price_xaf numeric,
  is_controlled boolean
)
language sql
stable
set search_path = pg_catalog, public
as $function$
  select
    sl.id, sl.name, sl.location_type, sl.ward_id, sl.allow_nurse_issue,
    p.id, p.name,
    coalesce(sum(public.batch_quantity_at_location(b.id, sl.id)),0)::integer,
    p.sale_price_xaf,
    coalesce(dc.is_controlled,false)
  from public.stock_locations sl
  join public.batches b on b.clinic_id = sl.clinic_id
  join public.products p on p.id = b.product_id and p.clinic_id = sl.clinic_id
  left join public.drug_classes dc on dc.id = p.drug_class_id
  where sl.clinic_id = p_clinic_id
    and sl.is_active = true
    and p.is_active = true
    and b.status = 'active'
    and b.expiry_date >= current_date
    and not exists (
      select 1 from public.batch_recalls br
      where br.batch_id = b.id and br.clinic_id = b.clinic_id and br.status = 'active'
    )
    and (p_product_ids is null or p.id = any(p_product_ids))
  group by sl.id, sl.name, sl.location_type, sl.ward_id, sl.allow_nurse_issue,
           p.id, p.name, p.sale_price_xaf, dc.is_controlled
  having coalesce(sum(public.batch_quantity_at_location(b.id, sl.id)),0) > 0
  order by sl.name, p.name;
$function$;

create or replace function public.get_stock_location_batches(
  p_clinic_id uuid,
  p_location_id uuid
)
returns table (
  batch_id uuid,
  product_id uuid,
  product_name text,
  batch_number text,
  expiry_date date,
  available_quantity integer,
  sale_price_xaf numeric,
  location_id uuid,
  location_name text,
  location_type text
)
language sql
stable
set search_path = pg_catalog, public
as $function$
  select
    b.id, p.id, p.name, b.batch_number, b.expiry_date,
    public.batch_quantity_at_location(b.id, sl.id)::integer,
    p.sale_price_xaf, sl.id, sl.name, sl.location_type
  from public.stock_locations sl
  join public.batches b on b.clinic_id = sl.clinic_id
  join public.products p on p.id = b.product_id and p.clinic_id = sl.clinic_id
  where sl.clinic_id = p_clinic_id
    and sl.id = p_location_id
    and sl.is_active = true
    and p.is_active = true
    and b.status = 'active'
    and b.expiry_date >= current_date
    and not exists (
      select 1 from public.batch_recalls br
      where br.batch_id = b.id and br.clinic_id = b.clinic_id and br.status = 'active'
    )
    and public.batch_quantity_at_location(b.id, sl.id) > 0
  order by b.expiry_date asc, b.received_at asc, p.name;
$function$;

revoke all on function public.get_stock_location_inventory(uuid,uuid[]) from public, anon;
revoke all on function public.get_stock_location_batches(uuid,uuid) from public, anon;
grant execute on function public.get_stock_location_inventory(uuid,uuid[]) to authenticated;
grant execute on function public.get_stock_location_batches(uuid,uuid) to authenticated;
