-- Location-aware pharmacy stock and safe inpatient ward/emergency issues.
-- All historic stock remains in the central pharmacy location; total stock is unchanged.

create table if not exists public.stock_locations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  code text not null,
  name text not null,
  location_type text not null check (location_type in ('pharmacy','ward','emergency','theatre','procedure','other')),
  ward_id uuid references public.wards(id),
  allow_nurse_issue boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references public.staff(id),
  unique (clinic_id, code),
  unique (id, clinic_id),
  constraint stock_location_ward_type_check
    check ((location_type = 'ward' and ward_id is not null) or (location_type <> 'ward' and ward_id is null))
);

insert into public.stock_locations (clinic_id, code, name, location_type, allow_nurse_issue)
select c.id, 'CENTRAL_PHARMACY', 'Central Pharmacy', 'pharmacy', false
from public.clinics c
on conflict (clinic_id, code) do nothing;

insert into public.stock_locations (clinic_id, code, name, location_type, ward_id, allow_nurse_issue)
select w.clinic_id, 'WARD-' || w.id::text, w.name, 'ward', w.id, true
from public.wards w
where w.is_active = true
on conflict (clinic_id, code) do nothing;

insert into public.stock_locations (clinic_id, code, name, location_type, allow_nurse_issue)
select c.id, 'EMERGENCY_STOCK', 'Emergency Stock', 'emergency', true
from public.clinics c
on conflict (clinic_id, code) do nothing;

alter table public.stock_movements
  add column if not exists stock_location_id uuid;

update public.stock_movements sm
set stock_location_id = sl.id
from public.stock_locations sl
where sl.clinic_id = sm.clinic_id
  and sl.code = 'CENTRAL_PHARMACY'
  and sm.stock_location_id is null;

alter table public.stock_movements
  alter column stock_location_id set not null;

alter table public.stock_movements
  drop constraint if exists stock_movements_location_tenant_fk;
alter table public.stock_movements
  add constraint stock_movements_location_tenant_fk
  foreign key (stock_location_id, clinic_id)
  references public.stock_locations(id, clinic_id);

alter table public.dispensing_records
  add column if not exists stock_location_id uuid,
  add column if not exists admission_id uuid references public.admissions(id),
  add column if not exists supply_source text not null default 'central_pharmacy';

alter table public.dispensing_records
  drop constraint if exists dispensing_records_supply_source_check;
alter table public.dispensing_records
  add constraint dispensing_records_supply_source_check
  check (supply_source in ('central_pharmacy','ward_stock','emergency_stock','patient_supplied'));

update public.dispensing_records
set supply_source = 'patient_supplied'
where patient_supplied = true;

alter table public.dispensing_records
  drop constraint if exists dispensing_records_location_tenant_fk;
alter table public.dispensing_records
  add constraint dispensing_records_location_tenant_fk
  foreign key (stock_location_id, clinic_id)
  references public.stock_locations(id, clinic_id);

create table if not exists public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  from_location_id uuid not null,
  to_location_id uuid not null,
  batch_id uuid not null references public.batches(id),
  quantity integer not null check (quantity > 0),
  status text not null default 'in_transit' check (status in ('in_transit','received','cancelled')),
  notes text,
  dispatched_by uuid not null references public.staff(id),
  dispatched_at timestamptz not null default now(),
  received_by uuid references public.staff(id),
  received_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, clinic_id),
  constraint stock_transfer_source_tenant_fk
    foreign key (from_location_id, clinic_id) references public.stock_locations(id, clinic_id),
  constraint stock_transfer_destination_tenant_fk
    foreign key (to_location_id, clinic_id) references public.stock_locations(id, clinic_id),
  constraint stock_transfer_different_locations check (from_location_id <> to_location_id)
);

create index if not exists stock_locations_clinic_type_idx
  on public.stock_locations(clinic_id, location_type, is_active);
create index if not exists stock_movements_location_batch_idx
  on public.stock_movements(clinic_id, stock_location_id, batch_id);
create index if not exists dispensing_records_admission_source_idx
  on public.dispensing_records(clinic_id, admission_id, supply_source, dispensed_at desc);
create index if not exists stock_transfers_clinic_status_idx
  on public.stock_transfers(clinic_id, status, dispatched_at desc);

alter table public.stock_locations enable row level security;
alter table public.stock_transfers enable row level security;

drop policy if exists stock_locations_select on public.stock_locations;
create policy stock_locations_select on public.stock_locations
  for select to authenticated
  using (clinic_id = public.current_staff_clinic_id());

drop policy if exists stock_transfers_select on public.stock_transfers;
create policy stock_transfers_select on public.stock_transfers
  for select to authenticated
  using (clinic_id = public.current_staff_clinic_id());

revoke all on public.stock_locations from anon, authenticated;
revoke all on public.stock_transfers from anon, authenticated;
grant select on public.stock_locations to authenticated;
grant select on public.stock_transfers to authenticated;

create or replace function public.batch_quantity_at_location(p_batch_id uuid, p_location_id uuid)
returns integer
language sql
stable
set search_path = pg_catalog, public
as $function$
  select coalesce(sum(
    case
      when sm.movement_type in ('receipt','release_from_quarantine','adjustment_increase') then sm.quantity
      when sm.movement_type in ('dispense','sale','adjustment','quarantine','return_to_supplier') then -sm.quantity
      else 0
    end
  ), 0)::integer
  from public.stock_movements sm
  where sm.batch_id = p_batch_id
    and sm.stock_location_id = p_location_id;
$function$;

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
    and (p_product_ids is null or p.id = any(p_product_ids))
  group by sl.id, sl.name, sl.location_type, sl.ward_id, sl.allow_nurse_issue,
           p.id, p.name, p.sale_price_xaf, dc.is_controlled
  having coalesce(sum(public.batch_quantity_at_location(b.id, sl.id)),0) > 0
  order by sl.name, p.name;
$function$;

-- Legacy stock operations continue to post to the central pharmacy location.
create or replace function public.record_stock_movement(
  p_batch_id uuid,
  p_movement_type public.stock_movement_type,
  p_quantity integer,
  p_reference_type text,
  p_reference_id uuid,
  p_notes text,
  p_staff_id uuid,
  p_dispensing_record_id uuid default null
)
returns void
language plpgsql
set search_path = pg_catalog, public, auth
as $function$
declare
  v_clinic_id uuid;
  v_location_id uuid;
begin
  if p_quantity <= 0 then raise exception 'Quantity must be positive (got %)', p_quantity; end if;

  select p.clinic_id into v_clinic_id
  from public.batches b
  join public.products p on p.id = b.product_id
  where b.id = p_batch_id;

  if v_clinic_id is null then raise exception 'Batch % not found or has no clinic', p_batch_id; end if;

  select sl.id into v_location_id
  from public.stock_locations sl
  where sl.clinic_id = v_clinic_id
    and sl.code = 'CENTRAL_PHARMACY'
    and sl.is_active = true;

  if v_location_id is null then raise exception 'Central pharmacy stock location is not configured'; end if;

  insert into public.stock_movements (
    clinic_id, batch_id, movement_type, quantity, reference_type, reference_id,
    notes, created_by, performed_by, dispensing_record_id, stock_location_id
  ) values (
    v_clinic_id, p_batch_id, p_movement_type, p_quantity, p_reference_type,
    p_reference_id, p_notes, p_staff_id, p_staff_id, p_dispensing_record_id, v_location_id
  );
end;
$function$;

create or replace function public.create_stock_transfer(
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_batch_id uuid,
  p_quantity integer,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_from record;
  v_to record;
  v_batch record;
  v_available integer;
  v_transfer_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id, s.clinic_id, coalesce(s.active_role,s.role) effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.effective_role not in ('admin','pharmacist') then
    raise exception 'Only pharmacy staff or an administrator may dispatch stock transfers';
  end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Transfer quantity must be positive'; end if;

  select * into v_from from public.stock_locations
  where id = p_from_location_id and clinic_id = v_actor.clinic_id and is_active = true
  for update;
  select * into v_to from public.stock_locations
  where id = p_to_location_id and clinic_id = v_actor.clinic_id and is_active = true
  for update;
  if v_from.id is null or v_to.id is null then raise exception 'Source or destination stock location is invalid'; end if;
  if v_from.id = v_to.id then raise exception 'Source and destination must be different'; end if;

  select b.id, b.clinic_id, b.product_id, b.status, b.expiry_date
    into v_batch
  from public.batches b
  where b.id = p_batch_id and b.clinic_id = v_actor.clinic_id
  for update;
  if v_batch.id is null or v_batch.status <> 'active' or v_batch.expiry_date < current_date then
    raise exception 'Batch is unavailable, expired or inactive';
  end if;

  v_available := public.batch_quantity_at_location(p_batch_id, p_from_location_id);
  if v_available < p_quantity then
    raise exception 'Insufficient stock at source location: % available', v_available;
  end if;

  insert into public.stock_transfers (
    clinic_id, from_location_id, to_location_id, batch_id, quantity, notes, dispatched_by
  ) values (
    v_actor.clinic_id, p_from_location_id, p_to_location_id, p_batch_id,
    p_quantity, nullif(trim(p_notes),''), v_actor.id
  ) returning id into v_transfer_id;

  insert into public.stock_movements (
    clinic_id, batch_id, movement_type, quantity, reference_type, reference_id,
    reason, notes, created_by, performed_by, stock_location_id
  ) values (
    v_actor.clinic_id, p_batch_id, 'dispense', p_quantity, 'stock_transfer',
    v_transfer_id, 'Transfer dispatched to ' || v_to.name, nullif(trim(p_notes),''),
    v_actor.id, v_actor.id, p_from_location_id
  );

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (v_actor.clinic_id, v_actor.id, 'pharmacy.stock_transfer_dispatched',
    'stock_transfer', v_transfer_id,
    jsonb_build_object('batch_id',p_batch_id,'quantity',p_quantity,'from',v_from.name,'to',v_to.name));

  return v_transfer_id;
end;
$function$;

create or replace function public.receive_stock_transfer(p_transfer_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_transfer record;
  v_location record;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id, s.clinic_id, coalesce(s.active_role,s.role) effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.effective_role not in ('admin','pharmacist','nurse') then
    raise exception 'You are not authorized to receive ward stock';
  end if;

  select * into v_transfer
  from public.stock_transfers
  where id = p_transfer_id and clinic_id = v_actor.clinic_id
  for update;
  if v_transfer.id is null then raise exception 'Stock transfer not found'; end if;
  if v_transfer.status <> 'in_transit' then raise exception 'This transfer has already been received or cancelled'; end if;

  select * into v_location
  from public.stock_locations
  where id = v_transfer.to_location_id and clinic_id = v_actor.clinic_id and is_active = true;
  if v_location.id is null then raise exception 'Destination location is inactive'; end if;
  if v_actor.effective_role = 'nurse' and not v_location.allow_nurse_issue then
    raise exception 'Nursing staff cannot receive stock into this location';
  end if;

  insert into public.stock_movements (
    clinic_id, batch_id, movement_type, quantity, reference_type, reference_id,
    reason, notes, created_by, performed_by, stock_location_id
  ) values (
    v_actor.clinic_id, v_transfer.batch_id, 'receipt', v_transfer.quantity,
    'stock_transfer', v_transfer.id, 'Transfer received from source location',
    v_transfer.notes, v_actor.id, v_actor.id, v_transfer.to_location_id
  );

  update public.stock_transfers
  set status = 'received', received_by = v_actor.id, received_at = now()
  where id = v_transfer.id;

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (v_actor.clinic_id, v_actor.id, 'pharmacy.stock_transfer_received',
    'stock_transfer', v_transfer.id,
    jsonb_build_object('batch_id',v_transfer.batch_id,'quantity',v_transfer.quantity,'destination',v_location.name));

  return v_transfer.id;
end;
$function$;

create or replace function public.issue_inpatient_medication_from_location(
  p_admission_id uuid,
  p_prescription_item_id uuid,
  p_location_id uuid,
  p_quantity integer,
  p_reason text default null,
  p_witness_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_admission record;
  v_item record;
  v_prescription record;
  v_product record;
  v_location record;
  v_witness record;
  v_batch record;
  v_remaining integer;
  v_left integer;
  v_take integer;
  v_allocations jsonb := '[]'::jsonb;
  v_dispensing_id uuid;
  v_charge_id uuid;
  v_amount numeric(14,2);
  v_source text;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id, s.clinic_id, coalesce(s.active_role,s.role) effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.effective_role not in ('admin','pharmacist','nurse') then
    raise exception 'Only authorized nursing or pharmacy staff may issue inpatient medication';
  end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Issue quantity must be positive'; end if;

  select a.* into v_admission
  from public.admissions a
  where a.id = p_admission_id and a.clinic_id = v_actor.clinic_id and a.status = 'admitted'
  for update;
  if v_admission.id is null then raise exception 'Patient is not currently admitted'; end if;

  select pi.*, pr.clinic_id as prescription_clinic_id, pr.visit_id, pr.requires_review
    into v_item
  from public.prescription_items pi
  join public.prescriptions pr on pr.id = pi.prescription_id
  where pi.id = p_prescription_item_id and pr.clinic_id = v_actor.clinic_id
    and pr.visit_id = v_admission.visit_id
  for update of pi;
  if v_item.id is null then raise exception 'Medication order does not belong to this admission'; end if;
  if v_item.requires_review then raise exception 'Prescription must be reviewed before medication can be issued'; end if;
  if v_item.product_id is null then raise exception 'Free-text medication cannot be issued from clinic stock'; end if;

  v_remaining := v_item.quantity_prescribed - v_item.quantity_dispensed;
  if p_quantity > v_remaining or v_remaining <= 0 then
    raise exception 'Issue quantity exceeds the remaining prescribed quantity (%)', greatest(v_remaining,0);
  end if;

  select p.id, p.name, p.sale_price_xaf, p.is_active, coalesce(dc.is_controlled,false) is_controlled
    into v_product
  from public.products p
  left join public.drug_classes dc on dc.id = p.drug_class_id
  where p.id = v_item.product_id and p.clinic_id = v_actor.clinic_id;
  if v_product.id is null or not v_product.is_active then raise exception 'Medication product is inactive or not found'; end if;

  select * into v_location
  from public.stock_locations sl
  where sl.id = p_location_id and sl.clinic_id = v_actor.clinic_id and sl.is_active = true;
  if v_location.id is null then raise exception 'Stock location is inactive or does not belong to this clinic'; end if;

  if v_location.location_type = 'ward' and v_location.ward_id is distinct from v_admission.ward_id then
    raise exception 'Ward stock can only be issued to a patient admitted in that ward';
  end if;
  if v_actor.effective_role = 'nurse'
     and (not v_location.allow_nurse_issue or v_location.location_type not in ('ward','emergency')) then
    raise exception 'Nursing staff may issue only from authorized ward or emergency stock locations';
  end if;
  if v_location.location_type not in ('ward','emergency','pharmacy') then
    raise exception 'This stock location is not configured for patient medication issue';
  end if;

  if v_product.is_controlled then
    if v_actor.effective_role not in ('admin','pharmacist') then
      raise exception 'Controlled medication issue requires an administrator or pharmacist';
    end if;
    if p_witness_id is null or p_witness_id = v_actor.id then
      raise exception 'Controlled medication issue requires a different authorized witness';
    end if;
    select s.id, s.clinic_id, s.is_active into v_witness
    from public.staff s
    where s.id = p_witness_id and s.clinic_id = v_actor.clinic_id and s.is_active = true;
    if v_witness.id is null then raise exception 'Witness is not an active staff member in this clinic'; end if;
  end if;

  v_left := p_quantity;
  for v_batch in
    select b.id, b.batch_number, b.expiry_date,
      public.batch_quantity_at_location(b.id, p_location_id) as available_quantity
    from public.batches b
    where b.clinic_id = v_actor.clinic_id
      and b.product_id = v_item.product_id
      and b.status = 'active'
      and b.expiry_date >= current_date
      and public.batch_quantity_at_location(b.id, p_location_id) > 0
    order by b.expiry_date asc, b.received_at asc
    for update of b
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_batch.available_quantity);
    v_allocations := v_allocations || jsonb_build_array(jsonb_build_object(
      'batch_id',v_batch.id,'batch_number',v_batch.batch_number,
      'expiry_date',v_batch.expiry_date,'quantity',v_take
    ));
    v_left := v_left - v_take;
  end loop;

  if v_left > 0 then raise exception 'Insufficient usable stock at this location: % units short', v_left; end if;

  v_amount := v_product.sale_price_xaf * p_quantity;
  v_source := case v_location.location_type
    when 'ward' then 'ward_stock'
    when 'emergency' then 'emergency_stock'
    else 'central_pharmacy'
  end;

  insert into public.dispensing_records (
    clinic_id, prescription_id, prescription_item_id, product_id,
    dispensed_by, witness_id, quantity_dispensed, unit_price_xaf,
    total_price_xaf, dispensed_at, batch_allocations, patient_supplied,
    stock_location_id, admission_id, supply_source
  ) values (
    v_actor.clinic_id, v_item.prescription_id, p_prescription_item_id,
    v_item.product_id, v_actor.id, p_witness_id, p_quantity,
    v_product.sale_price_xaf, v_amount, now(), v_allocations, false,
    p_location_id, p_admission_id, v_source
  ) returning id into v_dispensing_id;

  for v_batch in select
    (x->>'batch_id')::uuid as batch_id,
    (x->>'quantity')::integer as quantity
    from jsonb_array_elements(v_allocations) x
  loop
    insert into public.stock_movements (
      clinic_id, batch_id, movement_type, quantity, reference_type, reference_id,
      reason, notes, created_by, performed_by, dispensing_record_id, stock_location_id
    ) values (
      v_actor.clinic_id, v_batch.batch_id, 'dispense', v_batch.quantity,
      'inpatient_ward_issue', v_dispensing_id, 'Issued against active inpatient medication order',
      nullif(trim(p_reason),''), v_actor.id, v_actor.id, v_dispensing_id, p_location_id
    );
  end loop;

  v_charge_id := public.create_service_charge(
    v_actor.clinic_id, v_admission.patient_id, v_admission.visit_id, null,
    'pharmacy', v_product.name || ' x' || p_quantity, v_amount, v_actor.id
  );

  update public.service_charges
  set product_id = v_item.product_id, quantity = p_quantity
  where id = v_charge_id and clinic_id = v_actor.clinic_id;

  update public.dispensing_records
  set service_charge_id = v_charge_id
  where id = v_dispensing_id and clinic_id = v_actor.clinic_id;

  update public.prescription_items
  set quantity_dispensed = quantity_dispensed + p_quantity
  where id = p_prescription_item_id;

  update public.prescriptions
  set status = (
    select case
      when bool_and(quantity_dispensed = 0) then 'pending'
      when bool_and(quantity_dispensed >= quantity_prescribed) then 'dispensed'
      else 'partially_dispensed'
    end::public.prescription_status
    from public.prescription_items
    where prescription_id = v_item.prescription_id
  )
  where id = v_item.prescription_id;

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (
    v_actor.clinic_id, v_actor.id, 'pharmacy.inpatient_ward_stock_issued',
    'dispensing_record', v_dispensing_id,
    jsonb_build_object(
      'admission_id',p_admission_id,'prescription_item_id',p_prescription_item_id,
      'location_id',p_location_id,'location_name',v_location.name,
      'quantity',p_quantity,'source',v_source,'reason',p_reason,
      'witness_id',p_witness_id,'batch_allocations',v_allocations,
      'service_charge_id',v_charge_id
    )
  );

  return jsonb_build_object(
    'dispensing_record_id',v_dispensing_id,'service_charge_id',v_charge_id,
    'quantity',p_quantity,'amount_xaf',v_amount,'location_name',v_location.name,
    'batch_allocations',v_allocations
  );
end;
$function$;

revoke all on function public.batch_quantity_at_location(uuid,uuid) from public, anon;
revoke all on function public.get_stock_location_inventory(uuid,uuid[]) from public, anon;
revoke all on function public.create_stock_transfer(uuid,uuid,uuid,integer,text) from public, anon;
revoke all on function public.receive_stock_transfer(uuid) from public, anon;
revoke all on function public.issue_inpatient_medication_from_location(uuid,uuid,uuid,integer,text,uuid) from public, anon;
grant execute on function public.batch_quantity_at_location(uuid,uuid) to authenticated;
grant execute on function public.get_stock_location_inventory(uuid,uuid[]) to authenticated;
grant execute on function public.create_stock_transfer(uuid,uuid,uuid,integer,text) to authenticated;
grant execute on function public.receive_stock_transfer(uuid) to authenticated;
grant execute on function public.issue_inpatient_medication_from_location(uuid,uuid,uuid,integer,text,uuid) to authenticated;

comment on table public.stock_locations is
  'Clinic stock custody locations. Batch balances are derived from stock_movements, never manually edited.';
comment on table public.stock_transfers is
  'Dual-custody transfers between pharmacy, ward, emergency and other stock locations.';
comment on column public.dispensing_records.supply_source is
  'Distinguishes central pharmacy, ward stock, emergency stock and patient-supplied medication.';
