-- Phase 1: atomic, tenant-safe patient policy enrollment against a contract plan.
-- Existing policies without contract_plan_id remain supported on the legacy path.
begin;

create or replace function public.enroll_patient_insurance_policy(
  p_patient_id uuid,
  p_insurer_id uuid,
  p_policy_number text,
  p_policyholder_name text,
  p_contract_plan_id uuid,
  p_coverage_start_date date,
  p_coverage_end_date date
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_staff_id uuid;
  v_clinic_id uuid;
  v_policy_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_patient_id is null or p_insurer_id is null
     or nullif(btrim(p_policy_number), '') is null
     or p_coverage_start_date is null
     or (p_coverage_end_date is not null and p_coverage_end_date < p_coverage_start_date) then
    raise exception 'Valid patient, insurer, policy number and coverage dates are required';
  end if;

  select s.id, s.clinic_id
    into v_staff_id, v_clinic_id
  from public.staff s
  join public.clinics c on c.id = s.clinic_id and c.is_active
  where s.auth_user_id = v_uid and s.is_active
    and coalesce(s.active_role, s.role)::text in ('admin','receptionist','billing_clerk')
  order by s.id limit 1;

  if v_staff_id is null then
    raise exception 'Active clinic staff membership with insurance enrollment permission is required' using errcode = '42501';
  end if;

  perform 1 from public.patients p
   where p.id = p_patient_id and p.clinic_id = v_clinic_id
   for update;
  if not found then raise exception 'Patient does not belong to this clinic' using errcode = '42501'; end if;

  perform 1 from public.insurers i
   where i.id = p_insurer_id and i.clinic_id = v_clinic_id and i.is_active;
  if not found then raise exception 'Insurer is inactive or does not belong to this clinic'; end if;

  if p_contract_plan_id is not null then
    perform 1
    from public.insurance_contract_plans pl
    join public.insurance_contracts c
      on c.id = pl.contract_id and c.clinic_id = pl.clinic_id
    where pl.id = p_contract_plan_id
      and pl.clinic_id = v_clinic_id
      and pl.status = 'active'
      and c.insurer_id = p_insurer_id
      and c.status = 'active'
      and c.effective_from <= p_coverage_start_date
      and (c.effective_to is null or c.effective_to >= p_coverage_start_date)
      and (p_coverage_end_date is null or c.effective_to is null or c.effective_to >= p_coverage_end_date);
    if not found then
      raise exception 'Selected plan must be active, belong to this insurer and clinic, and cover the policy dates';
    end if;
  end if;

  -- The partial unique index permits one active policy. Retire the old
  -- policy only inside this same transaction, after all validation passed.
  update public.patient_insurance
     set is_active = false, updated_at = now()
   where patient_id = p_patient_id and clinic_id = v_clinic_id and is_active;

  insert into public.patient_insurance(
    clinic_id, patient_id, insurer_id, policy_number, policyholder_name,
    contract_plan_id, coverage_start_date, coverage_end_date, is_active, created_by
  ) values (
    v_clinic_id, p_patient_id, p_insurer_id, btrim(p_policy_number),
    nullif(btrim(coalesce(p_policyholder_name,'')), ''),
    p_contract_plan_id, p_coverage_start_date, p_coverage_end_date, true, v_staff_id
  ) returning id into v_policy_id;

  insert into public.audit_log(clinic_id, staff_id, action, entity_type, entity_id, details)
  values (v_clinic_id, v_staff_id, 'insurance.policy_enrolled', 'patient_insurance', v_policy_id,
    jsonb_build_object('patient_id',p_patient_id,'insurer_id',p_insurer_id,'contract_plan_id',p_contract_plan_id,
      'coverage_start_date',p_coverage_start_date,'coverage_end_date',p_coverage_end_date));

  return v_policy_id;
end;
$$;

revoke all on function public.enroll_patient_insurance_policy(uuid,uuid,text,text,uuid,date,date) from public, anon;
grant execute on function public.enroll_patient_insurance_policy(uuid,uuid,text,text,uuid,date,date) to authenticated;

commit;