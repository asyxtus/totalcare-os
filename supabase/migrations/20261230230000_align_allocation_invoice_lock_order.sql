-- Keep payment correction locks in the same charge-then-invoice order as payment reversal.
do $migration$
declare
  v_definition text;
  v_old text := $old$select * into v_invoice from public.invoices where id=v_payment.invoice_id for update;$old$;
  v_new text := $new$select * into v_invoice from public.invoices where id=v_payment.invoice_id;$new$;
  v_anchor text := $anchor$  -- Lock every source and destination charge in stable UUID order.
  perform 1
  from public.service_charges sc$anchor$;
  v_replacement text := $replacement$  -- Lock affected invoices only after charge locks, matching reversal lock order.
  perform 1
  from public.invoices i
  where i.id in (
    select ii.invoice_id
    from public.payment_allocations pa
    join public.invoice_items ii on ii.service_charge_id=pa.service_charge_id
    where pa.payment_id=v_payment.id
    union
    select ii.invoice_id
    from jsonb_array_elements(p_allocations) as a(value)
    join public.invoice_items ii on ii.service_charge_id=(a.value->>'service_charge_id')::uuid
    union
    select v_payment.invoice_id where v_payment.invoice_id is not null
  )
  order by i.id
  for update;

  if exists (
    select 1 from public.invoices i
    where i.payment_reconciliation_required
      and i.id in (
        select ii.invoice_id
        from public.payment_allocations pa
        join public.invoice_items ii on ii.service_charge_id=pa.service_charge_id
        where pa.payment_id=v_payment.id
        union
        select ii.invoice_id
        from jsonb_array_elements(p_allocations) as a(value)
        join public.invoice_items ii on ii.service_charge_id=(a.value->>'service_charge_id')::uuid
        union
        select v_payment.invoice_id where v_payment.invoice_id is not null
      )
  ) then
    raise exception 'An affected invoice is on payment reconciliation hold';
  end if;

$replacement$;
begin
  v_definition:=pg_get_functiondef('public.apply_payment_patient_allocation_correction(uuid,uuid,jsonb,boolean)'::regprocedure);
  if position(v_old in v_definition)=0 then
    raise exception 'Expected invoice-first lock not found; migration aborted';
  end if;
  v_definition:=replace(v_definition,v_old,v_new);
  if position(v_anchor in v_definition)=0 then
    raise exception 'Charge lock anchor not found; migration aborted';
  end if;
  v_definition:=replace(v_definition,v_anchor,v_replacement||v_anchor);
  execute v_definition;
end;
$migration$;
