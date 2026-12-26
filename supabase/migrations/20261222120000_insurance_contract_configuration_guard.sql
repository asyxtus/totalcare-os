-- Protect insurance contract configuration lifecycle.
-- Drafts may be edited; activation requires at least one active plan.
-- Once active, configuration is immutable. Only suspension/termination is allowed.
create or replace function public.guard_insurance_contract_configuration()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_contract_status text;
  v_active_plan_count integer;
begin
  if tg_table_name = 'insurance_contracts' then
    if tg_op = 'INSERT' then
      if new.status <> 'draft' then raise exception 'Insurance contracts must be created as drafts.'; end if;
      return new;
    end if;
    if old.status = 'draft' and new.status = 'active' then
      select count(*) into v_active_plan_count from public.insurance_contract_plans p
      where p.contract_id = old.id and p.clinic_id = old.clinic_id and p.status = 'active';
      if v_active_plan_count < 1 then raise exception 'At least one active plan is required before contract activation.'; end if;
      if new.effective_to is not null and new.effective_to < new.effective_from then raise exception 'Contract effective date range is invalid.'; end if;
      return new;
    end if;
    if old.status = 'active' and new.status in ('suspended','terminated') then
      if (to_jsonb(new) - array['status','updated_by','updated_at']::text[]) is distinct from
         (to_jsonb(old) - array['status','updated_by','updated_at']::text[]) then
        raise exception 'An active contract is immutable. Create a new version for changes.';
      end if;
      return new;
    end if;
    if old.status <> 'draft' then raise exception 'Only draft contracts can be edited.'; end if;
    if new.status not in ('draft','active') then raise exception 'Invalid contract status transition.'; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then raise exception 'Insurance contract configuration cannot be deleted; use status and effective dates.'; end if;
  if tg_table_name in ('insurance_contract_plans','insurance_contract_rules') then
    select c.status into v_contract_status from public.insurance_contracts c
    where c.id = coalesce(new.contract_id, old.contract_id) and c.clinic_id = coalesce(new.clinic_id, old.clinic_id);
    if v_contract_status is distinct from 'draft' then
      raise exception 'Plans and rules can only be changed while their contract is a draft.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_insurance_contract_configuration on public.insurance_contracts;
create trigger guard_insurance_contract_configuration before insert or update on public.insurance_contracts
for each row execute function public.guard_insurance_contract_configuration();

drop trigger if exists guard_insurance_plan_configuration on public.insurance_contract_plans;
create trigger guard_insurance_plan_configuration before insert or update or delete on public.insurance_contract_plans
for each row execute function public.guard_insurance_contract_configuration();

drop trigger if exists guard_insurance_rule_configuration on public.insurance_contract_rules;
create trigger guard_insurance_rule_configuration before insert or update or delete on public.insurance_contract_rules
for each row execute function public.guard_insurance_contract_configuration();

revoke all on function public.guard_insurance_contract_configuration() from public, anon, authenticated;
