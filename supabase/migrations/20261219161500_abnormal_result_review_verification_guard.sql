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
  v_verified_at timestamptz;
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
  if p_action_required is null then
    raise exception 'Explicitly indicate whether further clinical action is required';
  end if;

  select * into v_item
  from public.abnormal_result_work_items
  where id = p_work_item_id and clinic_id = v_actor.clinic_id
  for update;

  if v_item.id is null then raise exception 'Work item not found in your clinic'; end if;
  if v_item.status = 'closed' then raise exception 'Closed work items cannot be reviewed'; end if;

  select lr.verified_at into v_verified_at
  from public.lab_results lr
  where lr.id = v_item.lab_result_id and lr.clinic_id = v_actor.clinic_id;
  if v_verified_at is null and v_item.priority <> 'critical' then
    raise exception 'Routine abnormal results must be laboratory-verified before clinical review';
  end if;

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
     jsonb_build_object('review_disposition', case when p_action_required then 'action_required' else 'no_further_action' end,
       'critical_pre_verification_review', v_verified_at is null and v_item.priority = 'critical'));
end;
$function$;

revoke execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) from PUBLIC;
revoke execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) from anon;
grant execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) to authenticated;
