-- Close-control hardening: no anonymous execution and no incomplete day sign-off.

revoke all on function public.close_cashier_shift_controlled(uuid,jsonb,text) from public, anon;
revoke all on function public.finalize_business_day_close(uuid,date,text) from public, anon;
grant execute on function public.close_cashier_shift_controlled(uuid,jsonb,text) to authenticated;
grant execute on function public.finalize_business_day_close(uuid,date,text) to authenticated;

create or replace function public.enforce_complete_business_day_close()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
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
  end if;

  return new;
end;
$function$;

drop trigger if exists business_day_close_completeness_guard on public.business_day_closings;
create trigger business_day_close_completeness_guard
before insert or update of status, business_date, clinic_id
on public.business_day_closings
for each row execute function public.enforce_complete_business_day_close();

revoke all on function public.enforce_complete_business_day_close() from public, anon, authenticated;
