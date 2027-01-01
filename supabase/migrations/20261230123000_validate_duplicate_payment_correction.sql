
do $migration$
declare
  v_definition text;
  v_old text := $old$elsif v_req.correction_type='duplicate' then
    if v_old_shift_status='closed' then
      raise exception 'Duplicate reversal after cashier close requires a separate approved close adjustment';
    end if;
    if v_original_je is null then raise exception 'Duplicate payment has no posted journal entry; manual finance review is required'; end if;$old$;
  v_new text := $new$elsif v_req.correction_type='duplicate' then
    if v_original_je is null then raise exception 'Duplicate payment has no posted journal entry; manual finance review is required'; end if;
    if coalesce(v_req.proposed_payload->>'original_payment_id','') !~* '^[0-9a-f-]{36}$'
       or not exists(
         select 1 from public.payments genuine
         where genuine.id=(v_req.proposed_payload->>'original_payment_id')::uuid
           and genuine.clinic_id=v_req.clinic_id
           and genuine.id<>v_payment.id
           and genuine.status='completed'
           and genuine.payer_type='patient'
           and genuine.patient_id is not distinct from v_payment.patient_id
           and genuine.total_amount_xaf=v_payment.total_amount_xaf
       ) then
      raise exception 'Select the genuine completed payment for the same patient and amount before reversing this duplicate';
    end if;$new$;
begin
  v_definition:=pg_get_functiondef('public.execute_payment_correction(uuid,uuid)'::regprocedure);
  if position(v_old in v_definition)=0 then
    raise exception 'Expected duplicate correction branch was not found; migration aborted';
  end if;
  v_definition:=replace(v_definition,v_old,v_new);
  execute v_definition;
end;
$migration$;
