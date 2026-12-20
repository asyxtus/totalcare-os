-- Forward source for staging migration 20261220163816_clinical_follow_up_appointment_link_integrity.
-- Enforces clinic/patient/source-consultation consistency and immutable appointment links.

alter table public.clinical_follow_up_obligations
  add constraint clinical_follow_up_obligations_id_clinic_unique unique (id, clinic_id);

alter table public.appointments
  add constraint appointments_follow_up_obligation_clinic_fk
  foreign key (clinical_follow_up_obligation_id, clinic_id)
  references public.clinical_follow_up_obligations(id, clinic_id)
  on delete set null;

create or replace function public.guard_appointment_follow_up_obligation_link()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor uuid;
  v_obligation public.clinical_follow_up_obligations%rowtype;
begin
  if new.clinical_follow_up_obligation_id is not distinct from old.clinical_follow_up_obligation_id then return new; end if;
  if old.clinical_follow_up_obligation_id is not null then raise exception 'A clinical follow-up appointment link is immutable once set'; end if;
  if new.clinical_follow_up_obligation_id is null then raise exception 'A clinical follow-up appointment link cannot be cleared'; end if;
  if auth.uid() is null then raise exception 'Authenticated staff session required'; end if;

  select s.id into v_actor from public.staff s
  where s.auth_user_id = auth.uid() and s.clinic_id = new.clinic_id and s.is_active
  limit 1;
  if v_actor is null then raise exception 'Active staff identity required'; end if;

  select * into v_obligation from public.clinical_follow_up_obligations o
  where o.id = new.clinical_follow_up_obligation_id and o.clinic_id = new.clinic_id;

  if v_obligation.id is null
    or v_obligation.patient_id <> new.patient_id
    or v_obligation.appointment_id <> new.id
    or v_obligation.source_visit_id is distinct from new.source_visit_id
    or v_obligation.source_consultation_id is distinct from new.source_consultation_id
    or v_obligation.recommended_by <> v_actor then
    raise exception 'Appointment and clinical follow-up obligation do not match';
  end if;
  return new;
end;
$$;

drop trigger if exists appointments_guard_follow_up_obligation_link on public.appointments;
create trigger appointments_guard_follow_up_obligation_link
before update of clinical_follow_up_obligation_id on public.appointments
for each row execute function public.guard_appointment_follow_up_obligation_link();

revoke all on function public.guard_appointment_follow_up_obligation_link() from public, anon, authenticated;
