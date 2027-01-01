
do $migration$
declare
  v_definition text;
  v_old text := $old$    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) or v_payment.invoice_id is not null then
      raise exception 'Payments linked to invoice or charge allocations require charge-level reallocation before amount or tender changes';
    end if;$old$;
  v_new text := $new$    if v_req.correction_type='incorrect_amount'
       and (exists(select 1 from public.payment_allocations where payment_id=v_payment.id) or v_payment.invoice_id is not null) then
      raise exception 'Amount corrections on allocated or invoiced payments require an explicit charge reallocation schedule';
    end if;$new$;
  v_old_patient text := $old_patient$    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) or v_payment.invoice_id is not null then
      raise exception 'Payments linked to invoice or charge allocations require charge-level reallocation; header-only patient correction is blocked';
    end if;
    if (v_req.proposed_payload->>'patient_id')::uuid=v_payment.patient_id then
      raise exception 'The proposed patient is already assigned to this payment';
    end if;
    update public.payments set patient_id=(v_req.proposed_payload->>'patient_id')::uuid
    where id=v_payment.id;$old_patient$;
  v_new_patient text := $new_patient$    if exists(
      select 1 from public.payment_allocations pa
      join public.service_charges sc on sc.id=pa.service_charge_id
      where pa.payment_id=v_payment.id and sc.patient_id is distinct from (v_req.proposed_payload->>'patient_id')::uuid
    ) then
      raise exception 'Allocated charges belong to another patient; charge-level reallocation is required';
    end if;
    if v_payment.invoice_id is not null and not exists(
      select 1 from public.invoices i where i.id=v_payment.invoice_id
        and i.patient_id=(v_req.proposed_payload->>'patient_id')::uuid
    ) then
      raise exception 'Linked invoice belongs to another patient; invoice-level reallocation is required';
    end if;
    if (v_req.proposed_payload->>'patient_id')::uuid=v_payment.patient_id then
      raise exception 'The proposed patient is already assigned to this payment';
    end if;
    update public.payments set patient_id=(v_req.proposed_payload->>'patient_id')::uuid
    where id=v_payment.id;$new_patient$;
begin
  v_definition:=pg_get_functiondef('public.execute_payment_correction(uuid,uuid)'::regprocedure);
  if position(v_old in v_definition)=0 or position(v_old_patient in v_definition)=0 then
    raise exception 'Expected correction guard blocks were not found; migration aborted';
  end if;
  v_definition:=replace(v_definition,v_old,v_new);
  v_definition:=replace(v_definition,v_old_patient,v_new_patient);
  execute v_definition;
end;
$migration$;
