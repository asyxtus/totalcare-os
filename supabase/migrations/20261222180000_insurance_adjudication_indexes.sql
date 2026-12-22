-- Phase 7: indexes for policy lookup, adjudication, authorization queues and tenant FKs.
begin;

create index if not exists patient_insurance_active_policy_lookup_idx
  on public.patient_insurance(clinic_id,patient_id,coverage_start_date desc)
  where is_active;
create index if not exists patient_insurance_contract_plan_tenant_idx
  on public.patient_insurance(contract_plan_id,clinic_id);
create index if not exists patient_insurance_created_by_idx
  on public.patient_insurance(created_by);
create index if not exists patient_insurance_insurer_idx
  on public.patient_insurance(insurer_id);

create index if not exists insurance_contracts_insurer_tenant_idx
  on public.insurance_contracts(insurer_id,clinic_id);
create index if not exists insurance_contracts_created_by_idx
  on public.insurance_contracts(created_by);
create index if not exists insurance_contracts_updated_by_idx
  on public.insurance_contracts(updated_by);

create index if not exists insurance_contract_plans_contract_tenant_idx
  on public.insurance_contract_plans(contract_id,clinic_id);
create index if not exists insurance_contract_plans_created_by_idx
  on public.insurance_contract_plans(created_by);
create index if not exists insurance_contract_plans_updated_by_idx
  on public.insurance_contract_plans(updated_by);

create index if not exists insurance_contract_rules_contract_tenant_idx
  on public.insurance_contract_rules(contract_id,clinic_id);
create index if not exists insurance_contract_rules_plan_tenant_idx
  on public.insurance_contract_rules(plan_id,contract_id,clinic_id);
create index if not exists insurance_contract_rules_created_by_idx
  on public.insurance_contract_rules(created_by);
create index if not exists insurance_contract_rules_updated_by_idx
  on public.insurance_contract_rules(updated_by);
create index if not exists insurance_contract_rules_adjudication_idx
  on public.insurance_contract_rules(
    clinic_id,contract_id,service_category,service_code,plan_id,priority,effective_from
  );

create index if not exists service_charges_insurance_policy_fk_idx
  on public.service_charges(insurance_policy_id);
create index if not exists service_charges_insurance_contract_fk_idx
  on public.service_charges(insurance_contract_id);
create index if not exists service_charges_insurance_plan_fk_idx
  on public.service_charges(insurance_plan_id);
create index if not exists service_charges_insurance_rule_fk_idx
  on public.service_charges(insurance_rule_id);
create index if not exists service_charges_plan_visit_adjudication_idx
  on public.service_charges(clinic_id,patient_id,visit_id,insurance_plan_id)
  where visit_id is not null;
create index if not exists service_charges_plan_annual_adjudication_idx
  on public.service_charges(clinic_id,patient_id,insurance_plan_id,service_date)
  where insurance_plan_id is not null;

create index if not exists insurance_authorizations_clinic_queue_idx
  on public.insurance_authorizations(clinic_id,status,requested_at);
create index if not exists insurance_authorizations_charge_tenant_idx
  on public.insurance_authorizations(service_charge_id,clinic_id);
create index if not exists insurance_authorizations_insurer_idx
  on public.insurance_authorizations(insurer_id);
create index if not exists insurance_authorizations_policy_idx
  on public.insurance_authorizations(policy_id);
create index if not exists insurance_authorizations_resolved_by_idx
  on public.insurance_authorizations(resolved_by);

create index if not exists insurance_claims_clinic_idx
  on public.insurance_claims(clinic_id);
create index if not exists insurance_claims_insurer_idx
  on public.insurance_claims(insurer_id);
create index if not exists insurance_claims_created_by_idx
  on public.insurance_claims(created_by);
create index if not exists insurance_claims_submitted_by_idx
  on public.insurance_claims(submitted_by);

commit;