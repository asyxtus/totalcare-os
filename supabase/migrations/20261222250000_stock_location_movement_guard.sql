-- Serialize batch movement writes and block use of actively recalled batches.
-- This is a forward-only safety guard across pharmacy, ward, emergency and POS movements.

create or replace function public.guard_stock_movement_location()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_batch record;
  v_available integer;
  v_is_recalled boolean;
begin
  select b.id, b.clinic_id, b.status, b.expiry_date
    into v_batch
  from public.batches b
  where b.id = new.batch_id and b.clinic_id = new.clinic_id
  for update;

  if v_batch.id is null then
    raise exception 'Stock movement batch does not belong to this clinic';
  end if;

  if new.stock_location_id is null or not exists (
    select 1 from public.stock_locations sl
    where sl.id = new.stock_location_id
      and sl.clinic_id = new.clinic_id
      and sl.is_active = true
  ) then
    raise exception 'Stock movement requires an active location in the same clinic';
  end if;

  select exists (
    select 1 from public.batch_recalls br
    where br.batch_id = new.batch_id
      and br.clinic_id = new.clinic_id
      and br.status = 'active'
  ) into v_is_recalled;

  if v_is_recalled
     and new.movement_type::text not in ('quarantine','return_to_supplier','adjustment') then
    raise exception 'Batch is under active recall and cannot be issued, transferred or received';
  end if;

  if new.movement_type::text in ('dispense','sale','adjustment','quarantine','return_to_supplier') then
    v_available := public.batch_quantity_at_location(new.batch_id, new.stock_location_id);
    if v_available < new.quantity then
      raise exception 'Insufficient stock at this location: % available, % requested',
        v_available, new.quantity;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists stock_movement_location_guard on public.stock_movements;
create trigger stock_movement_location_guard
before insert on public.stock_movements
for each row execute function public.guard_stock_movement_location();

revoke all on function public.guard_stock_movement_location() from public, anon, authenticated;
