
alter table public.payment_correction_requests
  add column if not exists compensating_journal_entry_id uuid references public.journal_entries(id),
  add column if not exists corrected_journal_entry_id uuid references public.journal_entries(id),
  add column if not exists blocked_reason text;

create or replace function public.execute_payment_correction(
  p_request_id uuid,
  p_operation_id uuid
) returns jsonb
language plpgsql
security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  v_uid uuid:=auth.uid();
  v_actor uuid;
  v_role text;
  v_req public.payment_correction_requests%rowtype;
  v_payment public.payments%rowtype;
  v_original_je uuid;
  v_entry_date date;
  v_reverse_lines jsonb;
  v_new_lines jsonb;
  v_receivable_account uuid;
  v_total numeric;
  v_method public.payment_method;
  v_financial_account uuid;
  v_ledger_account uuid;
  v_new_amount numeric;
  v_reversal_id uuid;
  v_corrected_id uuid;
  v_split_count integer;
  v_old_shift_status text;
  v_payload jsonb;
begin
  if v_uid is null or p_request_id is null or p_operation_id is null then
    raise exception 'Authentication, request and operation ID are required' using errcode='42501';
  end if;
  select * into v_req from public.payment_correction_requests where id=p_request_id for update;
  if not found then raise exception 'Correction request not found'; end if;
  select s.id,coalesce(s.active_role,s.role)::text into v_actor,v_role
  from public.staff s join public.clinics c on c.id=s.clinic_id
  where s.auth_user_id=v_uid and s.clinic_id=v_req.clinic_id
    and s.is_active and c.is_active order by s.id limit 1 for share of s,c;
  if v_actor is null or v_role<>'admin' then
    raise exception 'Only an active administrator may execute an approved correction' using errcode='42501';
  end if;
  if v_actor=v_req.requested_by then
    raise exception 'The requester cannot execute their own correction' using errcode='42501';
  end if;
  if v_req.status='applied' then
    return coalesce(v_req.execution_result,'{}'::jsonb);
  end if;
  if v_req.status<>'approved' then raise exception 'Correction must be approved before execution'; end if;

  select * into v_payment from public.payments where id=v_req.payment_id for update;
  if not found or v_payment.clinic_id<>v_req.clinic_id then raise exception 'Payment is unavailable'; end if;
  if v_payment.status<>'completed' or v_payment.payer_type<>'patient' then
    raise exception 'Only completed patient payments can be corrected by this workflow';
  end if;

  if v_req.original_snapshot->'payment'->>'total_amount_xaf' is distinct from v_payment.total_amount_xaf::text
     or v_req.original_snapshot->'payment'->>'patient_id' is distinct from coalesce(v_payment.patient_id::text,'')
     or (select count(*) from public.payment_splits ps where ps.payment_id=v_payment.id)
        <> jsonb_array_length(coalesce(v_req.original_snapshot->'splits','[]'::jsonb))
     or (select count(*) from public.payment_allocations pa where pa.payment_id=v_payment.id)
        <> jsonb_array_length(coalesce(v_req.original_snapshot->'allocations','[]'::jsonb)) then
    raise exception 'Payment changed after the request was submitted; create a new request after review';
  end if;

  if v_payment.cashier_shift_id is not null then
    select status::text into v_old_shift_status from public.cashier_shifts
    where id=v_payment.cashier_shift_id and clinic_id=v_req.clinic_id;
  end if;

  select q.journal_entry_id into v_original_je
  from public.finance_posting_queue q
  where q.payment_id=v_payment.id and q.status='posted' and q.journal_entry_id is not null
  order by q.created_at desc limit 1;
  if v_original_je is not null then
    if exists(
      select 1 from public.journal_lines jl
      join public.bank_statement_lines bsl on bsl.matched_journal_line_id=jl.id
      where jl.journal_entry_id=v_original_je
    ) or exists(
      select 1 from public.journal_lines jl
      join public.bank_reconciliation_timing_items ti on ti.journal_line_id=jl.id and ti.status='open'
      where jl.journal_entry_id=v_original_je
    ) then
      raise exception 'Payment is already matched or carried forward in bank reconciliation; use a separate finance adjustment';
    end if;
    select entry_date into v_entry_date from public.journal_entries where id=v_original_je and status='posted';
    if v_entry_date is null then raise exception 'Original posted journal entry is unavailable'; end if;
    select jsonb_agg(jsonb_build_object(
      'account_id',jl.account_id,'financial_account_id',jl.financial_account_id,
      'debit_xaf',jl.credit_xaf,'credit_xaf',jl.debit_xaf,
      'description','Compensation for original payment journal '||v_original_je::text
    ) order by jl.line_number) into v_reverse_lines
    from public.journal_lines jl where jl.journal_entry_id=v_original_je;
    if v_reverse_lines is null or jsonb_array_length(v_reverse_lines)<2 then
      raise exception 'Original journal lines are incomplete; manual finance review is required';
    end if;
  end if;

  if v_req.correction_type in ('incorrect_amount','wrong_method') then
    if v_old_shift_status='closed' then
      raise exception 'The cashier shift is closed. Tender or amount corrections cannot rewrite a closed shift';
    end if;
    if v_original_je is null then
      raise exception 'This payment has no posted journal entry. Reconcile legacy finance posting before correcting it';
    end if;
    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) then
      raise exception 'This payment has charge allocations. Reallocate its charges in the dedicated allocation correction workflow before changing amount or tender';
    end if;
    select count(*) into v_split_count from public.payment_splits where payment_id=v_payment.id;
    if v_split_count<>1 then
      raise exception 'This correction currently requires one tender split; split-tender corrections require a reviewed split schedule';
    end if;
    select jl.account_id into v_receivable_account
    from public.journal_lines jl join public.chart_of_accounts a on a.id=jl.account_id
    where jl.journal_entry_id=v_original_je and a.system_key='patient_receivables' and jl.credit_xaf>0
    limit 1;
    if v_receivable_account is null then raise exception 'Patient receivables line is missing from the original journal'; end if;
  end if;

  if v_req.correction_type='wrong_patient' then
    if v_req.proposed_payload->>'patient_id' is null then raise exception 'Correct patient is required'; end if;
    if not exists(select 1 from public.patients p where p.id=(v_req.proposed_payload->>'patient_id')::uuid and p.clinic_id=v_req.clinic_id) then
      raise exception 'Correct patient does not belong to this clinic';
    end if;
    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) then
      raise exception 'Allocated payments require charge-level reallocation; this payment cannot be changed with a header-only correction';
    end if;
    update public.payments set patient_id=(v_req.proposed_payload->>'patient_id')::uuid, invoice_id=null
    where id=v_payment.id;
  elsif v_req.correction_type='incorrect_amount' then
    v_new_amount:=(v_req.proposed_payload->>'total_amount_xaf')::numeric;
    if v_new_amount is null or v_new_amount<=0 or v_new_amount<>trunc(v_new_amount) then
      raise exception 'Corrected amount must be a positive whole-XAF amount';
    end if;
    select method,financial_account_id into v_method,v_financial_account
    from public.payment_splits where payment_id=v_payment.id limit 1;
    if v_financial_account is null then raise exception 'Original tender has no mapped financial account'; end if;
    select ledger_account_id into v_ledger_account from public.financial_accounts
    where id=v_financial_account and clinic_id=v_req.clinic_id and is_active;
    if v_ledger_account is null then raise exception 'Tender financial account is inactive or unavailable'; end if;
    v_new_lines:=jsonb_build_array(
      jsonb_build_object('account_id',v_ledger_account,'financial_account_id',v_financial_account,
        'debit_xaf',v_new_amount,'credit_xaf',0,'description','Corrected patient payment tender'),
      jsonb_build_object('account_id',v_receivable_account,'financial_account_id',null,
        'debit_xaf',0,'credit_xaf',v_new_amount,'description','Corrected patient receivable settlement')
    );
    v_reversal_id:=public.post_automated_finance_journal_entry(
      v_req.clinic_id,v_actor,current_date,'Compensating reversal for payment correction '||v_req.id,
      v_reverse_lines,'payment-correction-reversal:'||v_req.id,'payment_correction_reversal',v_req.id);
    v_corrected_id:=public.post_automated_finance_journal_entry(
      v_req.clinic_id,v_actor,current_date,'Corrected amount for payment '||v_payment.id,
      v_new_lines,'payment-correction-replacement:'||v_req.id,'payment_correction_replacement',v_req.id);
    update public.payment_splits set amount_xaf=v_new_amount where payment_id=v_payment.id;
    update public.payments set total_amount_xaf=v_new_amount,unapplied_amount_xaf=v_new_amount where id=v_payment.id;
  elsif v_req.correction_type='wrong_method' then
    begin
      v_method:=(v_req.proposed_payload->>'method')::public.payment_method;
    exception when others then raise exception 'Correct payment method is invalid'; end;
    v_financial_account:=(v_req.proposed_payload->>'financial_account_id')::uuid;
    if v_financial_account is null then raise exception 'Select the correct financial account'; end if;
    select ledger_account_id into v_ledger_account from public.financial_accounts
    where id=v_financial_account and clinic_id=v_req.clinic_id and is_active;
    if v_ledger_account is null then raise exception 'Correct financial account is inactive or unavailable'; end if;
    v_new_amount:=v_payment.total_amount_xaf;
    v_new_lines:=jsonb_build_array(
      jsonb_build_object('account_id',v_ledger_account,'financial_account_id',v_financial_account,
        'debit_xaf',v_new_amount,'credit_xaf',0,'description','Corrected patient payment tender'),
      jsonb_build_object('account_id',v_receivable_account,'financial_account_id',null,
        'debit_xaf',0,'credit_xaf',v_new_amount,'description','Patient receivable settlement')
    );
    v_reversal_id:=public.post_automated_finance_journal_entry(
      v_req.clinic_id,v_actor,current_date,'Compensating reversal for payment correction '||v_req.id,
      v_reverse_lines,'payment-correction-reversal:'||v_req.id,'payment_correction_reversal',v_req.id);
    v_corrected_id:=public.post_automated_finance_journal_entry(
      v_req.clinic_id,v_actor,current_date,'Corrected tender for payment '||v_payment.id,
      v_new_lines,'payment-correction-replacement:'||v_req.id,'payment_correction_replacement',v_req.id);
    update public.payment_splits set method=v_method,financial_account_id=v_financial_account where payment_id=v_payment.id;
  elsif v_req.correction_type='duplicate' then
    if v_old_shift_status='closed' then
      raise exception 'Duplicate reversal after cashier close requires a separate approved close adjustment';
    end if;
    if v_original_je is null then raise exception 'Duplicate payment has no posted journal entry; manual finance review is required'; end if;
    v_reversal_id:=public.post_automated_finance_journal_entry(
      v_req.clinic_id,v_actor,current_date,'Compensating reversal for duplicate payment '||v_payment.id,
      v_reverse_lines,'payment-correction-reversal:'||v_req.id,'payment_correction_reversal',v_req.id);
    perform public.reverse_payment_atomic(v_payment.id,'Approved duplicate payment correction '||v_req.id,p_operation_id);
  else
    raise exception 'Unsupported correction type';
  end if;

  update public.payment_correction_requests
  set status='applied',executed_at=now(),
      compensating_journal_entry_id=v_reversal_id,
      corrected_journal_entry_id=v_corrected_id,
      execution_result=jsonb_build_object('payment_id',v_payment.id,'correction_type',v_req.correction_type,
        'compensating_journal_entry_id',v_reversal_id,'corrected_journal_entry_id',v_corrected_id),
      updated_at=now()
  where id=v_req.id;
  insert into public.payment_correction_events(clinic_id,request_id,event_type,actor_staff_id,details)
  values(v_req.clinic_id,v_req.id,'applied',v_actor,
    jsonb_build_object('compensating_journal_entry_id',v_reversal_id,
      'corrected_journal_entry_id',v_corrected_id,'operation_id',p_operation_id));
  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_req.clinic_id,v_actor,'billing.payment_correction_applied','payment_correction_request',v_req.id,
    jsonb_build_object('payment_id',v_payment.id,'correction_type',v_req.correction_type,
      'compensating_journal_entry_id',v_reversal_id,'corrected_journal_entry_id',v_corrected_id));
  return jsonb_build_object('payment_id',v_payment.id,'correction_type',v_req.correction_type,
    'compensating_journal_entry_id',v_reversal_id,'corrected_journal_entry_id',v_corrected_id);
end;
$$;

revoke all on function public.execute_payment_correction(uuid,uuid) from public,anon;
grant execute on function public.execute_payment_correction(uuid,uuid) to authenticated;
