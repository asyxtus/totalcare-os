-- Forward source for staging migration 20261220163359_clinical_follow_up_workflow_and_missed_detection.
-- Adds linked appointments, immutable event history, actor-bound RPCs and missed detection.
-- The migration was applied to the existing staging project only.

alter table public.appointments
  add column if not exists clinical_follow_up_obligation_id uuid;

alter table public.appointments
  add constraint appointments_clinical_follow_up_obligation_fk
  foreign key (clinical_follow_up_obligation_id)
  references public.clinical_follow_up_obligations(id)
  on delete set null;

create unique index if not exists appointments_one_per_follow_up_obligation
  on public.appointments(clinical_follow_up_obligation_id)
  where clinical_follow_up_obligation_id is not null;

create table if not exists public.clinical_follow_up_events (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  obligation_id uuid not null references public.clinical_follow_up_obligations(id) on delete cascade,
  event_type text not null check (event_type in ('created','appointment_linked','marked_missed','completed','cancelled','patient_declined')),
  actor_staff_id uuid references public.staff(id) on delete set null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists clinical_follow_up_events_obligation_created
  on public.clinical_follow_up_events(obligation_id, created_at desc);
alter table public.clinical_follow_up_events enable row level security;
drop policy if exists clinical_follow_up_events_select on public.clinical_follow_up_events;
create policy clinical_follow_up_events_select on public.clinical_follow_up_events
  for select to authenticated
  using (clinic_id = (select public.current_staff_clinic_id()));
revoke all on public.clinical_follow_up_events from anon, authenticated;
grant select on public.clinical_follow_up_events to authenticated;
grant all on public.clinical_follow_up_events to service_role;

drop policy if exists clinical_follow_up_insert on public.clinical_follow_up_obligations;
drop policy if exists clinical_follow_up_update on public.clinical_follow_up_obligations;
revoke insert, update, delete on public.clinical_follow_up_obligations from anon, authenticated;
grant select on public.clinical_follow_up_obligations to authenticated;

create or replace function public.schedule_clinical_followup_from_consultation(
  p_visit_id uuid, p_consultation_id uuid, p_doctor_id uuid,
  p_followup_date date, p_followup_time time, p_reason text, p_recommended_action text
)
returns table(appointment_id uuid, obligation_id uuid, entitlement_id uuid,
  normal_fee_xaf numeric, patient_fee_xaf numeric, discount_xaf numeric)
language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_booking record;
  v_visit record;
  v_scheduled_at timestamptz;
  v_obligation_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'A clinical follow-up reason is required'; end if;
  if p_recommended_action is null or length(btrim(p_recommended_action)) < 3 then raise exception 'A recommended clinical action is required'; end if;
  if length(btrim(p_reason)) > 2000 or length(btrim(p_recommended_action)) > 2000 then raise exception 'Follow-up text is too long'; end if;

  select v.* into v_visit from public.visits v
  where v.id = p_visit_id and v.clinic_id = public.current_staff_clinic_id() for update;
  if v_visit.id is null then raise exception 'Visit not found in current clinic'; end if;

  if not exists (
    select 1 from public.staff s
    where s.id = p_doctor_id and s.auth_user_id = auth.uid()
      and s.clinic_id = v_visit.clinic_id and s.is_active
      and coalesce(s.active_role, s.role) in ('doctor','admin')
  ) then raise exception 'Only the authenticated responsible clinician may create this follow-up'; end if;

  select * into v_booking from public.schedule_followup_from_consultation(
    p_visit_id, p_consultation_id, p_doctor_id, p_followup_date, p_followup_time, p_reason
  );
  if v_booking.appointment_id is null then raise exception 'Appointment booking did not return an appointment'; end if;

  select a.scheduled_at into v_scheduled_at from public.appointments a
  where a.id = v_booking.appointment_id and a.clinic_id = v_visit.clinic_id
    and a.patient_id = v_visit.patient_id for update;
  if v_scheduled_at is null then raise exception 'Booked appointment could not be verified'; end if;

  insert into public.clinical_follow_up_obligations(
    clinic_id, patient_id, source_visit_id, source_consultation_id,
    recommended_by, assigned_to, reason, recommended_action, due_at,
    status, appointment_id, created_by, updated_by
  ) values (
    v_visit.clinic_id, v_visit.patient_id, p_visit_id, p_consultation_id,
    p_doctor_id, p_doctor_id, btrim(p_reason), btrim(p_recommended_action),
    v_scheduled_at, 'scheduled', v_booking.appointment_id, p_doctor_id, p_doctor_id
  ) returning id into v_obligation_id;

  update public.appointments set clinical_follow_up_obligation_id = v_obligation_id
  where id = v_booking.appointment_id and clinic_id = v_visit.clinic_id;

  insert into public.clinical_follow_up_events(clinic_id, obligation_id, event_type, actor_staff_id, details)
  values
    (v_visit.clinic_id, v_obligation_id, 'created', p_doctor_id,
      jsonb_build_object('source_visit_id',p_visit_id,'source_consultation_id',p_consultation_id,'due_at',v_scheduled_at)),
    (v_visit.clinic_id, v_obligation_id, 'appointment_linked', p_doctor_id,
      jsonb_build_object('appointment_id',v_booking.appointment_id));

  insert into public.audit_log(clinic_id, staff_id, action, entity_type, entity_id, details)
  values (v_visit.clinic_id, p_doctor_id, 'clinical_follow_up.created', 'clinical_follow_up_obligation', v_obligation_id,
    jsonb_build_object('appointment_id',v_booking.appointment_id,'due_at',v_scheduled_at));

  return query select v_booking.appointment_id, v_obligation_id, v_booking.entitlement_id,
    v_booking.normal_fee_xaf, v_booking.patient_fee_xaf, v_booking.discount_xaf;
end;
$$;

create or replace function public.refresh_clinical_follow_up_missed(p_clinic_id uuid default null)
returns integer language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor uuid;
  v_clinic uuid;
  v_count integer := 0;
  r record;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  v_clinic := public.current_staff_clinic_id();
  if v_clinic is null or (p_clinic_id is not null and p_clinic_id <> v_clinic) then raise exception 'Clinic scope mismatch'; end if;
  if public.current_staff_role() not in ('admin','doctor','nurse') then raise exception 'Insufficient role to refresh missed follow-ups'; end if;
  select s.id into v_actor from public.staff s
  where s.auth_user_id = auth.uid() and s.clinic_id = v_clinic and s.is_active limit 1;
  if v_actor is null then raise exception 'Active staff identity required'; end if;

  for r in
    update public.clinical_follow_up_obligations o
    set status = 'missed', updated_at = now(), updated_by = v_actor
    from public.appointments a
    where a.id = o.appointment_id and a.clinic_id = v_clinic and o.clinic_id = v_clinic
      and o.status = 'scheduled' and a.status = 'scheduled'
      and a.scheduled_at <= now() - interval '2 hours'
    returning o.id, o.appointment_id, o.due_at
  loop
    insert into public.clinical_follow_up_events(clinic_id, obligation_id, event_type, actor_staff_id, details)
    values (v_clinic, r.id, 'marked_missed', v_actor,
      jsonb_build_object('appointment_id',r.appointment_id,'due_at',r.due_at,'grace_period_hours',2));
    insert into public.audit_log(clinic_id, staff_id, action, entity_type, entity_id, details)
    values (v_clinic, v_actor, 'clinical_follow_up.missed', 'clinical_follow_up_obligation', r.id,
      jsonb_build_object('appointment_id',r.appointment_id,'grace_period_hours',2));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.complete_clinical_follow_up(
  p_obligation_id uuid, p_completed_visit_id uuid, p_outcome_notes text
)
returns void language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor uuid;
  v_obligation public.clinical_follow_up_obligations%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_staff_role() not in ('admin','doctor') then raise exception 'Doctor/admin role required'; end if;
  select s.id into v_actor from public.staff s
  where s.auth_user_id=auth.uid() and s.clinic_id=public.current_staff_clinic_id() and s.is_active limit 1;
  if v_actor is null then raise exception 'Active staff identity required'; end if;
  select * into v_obligation from public.clinical_follow_up_obligations
  where id=p_obligation_id and clinic_id=public.current_staff_clinic_id() for update;
  if v_obligation.id is null then raise exception 'Follow-up obligation not found'; end if;
  if v_obligation.status not in ('open','scheduled','missed') then raise exception 'Follow-up is already closed'; end if;
  if p_outcome_notes is null or length(btrim(p_outcome_notes)) < 3 then raise exception 'Outcome notes are required'; end if;
  if not exists (select 1 from public.visits v where v.id=p_completed_visit_id
    and v.clinic_id=v_obligation.clinic_id and v.patient_id=v_obligation.patient_id) then
    raise exception 'Completion visit does not belong to this patient and clinic';
  end if;
  update public.clinical_follow_up_obligations
  set status='completed', completed_visit_id=p_completed_visit_id, outcome_notes=btrim(p_outcome_notes),
      closed_by=v_actor, closed_at=now(), updated_by=v_actor, updated_at=now()
  where id=p_obligation_id;
  insert into public.clinical_follow_up_events(clinic_id,obligation_id,event_type,actor_staff_id,details)
  values(v_obligation.clinic_id,p_obligation_id,'completed',v_actor,
    jsonb_build_object('completed_visit_id',p_completed_visit_id,'outcome_notes',btrim(p_outcome_notes)));
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_obligation.clinic_id,v_actor,'clinical_follow_up.completed','clinical_follow_up_obligation',p_obligation_id,
    jsonb_build_object('completed_visit_id',p_completed_visit_id));
end;
$$;

create or replace function public.close_clinical_follow_up(
  p_obligation_id uuid, p_terminal_status text, p_closure_reason text
)
returns void language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor uuid;
  v_obligation public.clinical_follow_up_obligations%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_staff_role() not in ('admin','doctor') then raise exception 'Doctor/admin role required'; end if;
  if p_terminal_status not in ('cancelled','patient_declined') then raise exception 'Invalid terminal status'; end if;
  if p_closure_reason is null or length(btrim(p_closure_reason)) < 3 then raise exception 'A documented reason is required'; end if;
  select s.id into v_actor from public.staff s
  where s.auth_user_id=auth.uid() and s.clinic_id=public.current_staff_clinic_id() and s.is_active limit 1;
  if v_actor is null then raise exception 'Active staff identity required'; end if;
  select * into v_obligation from public.clinical_follow_up_obligations
  where id=p_obligation_id and clinic_id=public.current_staff_clinic_id() for update;
  if v_obligation.id is null then raise exception 'Follow-up obligation not found'; end if;
  if v_obligation.status not in ('open','scheduled','missed') then raise exception 'Follow-up is already closed'; end if;
  update public.clinical_follow_up_obligations
  set status=p_terminal_status, closure_reason=btrim(p_closure_reason),
      closed_by=v_actor, closed_at=now(), updated_by=v_actor, updated_at=now()
  where id=p_obligation_id;
  insert into public.clinical_follow_up_events(clinic_id,obligation_id,event_type,actor_staff_id,details)
  values(v_obligation.clinic_id,p_obligation_id,p_terminal_status,v_actor,
    jsonb_build_object('closure_reason',btrim(p_closure_reason)));
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_obligation.clinic_id,v_actor,'clinical_follow_up.'||p_terminal_status,'clinical_follow_up_obligation',p_obligation_id,
    jsonb_build_object('closure_reason',btrim(p_closure_reason)));
end;
$$;

revoke all on function public.schedule_clinical_followup_from_consultation(uuid,uuid,uuid,date,time,text,text) from public, anon;
revoke all on function public.refresh_clinical_follow_up_missed(uuid) from public, anon;
revoke all on function public.complete_clinical_follow_up(uuid,uuid,text) from public, anon;
revoke all on function public.close_clinical_follow_up(uuid,text,text) from public, anon;
grant execute on function public.schedule_clinical_followup_from_consultation(uuid,uuid,uuid,date,time,text,text) to authenticated;
grant execute on function public.refresh_clinical_follow_up_missed(uuid) to authenticated;
grant execute on function public.complete_clinical_follow_up(uuid,uuid,text) to authenticated;
grant execute on function public.close_clinical_follow_up(uuid,text,text) to authenticated;
