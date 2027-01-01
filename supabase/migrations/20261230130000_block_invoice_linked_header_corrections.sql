
do $migration$
declare
  v_definition text;
  v_old text := $old$    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) then
      raise exception 'Allocated payments require charge-level reallocation; this payment cannot be changed with a header-only correction';
    end if;
    update public.payments set patient_id=(v_req.proposed_payload->>'patient_id')::uuid, invoice_id=null
    where id=v_payment.id;$old$;
  v_new text := $new$    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) or v_payment.invoice_id is not null then
      raise exception 'Payments linked to invoice or charge allocations require charge-level reallocation; header-only patient correction is blocked';
    end if;
    if (v_req.proposed_payload->>'patient_id')::uuid=v_payment.patient_id then
      raise exception 'The proposed patient is already assigned to this payment';
    end if;
    update public.payments set patient_id=(v_req.proposed_payload->>'patient_id')::uuid
    where id=v_payment.id;$new$;
  v_old_amount text := $old_amount$    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) then
      raise exception 'This payment has charge allocations. Reallocate its charges in the dedicated allocation correction workflow before changing amount or tender';
    end if;
    select count(*) into v_split_count from public.payment_splits where payment_id=v_payment.id;$old_amount$;
  v_new_amount text := $new_amount$    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) or v_payment.invoice_id is not null then
      raise exception 'Payments linked to invoice or charge allocations require charge-level reallocation before amount or tender changes';
    end if;
    select count(*) into v_split_count from public.payment_splits where payment_id=v_payment.id;$new_amount$;
begin
  v_definition:=pg_get_functiondef('public.execute_payment_correction(uuid,uuid)'::regprocedure);
  if position(v_old in v_definition)=0 or position(v_old_amount in v_definition)=0 then
    raise exception 'Expected correction validation blocks were not found; migration aborted';
  end if;
  v_definition:=replace(v_definition,v_old,v_new);
  v_definition:=replace(v_definition,v_old_amount,v_new_amount);
  execute v_definition;
end;
$migration$;
