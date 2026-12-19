-- Forward-only staging migration: strengthen abnormal-result closure and preserve test identity.
alter table public.abnormal_result_work_items
  add column if not exists review_disposition text,
  add column if not exists action_completion_notes text,
  add column if not exists closure_type text,
  add column if not exists refusal_details text,
  add column if not exists clinical_outcome text,
  add column if not exists risks_explained text,
  add column if not exists safety_netting text;

alter table public.abnormal_result_work_items
  drop constraint if exists abnormal_result_work_items_review_disposition_check,
  add constraint abnormal_result_work_items_review_disposition_check
    check (review_disposition is null or review_disposition in ('no_further_action','action_required')),
  drop constraint if exists abnormal_result_work_items_closure_type_check,
  add constraint abnormal_result_work_items_closure_type_check
    check (closure_type is null or closure_type in ('completed','patient_declined_care'));

comment on column public.abnormal_result_work_items.review_disposition is
  'Clinician decision recorded during review: no further action or action required.';
comment on column public.abnormal_result_work_items.action_completion_notes is
  'Clinician documentation of completed action or documented alternative before normal closure.';
comment on column public.abnormal_result_work_items.closure_type is
  'Distinguishes ordinary completion from closure after patient declined recommended care.';
comment on column public.abnormal_result_work_items.refusal_details is
  'Documented patient decision and circumstances when recommended care is declined.';
comment on column public.abnormal_result_work_items.clinical_outcome is
  'Clinical status/outcome at the time of patient-declined-care closure.';
comment on column public.abnormal_result_work_items.risks_explained is
  'Risks and likely consequences explained to the patient before refusal closure.';
comment on column public.abnormal_result_work_items.safety_netting is
  'Documented safety-netting, warning symptoms and where/when to seek care.';

-- Replace the old review entry point with a disposition-aware version.
create or replace function public.review_abnormal_result_work_item_v2(
  p_work_item_id uuid,
  p_interpretation text,
  p_action_plan text,
  p_action_required boolean
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor public.staff%rowtype;
  v_item public.abnormal_result_work_items%rowtype;
begin
  select * into v_actor
  from public.staff
  where auth_user_id = auth.uid()
    and clinic_id = public.current_staff_clinic_id()
    and is_active
  limit 1;

  if v_actor.id is null or coalesce(v_actor.active_role, v_actor.role) not in ('doctor','admin') then
    raise exception 'Only an authorised doctor or admin may clinically review a result';
  end if;

  select * into v_item
  from public.abnormal_result_work_items
  where id = p_work_item_id and clinic_id = v_actor.clinic_id
  for update;

  if v_item.id is null then raise exception 'Work item not found in your clinic'; end if;
  if v_item.status = 'closed' then raise exception 'Closed work items cannot be reviewed'; end if;
  if nullif(btrim(p_interpretation), '') is null then raise exception 'Clinical interpretation is required'; end if;
  if nullif(btrim(p_action_plan), '') is null then raise exception 'Document the action plan or why no further action is needed'; end if;

  update public.abnormal_result_work_items
  set reviewed_by = v_actor.id,
      reviewed_at = now(),
      clinical_interpretation = btrim(p_interpretation),
      action_plan = btrim(p_action_plan),
      review_disposition = case when p_action_required then 'action_required' else 'no_further_action' end,
      action_completion_notes = null,
      status = case when p_action_required then 'action_pending' else 'reviewed' end,
      updated_at = now()
  where id = p_work_item_id;

  insert into public.clinical_result_work_item_events
    (clinic_id, work_item_id, event_type, actor_staff_id, event_data)
  values
    (v_actor.clinic_id, p_work_item_id, 'reviewed', v_actor.id,
     jsonb_build_object('review_disposition', case when p_action_required then 'action_required' else 'no_further_action' end));
end;
$function$;

-- The former three-argument review RPC cannot bypass the new explicit disposition.
revoke all on function public.review_abnormal_result_work_item(uuid,text,text) from public, anon, authenticated;
grant execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) to authenticated;

-- Record a patient contact only after review, except for immediate critical-result escalation.
create or replace function public.record_abnormal_result_contact(
  p_work_item_id uuid,
  p_method text,
  p_outcome text,
  p_notes text default null,
  p_next_attempt_at timestamptz default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor public.staff%rowtype;
  v_item public.abnormal_result_work_items%rowtype;
  v_attempt_id uuid;
begin
  select * into v_actor
  from public.staff
  where auth_user_id = auth.uid()
    and clinic_id = public.current_staff_clinic_id()
    and is_active
  limit 1;

  if v_actor.id is null or coalesce(v_actor.active_role, v_actor.role) not in ('doctor','admin','nurse') then
    raise exception 'Not authorised to record patient contact';
  end if;

  select * into v_item
  from public.abnormal_result_work_items
  where id = p_work_item_id and clinic_id = v_actor.clinic_id
  for update;

  if v_item.id is null then raise exception 'Work item not found in your clinic'; end if;
  if v_item.status = 'closed' then raise exception 'Closed work items cannot receive new contact attempts'; end if;
  if v_item.reviewed_at is null and v_item.priority <> 'critical' then
    raise exception 'Clinical review is required before routine patient communication';
  end if;
  if p_outcome = 'declined' and nullif(btrim(p_notes), '') is null then
    raise exception 'Document what care was recommended and what the patient declined';
  end if;

  insert into public.patient_contact_attempts
    (clinic_id, work_item_id, attempted_by, method, outcome, notes, next_attempt_at)
  values
    (v_actor.clinic_id, p_work_item_id, v_actor.id, p_method, p_outcome,
     nullif(btrim(p_notes), ''), p_next_attempt_at)
  returning id into v_attempt_id;

  update public.abnormal_result_work_items
  set communication_status = case
        when p_outcome in ('reached','declined') then 'communicated'
        when p_outcome in ('no_answer','invalid_contact','message_left') then 'attempted'
        else communication_status
      end,
      updated_at = now()
  where id = p_work_item_id;

  insert into public.clinical_result_work_item_events
    (clinic_id, work_item_id, event_type, actor_staff_id, event_data)
  values
    (v_actor.clinic_id, p_work_item_id, 'communication_updated', v_actor.id,
     jsonb_build_object('attempt_id', v_attempt_id, 'method', p_method, 'outcome', p_outcome,
       'urgent_pre_review', v_item.reviewed_at is null and v_item.priority = 'critical'));

  return v_attempt_id;
end;
$function$;

-- Closure is a clinician attestation that required actions are complete, not merely that contact occurred.
create or replace function public.close_abnormal_result_work_item_v2(
  p_work_item_id uuid,
  p_closure_type text,
  p_action_completion_notes text default null,
  p_refusal_details text default null,
  p_clinical_outcome text default null,
  p_risks_explained text default null,
  p_safety_netting text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor public.staff%rowtype;
  v_item public.abnormal_result_work_items%rowtype;
  v_reason text;
begin
  select * into v_actor
  from public.staff
  where auth_user_id = auth.uid()
    and clinic_id = public.current_staff_clinic_id()
    and is_active
  limit 1;

  if v_actor.id is null or coalesce(v_actor.active_role, v_actor.role) not in ('doctor','admin') then
    raise exception 'Only an authorised doctor or admin may close a clinical result work item';
  end if;

  select * into v_item
  from public.abnormal_result_work_items
  where id = p_work_item_id and clinic_id = v_actor.clinic_id
  for update;

  if v_item.id is null then raise exception 'Work item not found in your clinic'; end if;
  if v_item.status = 'closed' then raise exception 'Work item is already closed'; end if;
  if v_item.reviewed_at is null or v_item.review_disposition is null then
    raise exception 'Documented clinical review is required before closure';
  end if;

  if v_item.communication_status = 'not_required'
     and nullif(btrim(v_item.communication_exception_reason), '') is null then
    raise exception 'A documented reason is required when communication is waived';
  end if;
  if v_item.communication_status not in ('communicated','not_required') then
    raise exception 'Patient communication is incomplete; the work item must remain open';
  end if;

  if p_closure_type = 'patient_declined_care' then
    if v_item.review_disposition <> 'action_required' then
      raise exception 'Patient-declined-care closure is only valid when the clinician recommended further action';
    end if;
    if v_item.communication_status <> 'communicated' then
      raise exception 'The patient must have been reached before recording declined care';
    end if;
    if nullif(btrim(p_refusal_details), '') is null
       or nullif(btrim(p_clinical_outcome), '') is null
       or nullif(btrim(p_risks_explained), '') is null
       or nullif(btrim(p_safety_netting), '') is null then
      raise exception 'Refusal details, clinical outcome, risks explained and safety-netting are all required';
    end if;
    v_reason := 'Closed — patient declined recommended care';
  elsif p_closure_type = 'completed' then
    if v_item.review_disposition = 'action_required'
       and nullif(btrim(p_action_completion_notes), '') is null then
      raise exception 'Document completion of the recommended action or the clinically approved alternative';
    end if;
    v_reason := case
      when v_item.review_disposition = 'action_required' then 'Clinical action documented as completed'
      else 'Clinical review determined no further action was required'
    end;
  else
    raise exception 'Invalid closure type';
  end if;

  update public.abnormal_result_work_items
  set status = 'closed',
      closed_at = now(),
      closed_by = v_actor.id,
      closure_type = p_closure_type,
      closure_reason = v_reason,
      action_completion_notes = case when p_closure_type = 'completed' then nullif(btrim(p_action_completion_notes), '') else null end,
      refusal_details = case when p_closure_type = 'patient_declined_care' then btrim(p_refusal_details) else null end,
      clinical_outcome = case when p_closure_type = 'patient_declined_care' then btrim(p_clinical_outcome) else null end,
      risks_explained = case when p_closure_type = 'patient_declined_care' then btrim(p_risks_explained) else null end,
      safety_netting = case when p_closure_type = 'patient_declined_care' then btrim(p_safety_netting) else null end,
      updated_at = now()
  where id = p_work_item_id;

  insert into public.clinical_result_work_item_events
    (clinic_id, work_item_id, event_type, actor_staff_id, event_data)
  values
    (v_actor.clinic_id, p_work_item_id, 'closed', v_actor.id,
     jsonb_build_object('closure_type', p_closure_type, 'review_disposition', v_item.review_disposition,
       'communication_status', v_item.communication_status, 'closure_reason', v_reason));

  if p_closure_type = 'patient_declined_care' then
    insert into public.clinical_result_work_item_events
      (clinic_id, work_item_id, event_type, actor_staff_id, event_data)
    values
      (v_actor.clinic_id, p_work_item_id, 'patient_declined_care', v_actor.id,
       jsonb_build_object('clinical_outcome_recorded', true, 'risks_explained', true, 'safety_netting_recorded', true));
  end if;
end;
$function$;

revoke all on function public.close_abnormal_result_work_item(uuid,text) from public, anon, authenticated;
grant execute on function public.close_abnormal_result_work_item_v2(uuid,text,text,text,text,text,text) to authenticated;
