
begin;
create or replace function pg_temp.make_correction_test_payment(
  p_clinic uuid,p_patient uuid,p_staff uuid,p_shift uuid,p_cash_fa uuid,p_cash_ledger uuid,p_receivable uuid,
  p_amount numeric,p_tag text
) returns uuid language plpgsql as $$
declare v_payment uuid; v_operation uuid; v_operation_request uuid; v_journal uuid;
begin
  insert into public.payments(clinic_id,patient_id,total_amount_xaf,received_by,cashier_shift_id,payer_type,unapplied_amount_xaf)
  values(p_clinic,p_patient,p_amount,p_staff,p_shift,'patient',p_amount) returning id into v_payment;
  insert into public.payment_splits(payment_id,method,amount_xaf,financial_account_id)
  values(v_payment,'cash',p_amount,p_cash_fa);
  v_operation:=gen_random_uuid();
  insert into public.payment_operation_requests(clinic_id,operation_id,operation_type,actor_staff_id,request_hash,payment_id)
  values(p_clinic,v_operation,'patient_collection',p_staff,encode(pg_catalog.sha256(convert_to(p_tag,'UTF8')),'hex'),v_payment)
  returning id into v_operation_request;
  v_journal:=public.post_automated_finance_journal_entry(
    p_clinic,p_staff,current_date,'Synthetic correction E2E '||p_tag,
    jsonb_build_array(
      jsonb_build_object('account_id',p_cash_ledger,'financial_account_id',p_cash_fa,'debit_xaf',p_amount,'credit_xaf',0),
      jsonb_build_object('account_id',p_receivable,'financial_account_id',null,'debit_xaf',0,'credit_xaf',p_amount)
    ),'synthetic-correction:'||v_payment,'patient_collection',v_payment
  );
  update public.finance_posting_queue
  set operation_request_id=v_operation_request,operation_type='patient_collection',status='posted',
      journal_entry_id=v_journal,updated_at=now()
  where clinic_id=p_clinic and payment_id=v_payment;
  return v_payment;
end $$;

do $e2e$
declare
 v_clinic uuid; v_billing uuid; v_billing_uid uuid; v_admin uuid; v_admin_uid uuid;
 v_patient_a uuid; v_patient_b uuid; v_shift uuid; v_cash_fa uuid; v_cash_ledger uuid; v_receivable uuid;
 v_momo_fa uuid; v_momo_ledger uuid; v_bank_fa uuid; v_bank_ledger uuid; v_statement uuid; v_journal_line uuid; v_payment uuid; v_original uuid; v_request uuid; v_result jsonb; v_error text;
begin
 select s.clinic_id into v_clinic from public.staff s
 where s.is_active and coalesce(s.active_role,s.role)::text='billing_clerk' and s.auth_user_id is not null limit 1;
 select id,auth_user_id into v_billing,v_billing_uid from public.staff
 where clinic_id=v_clinic and is_active and coalesce(active_role,role)::text='billing_clerk' limit 1;
 select id,auth_user_id into v_admin,v_admin_uid from public.staff
 where clinic_id=v_clinic and is_active and coalesce(active_role,role)::text='admin' and id<>v_billing order by id limit 1;
 select id into v_patient_a from public.patients where clinic_id=v_clinic and status='active' order by id limit 1;
 select id into v_patient_b from public.patients where clinic_id=v_clinic and status='active' and id<>v_patient_a order by id limit 1;
 select id into v_shift from public.cashier_shifts
   where clinic_id=v_clinic and staff_id=v_billing and status='open' limit 1;
 if v_shift is null then
   insert into public.cashier_shifts(clinic_id,staff_id,opening_cash_xaf,status)
   values(v_clinic,v_billing,0,'open') returning id into v_shift;
 end if;
 select id into v_cash_ledger from public.chart_of_accounts where clinic_id=v_clinic and system_key='cash_on_hand' and is_active and is_postable limit 1;
 select id into v_receivable from public.chart_of_accounts where clinic_id=v_clinic and system_key='patient_receivables' and is_active and is_postable limit 1;
 select id into v_momo_ledger from public.chart_of_accounts where clinic_id=v_clinic and system_key='mtn_momo' and is_active and is_postable limit 1;
 select id into v_bank_ledger from public.chart_of_accounts where clinic_id=v_clinic and system_key='bank_accounts' and is_active and is_postable limit 1;
 if v_billing_uid is null or v_admin_uid is null or v_patient_a is null or v_patient_b is null
   or v_cash_ledger is null or v_receivable is null or v_momo_ledger is null or v_bank_ledger is null then
   raise exception 'Synthetic fixture prerequisites are not configured';
 end if;
 select id into v_cash_fa from public.financial_accounts where clinic_id=v_clinic and account_kind='cash_drawer' and is_active limit 1;
 if v_cash_fa is null then
   insert into public.financial_accounts(clinic_id,name,account_kind,ledger_account_id,created_by)
   values(v_clinic,'TEST ONLY - cash correction fixture','cash_drawer',v_cash_ledger,v_admin) returning id into v_cash_fa;
 end if;
 insert into public.financial_accounts(clinic_id,name,account_kind,ledger_account_id,created_by)
 values(v_clinic,'TEST ONLY - MoMo correction fixture','mtn_momo',v_momo_ledger,v_admin) returning id into v_momo_fa;

 -- Wrong patient
 v_payment:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'wrong-patient');
 perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
 v_request:=public.request_payment_correction(v_payment,'wrong_patient',jsonb_build_object('patient_id',v_patient_b::text),'Synthetic E2E wrong-patient correction','TEST-E2E-01',gen_random_uuid());
 perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
 perform public.decide_payment_correction(v_request,'approve','Synthetic E2E approval',gen_random_uuid());
 v_result:=public.execute_payment_correction(v_request,gen_random_uuid());
 if not exists(select 1 from public.payments where id=v_payment and patient_id=v_patient_b) then raise exception 'Wrong-patient E2E failed'; end if;

 -- Incorrect amount
 v_payment:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'amount');
 perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
 v_request:=public.request_payment_correction(v_payment,'incorrect_amount',jsonb_build_object('total_amount_xaf',1200),'Synthetic E2E amount correction','TEST-E2E-02',gen_random_uuid());
 perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
 perform public.decide_payment_correction(v_request,'approve','Synthetic E2E approval',gen_random_uuid());
 v_result:=public.execute_payment_correction(v_request,gen_random_uuid());
 if not exists(select 1 from public.payments where id=v_payment and total_amount_xaf=1200)
   or v_result->>'compensating_journal_entry_id' is null or v_result->>'corrected_journal_entry_id' is null then
   raise exception 'Amount correction E2E failed';
 end if;

 -- Wrong method
 v_payment:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'method');
 perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
 v_request:=public.request_payment_correction(v_payment,'wrong_method',jsonb_build_object('method','momo','financial_account_id',v_momo_fa::text),'Synthetic E2E method correction','TEST-E2E-03',gen_random_uuid());
 perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
 perform public.decide_payment_correction(v_request,'approve','Synthetic E2E approval',gen_random_uuid());
 v_result:=public.execute_payment_correction(v_request,gen_random_uuid());
 if not exists(select 1 from public.payment_splits where payment_id=v_payment and method='momo' and financial_account_id=v_momo_fa)
   or v_result->>'compensating_journal_entry_id' is null or v_result->>'corrected_journal_entry_id' is null then
   raise exception 'Wrong-method E2E failed';
 end if;

 -- Duplicate payment
 v_original:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'original');
 v_payment:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'duplicate');
 perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
 v_request:=public.request_payment_correction(v_payment,'duplicate',jsonb_build_object('original_payment_id',v_original::text),'Synthetic E2E duplicate correction','TEST-E2E-04',gen_random_uuid());
 perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
 perform public.decide_payment_correction(v_request,'approve','Synthetic E2E approval',gen_random_uuid());
 v_result:=public.execute_payment_correction(v_request,gen_random_uuid());
 if not exists(select 1 from public.payments where id=v_payment and status='reversed')
   or v_result->>'compensating_journal_entry_id' is null then raise exception 'Duplicate payment E2E failed'; end if;

 -- Bank reconciliation safeguard: matched journal lines cannot be silently corrected.
 insert into public.financial_accounts(clinic_id,name,account_kind,institution_name,ledger_account_id,created_by)
 values(v_clinic,'TEST ONLY - bank correction fixture','bank','Synthetic test bank',v_bank_ledger,v_admin)
 returning id into v_bank_fa;
 v_payment:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'matched-line');
 select jl.id into v_journal_line from public.finance_posting_queue q
 join public.journal_lines jl on jl.journal_entry_id=q.journal_entry_id and jl.line_number=1
 where q.payment_id=v_payment limit 1;
 insert into public.bank_statements(clinic_id,financial_account_id,statement_number,period_start,period_end,
   opening_balance_xaf,closing_balance_xaf,source_hash,imported_by)
 values(v_clinic,v_bank_fa,'TEST-STATEMENT-CORRECTION',current_date,current_date,0,1000,
   encode(pg_catalog.sha256(convert_to('synthetic-statement','UTF8')),'hex'),v_admin)
 returning id into v_statement;
 insert into public.bank_statement_lines(clinic_id,statement_id,line_number,transaction_date,description,
   amount_xaf,line_hash,status,matched_journal_line_id)
 values(v_clinic,v_statement,1,current_date,'Synthetic matched correction line',1000,
   encode(pg_catalog.sha256(convert_to('synthetic-line','UTF8')),'hex'),'matched',v_journal_line);
 perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
 v_request:=public.request_payment_correction(v_payment,'wrong_method',jsonb_build_object('method','momo','financial_account_id',v_momo_fa::text),
   'Synthetic matched bank line guard','TEST-E2E-05',gen_random_uuid());
 perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
 perform public.decide_payment_correction(v_request,'approve','Synthetic E2E approval',gen_random_uuid());
 v_error:=null;
 begin
   perform public.execute_payment_correction(v_request,gen_random_uuid());
 exception when others then
   get stacked diagnostics v_error=message_text;
 end;
 if v_error is null or v_error not like 'Payment is already matched or carried forward%' then
   raise exception 'Bank reconciliation safeguard did not reject matched journal correction: %',coalesce(v_error,'no error');
 end if;

 -- Closed-shift safeguard: a tender correction must not rewrite a closed shift.
 v_payment:=pg_temp.make_correction_test_payment(v_clinic,v_patient_a,v_billing,v_shift,v_cash_fa,v_cash_ledger,v_receivable,1000,'closed-shift');
 perform set_config('request.jwt.claim.sub',v_billing_uid::text,true);
 v_request:=public.request_payment_correction(v_payment,'wrong_method',jsonb_build_object('method','momo','financial_account_id',v_momo_fa::text),
   'Synthetic closed-shift correction guard','TEST-E2E-05',gen_random_uuid());
 perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
 perform public.decide_payment_correction(v_request,'approve','Synthetic E2E approval',gen_random_uuid());
 update public.cashier_shifts set status='closed',closed_at=now(),closing_cash_xaf=0 where id=v_shift;
 v_error:=null;
 begin
   perform public.execute_payment_correction(v_request,gen_random_uuid());
 exception when others then
   get stacked diagnostics v_error=message_text;
 end;
 if v_error is null or v_error not like 'The cashier shift is closed%' then
   raise exception 'Closed-shift safeguard did not reject tender correction: %',coalesce(v_error,'no error');
 end if;
end;
$e2e$;
rollback;
