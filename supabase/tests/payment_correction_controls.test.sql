-- Payment correction controls: staging-safe contract tests.
-- Run inside a transaction. The synthetic request and event are rolled back.
begin;

do $tests$
declare
  v_payment public.payments%rowtype;
  v_staff_id uuid;
  v_request_id uuid;
  v_update_blocked boolean := false;
  v_unauth_blocked boolean := false;
  v_error_state text;
begin
  if to_regprocedure('public.request_payment_correction(uuid,text,jsonb,text,text,uuid)') is null
     or to_regprocedure('public.decide_payment_correction(uuid,text,text,uuid)') is null
     or to_regprocedure('public.execute_payment_correction(uuid,uuid)') is null then
    raise exception 'Payment correction RPC contract is incomplete';
  end if;

  if has_table_privilege('authenticated','public.payment_correction_requests','insert')
     or has_table_privilege('authenticated','public.payment_correction_requests','update')
     or has_table_privilege('authenticated','public.payment_correction_events','insert')
     or has_table_privilege('authenticated','public.payment_correction_events','update') then
    raise exception 'Authenticated clients have direct write access to correction tables';
  end if;

  if has_function_privilege('anon','public.execute_payment_correction(uuid,uuid)','execute') then
    raise exception 'Anonymous users can execute payment corrections';
  end if;

  select * into v_payment
  from public.payments
  where status='completed'
  order by created_at desc
  limit 1;
  if v_payment.id is null then raise exception 'No staging payment fixture available for append-only test'; end if;

  select id into v_staff_id from public.staff
  where clinic_id=v_payment.clinic_id and is_active
  order by id limit 1;
  if v_staff_id is null then raise exception 'No staging staff fixture available'; end if;

  insert into public.payment_correction_requests(
    clinic_id,payment_id,correction_type,proposed_payload,original_snapshot,
    reason,status,requested_by,operation_id
  ) values (
    v_payment.clinic_id,v_payment.id,'wrong_patient',
    jsonb_build_object('patient_id',v_payment.patient_id),
    jsonb_build_object('payment',to_jsonb(v_payment),'splits','[]'::jsonb,'allocations','[]'::jsonb),
    'Synthetic rollback-only append-only history test','requested',v_staff_id,gen_random_uuid()
  ) returning id into v_request_id;

  insert into public.payment_correction_events(clinic_id,request_id,event_type,actor_staff_id,details)
  values(v_payment.clinic_id,v_request_id,'synthetic_test',v_staff_id,'{"synthetic":true}'::jsonb);

  begin
    update public.payment_correction_events set details='{"tampered":true}'::jsonb where request_id=v_request_id;
  exception when others then
    v_update_blocked := true;
  end;
  if not v_update_blocked then raise exception 'Append-only event trigger did not block UPDATE'; end if;

  begin
    perform public.request_payment_correction(gen_random_uuid(),'wrong_patient','{}'::jsonb,
      'Unauthenticated synthetic negative test',null,gen_random_uuid());
  exception when others then
    get stacked diagnostics v_error_state = returned_sqlstate;
    if v_error_state not in ('22023','42501') then raise; end if;
    v_unauth_blocked := true;
  end;
  if not v_unauth_blocked then raise exception 'Unauthenticated correction request was not rejected'; end if;
end;
$tests$;

rollback;
