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
    b.id,
    p.id,
    p.name,
    b.batch_number,
    b.expiry_date,
    public.batch_quantity_at_location(b.id, sl.id)::integer,
    p.sale_price_xaf,
    sl.id,
    sl.name,
    sl.location_type
  from public.stock_locations sl
  join public.batches b on b.clinic_id = sl.clinic_id
  join public.products p on p.id = b.product_id and p.clinic_id = sl.clinic_id
  where sl.clinic_id = p_clinic_id
    and sl.id = p_location_id
    and sl.is_active = true
    and p.is_active = true
    and b.status = 'active'
    and b.expiry_date >= current_date
    and public.batch_quantity_at_location(b.id, sl.id) > 0
  order by b.expiry_date asc, b.received_at asc, p.name;
$function$;

revoke all on function public.get_stock_location_batches(uuid,uuid) from public, anon;
grant execute on function public.get_stock_location_batches(uuid,uuid) to authenticated;
