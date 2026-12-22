-- Insurance contract foundation.
-- Forward-only staging schema extension. Existing insurer, patient policy,
-- service charge, invoice, claim and payment records are preserved.
begin;

create unique index if not exists insurers_id_clinic_id_uidx
  on public.insurers(id, clinic_id);

create table if not exists public.insurance_contracts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  insurer_id uuid not null,
  contract_code text not null,
  name text not null,
  status text not null default 'draft'
    check (status in ('draft','active','suspended','expired','terminated')),
  effective_from date not null,
  effective_to date,
  default_coverage_percentage numeric(5,2),
  currency_code text not null default 'XAF' check (currency_code = 'XAF'),
  contract_reference text,
  notes text,
  created_by uuid references public.staff(id),
  updated_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  activated_at timestamptz,
  constraint insurance_contracts_insurer_tenant_fk
    foreign key (insurer_id, clinic_id) references public.insurers(id, clinic_id),
  constraint insurance_contracts_date_range
    check (effective_to is null or effective_to >= effective_from),
  constraint insurance_contracts_coverage_range
    check (default_coverage_percentage is null or (default_coverage_percentage >= 0 and default_coverage_percentage <= 100)),
  constraint insurance_contracts_code_unique unique (clinic_id, contract_code),
  constraint insurance_contracts_id_clinic_unique unique (id, clinic_id)
);

create table if not exists public.insurance_contract_plans (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  contract_id uuid not null,
  plan_code text not null,
  name text not null,
  status text not null default 'active'
    check (status in ('active','inactive')),
  default_coverage_percentage numeric(5,2),
  deductible_per_visit_xaf numeric(14,2) not null default 0,
  annual_benefit_limit_xaf numeric(14,2),
  per_visit_limit_xaf numeric(14,2),
  default_copay_percentage numeric(5,2) not null default 0,
  default_copay_fixed_xaf numeric(14,2) not null default 0,
  requires_member_card boolean not null default false,
  notes text,
  created_by uuid references public.staff(id),
  updated_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insurance_contract_plans_contract_tenant_fk
    foreign key (contract_id, clinic_id) references public.insurance_contracts(id, clinic_id),
  constraint insurance_contract_plans_code_unique unique (contract_id, plan_code),
  constraint insurance_contract_plans_id_clinic_unique unique (id, clinic_id),
  constraint insurance_contract_plans_composite_unique unique (id, contract_id, clinic_id),
  constraint insurance_contract_plans_coverage_range
    check (default_coverage_percentage is null or (default_coverage_percentage >= 0 and default_coverage_percentage <= 100)),
  constraint insurance_contract_plans_copay_range
    check (default_copay_percentage >= 0 and default_copay_percentage <= 100 and default_copay_fixed_xaf >= 0),
  constraint insurance_contract_plans_limits_nonnegative
    check (deductible_per_visit_xaf >= 0 and (annual_benefit_limit_xaf is null or annual_benefit_limit_xaf >= 0) and (per_visit_limit_xaf is null or per_visit_limit_xaf >= 0))
);

create table if not exists public.insurance_contract_rules (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  contract_id uuid not null,
  plan_id uuid,
  service_category text not null
    check (service_category in ('consultation','pharmacy','lab','admission','procedure','other')),
  service_code text,
  rule_name text not null,
  priority integer not null default 100,
  is_excluded boolean not null default false,
  coverage_percentage numeric(5,2),
  copay_percentage numeric(5,2) not null default 0,
  copay_fixed_xaf numeric(14,2) not null default 0,
  deductible_xaf numeric(14,2) not null default 0,
  per_visit_limit_xaf numeric(14,2),
  annual_limit_xaf numeric(14,2),
  preauthorization_required boolean not null default false,
  effective_from date not null,
  effective_to date,
  notes text,
  created_by uuid references public.staff(id),
  updated_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insurance_contract_rules_contract_tenant_fk
    foreign key (contract_id, clinic_id) references public.insurance_contracts(id, clinic_id),
  constraint insurance_contract_rules_plan_tenant_fk
    foreign key (plan_id, contract_id, clinic_id)
    references public.insurance_contract_plans(id, contract_id, clinic_id),
  constraint insurance_contract_rules_coverage_range
    check (coverage_percentage is null or (coverage_percentage >= 0 and coverage_percentage <= 100)),
  constraint insurance_contract_rules_copay_range
    check (copay_percentage >= 0 and copay_percentage <= 100 and copay_fixed_xaf >= 0),
  constraint insurance_contract_rules_limits_nonnegative
    check (deductible_xaf >= 0 and (per_visit_limit_xaf is null or per_visit_limit_xaf >= 0) and (annual_limit_xaf is null or annual_limit_xaf >= 0)),
  constraint insurance_contract_rules_date_range
    check (effective_to is null or effective_to >= effective_from),
  constraint insurance_contract_rules_service_code_nonblank
    check (service_code is null or length(trim(service_code)) > 0)
);

create index if not exists insurance_contracts_clinic_insurer_status_idx
  on public.insurance_contracts(clinic_id, insurer_id, status, effective_from desc);
create index if not exists insurance_contract_plans_contract_status_idx
  on public.insurance_contract_plans(clinic_id, contract_id, status);
create index if not exists insurance_contract_rules_lookup_idx
  on public.insurance_contract_rules(clinic_id, contract_id, plan_id, service_category, service_code, priority);

alter table public.insurance_contracts enable row level security;
alter table public.insurance_contract_plans enable row level security;
alter table public.insurance_contract_rules enable row level security;

create policy insurance_contracts_select_clinic on public.insurance_contracts
  for select to authenticated using (clinic_id = public.current_staff_clinic_id());
create policy insurance_contracts_insert_clinic on public.insurance_contracts for insert to authenticated
  with check (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role));
create policy insurance_contracts_update_clinic on public.insurance_contracts for update to authenticated
  using (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role))
  with check (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role));

create policy insurance_contract_plans_select_clinic on public.insurance_contract_plans
  for select to authenticated using (clinic_id = public.current_staff_clinic_id());
create policy insurance_contract_plans_insert_clinic on public.insurance_contract_plans for insert to authenticated
  with check (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role));
create policy insurance_contract_plans_update_clinic on public.insurance_contract_plans for update to authenticated
  using (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role))
  with check (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role));

create policy insurance_contract_rules_select_clinic on public.insurance_contract_rules
  for select to authenticated using (clinic_id = public.current_staff_clinic_id());
create policy insurance_contract_rules_insert_clinic on public.insurance_contract_rules for insert to authenticated
  with check (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role));
create policy insurance_contract_rules_update_clinic on public.insurance_contract_rules for update to authenticated
  using (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role))
  with check (clinic_id=public.current_staff_clinic_id() and public.current_staff_role() in ('admin'::public.staff_role,'billing_clerk'::public.staff_role));

revoke all on public.insurance_contracts, public.insurance_contract_plans, public.insurance_contract_rules from anon, public;
revoke delete, truncate, references, trigger on public.insurance_contracts, public.insurance_contract_plans, public.insurance_contract_rules from authenticated;
grant select, insert, update on public.insurance_contracts, public.insurance_contract_plans, public.insurance_contract_rules to authenticated;

alter table public.patient_insurance add column if not exists contract_plan_id uuid;
alter table public.patient_insurance drop constraint if exists patient_insurance_contract_plan_tenant_fk;
alter table public.patient_insurance add constraint patient_insurance_contract_plan_tenant_fk
  foreign key (contract_plan_id, clinic_id)
  references public.insurance_contract_plans(id, clinic_id);
create index if not exists patient_insurance_contract_plan_idx
  on public.patient_insurance(clinic_id, contract_plan_id)
  where contract_plan_id is not null;

commit;
