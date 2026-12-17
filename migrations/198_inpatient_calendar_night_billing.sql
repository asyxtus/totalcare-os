-- Calendar-night inpatient billing, occupancy history, discharge reconciliation and audit.
-- Douala local midnight is the billing cut-off. Vercel Cron runs at 23:05 UTC
-- (00:05 Africa/Douala) so the just-completed calendar night is accrued once.

alter table public.admissions
  add column if not exists admitted_at timestamptz;

update public.admissions
set admitted_at = coalesce(bed_assigned_at, recommended_at)
where status in ('admitted','discharged') and admitted_at is null;

create table if not exists public.inpatient_bed_occupancies (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  admission_id uuid not null references public.admissions(id) on delete cascade,
  ward_id uuid references public.wards(id),
  bed_id uuid references public.beds(id),
  started_at timestamptz not null,
  ended_at timestamptz,
  ward_name_snapshot text not null,
  daily_rate_xaf_snapshot numeric(10,2) not null default 0,
  started_by uuid references public.staff(id),
  ended_by uuid references public.staff(id),
  end_reason text,
  created_at timestamptz not null default now(),
  constraint inpatient_bed_occupancies_period_check
    check (ended_at is null or ended_at > started_at)
);

create unique index if not exists inpatient_one_open_occupancy_per_admission
  on public.inpatient_bed_occupancies(admission_id) where ended_at is null;
create index if not exists inpatient_occupancies_night_lookup
  on public.inpatient_bed_occupancies(clinic_id, started_at, ended_at);
create index if not exists inpatient_occupancies_admission_history
  on public.inpatient_bed_occupancies(admission_id, started_at);

alter table public.inpatient_bed_occupancies enable row level security;
drop policy if exists inpatient_occupancies_select on public.inpatient_bed_occupancies;
create policy inpatient_occupancies_select on public.inpatient_bed_occupancies
  for select using (clinic_id = public.current_staff_clinic_id());
drop policy if exists inpatient_occupancies_insert on public.inpatient_bed_occupancies;
create policy inpatient_occupancies_insert on public.inpatient_bed_occupancies
  for insert with check (
    clinic_id = public.current_staff_clinic_id()
    and public.current_staff_role() = any(array['admin'::public.staff_role,'nurse'::public.staff_role,'doctor'::public.staff_role])
  );
drop policy if exists inpatient_occupancies_update on public.inpatient_bed_occupancies;
create policy inpatient_occupancies_update on public.inpatient_bed_occupancies
  for update using (
    clinic_id = public.current_staff_clinic_id()
    and public.current_staff_role() = any(array['admin'::public.staff_role,'nurse'::public.staff_role,'doctor'::public.staff_role])
  ) with check (clinic_id = public.current_staff_clinic_id());

-- Preserve existing ledger and unique(admission_id, accrual_date) protection.
alter table public.inpatient_daily_accruals
  add column if not exists room_ward_id uuid references public.wards(id),
  add column if not exists room_ward_name text,
  add column if not exists room_rate_xaf numeric(10,2),
  add column if not exists nursing_rate_xaf numeric(10,2),
  add column if not exists night_cutoff_at timestamptz;

-- Backfill billed amounts from the immutable service-charge records; do not
-- infer historical ward names/rates from today's tariff configuration.
update public.inpatient_daily_accruals a
set room_rate_xaf = sc.amount_xaf
from public.service_charges sc
where sc.id = a.room_charge_id and a.room_rate_xaf is null;

update public.inpatient_daily_accruals a
set nursing_rate_xaf = sc.amount_xaf
from public.service_charges sc
where sc.id = a.nursing_charge_id and a.nursing_rate_xaf is null;

-- Seed an occupancy interval for currently admitted patients using their
-- latest known bed assignment/transfer timestamp. Existing charges remain
-- untouched; only future nights use the captured snapshot.
insert into public.inpatient_bed_occupancies (
  clinic_id, admission_id, ward_id, bed_id, started_at,
  ward_name_snapshot, daily_rate_xaf_snapshot, started_by
)
select a.clinic_id, a.id, a.ward_id, a.bed_id,
       greatest(coalesce(a.bed_assigned_at, a.recommended_at),
                coalesce((select max(t.transferred_at) from public.admission_transfers t where t.admission_id=a.id), coalesce(a.bed_assigned_at,a.recommended_at))),
       coalesce(w.name, 'Unknown ward'), coalesce(w.daily_rate_xaf,0), a.bed_assigned_by
from public.admissions a
left join public.wards w on w.id=a.ward_id and w.clinic_id=a.clinic_id
where a.status='admitted' and a.bed_id is not null and a.ward_id is not null
  and not exists (select 1 from public.inpatient_bed_occupancies o where o.admission_id=a.id and o.ended_at is null)
on conflict do nothing;

-- The occupancy tariff snapshot is immutable. Only closure metadata may change.
create or replace function public.prevent_inpatient_occupancy_tariff_rewrite()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if new.clinic_id is distinct from old.clinic_id
     or new.admission_id is distinct from old.admission_id
     or new.ward_id is distinct from old.ward_id
     or new.bed_id is distinct from old.bed_id
     or new.started_at is distinct from old.started_at
     or new.ward_name_snapshot is distinct from old.ward_name_snapshot
     or new.daily_rate_xaf_snapshot is distinct from old.daily_rate_xaf_snapshot then
    raise exception 'Historical bed occupancy and tariff snapshots are immutable';
  end if;
  return new;
end;
$$;
drop trigger if exists inpatient_occupancy_tariff_immutable on public.inpatient_bed_occupancies;
create trigger inpatient_occupancy_tariff_immutable
before update on public.inpatient_bed_occupancies
for each row execute function public.prevent_inpatient_occupancy_tariff_rewrite();

-- Record every scheduled/manual run and any per-admission failures.
create table if not exists public.inpatient_billing_runs (
  id uuid primary key default gen_random_uuid(),
  scheduled_for_date date not null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  status text not null default 'running' check (status in ('running','succeeded','partial','failed')),
  admissions_processed integer not null default 0,
  admissions_failed integer not null default 0,
  errors jsonb not null default '[]'::jsonb
);
alter table public.inpatient_billing_runs enable row level security;

-- Assign a bed: start a time-stamped occupancy interval and snapshot the tariff.
create or replace function public.assign_bed(
  p_clinic_id uuid, p_admission_id uuid, p_ward_id uuid, p_bed_id uuid, p_assigned_by uuid
) returns void language plpgsql set search_path=pg_catalog,public,auth as $$
declare
  v_bed_status public.bed_status;
  v_ward public.wards%rowtype;
  v_started_at timestamptz := clock_timestamp();
begin
  if p_clinic_id <> public.current_staff_clinic_id()
     or public.current_staff_role() not in ('admin','nurse','doctor') then
    raise exception 'Not authorized to assign a bed in this clinic';
  end if;
  if not exists(select 1 from public.admissions where id=p_admission_id and clinic_id=p_clinic_id and status in ('awaiting_bed','admitted')) then
    raise exception 'Admission does not belong to this clinic or is not awaiting a bed';
  end if;
  select status into v_bed_status from public.beds
    where id=p_bed_id and ward_id=p_ward_id and clinic_id=p_clinic_id for update;
  if v_bed_status is null then raise exception 'Bed not found in this ward for this clinic'; end if;
  if v_bed_status <> 'available' then raise exception 'Bed is not available (current status: %)',v_bed_status; end if;
  select * into v_ward from public.wards where id=p_ward_id and clinic_id=p_clinic_id;
  if v_ward.id is null then raise exception 'Ward not found in this clinic'; end if;

  update public.beds set status='occupied' where id=p_bed_id and clinic_id=p_clinic_id;
  update public.admissions set status='admitted',ward_id=p_ward_id,bed_id=p_bed_id,
    bed_assigned_by=p_assigned_by,bed_assigned_at=v_started_at,admitted_at=v_started_at
    where id=p_admission_id and clinic_id=p_clinic_id;
  insert into public.inpatient_bed_occupancies(
    clinic_id,admission_id,ward_id,bed_id,started_at,ward_name_snapshot,daily_rate_xaf_snapshot,started_by
  ) values(p_clinic_id,p_admission_id,p_ward_id,p_bed_id,v_started_at,v_ward.name,coalesce(v_ward.daily_rate_xaf,0),p_assigned_by);
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(p_clinic_id,p_assigned_by,'admission.bed_assigned','admission',p_admission_id,
    jsonb_build_object('ward_id',p_ward_id,'bed_id',p_bed_id,'started_at',v_started_at,'daily_rate_xaf',coalesce(v_ward.daily_rate_xaf,0)));
end;
$$;

-- Transfers close the previous occupancy and start a new one atomically.
create or replace function public.transfer_patient(
  p_clinic_id uuid,p_admission_id uuid,p_to_ward_id uuid,p_to_bed_id uuid,p_transferred_by uuid,p_reason text
) returns void language plpgsql set search_path=pg_catalog,public,auth as $$
declare
  v_admission public.admissions%rowtype;
  v_new_bed_status public.bed_status;
  v_ward public.wards%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_clinic_id <> public.current_staff_clinic_id()
     or public.current_staff_role() not in ('admin','nurse','doctor') then
    raise exception 'Not authorized to transfer this patient';
  end if;
  select * into v_admission from public.admissions
    where id=p_admission_id and clinic_id=p_clinic_id for update;
  if v_admission.id is null or v_admission.status <> 'admitted' then
    raise exception 'Only an admitted patient in this clinic can be transferred';
  end if;
  if p_reason is null or trim(p_reason)='' then raise exception 'A reason is required to transfer a patient'; end if;
  select status into v_new_bed_status from public.beds
    where id=p_to_bed_id and ward_id=p_to_ward_id and clinic_id=p_clinic_id for update;
  if v_new_bed_status is null then raise exception 'Destination bed not found in this ward for this clinic'; end if;
  if v_new_bed_status <> 'available' then raise exception 'Destination bed is not available (current status: %)',v_new_bed_status; end if;
  select * into v_ward from public.wards where id=p_to_ward_id and clinic_id=p_clinic_id;
  if v_ward.id is null then raise exception 'Destination ward not found'; end if;

  update public.inpatient_bed_occupancies set ended_at=v_now,ended_by=p_transferred_by,end_reason='transfer'
    where admission_id=p_admission_id and clinic_id=p_clinic_id and ended_at is null;
  if not found then
    -- Safe compatibility for an admitted record predating occupancy tracking.
    insert into public.inpatient_bed_occupancies(clinic_id,admission_id,ward_id,bed_id,started_at,ended_at,ward_name_snapshot,daily_rate_xaf_snapshot,started_by,ended_by,end_reason)
    select p_clinic_id,p_admission_id,v_admission.ward_id,v_admission.bed_id,
      coalesce(v_admission.bed_assigned_at,v_admission.recommended_at),v_now,
      coalesce(oldw.name,'Unknown ward'),coalesce(oldw.daily_rate_xaf,0),v_admission.bed_assigned_by,p_transferred_by,'transfer'
    from public.wards oldw where oldw.id=v_admission.ward_id and oldw.clinic_id=p_clinic_id;
  end if;

  if v_admission.bed_id is not null then
    update public.beds set status='available' where id=v_admission.bed_id and clinic_id=p_clinic_id;
  end if;
  update public.beds set status='occupied' where id=p_to_bed_id and clinic_id=p_clinic_id;
  insert into public.admission_transfers(clinic_id,admission_id,from_ward_id,from_bed_id,to_ward_id,to_bed_id,reason,transferred_by,transferred_at)
  values(p_clinic_id,p_admission_id,v_admission.ward_id,v_admission.bed_id,p_to_ward_id,p_to_bed_id,p_reason,p_transferred_by,v_now);
  update public.admissions set ward_id=p_to_ward_id,bed_id=p_to_bed_id where id=p_admission_id and clinic_id=p_clinic_id;
  insert into public.inpatient_bed_occupancies(clinic_id,admission_id,ward_id,bed_id,started_at,ward_name_snapshot,daily_rate_xaf_snapshot,started_by)
  values(p_clinic_id,p_admission_id,p_to_ward_id,p_to_bed_id,v_now,v_ward.name,coalesce(v_ward.daily_rate_xaf,0),p_transferred_by);
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(p_clinic_id,p_transferred_by,'admission.transferred','admission',p_admission_id,
    jsonb_build_object('from_ward_id',v_admission.ward_id,'from_bed_id',v_admission.bed_id,'to_ward_id',p_to_ward_id,'to_bed_id',p_to_bed_id,'reason',p_reason,'transferred_at',v_now,'daily_rate_xaf',coalesce(v_ward.daily_rate_xaf,0)));
end;
$$;

-- One charge per admission and local calendar night. Occupancy at exactly
-- local midnight determines the ward tariff, not the ward at job execution.
create or replace function public.accrue_nightly_inpatient_charges(p_run_by uuid default null)
returns table(admission_id uuid,clinic_id uuid,room_charge_id uuid,nursing_charge_id uuid)
language plpgsql security definer set search_path=pg_catalog,public,auth,pg_temp as $$
declare
  v_today date := (now() at time zone 'Africa/Douala')::date;
  v_midnight timestamptz;
  v_run_id uuid;
  v_admission record;
  v_accrual_id uuid;
  v_room uuid;
  v_nursing uuid;
  v_actor uuid;
  v_nursing_rate numeric(10,2);
  v_errors jsonb := '[]'::jsonb;
  v_processed integer := 0;
  v_failed integer := 0;
begin
  v_midnight := v_today::timestamp at time zone 'Africa/Douala';
  insert into public.inpatient_billing_runs(scheduled_for_date) values(v_today) returning id into v_run_id;

  for v_admission in
    select a.id,a.clinic_id,a.patient_id,a.visit_id,o.ward_id,o.ward_name_snapshot,o.daily_rate_xaf_snapshot
    from public.admissions a
    join lateral (
      select x.ward_id,x.ward_name_snapshot,x.daily_rate_xaf_snapshot
      from public.inpatient_bed_occupancies x
      where x.admission_id=a.id and x.clinic_id=a.clinic_id
        and x.started_at <= v_midnight and (x.ended_at is null or x.ended_at > v_midnight)
      order by x.started_at desc limit 1
    ) o on true
    where a.status='admitted'
    order by a.clinic_id,a.id
  loop
    begin
      v_room := null; v_nursing := null; v_actor := p_run_by;
      insert into public.inpatient_daily_accruals(admission_id,clinic_id,accrual_date,night_cutoff_at,room_ward_id,room_ward_name,room_rate_xaf)
      values(v_admission.id,v_admission.clinic_id,v_today,v_midnight,v_admission.ward_id,v_admission.ward_name_snapshot,v_admission.daily_rate_xaf_snapshot)
      on conflict(admission_id,accrual_date) do nothing returning id into v_accrual_id;
      if v_accrual_id is null then continue; end if;

      if v_actor is null then
        select s.id into v_actor from public.staff s
        where s.clinic_id=v_admission.clinic_id and s.role='admin' and s.is_active=true
        order by s.created_at asc limit 1;
      end if;
      if v_actor is null or not exists(select 1 from public.staff s where s.id=v_actor and s.clinic_id=v_admission.clinic_id and s.is_active) then
        raise exception 'No valid active staff account available to attribute inpatient charges';
      end if;

      if coalesce(v_admission.daily_rate_xaf_snapshot,0)>0 then
        v_room := public.create_service_charge(v_admission.clinic_id,v_admission.patient_id,v_admission.visit_id,null,'admission',
          'Frais de chambre — '||v_admission.ward_name_snapshot||' (nuit du '||to_char(v_today,'DD/MM/YYYY')||')',
          v_admission.daily_rate_xaf_snapshot,v_actor);
        perform public.open_invoice_for_charge(v_room,v_actor);
      end if;
      select c.nursing_daily_rate_xaf into v_nursing_rate from public.clinics c where c.id=v_admission.clinic_id;
      v_nursing_rate := coalesce(v_nursing_rate,0);
      update public.inpatient_daily_accruals set nursing_rate_xaf=v_nursing_rate where id=v_accrual_id;
      if v_nursing_rate>0 then
        v_nursing := public.create_service_charge(v_admission.clinic_id,v_admission.patient_id,v_admission.visit_id,null,'admission',
          'Soins infirmiers — forfait journalier (nuit du '||to_char(v_today,'DD/MM/YYYY')||')',v_nursing_rate,v_actor);
        perform public.open_invoice_for_charge(v_nursing,v_actor);
      end if;
      update public.inpatient_daily_accruals set room_charge_id=v_room,nursing_charge_id=v_nursing where id=v_accrual_id;
      admission_id:=v_admission.id; clinic_id:=v_admission.clinic_id; room_charge_id:=v_room; nursing_charge_id:=v_nursing;
      v_processed:=v_processed+1;
      return next;
    exception when others then
      v_failed:=v_failed+1;
      v_errors:=v_errors||jsonb_build_array(jsonb_build_object('admission_id',v_admission.id,'clinic_id',v_admission.clinic_id,'error',sqlerrm));
    end;
  end loop;

  update public.inpatient_billing_runs set completed_at=now(),
    status=case when v_failed=0 then 'succeeded' when v_processed=0 then 'failed' else 'partial' end,
    admissions_processed=v_processed,admissions_failed=v_failed,errors=v_errors
  where id=v_run_id;
  return;
exception when others then
  update public.inpatient_billing_runs set completed_at=now(),status='failed',
    admissions_processed=v_processed,admissions_failed=v_failed+1,
    errors=v_errors||jsonb_build_array(jsonb_build_object('error',sqlerrm))
  where id=v_run_id;
  raise;
end;
$$;
revoke all on function public.accrue_nightly_inpatient_charges(uuid) from public,anon,authenticated;

-- Discharge closes the final bed interval and reconciles the current local
-- night if the patient occupied a bed at midnight and the scheduled job has
-- not already created that date's accrual. No same-day minimum-night charge.
create or replace function public.discharge_patient(
  p_clinic_id uuid,p_admission_id uuid,p_discharged_by uuid,p_discharge_summary text,
  p_discharge_type text default 'routine',p_outcome text default null
) returns void language plpgsql set search_path=pg_catalog,public,auth as $$
declare
  v_admission public.admissions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_today date := (now() at time zone 'Africa/Douala')::date;
  v_midnight timestamptz;
  v_occupancy public.inpatient_bed_occupancies%rowtype;
  v_accrual_id uuid;
  v_actor uuid := p_discharged_by;
  v_room uuid;
  v_nursing uuid;
  v_nursing_rate numeric(10,2);
begin
  if p_clinic_id <> public.current_staff_clinic_id()
     or public.current_staff_role() not in ('admin','nurse','doctor') then
    raise exception 'Not authorized to discharge patients in this clinic';
  end if;
  select * into v_admission from public.admissions
    where id=p_admission_id and clinic_id=p_clinic_id for update;
  if v_admission.id is null then raise exception 'Admission does not belong to this clinic'; end if;
  if v_admission.status <> 'admitted' then raise exception 'Only an admitted patient can be discharged (current status: %)',v_admission.status; end if;
  if p_discharge_summary is null or trim(p_discharge_summary)='' then raise exception 'A discharge summary is required'; end if;
  if p_discharge_type not in ('routine','transfer_out','against_medical_advice','deceased') then raise exception 'Invalid discharge type: %',p_discharge_type; end if;

  v_midnight := v_today::timestamp at time zone 'Africa/Douala';
  select * into v_occupancy from public.inpatient_bed_occupancies
  where admission_id=p_admission_id and clinic_id=p_clinic_id
    and started_at<=v_midnight and (ended_at is null or ended_at>v_midnight)
  order by started_at desc limit 1 for update;

  if v_occupancy.id is not null then
    insert into public.inpatient_daily_accruals(admission_id,clinic_id,accrual_date,night_cutoff_at,room_ward_id,room_ward_name,room_rate_xaf)
    values(p_admission_id,p_clinic_id,v_today,v_midnight,v_occupancy.ward_id,v_occupancy.ward_name_snapshot,v_occupancy.daily_rate_xaf_snapshot)
    on conflict(admission_id,accrual_date) do nothing returning id into v_accrual_id;
    if v_accrual_id is not null then
      if v_occupancy.daily_rate_xaf_snapshot>0 then
        v_room:=public.create_service_charge(p_clinic_id,v_admission.patient_id,v_admission.visit_id,null,'admission',
          'Frais de chambre — '||v_occupancy.ward_name_snapshot||' (nuit du '||to_char(v_today,'DD/MM/YYYY')||')',
          v_occupancy.daily_rate_xaf_snapshot,v_actor);
        perform public.open_invoice_for_charge(v_room,v_actor);
      end if;
      select coalesce(nursing_daily_rate_xaf,0) into v_nursing_rate from public.clinics where id=p_clinic_id;
      update public.inpatient_daily_accruals set nursing_rate_xaf=v_nursing_rate where id=v_accrual_id;
      if v_nursing_rate>0 then
        v_nursing:=public.create_service_charge(p_clinic_id,v_admission.patient_id,v_admission.visit_id,null,'admission',
          'Soins infirmiers — forfait journalier (nuit du '||to_char(v_today,'DD/MM/YYYY')||')',v_nursing_rate,v_actor);
        perform public.open_invoice_for_charge(v_nursing,v_actor);
      end if;
      update public.inpatient_daily_accruals set room_charge_id=v_room,nursing_charge_id=v_nursing where id=v_accrual_id;
    end if;
  end if;

  update public.inpatient_bed_occupancies set ended_at=v_now,ended_by=p_discharged_by,end_reason='discharge'
    where admission_id=p_admission_id and clinic_id=p_clinic_id and ended_at is null;
  if v_admission.bed_id is not null then update public.beds set status='available' where id=v_admission.bed_id and clinic_id=p_clinic_id; end if;
  update public.admissions set status='discharged',discharge_summary=p_discharge_summary,
    discharge_type=p_discharge_type,discharge_outcome=p_outcome,discharged_by=p_discharged_by,
    discharged_at=v_now where id=p_admission_id and clinic_id=p_clinic_id;
  update public.visits set status='discharged' where id=v_admission.visit_id and clinic_id=p_clinic_id;
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(p_clinic_id,p_discharged_by,'admission.discharged','admission',p_admission_id,
    jsonb_build_object('discharge_summary',p_discharge_summary,'discharge_type',p_discharge_type,'outcome',p_outcome,'discharged_at',v_now,'night_reconciled',v_accrual_id is not null));
end;
$$;

-- Read-only, clinic-scoped itemized inpatient account. It includes charges
-- recorded on this admission's visit from admission time onward and computes
-- receipts from completed allocations rather than assuming an invoice paid.
create or replace function public.get_inpatient_running_account(p_clinic_id uuid,p_admission_id uuid)
returns table(
  service_charge_id uuid,service_date date,created_at timestamptz,category text,description text,
  amount_xaf numeric,patient_paid_xaf numeric,insurer_paid_xaf numeric,outstanding_xaf numeric,status text
) language sql stable security invoker set search_path=pg_catalog,public,auth as $$
  select sc.id,sc.service_date,sc.created_at,sc.category,sc.description,sc.amount_xaf,
    coalesce(pa.patient_paid,0)::numeric,coalesce(pa.insurer_paid,0)::numeric,
    greatest(0,sc.amount_xaf-coalesce(pa.patient_paid,0)-coalesce(pa.insurer_paid,0))::numeric,
    sc.status::text
  from public.admissions a
  join public.service_charges sc on sc.clinic_id=a.clinic_id and sc.patient_id=a.patient_id and sc.visit_id=a.visit_id
  left join lateral (
    select sum(case when p.payer_type='patient' then al.amount_xaf else 0 end) as patient_paid,
           sum(case when p.payer_type='insurer' then al.amount_xaf else 0 end) as insurer_paid
    from public.payment_allocations al join public.payments p on p.id=al.payment_id
    where al.service_charge_id=sc.id and p.status='completed'
  ) pa on true
  where a.id=p_admission_id and a.clinic_id=p_clinic_id
    and p_clinic_id=public.current_staff_clinic_id()
    and sc.created_at>=coalesce(a.admitted_at,a.bed_assigned_at,a.recommended_at)
  order by sc.created_at,sc.id;
$$;
revoke all on function public.get_inpatient_running_account(uuid,uuid) from public,anon;
grant execute on function public.get_inpatient_running_account(uuid,uuid) to authenticated;

comment on table public.inpatient_bed_occupancies is 'Time-stamped bed/ward occupancy history with immutable tariff snapshots; calendar-night billing uses the interval occupied at Africa/Douala midnight.';
comment on table public.inpatient_billing_runs is 'Audit log for nightly inpatient billing scheduler runs, including partial failures.';
