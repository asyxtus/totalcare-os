create or replace function public.enforce_inpatient_fixed_frequency_schedule()
returns trigger
language plpgsql
set search_path=pg_catalog,public
as $function$
declare
  v_is_inpatient boolean;
  v_frequency text;
begin
  select exists(
    select 1
    from public.prescriptions pr
    join public.admissions a on a.visit_id=pr.visit_id
    where pr.id=new.prescription_id and a.status='admitted'
  ) into v_is_inpatient;

  if not v_is_inpatient then return new; end if;
  v_frequency := lower(trim(coalesce(new.frequency,'')));

  if v_frequency<>'' and v_frequency not like '%prn%'
     and v_frequency not like '%as needed%'
     and v_frequency not like '%au besoin%'
     and coalesce(cardinality(new.scheduled_times),0)=0 then
    raise exception 'Fixed inpatient medication frequencies require explicit scheduled administration times; use PRN only when clinically intended';
  end if;

  if coalesce(cardinality(new.scheduled_times),0)>0
     and (new.duration_days is null or new.duration_days<1 or new.schedule_start_date is null) then
    raise exception 'Scheduled inpatient medication requires a start date and duration';
  end if;

  return new;
end;
$function$;
drop trigger if exists inpatient_fixed_frequency_schedule_guard on public.prescription_items;
create trigger inpatient_fixed_frequency_schedule_guard
before insert or update of frequency,scheduled_times,duration_days,schedule_start_date
on public.prescription_items
for each row execute function public.enforce_inpatient_fixed_frequency_schedule();
revoke all on function public.enforce_inpatient_fixed_frequency_schedule() from public,anon,authenticated;
