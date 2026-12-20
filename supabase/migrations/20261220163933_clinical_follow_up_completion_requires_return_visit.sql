-- Forward source for staging migration 20261220163933_clinical_follow_up_completion_requires_return_visit.
-- A follow-up cannot be marked complete using its source consultation; it must link to a later completed return consultation.

create or replace function public.complete_clinical_follow_up(
  p_obligation_id uuid,
  p_completed_visit_id uuid,
  p_outcome_notes text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor uuid;
  v_obligation public.clinical_follow_up_obligations%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_staff_role() not in ('admin','doctor') then raise exception 'Doctor/admin role required'; end if;
  select s.id into v_actor from public.staff s
  where s.auth_user_id=auth.uid() and s.clinic_id=public.current_staff_clinic_id() and s.is_active
  limit 1;
  if v_actor is null then raise exception 'Active staff identity required'; end if;

  select * into v_obligation from public.clinical_follow_up_obligations
  where id=p_obligation_id and clinic_id=public.current_staff_clinic_id()
  for update;
  if v_obligation.id is null then raise exception 'Follow-up obligation not found'; end if;
  if v_obligation.status not in ('open','scheduled','missed') then raise exception 'Follow-up is already closed'; end if;
  if p_outcome_notes is null or length(btrim(p_outcome_notes)) < 3 then raise exception 'Outcome notes are required'; end if;
  if p_completed_visit_id = v_obligation.source_visit_id then raise exception 'The original consultation cannot complete its own follow-up'; end if;

  if not exists (
    select 1 from public.visits v
    where v.id=p_completed_visit_id and v.clinic_id=v_obligation.clinic_id
      and v.patient_id=v_obligation.patient_id and v.created_at >= v_obligation.created_at
  ) then raise exception 'Return visit must be a new visit for this patient and clinic'; end if;

  if not exists (
    select 1 from public.consultations c
    where c.visit_id=p_completed_visit_id and c.clinic_id=v_obligation.clinic_id
      and c.completed_at is not null and c.completed_at >= v_obligation.created_at
  ) then raise exception 'The linked return visit must have a completed consultation after the follow-up was created'; end if;

  update public.clinical_follow_up_obligations
  set status='completed', completed_visit_id=p_completed_visit_id,
      outcome_notes=btrim(p_outcome_notes), closed_by=v_actor, closed_at=now(),
      updated_by=v_actor, updated_at=now()
  where id=p_obligation_id;

  insert into public.clinical_follow_up_events(clinic_id,obligation_id,event_type,actor_staff_id,details)
  values(v_obligation.clinic_id,p_obligation_id,'completed',v_actor,
    jsonb_build_object('completed_visit_id',p_completed_visit_id,'outcome_notes',btrim(p_outcome_notes)));
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_obligation.clinic_id,v_actor,'clinical_follow_up.completed','clinical_follow_up_obligation',p_obligation_id,
    jsonb_build_object('completed_visit_id',p_completed_visit_id));
end;
$$;

revoke all on function public.complete_clinical_follow_up(uuid,uuid,text) from public, anon;
grant execute on function public.complete_clinical_follow_up(uuid,uuid,text) to authenticated;
