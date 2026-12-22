-- Integrate pharmacy POS reconciliation into the final clinic business-day close.

alter table public.pos_daily_reconciliations
  add column if not exists expected_cash_xaf numeric(14,2),
  add column if not exists expected_momo_xaf numeric(14,2),
  add column if not exists expected_orange_money_xaf numeric(14,2),
  add column if not exists cash_variance_xaf numeric(14,2),
  add column if not exists momo_variance_xaf numeric(14,2),
  add column if not exists orange_money_variance_xaf numeric(14,2),
  add column if not exists requires_review boolean not null default false,
  add column if not exists reviewed_by uuid references public.staff(id),
  add column if not exists reviewed_at timestamptz;

create index if not exists pos_daily_reconciliations_clinic_date_idx
  on public.pos_daily_reconciliations(clinic_id, reconciliation_date desc);

alter table public.pos_daily_reconciliations enable row level security;
drop policy if exists pos_daily_reconciliations_select on public.pos_daily_reconciliations;
create policy pos_daily_reconciliations_select
  on public.pos_daily_reconciliations
  for select to authenticated
  using (clinic_id = public.current_staff_clinic_id());

revoke all on public.pos_daily_reconciliations from anon, authenticated;
grant select on public.pos_daily_reconciliations to authenticated;

create or replace function public.save_pos_daily_reconciliation_controlled(
  p_date date,
  p_cash_counted_xaf numeric,
  p_momo_counted_xaf numeric,
  p_orange_money_counted_xaf numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_expected_cash numeric(14,2) := 0;
  v_expected_momo numeric(14,2) := 0;
  v_expected_orange numeric(14,2) := 0;
  v_cash_variance numeric(14,2);
  v_momo_variance numeric(14,2);
  v_orange_variance numeric(14,2);
  v_notes text := nullif(trim(p_notes),'');
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;

  select s.id, s.clinic_id, coalesce(s.active_role,s.role) effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null or v_actor.clinic_id is null then
    raise exception 'Active staff identity not found';
  end if;
  if v_actor.effective_role <> 'admin' then
    raise exception 'Only a clinic administrator may reconcile POS sales';
  end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Douala')::date then
    raise exception 'POS reconciliation date is invalid or in the future';
  end if;
  if p_cash_counted_xaf is null or p_cash_counted_xaf < 0
     or p_momo_counted_xaf is null or p_momo_counted_xaf < 0
     or p_orange_money_counted_xaf is null or p_orange_money_counted_xaf < 0 then
    raise exception 'Counted POS tender amounts must be zero or greater';
  end if;

  select
    coalesce(sum(pos.total_amount_xaf) filter (where pos.payment_method::text = 'cash'),0),
    coalesce(sum(pos.total_amount_xaf) filter (where pos.payment_method::text = 'momo'),0),
    coalesce(sum(pos.total_amount_xaf) filter (where pos.payment_method::text = 'orange_money'),0)
  into v_expected_cash, v_expected_momo, v_expected_orange
  from public.pos_sales pos
  where pos.clinic_id = v_actor.clinic_id
    and pos.status = 'completed'
    and (pos.created_at at time zone 'Africa/Douala')::date = p_date;

  v_cash_variance := p_cash_counted_xaf - v_expected_cash;
  v_momo_variance := p_momo_counted_xaf - v_expected_momo;
  v_orange_variance := p_orange_money_counted_xaf - v_expected_orange;

  if (v_cash_variance <> 0 or v_momo_variance <> 0 or v_orange_variance <> 0)
     and v_notes is null then
    raise exception 'Explain each POS tender variance in the reconciliation notes before saving';
  end if;

  insert into public.pos_daily_reconciliations (
    clinic_id, reconciliation_date,
    cash_counted_xaf, momo_counted_xaf, orange_money_counted_xaf,
    expected_cash_xaf, expected_momo_xaf, expected_orange_money_xaf,
    cash_variance_xaf, momo_variance_xaf, orange_money_variance_xaf,
    requires_review, reviewed_by, reviewed_at,
    notes, reconciled_by, reconciled_at, updated_at
  ) values (
    v_actor.clinic_id, p_date,
    p_cash_counted_xaf, p_momo_counted_xaf, p_orange_money_counted_xaf,
    v_expected_cash, v_expected_momo, v_expected_orange,
    v_cash_variance, v_momo_variance, v_orange_variance,
    false, v_actor.id, now(),
    v_notes, v_actor.id, now(), now()
  )
  on conflict (clinic_id, reconciliation_date) do update
    set cash_counted_xaf = excluded.cash_counted_xaf,
        momo_counted_xaf = excluded.momo_counted_xaf,
        orange_money_counted_xaf = excluded.orange_money_counted_xaf,
        expected_cash_xaf = excluded.expected_cash_xaf,
        expected_momo_xaf = excluded.expected_momo_xaf,
        expected_orange_money_xaf = excluded.expected_orange_money_xaf,
        cash_variance_xaf = excluded.cash_variance_xaf,
        momo_variance_xaf = excluded.momo_variance_xaf,
        orange_money_variance_xaf = excluded.orange_money_variance_xaf,
        requires_review = false,
        reviewed_by = excluded.reviewed_by,
        reviewed_at = excluded.reviewed_at,
        notes = excluded.notes,
        reconciled_by = excluded.reconciled_by,
        reconciled_at = excluded.reconciled_at,
        updated_at = excluded.updated_at;

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (
    v_actor.clinic_id, v_actor.id, 'pharmacy.pos_daily_reconciled',
    'pos_daily_reconciliation',
    (select id from public.pos_daily_reconciliations where clinic_id=v_actor.clinic_id and reconciliation_date=p_date),
    jsonb_build_object(
      'date',p_date,
      'expected',jsonb_build_object('cash',v_expected_cash,'momo',v_expected_momo,'orange_money',v_expected_orange),
      'counted',jsonb_build_object('cash',p_cash_counted_xaf,'momo',p_momo_counted_xaf,'orange_money',p_orange_money_counted_xaf),
      'variance',jsonb_build_object('cash',v_cash_variance,'momo',v_momo_variance,'orange_money',v_orange_variance),
      'notes',v_notes
    )
  );

  return jsonb_build_object(
    'expected',jsonb_build_object('cash',v_expected_cash,'momo',v_expected_momo,'orange_money',v_expected_orange),
    'counted',jsonb_build_object('cash',p_cash_counted_xaf,'momo',p_momo_counted_xaf,'orange_money',p_orange_money_counted_xaf),
    'variance',jsonb_build_object('cash',v_cash_variance,'momo',v_momo_variance,'orange_money',v_orange_variance)
  );
end;
$function$;

revoke all on function public.save_pos_daily_reconciliation_controlled(date,numeric,numeric,numeric,text) from public, anon;
grant execute on function public.save_pos_daily_reconciliation_controlled(date,numeric,numeric,numeric,text) to authenticated;

create or replace function public.enforce_complete_business_day_close()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_pos record;
  v_pos_sales_count integer := 0;
  v_pos_expected_cash numeric(14,2) := 0;
  v_pos_expected_momo numeric(14,2) := 0;
  v_pos_expected_orange numeric(14,2) := 0;
  v_pos_reconciliation record;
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
    new.summary := coalesce(new.summary,'{}'::jsonb) || jsonb_build_object('pos_reconciliation',v_pos_summary);
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_complete_business_day_close() from public, anon, authenticated;
