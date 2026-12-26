-- Insurance contract adjudication regression tests.
-- Run only against a disposable/staging clinic database. All synthetic rows roll back.
begin;

do $$
declare
  v_clinic uuid; v_auth uuid; v_patient uuid; v_policy_patient uuid; v_insurer uuid;
  v_contract uuid; v_plan uuid; v_price1 uuid; v_price2 uuid;
  v_charge uuid; v_charge_partial uuid; v_charge_denied uuid;
  v_invoice uuid; v_invoice_partial uuid; v_invoice_denied uuid;
  v_amount numeric; v_pending numeric; v_new_policy uuid; v_old_policy uuid;
begin
  select c.id into v_clinic from public.clinics c where c.is_active limit 1;
  select s.auth_user_id into v_auth from public.staff s where s.clinic_id=v_clinic and s.is_active
    and s.auth_user_id is not null and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk','receptionist')
    order by case when coalesce(s.active_role,s.role)::text='admin' then 0 else 1 end limit 1;
  if v_auth is null then raise exception 'TEST SETUP FAILED: no active staff actor'; end if;
  perform set_config('request.jwt.claim.sub',v_auth::text,true);

  insert into public.patients(clinic_id,patient_code,full_name)
  values(v_clinic,'INS-ADJ-'||substr(gen_random_uuid()::text,1,8),'Insurance adjudication test patient') returning id into v_patient;
  insert into public.patients(clinic_id,patient_code,full_name)
  values(v_clinic,'INS-POL-'||substr(gen_random_uuid()::text,1,8),'Insurance enrollment test patient') returning id into v_policy_patient;
  insert into public.insurers(clinic_id,name,payer_type,coverage_percentage)
  values(v_clinic,'INS-TEST-'||substr(gen_random_uuid()::text,1,8),'private_insurance',70) returning id into v_insurer;

  insert into public.insurance_contracts(clinic_id,insurer_id,contract_code,name,status,effective_from,default_coverage_percentage)
  values(v_clinic,v_insurer,'ADJ-'||substr(gen_random_uuid()::text,1,8),'Adjudication regression','draft','2020-01-01',80) returning id into v_contract;
  insert into public.insurance_contract_plans(clinic_id,contract_id,plan_code,name,status,default_coverage_percentage,
    deductible_per_visit_xaf,default_copay_percentage,default_copay_fixed_xaf)
  values(v_clinic,v_contract,'REG','Regression plan','active',80,500,20,0) returning id into v_plan;
  insert into public.insurance_contract_rules(clinic_id,contract_id,plan_id,service_category,rule_name,priority,coverage_percentage,effective_from)
  values(v_clinic,v_contract,v_plan,'consultation','Category plan rule',100,80,'2020-01-01');
  insert into public.insurance_contract_rules(clinic_id,contract_id,service_category,service_code,rule_name,priority,coverage_percentage,effective_from)
  values(v_clinic,v_contract,'consultation','EXACT-PLAN-WINS','Exact contract rule',100,60,'2020-01-01');
  insert into public.insurance_contract_rules(clinic_id,contract_id,plan_id,service_category,service_code,rule_name,priority,coverage_percentage,effective_from)
  values(v_clinic,v_contract,v_plan,'consultation','EXACT-PLAN-WINS','Exact plan rule',100,50,'2020-01-01');
  insert into public.insurance_contract_rules(clinic_id,contract_id,plan_id,service_category,service_code,rule_name,priority,is_excluded,effective_from)
  values(v_clinic,v_contract,v_plan,'consultation','EXACT-EXCLUDED','Exact exclusion',100,true,'2020-01-01');
  insert into public.insurance_contract_rules(clinic_id,contract_id,plan_id,service_category,rule_name,priority,coverage_percentage,preauthorization_required,effective_from)
  values(v_clinic,v_contract,v_plan,'procedure','Preauthorization rule',100,100,true,'2020-01-01');
  update public.insurance_contracts set status='active' where id=v_contract;
  insert into public.patient_insurance(clinic_id,patient_id,insurer_id,policy_number,contract_plan_id,coverage_start_date,is_active)
  values(v_clinic,v_patient,v_insurer,'ADJ-POLICY',v_plan,'2020-01-01',true);

  insert into public.service_prices(clinic_id,service_code,service_name,category,price_xaf,is_active)
  values(v_clinic,'EXACT-PLAN-WINS','Exact precedence test','consultation',10000,true) returning id into v_price1;
  insert into public.service_prices(clinic_id,service_code,service_name,category,price_xaf,is_active)
  values(v_clinic,'EXACT-EXCLUDED','Exact exclusion test','consultation',10000,true) returning id into v_price2;
  insert into public.service_charges(clinic_id,patient_id,service_price_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,v_price1,'consultation','Exact precedence',10000,current_date) returning insurer_portion_xaf into v_amount;
  if v_amount <> 2850 then raise exception 'Exact/plan precedence + inherited deductible/co-pay expected 2850, got %',v_amount; end if;
  insert into public.service_charges(clinic_id,patient_id,service_price_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,v_price2,'consultation','Exact exclusion',10000,current_date) returning insurer_portion_xaf into v_amount;
  if v_amount <> 0 then raise exception 'Exclusion did not win same specificity/priority'; end if;

  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,'procedure','Preauthorization approved',2000,current_date) returning id,insurer_pending_xaf into v_charge,v_pending;
  if v_pending <> 1200 then raise exception 'Expected 1200 pending after inherited deductible/co-pay, got %',v_pending; end if;
  insert into public.invoices(clinic_id,patient_id,invoice_number,total_amount_xaf,patient_total_xaf,insurer_total_xaf)
  values(v_clinic,v_patient,'INS-INV-'||substr(gen_random_uuid()::text,1,8),2000,800,0) returning id into v_invoice;
  insert into public.invoice_items(invoice_id,service_charge_id,amount_xaf) values(v_invoice,v_charge,2000);
  perform public.resolve_insurance_authorization(v_charge,'approved',1200,'AUTH-OK','Regression approval');
  if not exists(select 1 from public.service_charges where id=v_charge and insurer_portion_xaf=1200 and insurer_pending_xaf=0) then
    raise exception 'Approved authorization did not become insurer liability';
  end if;
  if not exists(select 1 from public.invoices where id=v_invoice and patient_total_xaf=800 and insurer_total_xaf=1200 and total_amount_xaf=2000) then
    raise exception 'Invoice payer totals did not synchronize after approval';
  end if;

  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,'procedure','Preauthorization partial',2000,current_date) returning id into v_charge_partial;
  insert into public.invoices(clinic_id,patient_id,invoice_number,total_amount_xaf,patient_total_xaf,insurer_total_xaf)
  values(v_clinic,v_patient,'INS-INV-'||substr(gen_random_uuid()::text,1,8),2000,800,0) returning id into v_invoice_partial;
  insert into public.invoice_items(invoice_id,service_charge_id,amount_xaf) values(v_invoice_partial,v_charge_partial,2000);
  perform public.resolve_insurance_authorization(v_charge_partial,'partially_approved',600,'AUTH-PART','Regression partial');
  if not exists(select 1 from public.invoices where id=v_invoice_partial and patient_total_xaf=1400 and insurer_total_xaf=600) then
    raise exception 'Partial authorization did not synchronize payer totals';
  end if;

  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,'procedure','Preauthorization denied',2000,current_date) returning id into v_charge_denied;
  insert into public.invoices(clinic_id,patient_id,invoice_number,total_amount_xaf,patient_total_xaf,insurer_total_xaf)
  values(v_clinic,v_patient,'INS-INV-'||substr(gen_random_uuid()::text,1,8),2000,800,0) returning id into v_invoice_denied;
  insert into public.invoice_items(invoice_id,service_charge_id,amount_xaf) values(v_invoice_denied,v_charge_denied,2000);
  perform public.resolve_insurance_authorization(v_charge_denied,'denied',0,'AUTH-NO','Regression denial');
  if not exists(select 1 from public.invoices where id=v_invoice_denied and patient_total_xaf=2000 and insurer_total_xaf=0) then
    raise exception 'Denied authorization did not move liability to patient';
  end if;

  insert into public.patient_insurance(clinic_id,patient_id,insurer_id,policy_number,coverage_start_date,is_active)
  values(v_clinic,v_policy_patient,v_insurer,'OLD-POLICY','2020-01-01',true) returning id into v_old_policy;
  v_new_policy := public.enroll_patient_insurance_policy(v_policy_patient,v_insurer,'NEW-POLICY',null,null,current_date,null);
  if not exists(select 1 from public.patient_insurance where id=v_old_policy and not is_active)
     or not exists(select 1 from public.patient_insurance where id=v_new_policy and is_active) then
    raise exception 'Policy replacement was not atomic';
  end if;
  begin
    perform public.enroll_patient_insurance_policy(v_policy_patient,v_insurer,'BAD-DATES',null,null,current_date,current_date-1);
    raise exception 'TEST FAILED: invalid policy dates were accepted';
  exception when others then
    if sqlerrm like 'TEST FAILED:%' then raise; end if;
  end;
  if not exists(select 1 from public.patient_insurance where id=v_new_policy and is_active) then
    raise exception 'Failed enrollment changed active policy';
  end if;
  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_policy_patient,'other','Legacy flat coverage',1000,current_date) returning insurer_portion_xaf into v_amount;
  if v_amount <> 700 then raise exception 'Legacy flat coverage expected 700, got %',v_amount; end if;
end $$;

do $$
declare
  v_clinic uuid; v_auth uuid; v_staff uuid; v_patient uuid; v_insurer uuid;
  v_eligible uuid; v_pending uuid; v_denied uuid; v_claim uuid; v_payment uuid; v_replay uuid;
  v_operation uuid := gen_random_uuid();
begin
  select c.id into v_clinic from public.clinics c where c.is_active limit 1;
  select s.id,s.auth_user_id into v_staff,v_auth from public.staff s
    where s.clinic_id=v_clinic and s.is_active and s.auth_user_id is not null
      and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk')
    order by case when coalesce(s.active_role,s.role)::text='admin' then 0 else 1 end limit 1;
  if v_auth is null then raise exception 'TEST SETUP FAILED: no active billing actor'; end if;
  perform set_config('request.jwt.claim.sub',v_auth::text,true);
  insert into public.patients(clinic_id,patient_code,full_name)
  values(v_clinic,'INS-CLAIM-'||substr(gen_random_uuid()::text,1,8),'Claim regression patient') returning id into v_patient;
  insert into public.insurers(clinic_id,name,payer_type,coverage_percentage)
  values(v_clinic,'INS-CLAIM-'||substr(gen_random_uuid()::text,1,8),'private_insurance',70) returning id into v_insurer;

  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,'other','Eligible insurer balance',1000,current_date) returning id into v_eligible;
  update public.service_charges set insurer_id=v_insurer,insurer_portion_xaf=500,patient_portion_xaf=500,
    insurance_adjudication_status='covered',insurance_authorization_status='not_required' where id=v_eligible;
  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,'other','Pending authorization balance',1000,current_date) returning id into v_pending;
  update public.service_charges set insurer_id=v_insurer,insurer_portion_xaf=0,insurer_pending_xaf=300,
    patient_portion_xaf=700,insurance_adjudication_status='pending_authorization',
    insurance_authorization_status='pending' where id=v_pending;
  insert into public.service_charges(clinic_id,patient_id,category,description,amount_xaf,service_date)
  values(v_clinic,v_patient,'other','Denied authorization balance',1000,current_date) returning id into v_denied;
  update public.service_charges set insurer_id=v_insurer,insurer_portion_xaf=0,insurer_pending_xaf=0,
    patient_portion_xaf=1000,insurance_adjudication_status='authorization_denied',
    insurance_authorization_status='denied' where id=v_denied;

  v_claim := public.create_insurance_claim(v_clinic,v_insurer,v_staff);
  if (select count(*) from public.insurance_claim_items where claim_id=v_claim) <> 1
    or not exists(select 1 from public.insurance_claim_items where claim_id=v_claim and service_charge_id=v_eligible and amount_xaf=500) then
    raise exception 'Claim included pending/denied balances or missed eligible balance';
  end if;
  update public.insurance_claims set status='approved',total_approved_xaf=500 where id=v_claim;
  v_payment := public.record_insurance_claim_payment(v_claim,500,v_operation);
  v_replay := public.record_insurance_claim_payment(v_claim,500,v_operation);
  if v_payment <> v_replay then raise exception 'Insurer remittance idempotency failed'; end if;
  if not exists(select 1 from public.service_charges where id=v_eligible and insurer_paid_xaf=500 and patient_paid_xaf=0) then
    raise exception 'Insurer remittance was not allocated to insurer ledger';
  end if;
  if not exists(select 1 from public.insurance_claims where id=v_claim and status='paid') then
    raise exception 'Fully remitted approved claim did not close as paid';
  end if;
  if (select count(*) from public.payments where id=v_payment and payer_type='insurer' and insurer_id=v_insurer) <> 1 then
    raise exception 'Insurer remittance payment identity incorrect';
  end if;
end $$;

rollback;