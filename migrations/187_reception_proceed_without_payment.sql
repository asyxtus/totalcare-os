-- 187_reception_proceed_without_payment.sql
-- Reception registers the encounter and prepares its consultation charge.
-- Payment is collected separately in Billing; it must not block triage.
-- Keep the charge-existence check and write an audit event for every transition.

create or replace function public.advance_registered_visit_to_triage(
  p_visit_id uuid,
  p_staff_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_visit public.visits%rowtype;
  v_role text;
begin
  select *
    into v_visit
  from public.visits
  where id = p_visit_id
  for update;

  if not found then
    raise exception 'Visit not found';
  end if;

  if v_visit.status <> 'registered' then
    raise exception 'Visit is not in registered status (currently: %)', v_visit.status;
  end if;

  select coalesce(s.active_role, s.role)::text
    into v_role
  from public.staff s
  where s.id = p_staff_id
    and s.clinic_id = v_visit.clinic_id
    and s.auth_user_id = auth.uid()
    and s.is_active = true;

  if v_role is null or v_role not in ('admin', 'receptionist', 'doctor', 'billing_clerk') then
    raise exception 'Staff member is not authorized to advance this visit';
  end if;

  if not exists (
    select 1
    from public.service_charges sc
    where sc.visit_id = p_visit_id
      and sc.patient_id = v_visit.patient_id
      and sc.clinic_id = v_visit.clinic_id
      and sc.category = 'consultation'
      and sc.status <> 'void'
  ) then
    raise exception 'No valid consultation charge found for this visit';
  end if;

  update public.visits
  set status = 'triage'
  where id = p_visit_id;

  insert into public.audit_log (
    clinic_id, staff_id, action, entity_type, entity_id, details
  ) values (
    v_visit.clinic_id,
    p_staff_id,
    'visit.advanced_to_triage_payment_pending',
    'visit',
    p_visit_id,
    jsonb_build_object(
      'payment_required_at_reception', false,
      'consultation_charge_exists', true,
      'is_emergency', coalesce(v_visit.is_emergency, false)
    )
  );
end;
$$;

revoke all on function public.advance_registered_visit_to_triage(uuid, uuid) from public;
grant execute on function public.advance_registered_visit_to_triage(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
