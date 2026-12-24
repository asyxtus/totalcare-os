-- Allow the cashier role to execute payments for already-approved expenses.
-- Approval remains administrator-only. The database enforces this independently
-- of the Next.js action/UI, and a cashier must be recorded as the actual payer.

do $migration$
declare
  v_definition text;
  v_old_guard text := 'v_role<>''admin''';
  v_new_guard text := 'v_role not in (''admin'',''billing_clerk'')';
  v_old_message text := 'Only an active clinic administrator may pay approved expenses';
  v_new_message text := 'Only an active clinic administrator or cashier may pay approved expenses';
begin
  select pg_get_functiondef(
    'public.pay_expense_request(uuid,uuid,numeric,date,text,text,uuid,uuid)'::regprocedure
  ) into v_definition;

  if v_definition is null
     or position(v_old_guard in v_definition) = 0
     or position(v_old_message in v_definition) = 0 then
    raise exception 'Expected pay_expense_request authorization guard was not found; refusing to modify an unexpected function definition';
  end if;

  v_definition := replace(v_definition, v_old_guard, v_new_guard);
  v_definition := replace(v_definition, v_old_message, v_new_message);

  -- A billing clerk can only attest that they personally executed the payment.
  -- An administrator may still record another active staff member as payer.
  if position('p_paid_by=v_actor_id' in v_definition) > 0 then
    raise exception 'Unexpected existing payer-identity guard; review before applying';
  end if;

  v_definition := replace(
    v_definition,
    'if not v_payer_exists or p_paid_by=v_request.requested_by then',
    'if not v_payer_exists or p_paid_by=v_request.requested_by then'
  );

  -- Add an explicit role-aware payer identity check immediately after payer validation.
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
  end if;'
  );

  if position('v_role=''billing_clerk'' and p_paid_by<>v_actor_id' in v_definition) = 0 then
    raise exception 'Could not add cashier payer identity guard; refusing to apply';
  end if;

  execute v_definition;
end
$migration$;
