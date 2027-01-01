-- Every new patient cash/mobile receipt must belong to an open cashier shift.
-- This also handles mixed deposit + new-cash payments correctly: only physical
-- tender splits are assigned to the shift; applying an existing deposit is not new cash.

create or replace function public.assign_physical_payment_split_to_open_shift()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_payment record;
  v_shift_id uuid;
begin
  if new.method::text not in ('cash','momo','orange_money') then
    return new;
  end if;

  select p.id, p.clinic_id, p.payer_type, p.received_by, p.cashier_shift_id, p.status
    into v_payment
  from public.payments p
  where p.id = new.payment_id
  for update;

  if v_payment.id is null
     or v_payment.payer_type <> 'patient'
     or v_payment.status <> 'completed' then
    return new;
  end if;

  if v_payment.cashier_shift_id is null then
    select cs.id into v_shift_id
    from public.cashier_shifts cs
    where cs.clinic_id = v_payment.clinic_id
      and cs.staff_id = v_payment.received_by
      and cs.status = 'open'
    order by cs.opened_at desc
    limit 1
    for update;

    if v_shift_id is null then
      raise exception 'Open cashier shift required before collecting cash, MTN MoMo or Orange Money';
    end if;

    update public.payments
    set cashier_shift_id = v_shift_id
    where id = v_payment.id;

    insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
    values (
      v_payment.clinic_id, v_payment.received_by,
      'billing.physical_receipt_attached_to_cashier_shift',
      'payment', v_payment.id,
      jsonb_build_object('cashier_shift_id',v_shift_id,'tender',new.method::text,'amount_xaf',new.amount_xaf)
    );
  else
    perform 1
    from public.cashier_shifts cs
    where cs.id = v_payment.cashier_shift_id
      and cs.clinic_id = v_payment.clinic_id
      and cs.staff_id = v_payment.received_by
      and cs.status = 'open'
    for update;

    if not found then
      raise exception 'Patient cash/mobile receipt must be attached to the receiving staff member’s open cashier shift';
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists payment_split_open_cashier_shift_guard on public.payment_splits;
create trigger payment_split_open_cashier_shift_guard
after insert on public.payment_splits
for each row execute function public.assign_physical_payment_split_to_open_shift();

revoke all on function public.assign_physical_payment_split_to_open_shift() from public, anon, authenticated;

create or replace function public.enforce_complete_business_day_close()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_pos_sales_count integer := 0;
  v_pos_expected_cash numeric(14,2) := 0;
  v_pos_expected_momo numeric(14,2) := 0;
  v_pos_expected_orange numeric(14,2) := 0;
  v_pos_reconciliation public.pos_daily_reconciliations%ROWTYPE;
  v_pos_summary jsonb;
begin
  if new.status = 'finalized' then
    if exists (
      select 1 from public.cashier_shifts cs
      where cs.clinic_id = new.clinic_id
        and cs.status = 'open'
        and (cs.opened_at at time zone 'Africa/Douala')::date <= new.business_date
    ) then
      raise exception 'Cannot finalize: cashier shifts remain open';
    end if;

    if exists (
      select 1 from public.cashier_shifts cs
      where cs.clinic_id = new.clinic_id
        and cs.status = 'closed'
        and (cs.closed_at at time zone 'Africa/Douala')::date = new.business_date
        and (
          select count(*) from public.cashier_shift_tender_reconciliations r
          where r.shift_id = cs.id
        ) <> 3
    ) then
      raise exception 'Cannot finalize: every cashier shift must have all three tender reconciliations';
    end if;

    if exists (
      select 1 from public.cashier_shifts cs
      where cs.clinic_id = new.clinic_id
        and cs.status = 'closed'
        and (cs.closed_at at time zone 'Africa/Douala')::date = new.business_date
        and cs.requires_review = true
        and cs.reviewed_at is null
    ) then
      raise exception 'Cannot finalize: cashier variances remain unreviewed';
    end if;

    if exists (
      select 1
      from public.payments p
      join public.payment_splits ps on ps.payment_id = p.id
      where p.clinic_id = new.clinic_id
        and p.status = 'completed'
        and p.payer_type = 'patient'
        and p.cashier_shift_id is null
        and ps.method::text in ('cash','momo','orange_money')
        and (p.created_at at time zone 'Africa/Douala')::date = new.business_date
    ) then
      raise exception 'Cannot finalize: patient cash/mobile receipts exist outside a cashier shift';
    end if;

    select
      count(*)::integer,
      coalesce(sum(pos.total_amount_xaf) filter (where pos.payment_method::text = 'cash'),0),
      coalesce(sum(pos.total_amount_xaf) filter (where pos.payment_method::text = 'momo'),0),
      coalesce(sum(pos.total_amount_xaf) filter (where pos.payment_method::text = 'orange_money'),0)
    into v_pos_sales_count, v_pos_expected_cash, v_pos_expected_momo, v_pos_expected_orange
    from public.pos_sales pos
    where pos.clinic_id = new.clinic_id
      and pos.status = 'completed'
      and (pos.created_at at time zone 'Africa/Douala')::date = new.business_date;

    select * into v_pos_reconciliation
    from public.pos_daily_reconciliations r
    where r.clinic_id = new.clinic_id
      and r.reconciliation_date = new.business_date;

    if v_pos_sales_count > 0 and v_pos_reconciliation.id is null then
      raise exception 'Cannot finalize: pharmacy POS sales have not been reconciled';
    end if;

    if v_pos_reconciliation.id is not null then
      if v_pos_reconciliation.expected_cash_xaf is null
         or v_pos_reconciliation.expected_momo_xaf is null
         or v_pos_reconciliation.expected_orange_money_xaf is null then
        raise exception 'Cannot finalize: POS reconciliation must be refreshed with tender-level expected amounts';
      end if;
      if v_pos_reconciliation.expected_cash_xaf <> v_pos_expected_cash
         or v_pos_reconciliation.expected_momo_xaf <> v_pos_expected_momo
         or v_pos_reconciliation.expected_orange_money_xaf <> v_pos_expected_orange then
        raise exception 'Cannot finalize: POS sales changed after reconciliation; reconcile POS again';
      end if;
      if v_pos_reconciliation.requires_review = true then
        raise exception 'Cannot finalize: POS tender variances remain unreviewed';
      end if;
      if (coalesce(v_pos_reconciliation.cash_variance_xaf,0) <> 0
          or coalesce(v_pos_reconciliation.momo_variance_xaf,0) <> 0
          or coalesce(v_pos_reconciliation.orange_money_variance_xaf,0) <> 0)
         and nullif(trim(v_pos_reconciliation.notes),'') is null then
        raise exception 'Cannot finalize: explain POS tender variances before sign-off';
      end if;
    end if;

    v_pos_summary := jsonb_build_object(
      'sales_count', v_pos_sales_count,
      'expected', jsonb_build_object(
        'cash', v_pos_expected_cash,
        'momo', v_pos_expected_momo,
        'orange_money', v_pos_expected_orange
      ),
      'counted', case when v_pos_reconciliation.id is null then '{}'::jsonb else jsonb_build_object(
        'cash',v_pos_reconciliation.cash_counted_xaf,
        'momo',v_pos_reconciliation.momo_counted_xaf,
        'orange_money',v_pos_reconciliation.orange_money_counted_xaf
      ) end,
      'variance', case when v_pos_reconciliation.id is null then '{}'::jsonb else jsonb_build_object(
        'cash',v_pos_reconciliation.cash_variance_xaf,
        'momo',v_pos_reconciliation.momo_variance_xaf,
        'orange_money',v_pos_reconciliation.orange_money_variance_xaf
      ) end,
      'notes', v_pos_reconciliation.notes,
      'reconciled_by', v_pos_reconciliation.reconciled_by,
      'reconciled_at', v_pos_reconciliation.reconciled_at,
      'reconciled', v_pos_sales_count = 0 or v_pos_reconciliation.id is not null
    );
    new.summary := coalesce(new.summary,'{}'::jsonb) || jsonb_build_object(
      'pos_reconciliation',v_pos_summary,
      'unassigned_patient_cash_receipts',0
    );
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_complete_business_day_close() from public, anon, authenticated;
