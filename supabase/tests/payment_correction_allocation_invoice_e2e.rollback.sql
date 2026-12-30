-- Rollback-only synthetic E2E coverage for allocation-aware patient corrections.
-- Uses only synthetic service charges, invoices, payments, allocations and a temporary
-- financial account. All fixtures are rolled back at the end.

begin;
do $test$
declare
  v_clinic uuid; v_billing uuid; v_billing_uid uuid; v_admin uuid; v_admin_uid uuid;
  v_patient_a uuid; v_patient_b uuid; v_cash_ledger uuid; v_cash_account uuid; v_shift uuid;
  v_source_charge uuid; v_target_charge uuid; v_linked_charge uuid;
  v_source_invoice uuid; v_target_invoice uuid;
  v_payment uuid; v_linked_payment uuid; v_request uuid;
begin
  select clinic_id into v_clinic
  from public.staff
  where is_active and coalesce(active_role,role)::text='billing_clerk'
    and auth_user_id is not null limit 1;
  select id,auth_user_id into v_billing,v_billing_uid
  from public.staff where clinic_id=v_clinic and is_active
    and coalesce(active_role,role)::text='billing_clerk' limit 1;
  select id,auth_user_id into v_admin,v_admin_uid
  from public.staff where clinic_id=v_clinic and is_active
    and coalesce(active_role,role)::text='admin' and id<>v_billing limit 1;
  select id into v_patient_a from public.patients
    where clinic_id=v_clinic and status='active' order by id limit 1;
  select id into v_patient_b from public.patients
    where clinic_id=v_clinic and status='active' and id<>v_patient_a order by id limit 1;
  select id into v_cash_ledger from public.chart_of_accounts
    where clinic_id=v_clinic and system_key='cash_on_hand' and is_active and is_postable limit 1;
  if v_clinic is null or v_billing_uid is null or v_admin_uid is null
     or v_patient_a is null or v_patient_b is null or v_cash_ledger is null then
    raise exception 'Synthetic allocation test prerequisites are not configured';
  end if;
  insert into public.financial_accounts(clinic_id,name,account_kind,ledger_account_id,created_by)
  values(v_clinic,'TEST ONLY - atomic allocation fixture','cash_drawer',v_cash_ledger,v_admin)
  returning id into v_cash_account;
  select id into v_shift from public.cashier_shifts
  where clinic_id=v_clinic and staff_id=v_billing and status='open' limit 1;
  if v_shift is null then
    insert into public.cashier_shifts(clinic_id,staff_id,opening_cash_xaf,status)
    values(v_clinic,v_billing,0,'open') returning id into v_shift;
  end if;

  -- Unlinked payment: old allocation is moved to a charge owned by the corrected patient.
  insert into public.service_charges(
    clinic_id,patient_id,category,description,amount_xaf,amount_paid_xaf,status,created_by,
    patient_portion_xaf,insurer_portion_xaf,patient_paid_xaf,insurer_paid_xaf
  ) values(v_clinic,v_patient_a,'other','SYNTHETIC source charge',1000,500,'partial',v_billing,1000,0,500,0)
  returning id into v_source_charge;
  -- Keep an insurer-paid balance to prove patient correction does not touch it.
  insert into public.service_charges(
    clinic_id,patient_id,category,description,amount_xaf,amount_paid_xaf,status,created_by,
    patient_portion_xaf,insurer_portion_xaf,patient_paid_xaf,insurer_paid_xaf
  ) values(v_clinic,v_patient_b,'other','SYNTHETIC destination charge',1500,200,'partial',v_billing,1000,500,0,200)
  returning id into v_target_charge;
  insert into public.invoices(clinic_id,patient_id,total_amount_xaf,amount_paid_xaf,status,created_by,
    patient_total_xaf,insurer_total_xaf,patient_paid_xaf,insurer_paid_xaf,unapplied_amount_xaf)
  values(v_clinic,v_patient_a,1000,500,'partial',v_billing,1000,0,500,0,0) returning id into v_source_invoice;
  insert into public.invoices(clinic_id,patient_id,total_amount_xaf,amount_paid_xaf,status,created_by,
    patient_total_xaf,insurer_total_xaf,patient_paid_xaf,insurer_paid_xaf,unapplied_amount_xaf)
  values(v_clinic,v_patient_b,1500,200,'partial',v_billing,1000,500,0,200,0) returning id into v_target_invoice;
  insert into public.invoice_items(invoice_id,service_charge_id,amount_xaf)
  values(v_source_invoice,v_source_charge,1000),(v_target_invoice,v_target_charge,1500);
  insert into public.payments(clinic_id,patient_id,total_amount_xaf,received_by,cashier_shift_id,payer_type,unapplied_amount_xaf)
  values(v_clinic,v_patient_a,1000,v_billing,v_shift,'patient',500) returning id into v_payment;
  insert into public.payment_splits(payment_id,method,amount_xaf,financial_account_id)
  values(v_payment,'cash',1000,v_cash_account);
  insert into public.payment_allocations(payment_id,service_charge_id,amount_xaf,payer_type)
  values(v_payment,v_source_charge,500,'patient');

  perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
  v_request:=public.request_payment_correction(v_payment,'wrong_patient',
    jsonb_build_object('patient_id',v_patient_b::text,'allocations',
      jsonb_build_array(jsonb_build_object('service_charge_id',v_target_charge::text,'amount_xaf',600))),
    'Synthetic atomic allocation transfer test','TEST-ALLOC-01',gen_random_uuid());
  perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
  perform public.decide_payment_correction(v_request,'approve','Synthetic approval',gen_random_uuid());
  perform public.execute_payment_correction(v_request,gen_random_uuid());

  if not exists(select 1 from public.payments where id=v_payment and patient_id=v_patient_b and unapplied_amount_xaf=400)
    then raise exception 'Unapplied patient credit was not retained as 400 XAF'; end if;
  if exists(select 1 from public.payment_allocations where payment_id=v_payment and service_charge_id=v_source_charge)
    or not exists(select 1 from public.payment_allocations where payment_id=v_payment and service_charge_id=v_target_charge and amount_xaf=600 and payer_type='patient')
    then raise exception 'Patient allocation did not move to the explicit destination'; end if;
  if not exists(select 1 from public.service_charges where id=v_source_charge and patient_paid_xaf=0 and amount_paid_xaf=0)
    or not exists(select 1 from public.service_charges where id=v_target_charge and patient_paid_xaf=600 and insurer_paid_xaf=200 and amount_paid_xaf=800)
    then raise exception 'Charge balances changed incorrectly or insurer-paid amount was not preserved'; end if;
  if not exists(select 1 from public.invoices where id=v_source_invoice and patient_paid_xaf=0 and amount_paid_xaf=0)
    or not exists(select 1 from public.invoices where id=v_target_invoice and patient_paid_xaf=600 and insurer_paid_xaf=200 and amount_paid_xaf=800)
    then raise exception 'Source/destination invoice paid totals were not recalculated'; end if;

  -- Invoice-linked payment: retain invoice_id and reconcile its unapplied credit separately.
  insert into public.service_charges(
    clinic_id,patient_id,category,description,amount_xaf,amount_paid_xaf,status,created_by,
    patient_portion_xaf,insurer_portion_xaf,patient_paid_xaf,insurer_paid_xaf
  ) values(v_clinic,v_patient_b,'other','SYNTHETIC linked invoice charge',1000,200,'partial',v_billing,1000,0,200,0)
  returning id into v_linked_charge;
  insert into public.invoices(clinic_id,patient_id,total_amount_xaf,amount_paid_xaf,status,created_by,
    patient_total_xaf,insurer_total_xaf,patient_paid_xaf,insurer_paid_xaf,unapplied_amount_xaf)
  values(v_clinic,v_patient_b,1000,200,'partial',v_billing,1000,0,200,0,0)
  returning id into v_target_invoice;
  insert into public.invoice_items(invoice_id,service_charge_id,amount_xaf)
  values(v_target_invoice,v_linked_charge,1000);
  insert into public.payments(clinic_id,patient_id,invoice_id,total_amount_xaf,received_by,cashier_shift_id,payer_type,unapplied_amount_xaf)
  values(v_clinic,v_patient_a,v_target_invoice,500,v_billing,v_shift,'patient',300)
  returning id into v_linked_payment;
  insert into public.payment_splits(payment_id,method,amount_xaf,financial_account_id)
  values(v_linked_payment,'cash',500,v_cash_account);
  insert into public.payment_allocations(payment_id,service_charge_id,amount_xaf,payer_type)
  values(v_linked_payment,v_linked_charge,200,'patient');

  perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
  v_request:=public.request_payment_correction(v_linked_payment,'wrong_patient',
    jsonb_build_object('patient_id',v_patient_b::text,'allocations',
      jsonb_build_array(jsonb_build_object('service_charge_id',v_linked_charge::text,'amount_xaf',400))),
    'Synthetic invoice-linked allocation test','TEST-ALLOC-02',gen_random_uuid());
  perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
  perform public.decide_payment_correction(v_request,'approve','Synthetic approval',gen_random_uuid());
  perform public.execute_payment_correction(v_request,gen_random_uuid());
  if not exists(select 1 from public.payments where id=v_linked_payment and patient_id=v_patient_b
      and invoice_id=v_target_invoice and unapplied_amount_xaf=100)
    or not exists(select 1 from public.invoices where id=v_target_invoice and patient_paid_xaf=400
      and amount_paid_xaf=400 and unapplied_amount_xaf=100)
    then raise exception 'Invoice-linked payment and unapplied-credit paths did not reconcile'; end if;
end;
$test$;
rollback;
