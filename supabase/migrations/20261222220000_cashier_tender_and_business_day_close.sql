-- Tender-level cashier reconciliation and clinic business-day close.
-- Backwards-compatible: historical shifts and payments are not rewritten.

create unique index if not exists cashier_shifts_id_clinic_uidx
  on public.cashier_shifts(id, clinic_id);

alter table public.cashier_shifts
  add column if not exists closed_by uuid references public.staff(id);

create table if not exists public.cashier_shift_tender_reconciliations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  shift_id uuid not null references public.cashier_shifts(id),
  tender_code text not null check (tender_code in ('cash','momo','orange_money')),
  expected_amount_xaf numeric(14,2) not null default 0 check (expected_amount_xaf >= 0),
  declared_amount_xaf numeric(14,2) not null check (declared_amount_xaf >= 0),
  variance_xaf numeric(14,2) not null,
  transaction_count integer not null default 0 check (transaction_count >= 0),
  provider_reference text,
  notes text,
  created_at timestamptz not null default now(),
  unique (shift_id, tender_code),
  unique (id, clinic_id),
  constraint cashier_shift_tender_shift_clinic_fk
    foreign key (shift_id, clinic_id) references public.cashier_shifts(id, clinic_id)
);

create table if not exists public.business_day_closings (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  business_date date not null,
  status text not null default 'finalized' check (status in ('finalized','reopened')),
  summary jsonb not null default '{}'::jsonb,
  notes text,
  closed_by uuid not null references public.staff(id),
  closed_at timestamptz not null default now(),
  reopened_by uuid references public.staff(id),
  reopened_at timestamptz,
  reopen_reason text,
  created_at timestamptz not null default now(),
  unique (clinic_id, business_date),
  unique (id, clinic_id)
);

create table if not exists public.business_day_closing_shifts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  business_day_closing_id uuid not null,
  shift_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_day_closing_id, shift_id),
  constraint business_day_close_tenant_fk
    foreign key (business_day_closing_id, clinic_id)
    references public.business_day_closings(id, clinic_id),
  constraint business_day_shift_tenant_fk
    foreign key (shift_id, clinic_id)
    references public.cashier_shifts(id, clinic_id)
);

create index if not exists cashier_shift_tender_clinic_shift_idx
  on public.cashier_shift_tender_reconciliations(clinic_id, shift_id);
create index if not exists business_day_closings_clinic_date_idx
  on public.business_day_closings(clinic_id, business_date desc);
create index if not exists business_day_closing_shifts_shift_idx
  on public.business_day_closing_shifts(clinic_id, shift_id);

alter table public.cashier_shift_tender_reconciliations enable row level security;
alter table public.business_day_closings enable row level security;
alter table public.business_day_closing_shifts enable row level security;

drop policy if exists cashier_shift_tender_reconciliations_select on public.cashier_shift_tender_reconciliations;
create policy cashier_shift_tender_reconciliations_select
  on public.cashier_shift_tender_reconciliations
  for select to authenticated
  using (clinic_id = public.current_staff_clinic_id());

drop policy if exists business_day_closings_select on public.business_day_closings;
create policy business_day_closings_select
  on public.business_day_closings
  for select to authenticated
  using (clinic_id = public.current_staff_clinic_id());

drop policy if exists business_day_closing_shifts_select on public.business_day_closing_shifts;
create policy business_day_closing_shifts_select
  on public.business_day_closing_shifts
  for select to authenticated
  using (clinic_id = public.current_staff_clinic_id());

revoke all on public.cashier_shift_tender_reconciliations from anon, authenticated;
revoke all on public.business_day_closings from anon, authenticated;
revoke all on public.business_day_closing_shifts from anon, authenticated;
grant select on public.cashier_shift_tender_reconciliations to authenticated;
grant select on public.business_day_closings to authenticated;
grant select on public.business_day_closing_shifts to authenticated;

create or replace function public.close_cashier_shift_controlled(
  p_shift_id uuid,
  p_tender_counts jsonb,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_shift record;
  v_code text;
  v_expected numeric(14,2);
  v_declared numeric(14,2);
  v_variance numeric(14,2);
  v_transaction_count integer;
  v_reference text;
  v_tender_notes text;
  v_cash_expected numeric(14,2) := 0;
  v_cash_declared numeric(14,2) := 0;
  v_cash_variance numeric(14,2) := 0;
  v_threshold numeric(14,2) := 2000;
  v_requires_review boolean := false;
  v_results jsonb := '[]'::jsonb;
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required';
  end if;

  select s.id, s.clinic_id, coalesce(s.active_role, s.role) as effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null then
    raise exception 'Active staff identity not found';
  end if;

  select cs.* into v_shift
  from public.cashier_shifts cs
  where cs.id = p_shift_id
  for update;

  if v_shift.id is null then raise exception 'Cashier shift not found'; end if;
  if v_shift.clinic_id <> v_actor.clinic_id then raise exception 'Shift belongs to another clinic'; end if;
  if v_shift.staff_id <> v_actor.id and v_actor.effective_role <> 'admin' then
    raise exception 'Only the cashier or a clinic administrator may close this shift';
  end if;
  if v_shift.status <> 'open' then raise exception 'This shift is already closed'; end if;

  if jsonb_typeof(p_tender_counts) <> 'array' then
    raise exception 'Tender counts must be supplied for cash, MTN MoMo and Orange Money';
  end if;

  select count(*), count(distinct x->>'tender_code')
    into v_count, v_transaction_count
  from jsonb_array_elements(p_tender_counts) x;

  if v_count <> 3 or v_transaction_count <> 3
     or exists (
       select 1 from jsonb_array_elements(p_tender_counts) x
       where coalesce(x->>'tender_code','') not in ('cash','momo','orange_money')
     ) then
    raise exception 'Provide exactly one count for cash, momo and orange_money';
  end if;

  select coalesce(shift_variance_review_threshold_xaf, 2000)
    into v_threshold
  from public.app_settings
  where clinic_id = v_shift.clinic_id;
  v_threshold := coalesce(v_threshold, 2000);

  foreach v_code in array array['cash','momo','orange_money'] loop
    select coalesce(sum(ps.amount_xaf),0), count(*)
      into v_expected, v_transaction_count
    from public.payment_splits ps
    join public.payments p on p.id = ps.payment_id
    where p.cashier_shift_id = p_shift_id
      and p.clinic_id = v_shift.clinic_id
      and p.status = 'completed'
      and ps.method::text = v_code;

    if v_code = 'cash' then
      v_expected := v_expected + v_shift.opening_cash_xaf;
    end if;

    select (x->>'declared_amount_xaf')::numeric,
           nullif(trim(x->>'provider_reference'),''),
           nullif(trim(x->>'notes'),'')
      into v_declared, v_reference, v_tender_notes
    from jsonb_array_elements(p_tender_counts) x
    where x->>'tender_code' = v_code;

    if v_declared is null or v_declared < 0 then
      raise exception 'Declared amount for % must be zero or greater', v_code;
    end if;

    v_variance := v_declared - v_expected;

    insert into public.cashier_shift_tender_reconciliations (
      clinic_id, shift_id, tender_code, expected_amount_xaf,
      declared_amount_xaf, variance_xaf, transaction_count,
      provider_reference, notes
    ) values (
      v_shift.clinic_id, p_shift_id, v_code, v_expected,
      v_declared, v_variance, v_transaction_count,
      v_reference, v_tender_notes
    );

    if v_code = 'cash' then
      v_cash_expected := v_expected;
      v_cash_declared := v_declared;
      v_cash_variance := v_variance;
      if abs(v_variance) > v_threshold then v_requires_review := true; end if;
    elsif v_variance <> 0 then
      v_requires_review := true;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'tender_code', v_code,
      'expected_amount_xaf', v_expected,
      'declared_amount_xaf', v_declared,
      'variance_xaf', v_variance,
      'transaction_count', v_transaction_count
    ));
  end loop;

  update public.cashier_shifts
  set closing_cash_xaf = v_cash_declared,
      expected_cash_xaf = v_cash_expected,
      variance_xaf = v_cash_variance,
      status = 'closed',
      closed_at = now(),
      closed_by = v_actor.id,
      notes = nullif(trim(p_notes),''),
      requires_review = v_requires_review
  where id = p_shift_id;

  if v_requires_review then
    insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
    values (
      v_shift.clinic_id, v_actor.id, 'billing.shift_tender_variance_flagged',
      'cashier_shift', p_shift_id,
      jsonb_build_object('tenders', v_results, 'cash_threshold_xaf', v_threshold)
    );
  else
    insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
    values (
      v_shift.clinic_id, v_actor.id, 'billing.shift_closed',
      'cashier_shift', p_shift_id, jsonb_build_object('tenders', v_results)
    );
  end if;

  return jsonb_build_object(
    'shift_id', p_shift_id,
    'cash_expected_xaf', v_cash_expected,
    'cash_declared_xaf', v_cash_declared,
    'cash_variance_xaf', v_cash_variance,
    'requires_review', v_requires_review,
    'tenders', v_results
  );
end;
$function$;

create or replace function public.finalize_business_day_close(
  p_clinic_id uuid,
  p_business_date date,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_actor record;
  v_close_id uuid;
  v_summary jsonb;
  v_shift_count integer;
  v_tender_summary jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;

  select s.id, s.clinic_id, coalesce(s.active_role, s.role) as effective_role
    into v_actor
  from public.staff s
  where s.auth_user_id = auth.uid() and s.is_active = true;

  if v_actor.id is null or v_actor.clinic_id <> p_clinic_id then
    raise exception 'Active staff identity does not belong to this clinic';
  end if;
  if v_actor.effective_role <> 'admin' then
    raise exception 'Only a clinic administrator may finalize the business day';
  end if;
  if p_business_date is null or p_business_date > (now() at time zone 'Africa/Douala')::date then
    raise exception 'Business date is invalid or in the future';
  end if;

  if exists (
    select 1 from public.cashier_shifts cs
    where cs.clinic_id = p_clinic_id
      and cs.status = 'open'
      and (cs.opened_at at time zone 'Africa/Douala')::date <= p_business_date
  ) then
    raise exception 'All cashier shifts opened on or before this business date must be closed first';
  end if;

  if exists (
    select 1 from public.cashier_shifts cs
    where cs.clinic_id = p_clinic_id
      and cs.status = 'closed'
      and (cs.closed_at at time zone 'Africa/Douala')::date = p_business_date
      and cs.requires_review = true
      and cs.reviewed_at is null
  ) then
    raise exception 'Unreviewed cashier variances must be resolved before final business-day close';
  end if;

  select count(*) into v_shift_count
  from public.cashier_shifts cs
  where cs.clinic_id = p_clinic_id
    and cs.status = 'closed'
    and (cs.closed_at at time zone 'Africa/Douala')::date = p_business_date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'tender_code', t.tender_code,
    'expected_amount_xaf', t.expected_amount_xaf,
    'declared_amount_xaf', t.declared_amount_xaf,
    'variance_xaf', t.variance_xaf,
    'transaction_count', t.transaction_count
  ) order by t.tender_code), '[]'::jsonb)
  into v_tender_summary
  from (
    select r.tender_code,
      sum(r.expected_amount_xaf) expected_amount_xaf,
      sum(r.declared_amount_xaf) declared_amount_xaf,
      sum(r.variance_xaf) variance_xaf,
      sum(r.transaction_count)::integer transaction_count
    from public.cashier_shift_tender_reconciliations r
    join public.cashier_shifts cs on cs.id = r.shift_id
    where r.clinic_id = p_clinic_id
      and (cs.closed_at at time zone 'Africa/Douala')::date = p_business_date
    group by r.tender_code
  ) t;

  v_summary := jsonb_build_object(
    'business_date', p_business_date,
    'shift_count', v_shift_count,
    'tenders', v_tender_summary,
    'finalized_at', now()
  );

  insert into public.business_day_closings (
    clinic_id, business_date, status, summary, notes, closed_by, closed_at
  ) values (
    p_clinic_id, p_business_date, 'finalized', v_summary,
    nullif(trim(p_notes),''), v_actor.id, now()
  )
  on conflict (clinic_id, business_date) do update
    set status = 'finalized',
        summary = excluded.summary,
        notes = excluded.notes,
        closed_by = excluded.closed_by,
        closed_at = excluded.closed_at,
        reopened_by = null,
        reopened_at = null,
        reopen_reason = null
    where public.business_day_closings.status = 'reopened'
  returning id into v_close_id;

  if v_close_id is null then
    raise exception 'This business day has already been finalized';
  end if;

  insert into public.business_day_closing_shifts (clinic_id, business_day_closing_id, shift_id)
  select p_clinic_id, v_close_id, cs.id
  from public.cashier_shifts cs
  where cs.clinic_id = p_clinic_id
    and cs.status = 'closed'
    and (cs.closed_at at time zone 'Africa/Douala')::date = p_business_date
  on conflict (business_day_closing_id, shift_id) do nothing;

  insert into public.audit_log (clinic_id, staff_id, action, entity_type, entity_id, details)
  values (p_clinic_id, v_actor.id, 'billing.business_day_finalized',
    'business_day_closing', v_close_id, v_summary || jsonb_build_object('notes', p_notes));

  return jsonb_build_object('id', v_close_id, 'summary', v_summary);
end;
$function$;

-- The legacy cash-only close is no longer an allowed authenticated path.
revoke all on function public.close_cashier_shift(uuid,numeric,text) from public, anon, authenticated;
grant execute on function public.close_cashier_shift_controlled(uuid,jsonb,text) to authenticated;
grant execute on function public.finalize_business_day_close(uuid,date,text) to authenticated;

comment on table public.cashier_shift_tender_reconciliations is
  'Immutable per-tender cashier shift reconciliation snapshots; one row per tender and shift.';
comment on table public.business_day_closings is
  'Clinic administrator sign-off for a business date after all cashier shifts and flagged variances are resolved.';
