-- Allow the cashier role to execute payments for already-approved expenses.
-- Approval remains administrator-only. The database enforces this independently
-- of the Next.js action/UI, and a cashier must be recorded as the actual payer.

do $$
declare
  v_definition text;
begin
  select pg_get_functiondef('public.pay_expense_request(uuid,uuid,numeric,date,text,text,uuid,uuid)'::regprocedure)
    into v_definition;

  if position('v_role<>''admin''' in v_definition)=0 then
    raise exception 'Expected admin-only role guard not found';
  end if;
  if position('Only an active clinic administrator may pay approved expenses' in v_definition)=0 then
    raise exception 'Expected payment authorization message not found';
  end if;

  v_definition := replace(v_definition,
    'v_role<>''admin''',
    'v_role not in (''admin'',''billing_clerk'')');
  v_definition := replace(v_definition,
    'Only an active clinic administrator may pay approved expenses',
    'Only an active clinic administrator or cashier may pay approved expenses');
  v_definition := replace(
    v_definition,
    'if not v_payer_exists or p_paid_by=v_request.requested_by then
    raise exception ''Paying staff member must be active in this clinic and cannot be the expense requester'' using errcode=''42501'';
  end if;',
    'if not v_payer_exists or p_paid_by=v_request.requested_by then
    raise exception ''Paying staff member must be active in this clinic and cannot be the expense requester'' using errcode=''42501'';
  end if;
  if v_role=''billing_clerk'' and p_paid_by<>v_actor_id then
    raise exception ''A cashier must be recorded as the staff member who personally executed the payment'' using errcode=''42501'';
  end if;');

  if position('v_role=''billing_clerk'' and p_paid_by<>v_actor_id' in v_definition)=0 then
    raise exception 'Could not add cashier payer identity guard';
  end if;
  execute v_definition;
end $$;
