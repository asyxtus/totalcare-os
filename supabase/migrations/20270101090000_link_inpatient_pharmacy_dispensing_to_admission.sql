-- Associate clinic-supplied medication dispensing with an active inpatient admission.
-- Legacy pharmacy dispensing omitted admission_id, so the MAR could not recognize
-- medication that had already been issued against an inpatient prescription.

create or replace function public.link_inpatient_dispensing_record_to_admission()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_admission_id uuid;
begin
  if new.patient_supplied = true or new.admission_id is not null or new.prescription_item_id is null then
    return new;
  end if;

  select a.id into v_admission_id
  from public.prescription_items pi
  join public.prescriptions pr on pr.id = pi.prescription_id
  join public.admissions a on a.visit_id = pr.visit_id
  where pi.id = new.prescription_item_id
    and a.clinic_id = new.clinic_id
    and a.status = 'admitted'
  order by a.admitted_at desc
  limit 1;

  if v_admission_id is not null then
    new.admission_id := v_admission_id;
    if new.supply_source is null then
      new.supply_source := 'central_pharmacy';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_link_inpatient_dispensing_record_to_admission on public.dispensing_records;
create trigger trg_link_inpatient_dispensing_record_to_admission
before insert on public.dispensing_records
for each row execute function public.link_inpatient_dispensing_record_to_admission();

update public.dispensing_records dr
set admission_id = a.id,
    supply_source = coalesce(dr.supply_source, 'central_pharmacy')
from public.prescription_items pi
join public.prescriptions pr on pr.id = pi.prescription_id
join public.admissions a on a.visit_id = pr.visit_id and a.status = 'admitted'
where dr.prescription_item_id = pi.id
  and dr.clinic_id = a.clinic_id
  and dr.admission_id is null
  and dr.patient_supplied = false
  and (select count(*) from public.admissions a2
       where a2.visit_id = pr.visit_id and a2.clinic_id = pr.clinic_id
         and a2.status = 'admitted') = 1;
