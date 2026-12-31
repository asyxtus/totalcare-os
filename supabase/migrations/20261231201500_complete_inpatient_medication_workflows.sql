-- Inpatient medication workflow completion:
-- 1) nurse-originated ward/emergency replenishment requests
-- 2) explicit scheduled dose instances, separate from stock package quantities
-- 3) append-only, audited MAR amendments/voids

alter table public.prescription_items
  add column if not exists administration_quantity numeric(12,3),
  add column if not exists administration_unit text,
  add column if not exists scheduled_times text[],
  add column if not exists schedule_start_date date;

alter table public.medication_administrations
  add column if not exists administration_quantity numeric(12,3),
  add column if not exists administration_unit text,
  add column if not exists schedule_id uuid;

create table if not exists public.medication_dose_schedule (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  admission_id uuid not null references public.admissions(id) on delete cascade,
  prescription_item_id uuid not null references public.prescription_items(id) on delete cascade,
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','administered','refused','missed')),
  medication_administration_id uuid references public.medication_administrations(id) on delete set null,
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  unique (prescription_item_id,due_at)
);
alter table public.medication_administrations
  add constraint medication_administrations_schedule_id_fkey
  foreign key (schedule_id) references public.medication_dose_schedule(id) on delete restrict;

create index if not exists medication_dose_schedule_admission_due_idx
  on public.medication_dose_schedule(admission_id,due_at);
create index if not exists medication_dose_schedule_item_due_idx
  on public.medication_dose_schedule(prescription_item_id,due_at);
alter table public.medication_dose_schedule enable row level security;
revoke all on public.medication_dose_schedule from anon, authenticated;
grant select on public.medication_dose_schedule to authenticated;
drop policy if exists medication_dose_schedule_clinic_read on public.medication_dose_schedule;
create policy medication_dose_schedule_clinic_read on public.medication_dose_schedule
for select to authenticated using (
  exists (select 1 from public.staff s where s.auth_user_id=auth.uid()
    and s.clinic_id=medication_dose_schedule.clinic_id and s.is_active=true)
);

alter table public.stock_transfers
  add column if not exists replenishment_request_id uuid;

create table if not exists public.stock_replenishment_requests (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  location_id uuid not null,
  product_id uuid not null references public.products(id),
  requested_quantity integer not null check (requested_quantity > 0),
  dispatched_quantity integer not null default 0 check (dispatched_quantity >= 0),
  received_quantity integer not null default 0 check (received_quantity >= 0),
  urgency text not null default 'routine' check (urgency in ('routine','urgent','emergency')),
  reason text not null,
  status text not null default 'open' check (status in ('open','in_transit','partially_fulfilled','fulfilled','rejected','cancelled')),
  requested_by uuid not null references public.staff(id),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references public.staff(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint stock_replenishment_location_tenant_fk
    foreign key(location_id,clinic_id) references public.stock_locations(id,clinic_id),
  constraint stock_replenishment_received_not_over_dispatched
    check (received_quantity <= dispatched_quantity),
  constraint stock_replenishment_dispatched_not_over_requested
    check (dispatched_quantity <= requested_quantity)
);
alter table public.stock_transfers
  drop constraint if exists stock_transfers_replenishment_request_id_fkey;
alter table public.stock_transfers
  add constraint stock_transfers_replenishment_request_id_fkey
  foreign key(replenishment_request_id) references public.stock_replenishment_requests(id) on delete restrict;
create index if not exists stock_replenishment_requests_clinic_status_idx
  on public.stock_replenishment_requests(clinic_id,status,requested_at desc);
alter table public.stock_replenishment_requests enable row level security;
revoke all on public.stock_replenishment_requests from anon, authenticated;
grant select on public.stock_replenishment_requests to authenticated;
drop policy if exists stock_replenishment_requests_clinic_read on public.stock_replenishment_requests;
create policy stock_replenishment_requests_clinic_read on public.stock_replenishment_requests
for select to authenticated using (
  exists (select 1 from public.staff s where s.auth_user_id=auth.uid()
    and s.clinic_id=stock_replenishment_requests.clinic_id and s.is_active=true)
);

create or replace function public.create_ward_stock_replenishment_request(
  p_clinic_id uuid,
  p_location_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_urgency text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare v_actor record; v_location record; v_product record; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text effective_role
    into v_actor from public.staff s
    where s.auth_user_id=auth.uid() and s.is_active=true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id <> p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.effective_role not in ('admin','pharmacist','nurse','doctor') then
    raise exception 'You are not authorized to request ward stock';
  end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Requested quantity must be a positive whole number'; end if;
  if p_urgency not in ('routine','urgent','emergency') then raise exception 'Invalid request urgency'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'A reason is required for stock replenishment'; end if;

  select * into v_location from public.stock_locations
  where id=p_location_id and clinic_id=v_actor.clinic_id and is_active=true
    and location_type in ('ward','emergency');
  if v_location.id is null then raise exception 'Select an active ward or emergency stock location'; end if;
  if v_actor.effective_role='nurse' and not v_location.allow_nurse_issue then
    raise exception 'You cannot request stock for this location';
  end if;
  select id,name into v_product from public.products
  where id=p_product_id and clinic_id=v_actor.clinic_id and is_active=true;
  if v_product.id is null then raise exception 'Medication product is inactive or does not belong to this clinic'; end if;

  if exists (select 1 from public.stock_replenishment_requests r
    where r.clinic_id=v_actor.clinic_id and r.location_id=p_location_id and r.product_id=p_product_id
      and r.status in ('open','in_transit','partially_fulfilled')
      and r.requested_quantity > r.received_quantity) then
    raise exception 'An open replenishment request already exists for this medication and location';
  end if;

  insert into public.stock_replenishment_requests(
    clinic_id,location_id,product_id,requested_quantity,urgency,reason,requested_by
  ) values (
    v_actor.clinic_id,p_location_id,p_product_id,p_quantity,p_urgency,trim(p_reason),v_actor.id
  ) returning id into v_id;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_actor.clinic_id,v_actor.id,'pharmacy.ward_stock_replenishment_requested',
    'stock_replenishment_request',v_id,
    jsonb_build_object('location_id',p_location_id,'product_id',p_product_id,
      'quantity',p_quantity,'urgency',p_urgency,'reason',p_reason));
  return v_id;
end;
$function$;

create or replace function public.dispatch_ward_stock_replenishment_request(
  p_request_id uuid,
  p_batch_id uuid,
  p_quantity integer,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare v_actor record; v_request record; v_batch record; v_from_id uuid; v_transfer_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text effective_role
    into v_actor from public.staff s
    where s.auth_user_id=auth.uid() and s.is_active=true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.effective_role not in ('admin','pharmacist') then
    raise exception 'Only pharmacy staff or an administrator may dispatch a replenishment request';
  end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Dispatch quantity must be positive'; end if;

  select * into v_request from public.stock_replenishment_requests
  where id=p_request_id and clinic_id=v_actor.clinic_id
    and status in ('open','in_transit','partially_fulfilled')
  for update;
  if v_request.id is null then raise exception 'Open replenishment request not found'; end if;
  if v_request.dispatched_quantity + p_quantity > v_request.requested_quantity then
    raise exception 'Dispatch quantity exceeds the remaining requested quantity';
  end if;

  select b.id,b.product_id,b.status,b.expiry_date into v_batch
  from public.batches b where b.id=p_batch_id and b.clinic_id=v_actor.clinic_id
  for update;
  if v_batch.id is null or v_batch.product_id <> v_request.product_id
     or v_batch.status <> 'active' or v_batch.expiry_date < current_date then
    raise exception 'Choose an active, unexpired batch of the requested medication';
  end if;

  select id into v_from_id from public.stock_locations
  where clinic_id=v_actor.clinic_id and code='CENTRAL_PHARMACY' and is_active=true;
  if v_from_id is null then raise exception 'Central pharmacy stock location is not configured'; end if;

  v_transfer_id := public.create_stock_transfer(
    v_from_id,v_request.location_id,p_batch_id,p_quantity,
    coalesce(nullif(trim(p_notes),''),v_request.reason)
  );
  update public.stock_transfers set replenishment_request_id=p_request_id
  where id=v_transfer_id and clinic_id=v_actor.clinic_id;
  update public.stock_replenishment_requests
  set dispatched_quantity=dispatched_quantity+p_quantity,
      status='in_transit',reviewed_by=v_actor.id,reviewed_at=now()
  where id=p_request_id;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_actor.clinic_id,v_actor.id,'pharmacy.ward_stock_replenishment_dispatched',
    'stock_replenishment_request',p_request_id,
    jsonb_build_object('transfer_id',v_transfer_id,'batch_id',p_batch_id,'quantity',p_quantity));
  return v_transfer_id;
end;
$function$;

create or replace function public.update_replenishment_request_on_receipt()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare v_request record;
begin
  if old.status='in_transit' and new.status='received' and new.replenishment_request_id is not null then
    select * into v_request from public.stock_replenishment_requests
    where id=new.replenishment_request_id and clinic_id=new.clinic_id for update;
    if v_request.id is not null then
      update public.stock_replenishment_requests
      set received_quantity=received_quantity+new.quantity,
          status=case
            when received_quantity+new.quantity >= requested_quantity then 'fulfilled'
            when received_quantity+new.quantity > 0 then 'partially_fulfilled'
            else 'in_transit'
          end
      where id=v_request.id;
    end if;
  end if;
  return new;
end;
$function$;
drop trigger if exists stock_transfer_replenishment_receipt on public.stock_transfers;
create trigger stock_transfer_replenishment_receipt
after update of status on public.stock_transfers
for each row execute function public.update_replenishment_request_on_receipt();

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
  v_actor record; v_admission record; v_consultation_id uuid;
  v_prescription_id uuid; v_item jsonb; v_product_id uuid;
  v_quantity integer; v_name text; v_item_id uuid;
  v_admin_quantity numeric(12,3); v_admin_unit text;
  v_times text[]; v_start_date date; v_duration integer; v_time text;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text effective_role
    into v_actor from public.staff s
    where s.auth_user_id=auth.uid() and s.is_active=true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id <> p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.id <> p_prescribed_by then raise exception 'Prescribing doctor must match the signed-in user'; end if;
  if v_actor.effective_role not in ('admin','doctor') then raise exception 'Only a doctor or administrator may create an inpatient prescription'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    raise exception 'Prescription must contain between 1 and 30 medication items';
  end if;

  select * into v_admission from public.admissions
  where id=p_admission_id and clinic_id=v_actor.clinic_id and status='admitted' for update;
  if v_admission.id is null then raise exception 'Admission not found, or the patient is not currently admitted'; end if;

  select id into v_consultation_id from public.consultations
  where visit_id=v_admission.visit_id order by started_at desc limit 1;

  insert into public.prescriptions(clinic_id,visit_id,consultation_id,doctor_id)
  values(v_actor.clinic_id,v_admission.visit_id,v_consultation_id,v_actor.id)
  returning id into v_prescription_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_product_id := nullif(v_item->>'product_id','')::uuid;
    v_name := nullif(trim(v_item->>'freetext_name'),'');
    v_quantity := nullif(v_item->>'quantity','')::integer;
    v_admin_quantity := nullif(v_item->>'administration_quantity','')::numeric;
    v_admin_unit := nullif(trim(v_item->>'administration_unit'),'');
    v_duration := nullif(v_item->>'duration_days','')::integer;
    v_times := case when jsonb_typeof(v_item->'scheduled_times')='array'
      then array(select jsonb_array_elements_text(v_item->'scheduled_times')) else null end;
    v_start_date := coalesce(nullif(v_item->>'schedule_start_date','')::date,current_date);

    if v_product_id is null and v_name is null then raise exception 'Each prescription item requires a product or free-text medication name'; end if;
    if v_quantity is null or v_quantity <= 0 then raise exception 'Each prescription item requires a positive stock-unit/package quantity'; end if;
    if v_admin_quantity is null or v_admin_quantity <= 0 or v_admin_unit is null then
      raise exception 'Each prescription item requires a positive administration dose quantity and unit';
    end if;
    if v_product_id is not null and not exists (
      select 1 from public.products p where p.id=v_product_id and p.clinic_id=v_actor.clinic_id and p.is_active=true
    ) then raise exception 'Selected medication product is inactive or does not belong to this clinic'; end if;
    if v_times is not null then
      if cardinality(v_times)=0 or cardinality(v_times)>8 then raise exception 'Enter between 1 and 8 scheduled times per day'; end if;
      if v_duration is null or v_duration<1 or v_duration>90 then raise exception 'Scheduled prescriptions require a duration between 1 and 90 days'; end if;
      if exists(select 1 from unnest(v_times) t where t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
        raise exception 'Scheduled times must use 24-hour HH:MM format';
      end if;
    end if;

    insert into public.prescription_items(
      prescription_id,product_id,drug_name_freetext,dose,route,frequency,duration_days,
      instructions,quantity_prescribed,administration_quantity,administration_unit,
      scheduled_times,schedule_start_date
    ) values(
      v_prescription_id,v_product_id,v_name,nullif(trim(v_item->>'dose'),''),
      nullif(trim(v_item->>'route'),''),nullif(trim(v_item->>'frequency'),''),
      v_duration,nullif(trim(v_item->>'instructions'),''),v_quantity,
      v_admin_quantity,v_admin_unit,v_times,
      case when v_times is not null then v_start_date else null end
    ) returning id into v_item_id;

    if v_times is not null then
      for v_time in select distinct unnest(v_times)
      loop
        insert into public.medication_dose_schedule(
          clinic_id,admission_id,prescription_item_id,due_at,created_by
        )
        select v_actor.clinic_id,p_admission_id,v_item_id,
          ((v_start_date + day_offset + v_time::time) at time zone 'Africa/Douala'),
          v_actor.id
        from generate_series(0,v_duration-1) day_offset;
      end loop;
    end if;
  end loop;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_actor.clinic_id,v_actor.id,'admission.prescription_ordered','admission',p_admission_id,
    jsonb_build_object('prescription_id',v_prescription_id,'item_count',jsonb_array_length(p_items)));
  return v_prescription_id;
end;
$function$;

drop function if exists public.record_medication_administration(uuid,uuid,uuid,uuid,text,text,text,text);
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
  v_actor record; v_admission record; v_item record; v_supply record;
  v_schedule record; v_id uuid; v_dose text; v_route text; v_dispensing_record_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text effective_role
    into v_actor from public.staff s
    where s.auth_user_id=auth.uid() and s.is_active=true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.clinic_id<>p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.id<>p_administered_by then raise exception 'Administering staff must match the signed-in user'; end if;
  if v_actor.effective_role not in ('admin','nurse','doctor') then raise exception 'Only authorized clinical staff may record medication administration'; end if;
  if p_status not in ('administered','refused','missed') then raise exception 'Invalid administration status'; end if;

  select * into v_admission from public.admissions
  where id=p_admission_id and clinic_id=v_actor.clinic_id and status='admitted' for update;
  if v_admission.id is null then raise exception 'Admission not found, or the patient is not currently admitted'; end if;

  select pi.id,pi.prescription_id,pi.product_id,pi.dose,pi.route,pi.administration_quantity,
    pi.administration_unit,pr.visit_id,pr.clinic_id
  into v_item from public.prescription_items pi
  join public.prescriptions pr on pr.id=pi.prescription_id
  where pi.id=p_prescription_item_id and pr.clinic_id=v_actor.clinic_id
    and pr.visit_id=v_admission.visit_id for update of pi;
  if v_item.id is null then raise exception 'Medication order does not belong to this admission'; end if;

  if exists(select 1 from public.medication_dose_schedule ds where ds.prescription_item_id=p_prescription_item_id)
     and p_schedule_id is null then
    raise exception 'Select a scheduled dose instance before recording administration';
  end if;
  if p_schedule_id is not null then
    select * into v_schedule from public.medication_dose_schedule ds
    where ds.id=p_schedule_id and ds.clinic_id=v_actor.clinic_id
      and ds.admission_id=p_admission_id and ds.prescription_item_id=p_prescription_item_id
    for update;
    if v_schedule.id is null then raise exception 'Scheduled dose does not belong to this medication and admission'; end if;
    if v_schedule.status<>'pending' then raise exception 'This scheduled dose has already been recorded or is no longer pending'; end if;
  end if;

  v_dose := nullif(trim(p_administered_dose),'');
  v_route := nullif(trim(p_administered_route),'');
  if p_status='administered' then
    if v_dose is null or v_route is null then raise exception 'Record the actual administered dose and route'; end if;
    if v_item.route is not null and lower(trim(v_item.route))<>lower(v_route) then
      raise exception 'Administration route differs from the prescription; obtain a doctor-authorized prescription change first';
    end if;
    if p_administration_quantity is null or p_administration_quantity<=0 or nullif(trim(p_administration_unit),'') is null then
      raise exception 'Record the actual quantity and unit administered';
    end if;
    if v_item.administration_unit is not null and lower(trim(v_item.administration_unit))<>lower(trim(p_administration_unit)) then
      raise exception 'Administration unit differs from the prescription; obtain a doctor-authorized prescription change first';
    end if;

    select dr.id into v_dispensing_record_id from public.dispensing_records dr
    where dr.prescription_item_id=p_prescription_item_id and dr.admission_id=p_admission_id
      and dr.patient_supplied=false
    order by dr.dispensed_at asc,dr.id asc limit 1 for update;
    if v_dispensing_record_id is null then
      raise exception 'No medication supply is available. Issue medication from ward or emergency stock first.';
    end if;
  else
    if length(trim(coalesce(p_notes,'')))<3 then raise exception 'A reason is required for a refused, missed or held dose'; end if;
  end if;

  insert into public.medication_administrations(
    clinic_id,prescription_item_id,admission_id,administered_by,status,notes,
    dispensing_record_id,administered_dose,administered_route,schedule_id,
    administration_quantity,administration_unit
  ) values(
    v_actor.clinic_id,p_prescription_item_id,p_admission_id,v_actor.id,p_status,
    nullif(trim(p_notes),''),case when p_status='administered' then v_dispensing_record_id else null end,
    v_dose,v_route,p_schedule_id,
    case when p_status='administered' then p_administration_quantity else null end,
    case when p_status='administered' then nullif(trim(p_administration_unit),'') else null end
  ) returning id into v_id;

  if p_schedule_id is not null then
    update public.medication_dose_schedule
    set status=p_status,medication_administration_id=v_id
    where id=p_schedule_id;
  end if;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_actor.clinic_id,v_actor.id,'inpatient.medication_administration_recorded',
    'medication_administration',v_id,
    jsonb_build_object('admission_id',p_admission_id,'prescription_item_id',p_prescription_item_id,
      'schedule_id',p_schedule_id,'dispensing_record_id',v_dispensing_record_id,'status',p_status,
      'administered_dose',v_dose,'administered_route',v_route,
      'administration_quantity',p_administration_quantity,'administration_unit',p_administration_unit,'notes',p_notes));
  return v_id;
end;
$function$;

create table if not exists public.medication_administration_corrections (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  admission_id uuid not null references public.admissions(id) on delete cascade,
  medication_administration_id uuid not null references public.medication_administrations(id) on delete restrict,
  correction_kind text not null check (correction_kind in ('amend','void')),
  corrected_status text check (corrected_status in ('administered','refused','missed')),
  corrected_dose text,
  corrected_route text,
  corrected_quantity numeric(12,3),
  corrected_unit text,
  corrected_notes text,
  reason text not null,
  corrected_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  constraint medication_administration_correction_payload check (
    (correction_kind='void' and corrected_status is null)
    or (correction_kind='amend' and corrected_status is not null)
  )
);
create index if not exists medication_administration_corrections_latest_idx
  on public.medication_administration_corrections(medication_administration_id,created_at desc);
alter table public.medication_administration_corrections enable row level security;
revoke all on public.medication_administration_corrections from anon,authenticated;
grant select on public.medication_administration_corrections to authenticated;
drop policy if exists medication_administration_corrections_clinic_read on public.medication_administration_corrections;
create policy medication_administration_corrections_clinic_read on public.medication_administration_corrections
for select to authenticated using (
  exists(select 1 from public.staff s where s.auth_user_id=auth.uid()
    and s.clinic_id=medication_administration_corrections.clinic_id and s.is_active=true)
);

create or replace function public.prevent_medication_administration_correction_mutation()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public
as $function$
begin raise exception 'Medication administration corrections are immutable'; end;
$function$;
drop trigger if exists medication_administration_correction_immutable on public.medication_administration_corrections;
create trigger medication_administration_correction_immutable
before update or delete on public.medication_administration_corrections
for each row execute function public.prevent_medication_administration_correction_mutation();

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
declare v_actor record; v_original record; v_previous_correction_id uuid; v_id uuid;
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
    and ma.admission_id is not null for update;
  if v_original.id is null then raise exception 'Medication administration record not found'; end if;
  if not exists(select 1 from public.admissions a where a.id=v_original.admission_id
    and a.clinic_id=v_actor.clinic_id) then raise exception 'Admission does not belong to this clinic'; end if;

  select c.id into v_previous_correction_id from public.medication_administration_corrections c
  where c.medication_administration_id=p_administration_id
  order by c.created_at desc,c.id desc limit 1;

  if p_correction_kind='amend' then
    if p_corrected_status not in ('administered','refused','missed') then raise exception 'Select a valid corrected status'; end if;
    if p_corrected_status='administered' and (
      nullif(trim(p_corrected_dose),'') is null
      or nullif(trim(p_corrected_route),'') is null
      or p_corrected_quantity is null or p_corrected_quantity<=0
      or nullif(trim(p_corrected_unit),'') is null
    ) then raise exception 'An administered correction requires dose, route, quantity and unit'; end if;
    if p_corrected_status<>'administered' and length(trim(coalesce(p_corrected_notes,'')))<3 then
      raise exception 'A reason is required for a corrected refused, missed or held dose';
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
    set status=case
      when p_correction_kind='void' then 'pending'
      else p_corrected_status
    end,
    medication_administration_id=case
      when p_correction_kind='void' then null
      else p_administration_id
    end
    where ds.id=v_original.schedule_id;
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

revoke all on function public.create_ward_stock_replenishment_request(uuid,uuid,uuid,integer,text,text) from public,anon;
revoke all on function public.dispatch_ward_stock_replenishment_request(uuid,uuid,integer,text) from public,anon;
revoke all on function public.update_replenishment_request_on_receipt() from public,anon,authenticated;
revoke all on function public.create_inpatient_prescription(uuid,uuid,uuid,jsonb) from public,anon;
revoke all on function public.record_medication_administration(uuid,uuid,uuid,uuid,text,text,text,text,uuid,numeric,text) from public,anon;
revoke all on function public.prevent_medication_administration_correction_mutation() from public,anon,authenticated;
revoke all on function public.correct_medication_administration(uuid,uuid,uuid,text,text,text,text,numeric,text,text,text) from public,anon;
grant execute on function public.create_ward_stock_replenishment_request(uuid,uuid,uuid,integer,text,text) to authenticated;
grant execute on function public.dispatch_ward_stock_replenishment_request(uuid,uuid,integer,text) to authenticated;
grant execute on function public.create_inpatient_prescription(uuid,uuid,uuid,jsonb) to authenticated;
grant execute on function public.record_medication_administration(uuid,uuid,uuid,uuid,text,text,text,text,uuid,numeric,text) to authenticated;
grant execute on function public.correct_medication_administration(uuid,uuid,uuid,text,text,text,text,numeric,text,text,text) to authenticated;
