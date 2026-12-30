-- Atomic patient-allocation correction and invoice balance refresh.
-- Allocation moves never modify insurer adjudication or insurer-paid amounts.

create or replace function public.recalculate_invoice_payment_balances(p_invoice_ids uuid[])
returns void
language plpgsql
security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  v_invoice_id uuid;
begin
  for v_invoice_id in
    select distinct x from unnest(coalesce(p_invoice_ids,'{}'::uuid[])) x
    where x is not null order by x
  loop
    update public.invoices i
    set patient_total_xaf=totals.patient_total,
        insurer_total_xaf=totals.insurer_total,
        total_amount_xaf=totals.gross_total,
        patient_paid_xaf=totals.patient_paid,
        insurer_paid_xaf=totals.insurer_paid,
        amount_paid_xaf=totals.patient_paid+totals.insurer_paid,
        unapplied_amount_xaf=credits.unapplied_total,
        status=case
          when i.status='cancelled'::public.invoice_status then i.status
          when totals.patient_paid>=totals.patient_total
           and totals.insurer_paid>=totals.insurer_total then 'paid'::public.invoice_status
          when totals.patient_paid>0 or totals.insurer_paid>0 then 'partial'::public.invoice_status
          else 'unpaid'::public.invoice_status
        end
    from (
      select
        coalesce(sum(sc.patient_portion_xaf),0) patient_total,
        coalesce(sum(sc.insurer_portion_xaf),0) insurer_total,
        coalesce(sum(ii.amount_xaf),0) gross_total,
        coalesce(sum(sc.patient_paid_xaf),0) patient_paid,
        coalesce(sum(sc.insurer_paid_xaf),0) insurer_paid
      from public.invoice_items ii
      join public.service_charges sc on sc.id=ii.service_charge_id
      where ii.invoice_id=v_invoice_id
    ) totals
    cross join (
      select coalesce(sum(p.unapplied_amount_xaf),0) unapplied_total
      from public.payments p
      where p.invoice_id=v_invoice_id and p.status='completed'
    ) credits
    where i.id=v_invoice_id
      and not i.payment_reconciliation_required;
  end loop;
end;
$$;

revoke all on function public.recalculate_invoice_payment_balances(uuid[]) from public,anon,authenticated;

create or replace function public.apply_payment_patient_allocation_correction(
  p_payment_id uuid,
  p_target_patient_id uuid,
  p_allocations jsonb,
  p_allocations_supplied boolean default true
) returns jsonb
language plpgsql
security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  v_payment public.payments%rowtype;
  v_invoice public.invoices%rowtype;
  v_item jsonb;
  v_charge_id uuid;
  v_amount numeric(12,2);
  v_new_total numeric(12,2):=0;
  v_old record;
  v_charge record;
  v_invoice_ids uuid[]:='{}'::uuid[];
  v_count integer:=0;
begin
  if p_payment_id is null or p_target_patient_id is null then
    raise exception 'Payment and corrected patient are required';
  end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status<>'completed' or v_payment.payer_type<>'patient' then
    raise exception 'Only completed patient payments can be reallocated';
  end if;
  if not exists(select 1 from public.patients p where p.id=p_target_patient_id and p.clinic_id=v_payment.clinic_id) then
    raise exception 'Correct patient does not belong to this clinic';
  end if;

  if v_payment.invoice_id is not null then
    select * into v_invoice from public.invoices where id=v_payment.invoice_id for update;
    if not found or v_invoice.clinic_id<>v_payment.clinic_id
       or v_invoice.patient_id<>p_target_patient_id then
      raise exception 'Invoice-linked payment can only be corrected to the patient who owns its invoice; use invoice correction for a different patient';
    end if;
    if v_invoice.payment_reconciliation_required then
      raise exception 'Invoice is on payment reconciliation hold';
    end if;
    if exists(
      select 1 from public.payment_allocations pa
      left join public.invoice_items ii on ii.service_charge_id=pa.service_charge_id and ii.invoice_id=v_payment.invoice_id
      where pa.payment_id=v_payment.id and ii.id is null
    ) then
      raise exception 'Existing allocations do not belong to the linked invoice; manual invoice review is required';
    end if;
  end if;

  if exists (
    select 1
    from public.payment_allocations pa
    join public.invoice_items ii on ii.service_charge_id=pa.service_charge_id
    join public.invoices i on i.id=ii.invoice_id
    where pa.payment_id=v_payment.id and i.payment_reconciliation_required
  ) or exists (
    select 1
    from jsonb_array_elements(coalesce(p_allocations,'[]'::jsonb)) as a(value)
    join public.invoice_items ii on ii.service_charge_id=(a.value->>'service_charge_id')::uuid
    join public.invoices i on i.id=ii.invoice_id
    where i.payment_reconciliation_required
  ) then
    raise exception 'An affected invoice is on payment reconciliation hold';
  end if;

  if not p_allocations_supplied then
    if exists(select 1 from public.payment_allocations where payment_id=v_payment.id) then
      raise exception 'Existing allocations require an explicit allocation schedule';
    end if;
    update public.payments set patient_id=p_target_patient_id where id=v_payment.id;
    return jsonb_build_object('payment_id',v_payment.id,'patient_id',p_target_patient_id,
      'allocated_xaf',0,'unapplied_xaf',v_payment.total_amount_xaf,'invoice_id',v_payment.invoice_id);
  end if;

  if p_allocations is null or jsonb_typeof(p_allocations)<>'array' then
    raise exception 'Allocation schedule must be a JSON array';
  end if;

  -- Lock every source and destination charge in stable UUID order.
  perform 1
  from public.service_charges sc
  where sc.id in (
    select pa.service_charge_id from public.payment_allocations pa where pa.payment_id=v_payment.id
    union
    select (x->>'service_charge_id')::uuid from jsonb_array_elements(p_allocations) x
  )
  order by sc.id for update;

  if exists(
    select 1 from public.payment_allocations pa
    join public.service_charges sc on sc.id=pa.service_charge_id
    where pa.payment_id=v_payment.id
      and (pa.payer_type<>'patient' or sc.clinic_id<>v_payment.clinic_id
        or sc.payment_reconciliation_required)
  ) then
    raise exception 'Source allocation is not a patient allocation or its charge is on reconciliation hold';
  end if;

  for v_item in select value from jsonb_array_elements(p_allocations)
  loop
    if jsonb_typeof(v_item)<>'object'
       or coalesce(v_item->>'service_charge_id','') !~* '^[0-9a-f-]{36}$'
       or coalesce(v_item->>'amount_xaf','') !~ '^[0-9]+([.][0-9]{1,2})?$' then
      raise exception 'Each allocation requires a valid service_charge_id and positive XAF amount';
    end if;
    v_charge_id:=(v_item->>'service_charge_id')::uuid;
    v_amount:=(v_item->>'amount_xaf')::numeric(12,2);
    if v_amount<=0 or v_amount<>trunc(v_amount) then
      raise exception 'Allocation amounts must be positive whole-XAF values';
    end if;
    if exists(
      select 1 from jsonb_array_elements(p_allocations) x
      where x->>'service_charge_id'=v_charge_id::text
      group by x->>'service_charge_id' having count(*)>1
    ) then raise exception 'A service charge may appear only once in the allocation schedule'; end if;
    select * into v_charge from public.service_charges where id=v_charge_id;
    if not found or v_charge.clinic_id<>v_payment.clinic_id
       or v_charge.patient_id<>p_target_patient_id or v_charge.status='void'
       or v_charge.payment_reconciliation_required then
      raise exception 'Destination charge is unavailable, belongs to another patient, void, or on reconciliation hold';
    end if;
    if v_payment.invoice_id is not null and not exists(
      select 1 from public.invoice_items ii where ii.invoice_id=v_payment.invoice_id and ii.service_charge_id=v_charge_id
    ) then
      raise exception 'Destination charge is not part of the linked invoice';
    end if;
    v_new_total:=v_new_total+v_amount;
  end loop;

  if v_new_total>v_payment.total_amount_xaf then
    raise exception 'Allocated amount cannot exceed the payment total';
  end if;

  -- Remove only this patient's original allocations; insurer subledger remains untouched.
  for v_old in
    select pa.service_charge_id,sum(pa.amount_xaf) amount_xaf
    from public.payment_allocations pa
    group by pa.service_charge_id
    having bool_or(pa.payment_id=v_payment.id)
    order by pa.service_charge_id
  loop
    select * into v_charge from public.service_charges where id=v_old.service_charge_id for update;
    select coalesce(sum(pa.amount_xaf),0) into v_amount
    from public.payment_allocations pa
    where pa.payment_id=v_payment.id and pa.service_charge_id=v_old.service_charge_id;
    if v_amount>0 then
      if v_charge.patient_paid_xaf<v_amount or v_charge.amount_paid_xaf<v_amount then
        raise exception 'Source charge payment ledger is inconsistent; manual reconciliation is required';
      end if;
      update public.service_charges
      set patient_paid_xaf=patient_paid_xaf-v_amount,
          amount_paid_xaf=amount_paid_xaf-v_amount
      where id=v_old.service_charge_id;
      delete from public.payment_allocations
      where payment_id=v_payment.id and service_charge_id=v_old.service_charge_id;
      for v_charge_id in
        select distinct ii.invoice_id from public.invoice_items ii
        where ii.service_charge_id=v_old.service_charge_id
      loop
        v_invoice_ids:=array_append(v_invoice_ids,v_charge_id);
      end loop;
    end if;
  end loop;

  -- Apply explicit destination allocations. Unallocated remainder remains patient credit.
  for v_item in select value from jsonb_array_elements(p_allocations)
  loop
    v_charge_id:=(v_item->>'service_charge_id')::uuid;
    v_amount:=(v_item->>'amount_xaf')::numeric(12,2);
    select * into v_charge from public.service_charges where id=v_charge_id for update;
    if v_charge.patient_paid_xaf+v_amount>coalesce(v_charge.patient_portion_xaf,
         greatest(v_charge.amount_xaf-coalesce(v_charge.insurer_portion_xaf,0),0)) then
      raise exception 'Allocation exceeds the destination charge patient balance';
    end if;
    insert into public.payment_allocations(payment_id,service_charge_id,amount_xaf,payer_type)
    values(v_payment.id,v_charge_id,v_amount,'patient');
    update public.service_charges
    set patient_paid_xaf=patient_paid_xaf+v_amount,
        amount_paid_xaf=amount_paid_xaf+v_amount
    where id=v_charge_id;
    for v_charge_id in
      select distinct ii.invoice_id from public.invoice_items ii
      where ii.service_charge_id=(v_item->>'service_charge_id')::uuid
    loop
      v_invoice_ids:=array_append(v_invoice_ids,v_charge_id);
    end loop;
  end loop;

  update public.payments
  set patient_id=p_target_patient_id,
      unapplied_amount_xaf=v_payment.total_amount_xaf-v_new_total
  where id=v_payment.id;

  if v_payment.invoice_id is not null then
    v_invoice_ids:=array_append(v_invoice_ids,v_payment.invoice_id);
  end if;
  perform public.recalculate_invoice_payment_balances(v_invoice_ids);

  return jsonb_build_object('payment_id',v_payment.id,'patient_id',p_target_patient_id,
    'allocated_xaf',v_new_total,'unapplied_xaf',v_payment.total_amount_xaf-v_new_total,
    'invoice_id',v_payment.invoice_id,'recalculated_invoice_ids',to_jsonb(v_invoice_ids));
end;
$$;

revoke all on function public.apply_payment_patient_allocation_correction(uuid,uuid,jsonb,boolean) from public,anon,authenticated;

do $migration$
declare
  v_definition text;
  v_old text := $old$
    if exists(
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
    where id=v_payment.id;$old$;
  v_new text := $new$
    perform public.apply_payment_patient_allocation_correction(
      v_payment.id,
      (v_req.proposed_payload->>'patient_id')::uuid,
      coalesce(v_req.proposed_payload->'allocations','[]'::jsonb),
      v_req.proposed_payload ? 'allocations'
    );$new$;
begin
  v_definition:=pg_get_functiondef('public.execute_payment_correction(uuid,uuid)'::regprocedure);
  if position(v_old in v_definition)=0 then
    raise exception 'Expected wrong-patient execution block not found; migration aborted';
  end if;
  v_definition:=replace(v_definition,v_old,v_new);
  execute v_definition;
end;
$migration$;
