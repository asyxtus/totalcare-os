
create table if not exists public.payment_correction_requests (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  payment_id uuid not null references public.payments(id),
  correction_type text not null check (correction_type in ('wrong_patient','incorrect_amount','wrong_method','duplicate')),
  proposed_payload jsonb not null check (jsonb_typeof(proposed_payload)='object'),
  original_snapshot jsonb not null check (jsonb_typeof(original_snapshot)='object'),
  reason text not null check (length(trim(reason)) between 10 and 1000),
  evidence_reference text,
  status text not null default 'requested' check (status in ('requested','approved','rejected','applied','blocked')),
  requested_by uuid not null references public.staff(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references public.staff(id),
  decided_at timestamptz,
  decision_note text,
  executed_at timestamptz,
  execution_result jsonb,
  operation_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, operation_id)
);

create index if not exists payment_correction_requests_clinic_status_idx
  on public.payment_correction_requests(clinic_id,status,requested_at desc);
create index if not exists payment_correction_requests_payment_idx
  on public.payment_correction_requests(payment_id,requested_at desc);

create table if not exists public.payment_correction_events (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  request_id uuid not null references public.payment_correction_requests(id),
  event_type text not null,
  actor_staff_id uuid references public.staff(id),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists payment_correction_events_request_idx
  on public.payment_correction_events(request_id,created_at,id);

create or replace function public.prevent_payment_correction_event_mutation()
returns trigger language plpgsql set search_path=pg_catalog,public
as $$
begin
  raise exception 'Payment correction event history is append-only';
end;
$$;
drop trigger if exists payment_correction_events_immutable on public.payment_correction_events;
create trigger payment_correction_events_immutable
before update or delete on public.payment_correction_events
for each row execute function public.prevent_payment_correction_event_mutation();

alter table public.payment_correction_requests enable row level security;
alter table public.payment_correction_events enable row level security;

drop policy if exists payment_correction_requests_read on public.payment_correction_requests;
create policy payment_correction_requests_read on public.payment_correction_requests
for select to authenticated
using (exists (
  select 1 from public.staff s
  where s.auth_user_id=(select auth.uid())
    and s.clinic_id=payment_correction_requests.clinic_id
    and s.is_active
    and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk','auditor')
));

drop policy if exists payment_correction_events_read on public.payment_correction_events;
create policy payment_correction_events_read on public.payment_correction_events
for select to authenticated
using (exists (
  select 1 from public.staff s
  where s.auth_user_id=(select auth.uid())
    and s.clinic_id=payment_correction_events.clinic_id
    and s.is_active
    and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk','auditor')
));

revoke all on public.payment_correction_requests from anon,authenticated;
revoke all on public.payment_correction_events from anon,authenticated;
grant select on public.payment_correction_requests,public.payment_correction_events to authenticated;

create or replace function public.request_payment_correction(
  p_payment_id uuid,
  p_correction_type text,
  p_proposed_payload jsonb,
  p_reason text,
  p_evidence_reference text,
  p_operation_id uuid
) returns uuid
language plpgsql
security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  v_uid uuid:=auth.uid();
  v_staff_id uuid;
  v_role text;
  v_payment public.payments%rowtype;
  v_request_id uuid;
  v_snapshot jsonb;
  v_existing public.payment_correction_requests%rowtype;
begin
  if v_uid is null or p_payment_id is null or p_operation_id is null
     or p_correction_type not in ('wrong_patient','incorrect_amount','wrong_method','duplicate')
     or jsonb_typeof(p_proposed_payload)<>'object'
     or nullif(trim(p_reason),'') is null
     or length(trim(p_reason))<10
     or length(coalesce(p_evidence_reference,''))>180 then
    raise exception 'Correction request details are incomplete or invalid' using errcode='22023';
  end if;

  select * into v_payment from public.payments where id=p_payment_id;
  if not found then raise exception 'Payment not found'; end if;

  select s.id,coalesce(s.active_role,s.role)::text into v_staff_id,v_role
  from public.staff s join public.clinics c on c.id=s.clinic_id
  where s.auth_user_id=v_uid and s.clinic_id=v_payment.clinic_id
    and s.is_active and c.is_active
  order by s.id limit 1 for share of s,c;

  if v_staff_id is null or v_role not in ('admin','billing_clerk') then
    raise exception 'Only active billing staff or administrators may request payment corrections' using errcode='42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_payment.clinic_id::text||':'||p_operation_id::text,0)
  );
  select * into v_existing from public.payment_correction_requests
  where clinic_id=v_payment.clinic_id and operation_id=p_operation_id;
  if found then
    if v_existing.payment_id<>p_payment_id
       or v_existing.correction_type<>p_correction_type
       or v_existing.requested_by<>v_staff_id
       or v_existing.proposed_payload<>p_proposed_payload then
      raise exception 'Operation ID was reused with a different correction request';
    end if;
    return v_existing.id;
  end if;

  if v_payment.status<>'completed' then
    raise exception 'Only completed payments can be submitted for correction';
  end if;
  if v_payment.payer_type<>'patient' then
    raise exception 'Insurer and deposit-related payments require the dedicated finance review workflow';
  end if;
  if exists(select 1 from public.payment_correction_requests
    where payment_id=p_payment_id and status in ('requested','approved')) then
    raise exception 'This payment already has an open correction request';
  end if;

  select jsonb_build_object(
    'payment',to_jsonb(p),
    'splits',coalesce((select jsonb_agg(to_jsonb(ps) order by ps.id)
      from public.payment_splits ps where ps.payment_id=p.id),'[]'::jsonb),
    'allocations',coalesce((select jsonb_agg(to_jsonb(pa) order by pa.id)
      from public.payment_allocations pa where pa.payment_id=p.id),'[]'::jsonb),
    'finance_posting',coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at)
      from public.finance_posting_queue q where q.payment_id=p.id),'[]'::jsonb),
    'journal_entries',coalesce((select jsonb_agg(jsonb_build_object(
      'entry',to_jsonb(je),
      'lines',coalesce((select jsonb_agg(jsonb_build_object(
        'line',to_jsonb(jl),'account',jsonb_build_object(
          'account_code',a.account_code,'account_name',a.account_name,'system_key',a.system_key
        )) order by jl.line_number)
        from public.journal_lines jl join public.chart_of_accounts a on a.id=jl.account_id
        where jl.journal_entry_id=je.id),'[]'::jsonb))
      ) order by je.created_at)
      from public.finance_posting_queue q join public.journal_entries je on je.id=q.journal_entry_id
      where q.payment_id=p.id),'[]'::jsonb)
  ) into v_snapshot
  from public.payments p where p.id=p_payment_id;

  insert into public.payment_correction_requests(
    clinic_id,payment_id,correction_type,proposed_payload,original_snapshot,
    reason,evidence_reference,requested_by,operation_id
  ) values (
    v_payment.clinic_id,p_payment_id,p_correction_type,p_proposed_payload,v_snapshot,
    trim(p_reason),nullif(trim(p_evidence_reference),''),v_staff_id,p_operation_id
  ) returning id into v_request_id;

  insert into public.payment_correction_events(clinic_id,request_id,event_type,actor_staff_id,details)
  values(v_payment.clinic_id,v_request_id,'requested',v_staff_id,
    jsonb_build_object('correction_type',p_correction_type,'reason',trim(p_reason),
      'evidence_reference',nullif(trim(p_evidence_reference),''),'snapshot_captured',true));

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_payment.clinic_id,v_staff_id,'billing.payment_correction_requested',
    'payment_correction_request',v_request_id,
    jsonb_build_object('payment_id',p_payment_id,'correction_type',p_correction_type));

  return v_request_id;
end;
$$;

create or replace function public.decide_payment_correction(
  p_request_id uuid,
  p_decision text,
  p_decision_note text,
  p_operation_id uuid
) returns uuid
language plpgsql
security definer
set search_path=pg_catalog,public,auth,pg_temp
as $$
declare
  v_uid uuid:=auth.uid();
  v_staff_id uuid;
  v_role text;
  v_req public.payment_correction_requests%rowtype;
  v_existing jsonb;
begin
  if v_uid is null or p_request_id is null or p_operation_id is null
     or p_decision not in ('approve','reject')
     or nullif(trim(p_decision_note),'') is null
     or length(trim(p_decision_note))>1000 then
    raise exception 'Administrator decision details are incomplete or invalid' using errcode='22023';
  end if;

  select * into v_req from public.payment_correction_requests
  where id=p_request_id for update;
  if not found then raise exception 'Correction request not found'; end if;

  select s.id,coalesce(s.active_role,s.role)::text into v_staff_id,v_role
  from public.staff s join public.clinics c on c.id=s.clinic_id
  where s.auth_user_id=v_uid and s.clinic_id=v_req.clinic_id
    and s.is_active and c.is_active
  order by s.id limit 1 for share of s,c;

  if v_staff_id is null or v_role<>'admin' then
    raise exception 'Only an active clinic administrator may decide correction requests' using errcode='42501';
  end if;
  if v_staff_id=v_req.requested_by then
    raise exception 'The requester cannot approve or reject their own correction request' using errcode='42501';
  end if;
  if v_req.status<>'requested' then
    raise exception 'Only pending correction requests can receive a decision';
  end if;

  if exists(select 1 from public.payment_correction_requests
    where clinic_id=v_req.clinic_id and operation_id=p_operation_id) then
    raise exception 'Decision operation ID has already been used';
  end if;

  update public.payment_correction_requests
  set status=case when p_decision='approve' then 'approved' else 'rejected' end,
      decided_by=v_staff_id,decided_at=now(),decision_note=trim(p_decision_note),
      updated_at=now()
  where id=p_request_id;

  insert into public.payment_correction_events(clinic_id,request_id,event_type,actor_staff_id,details)
  values(v_req.clinic_id,p_request_id,p_decision||'d',v_staff_id,
    jsonb_build_object('decision_note',trim(p_decision_note),'requester',v_req.requested_by));

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_req.clinic_id,v_staff_id,'billing.payment_correction_'||p_decision,
    'payment_correction_request',p_request_id,
    jsonb_build_object('payment_id',v_req.payment_id,'requester',v_req.requested_by,
      'decision_note',trim(p_decision_note),'operation_id',p_operation_id));

  return p_request_id;
end;
$$;

revoke all on function public.prevent_payment_correction_event_mutation() from public,anon,authenticated;
revoke all on function public.request_payment_correction(uuid,text,jsonb,text,text,uuid) from public,anon;
revoke all on function public.decide_payment_correction(uuid,text,text,uuid) from public,anon;
grant execute on function public.request_payment_correction(uuid,text,jsonb,text,text,uuid) to authenticated;
grant execute on function public.decide_payment_correction(uuid,text,text,uuid) to authenticated;
