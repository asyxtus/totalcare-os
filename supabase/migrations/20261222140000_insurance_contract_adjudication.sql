-- Phase 2-4: contract-aware adjudication, immutable charge snapshots and pre-authorisation workflow.
begin;

alter table public.service_charges
  add column if not exists insurer_pending_xaf numeric(14,2) not null default 0,
  add column if not exists insurance_adjudication_status text not null default 'legacy',
  add column if not exists insurance_policy_id uuid references public.patient_insurance(id),
  add column if not exists insurance_contract_id uuid references public.insurance_contracts(id),
  add column if not exists insurance_plan_id uuid references public.insurance_contract_plans(id),
  add column if not exists insurance_rule_id uuid references public.insurance_contract_rules(id),
  add column if not exists insurance_deductible_applied_xaf numeric(14,2) not null default 0,
  add column if not exists insurance_adjudication_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists insurance_authorization_status text not null default 'not_required';

alter table public.service_charges
  drop constraint if exists service_charges_insurance_adjudication_status_check,
  add constraint service_charges_insurance_adjudication_status_check
    check (insurance_adjudication_status in ('legacy','covered','excluded','pending_authorization','no_policy','authorization_denied')),
  drop constraint if exists service_charges_insurance_authorization_status_check,
  add constraint service_charges_insurance_authorization_status_check
    check (insurance_authorization_status in ('not_required','pending','approved','partially_approved','denied')),
  drop constraint if exists service_charges_insurance_amounts_nonnegative,
  add constraint service_charges_insurance_amounts_nonnegative
    check (coalesce(insurer_pending_xaf,0) >= 0 and coalesce(insurance_deductible_applied_xaf,0) >= 0);

create index if not exists service_charges_insurance_pending_idx
  on public.service_charges(clinic_id, insurance_authorization_status, service_date)
  where insurer_pending_xaf > 0;

create unique index if not exists service_charges_id_clinic_uidx
  on public.service_charges(id, clinic_id);

create table if not exists public.insurance_authorizations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  service_charge_id uuid not null references public.service_charges(id),
  insurer_id uuid not null references public.insurers(id),
  policy_id uuid references public.patient_insurance(id),
  requested_amount_xaf numeric(14,2) not null check (requested_amount_xaf >= 0),
  authorized_amount_xaf numeric(14,2) not null default 0 check (authorized_amount_xaf >= 0),
  status text not null default 'pending'
    check (status in ('pending','approved','partially_approved','denied')),
  insurer_reference text,
  notes text,
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insurance_authorizations_charge_unique unique(service_charge_id),
  constraint insurance_authorizations_tenant_charge_fk
    foreign key(service_charge_id, clinic_id)
    references public.service_charges(id, clinic_id)
);

alter table public.insurance_authorizations enable row level security;
create policy insurance_authorizations_select_clinic on public.insurance_authorizations
  for select to authenticated using (clinic_id = public.current_staff_clinic_id());
revoke all on public.insurance_authorizations from anon, public;
revoke insert, update, delete, truncate, references, trigger on public.insurance_authorizations from authenticated;
grant select on public.insurance_authorizations to authenticated;

create or replace function public.apply_insurance_split()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_policy record;
  v_plan record;
  v_rule record;
  v_service_code text;
  v_service_category text;
  v_coverage_pct numeric(5,2);
  v_copay_pct numeric(5,2);
  v_copay_fixed numeric(14,2);
  v_deductible numeric(14,2);
  v_visit_limit numeric(14,2);
  v_annual_limit numeric(14,2);
  v_prior_deductible numeric(14,2) := 0;
  v_prior_visit_benefit numeric(14,2) := 0;
  v_prior_annual_benefit numeric(14,2) := 0;
  v_deductible_applied numeric(14,2) := 0;
  v_eligible_amount numeric(14,2) := 0;
  v_insurer_amount numeric(14,2) := 0;
  v_gross numeric(14,2) := coalesce(new.amount_xaf,0);
  v_service_day date := coalesce(new.service_date,current_date);
  v_excluded boolean := false;
  v_preauth boolean := false;
begin
  new.service_date := v_service_day;
  new.insurer_pending_xaf := 0;
  new.insurance_deductible_applied_xaf := 0;
  new.insurance_authorization_status := 'not_required';
  new.insurance_rule_id := null;
  new.insurance_adjudication_snapshot := '{}'::jsonb;

  select pi.id as policy_id, pi.insurer_id, pi.contract_plan_id, i.coverage_percentage
    into v_policy
  from public.patient_insurance pi
  join public.insurers i on i.id = pi.insurer_id and i.clinic_id = pi.clinic_id and i.is_active
  where pi.clinic_id = new.clinic_id
    and pi.patient_id = new.patient_id
    and pi.is_active
    and pi.coverage_start_date <= v_service_day
    and (pi.coverage_end_date is null or pi.coverage_end_date >= v_service_day)
  order by pi.coverage_start_date desc, pi.created_at desc
  limit 1;

  if v_policy.policy_id is null then
    new.insurer_id := null;
    new.insurer_portion_xaf := 0;
    new.patient_portion_xaf := v_gross;
    new.insurance_adjudication_status := 'no_policy';
    new.insurance_adjudication_snapshot := jsonb_build_object(
      'version',1,'status','no_policy','service_date',v_service_day,'gross_xaf',v_gross);
    return new;
  end if;

  new.insurance_policy_id := v_policy.policy_id;
  new.insurer_id := v_policy.insurer_id;

  -- Preserve the legacy flat percentage path for policies not linked to a plan.
  if v_policy.contract_plan_id is null then
    new.insurer_portion_xaf := round(v_gross * v_policy.coverage_percentage / 100,2);
    new.patient_portion_xaf := v_gross - new.insurer_portion_xaf;
    new.insurance_adjudication_status := 'legacy';
    new.insurance_adjudication_snapshot := jsonb_build_object(
      'version',1,'status','legacy','policy_id',v_policy.policy_id,
      'insurer_id',v_policy.insurer_id,'coverage_percentage',v_policy.coverage_percentage,
      'service_date',v_service_day,'gross_xaf',v_gross,
      'insurer_portion_xaf',new.insurer_portion_xaf,'patient_portion_xaf',new.patient_portion_xaf);
    return new;
  end if;

  select pl.id as plan_id, pl.contract_id, pl.default_coverage_percentage,
         pl.deductible_per_visit_xaf, pl.annual_benefit_limit_xaf,
         pl.per_visit_limit_xaf, pl.default_copay_percentage, pl.default_copay_fixed_xaf,
         c.default_coverage_percentage as contract_coverage
    into v_plan
  from public.insurance_contract_plans pl
  join public.insurance_contracts c on c.id=pl.contract_id and c.clinic_id=pl.clinic_id
  where pl.id=v_policy.contract_plan_id and pl.clinic_id=new.clinic_id
    and pl.status='active' and c.status='active'
    and c.insurer_id=v_policy.insurer_id
    and c.effective_from <= v_service_day
    and (c.effective_to is null or c.effective_to >= v_service_day);

  if v_plan.plan_id is null then
    new.insurer_portion_xaf := 0;
    new.patient_portion_xaf := v_gross;
    new.insurance_adjudication_status := 'no_policy';
    new.insurance_adjudication_snapshot := jsonb_build_object(
      'version',1,'status','no_policy','reason','contract_or_plan_not_effective',
      'policy_id',v_policy.policy_id,'plan_id',v_policy.contract_plan_id,
      'service_date',v_service_day,'gross_xaf',v_gross);
    return new;
  end if;

  new.insurance_contract_id := v_plan.contract_id;
  new.insurance_plan_id := v_plan.plan_id;

  select sp.service_code, sp.category
    into v_service_code, v_service_category
  from public.service_prices sp
  where sp.id=new.service_price_id and sp.clinic_id=new.clinic_id;

  v_service_category := case
    when lower(coalesce(v_service_category,new.category)) in ('consultation','pharmacy','lab','admission','procedure','other')
      then lower(coalesce(v_service_category,new.category))
    when lower(new.category) in ('lab_test','laboratory','laboratory_test','lab_order') then 'lab'
    when lower(new.category) in ('medicine','medication','dispensing','pharmacy_sale') then 'pharmacy'
    when lower(new.category) in ('room','inpatient','ward','bed') then 'admission'
    when lower(new.category) in ('imaging','ecg','echo','diagnostic','procedure') then 'procedure'
    when lower(new.category) in ('consult','consultation_fee') then 'consultation'
    else 'other' end;

  select r.* into v_rule
  from public.insurance_contract_rules r
  where r.clinic_id=new.clinic_id
    and r.contract_id=v_plan.contract_id
    and (r.plan_id is null or r.plan_id=v_plan.plan_id)
    and r.service_category=v_service_category
    and (r.service_code is null or (v_service_code is not null and r.service_code=v_service_code))
    and r.effective_from <= v_service_day
    and (r.effective_to is null or r.effective_to >= v_service_day)
  order by (r.service_code is not null) desc,
           (r.plan_id is not null) desc,
           r.priority asc,
           r.is_excluded desc,
           r.created_at desc,
           r.id
  limit 1;

  v_excluded := coalesce(v_rule.is_excluded,false);
  v_preauth := coalesce(v_rule.preauthorization_required,false);
  v_coverage_pct := coalesce(v_rule.coverage_percentage,v_plan.default_coverage_percentage,
                              v_plan.contract_coverage,v_policy.coverage_percentage);
  v_copay_pct := coalesce(v_rule.copay_percentage,v_plan.default_copay_percentage,0);
  v_copay_fixed := coalesce(v_rule.copay_fixed_xaf,v_plan.default_copay_fixed_xaf,0);
  v_deductible := coalesce(v_rule.deductible_xaf,v_plan.deductible_per_visit_xaf,0);
  v_visit_limit := coalesce(v_rule.per_visit_limit_xaf,v_plan.per_visit_limit_xaf);
  v_annual_limit := coalesce(v_rule.annual_limit_xaf,v_plan.annual_benefit_limit_xaf);

  if v_excluded then
    new.insurer_portion_xaf := 0;
    new.patient_portion_xaf := v_gross;
    new.insurance_adjudication_status := 'excluded';
  else
    if new.visit_id is not null then
      select coalesce(sum(sc.insurance_deductible_applied_xaf),0),
             coalesce(sum(sc.insurer_portion_xaf + sc.insurer_pending_xaf),0)
        into v_prior_deductible,v_prior_visit_benefit
      from public.service_charges sc
      where sc.clinic_id=new.clinic_id and sc.patient_id=new.patient_id
        and sc.visit_id=new.visit_id and sc.insurance_plan_id=v_plan.plan_id
        and sc.status <> 'void';
    end if;

    if v_annual_limit is not null then
      select coalesce(sum(sc.insurer_portion_xaf + sc.insurer_pending_xaf),0)
        into v_prior_annual_benefit
      from public.service_charges sc
      where sc.clinic_id=new.clinic_id and sc.patient_id=new.patient_id
        and sc.insurance_plan_id=v_plan.plan_id
        and sc.service_date >= date_trunc('year',v_service_day)::date
        and sc.service_date < (date_trunc('year',v_service_day) + interval '1 year')::date
        and sc.status <> 'void';
    end if;

    v_deductible_applied := least(v_gross,greatest(v_deductible-v_prior_deductible,0));
    v_eligible_amount := greatest(v_gross-v_deductible_applied,0);
    v_insurer_amount := round(v_eligible_amount * v_coverage_pct / 100,2);
    v_insurer_amount := greatest(v_insurer_amount - round(v_eligible_amount*v_copay_pct/100,2) - v_copay_fixed,0);
    if v_visit_limit is not null then
      v_insurer_amount := least(v_insurer_amount,greatest(v_visit_limit-v_prior_visit_benefit,0));
    end if;
    if v_annual_limit is not null then
      v_insurer_amount := least(v_insurer_amount,greatest(v_annual_limit-v_prior_annual_benefit,0));
    end if;
    v_insurer_amount := least(greatest(v_insurer_amount,0),v_gross-v_deductible_applied);

    new.insurance_deductible_applied_xaf := v_deductible_applied;
    if v_preauth and v_insurer_amount > 0 then
      new.insurer_portion_xaf := 0;
      new.insurer_pending_xaf := v_insurer_amount;
      new.patient_portion_xaf := v_gross-v_insurer_amount;
      new.insurance_adjudication_status := 'pending_authorization';
      new.insurance_authorization_status := 'pending';
    else
      new.insurer_portion_xaf := v_insurer_amount;
      new.insurer_pending_xaf := 0;
      new.patient_portion_xaf := v_gross-v_insurer_amount;
      new.insurance_adjudication_status := 'covered';
    end if;
  end if;

  new.insurance_rule_id := v_rule.id;
  new.insurance_adjudication_snapshot := jsonb_build_object(
    'version',1,'status',new.insurance_adjudication_status,
    'service_date',v_service_day,'service_category',v_service_category,
    'service_code',v_service_code,'gross_xaf',v_gross,
    'policy_id',v_policy.policy_id,'insurer_id',v_policy.insurer_id,
    'contract_id',v_plan.contract_id,'plan_id',v_plan.plan_id,'rule_id',v_rule.id,
    'rule_name',v_rule.rule_name,'excluded',v_excluded,
    'preauthorization_required',v_preauth,
    'coverage_percentage',v_coverage_pct,'copay_percentage',v_copay_pct,
    'copay_fixed_xaf',v_copay_fixed,'deductible_required_xaf',v_deductible,
    'deductible_applied_xaf',new.insurance_deductible_applied_xaf,
    'per_visit_limit_xaf',v_visit_limit,'annual_limit_xaf',v_annual_limit,
    'prior_visit_benefit_xaf',v_prior_visit_benefit,
    'prior_annual_benefit_xaf',v_prior_annual_benefit,
    'insurer_portion_xaf',new.insurer_portion_xaf,
    'insurer_pending_xaf',new.insurer_pending_xaf,
    'patient_portion_xaf',new.patient_portion_xaf);
  return new;
end;
$$;

create or replace function public.create_insurance_authorization_request()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if new.insurance_authorization_status='pending' and coalesce(new.insurer_pending_xaf,0)>0 then
    insert into public.insurance_authorizations(
      clinic_id,service_charge_id,insurer_id,policy_id,requested_amount_xaf,status
    ) values (
      new.clinic_id,new.id,new.insurer_id,new.insurance_policy_id,new.insurer_pending_xaf,'pending'
    ) on conflict(service_charge_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_create_insurance_authorization_request on public.service_charges;
create trigger trg_create_insurance_authorization_request
after insert on public.service_charges
for each row execute function public.create_insurance_authorization_request();

create or replace function public.resolve_insurance_authorization(
  p_service_charge_id uuid,
  p_decision text,
  p_authorized_amount_xaf numeric,
  p_insurer_reference text default null,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_staff_id uuid;
  v_role text;
  v_charge public.service_charges%rowtype;
  v_authorization public.insurance_authorizations%rowtype;
  v_amount numeric(14,2);
  v_status text;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select s.id,coalesce(s.active_role,s.role)::text into v_staff_id,v_role
  from public.staff s join public.clinics c on c.id=s.clinic_id and c.is_active
  where s.auth_user_id=v_uid and s.is_active
    and s.clinic_id=public.current_staff_clinic_id()
    and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk')
  order by s.id limit 1;
  if v_staff_id is null then raise exception 'Administrator or billing clerk access required' using errcode='42501'; end if;

  select * into v_charge from public.service_charges
  where id=p_service_charge_id and clinic_id=(select clinic_id from public.staff where id=v_staff_id)
  for update;
  if v_charge.id is null then raise exception 'Service charge not found in this clinic'; end if;
  select * into v_authorization from public.insurance_authorizations
  where service_charge_id=v_charge.id and clinic_id=v_charge.clinic_id for update;
  if v_authorization.id is null or v_authorization.status <> 'pending' then
    raise exception 'No pending pre-authorisation request exists for this charge';
  end if;
  if p_decision not in ('approved','partially_approved','denied') then raise exception 'Invalid authorization decision'; end if;

  v_amount := case when p_decision='denied' then 0 else round(coalesce(p_authorized_amount_xaf,0),2) end;
  if v_amount < 0 or v_amount > v_charge.insurer_pending_xaf then
    raise exception 'Authorized amount must be between zero and the requested amount';
  end if;
  if p_decision='approved' and v_amount <> v_charge.insurer_pending_xaf then
    raise exception 'Full approval must equal the requested amount; use partial approval otherwise';
  end if;
  if p_decision='partially_approved' and (v_amount <= 0 or v_amount >= v_charge.insurer_pending_xaf) then
    raise exception 'Partial approval must be greater than zero and less than the requested amount';
  end if;
  if p_decision='denied' and v_amount <> 0 then raise exception 'Denied authorization must be zero'; end if;

  v_status := case when p_decision='denied' then 'denied'
    when v_amount=v_charge.insurer_pending_xaf then 'approved' else 'partially_approved' end;

  update public.service_charges set
    insurer_portion_xaf=v_amount,
    insurer_pending_xaf=0,
    patient_portion_xaf=greatest(v_charge.amount_xaf-v_amount,0),
    insurance_authorization_status=v_status,
    insurance_adjudication_status=case when p_decision='denied' then 'authorization_denied' else 'covered' end,
    insurance_adjudication_snapshot=insurance_adjudication_snapshot ||
      jsonb_build_object('authorization_status',v_status,'authorized_amount_xaf',v_amount,
        'authorization_reference',nullif(btrim(coalesce(p_insurer_reference,'')),'')),
    updated_at=now()
  where id=v_charge.id;

  update public.insurance_authorizations set
    status=v_status,authorized_amount_xaf=v_amount,
    insurer_reference=nullif(btrim(coalesce(p_insurer_reference,'')),''),
    notes=nullif(btrim(coalesce(p_notes,'')),''),
    resolved_at=now(),resolved_by=v_staff_id,updated_at=now()
  where id=v_authorization.id;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_charge.clinic_id,v_staff_id,'insurance.preauthorization_resolved','service_charge',v_charge.id,
    jsonb_build_object('decision',v_status,'requested_xaf',v_charge.insurer_pending_xaf,'authorized_xaf',v_amount));
  return v_authorization.id;
end;
$$;

revoke all on function public.create_insurance_authorization_request() from public, anon, authenticated;
revoke all on function public.resolve_insurance_authorization(uuid,text,numeric,text,text) from public, anon;
grant execute on function public.resolve_insurance_authorization(uuid,text,numeric,text,text) to authenticated;

commit;