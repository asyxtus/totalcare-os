-- Forward reconciliation source for the staging-applied migration
-- 20261220163300_clinical_follow_up_obligations_foundation.
-- The original apply was performed directly against the existing staging project.
-- This file reconstructs the equivalent schema and clinic-scoped policies from
-- the live catalog; it is not presented as the original raw SQL history.

create table if not exists public.clinical_follow_up_obligations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  source_visit_id uuid references public.visits(id) on delete set null,
  source_consultation_id uuid references public.consultations(id) on delete set null,
  recommended_by uuid not null references public.staff(id) on delete restrict,
  assigned_to uuid references public.staff(id) on delete set null,
  reason text not null,
  recommended_action text not null,
  due_at timestamptz not null,
  interval_label text,
  status text not null default 'open',
  appointment_id uuid references public.appointments(id) on delete set null,
  completed_visit_id uuid references public.visits(id) on delete set null,
  outcome_notes text,
  closure_reason text,
  closed_by uuid references public.staff(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.staff(id) on delete restrict,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.staff(id) on delete set null,
  constraint clinical_follow_up_obligations_reason_check
    check (length(btrim(reason)) >= 3 and length(btrim(reason)) <= 2000),
  constraint clinical_follow_up_obligations_recommended_action_check
    check (length(btrim(recommended_action)) >= 3 and length(btrim(recommended_action)) <= 2000),
  constraint clinical_follow_up_obligations_status_check
    check (status in ('open','scheduled','missed','completed','cancelled','patient_declined')),
  constraint clinical_follow_up_closure_consistency
    check (
      (status in ('completed','cancelled','patient_declined') and closed_at is not null and closed_by is not null)
      or
      (status not in ('completed','cancelled','patient_declined') and closed_at is null and closed_by is null)
    ),
  constraint clinical_follow_up_completion_visit
    check (status <> 'completed' or completed_visit_id is not null)
);

create index if not exists clinical_follow_up_due_idx
  on public.clinical_follow_up_obligations(clinic_id,status,due_at);
create index if not exists clinical_follow_up_patient_idx
  on public.clinical_follow_up_obligations(clinic_id,patient_id,due_at desc);
create index if not exists clinical_follow_up_assignee_idx
  on public.clinical_follow_up_obligations(clinic_id,assigned_to,status,due_at);

alter table public.clinical_follow_up_obligations enable row level security;

drop policy if exists clinical_follow_up_select on public.clinical_follow_up_obligations;
create policy clinical_follow_up_select on public.clinical_follow_up_obligations
  for select to authenticated
  using (clinic_id = (select public.current_staff_clinic_id()));

drop policy if exists clinical_follow_up_insert on public.clinical_follow_up_obligations;
create policy clinical_follow_up_insert on public.clinical_follow_up_obligations
  for insert to authenticated
  with check (
    clinic_id = (select public.current_staff_clinic_id())
    and (select public.current_staff_role()) in ('admin','doctor')
    and created_by = (
      select s.id from public.staff s
      where s.auth_user_id = (select auth.uid())
        and s.clinic_id = clinical_follow_up_obligations.clinic_id
        and s.is_active
      limit 1
    )
    and recommended_by = (
      select s.id from public.staff s
      where s.auth_user_id = (select auth.uid())
        and s.clinic_id = clinical_follow_up_obligations.clinic_id
        and s.is_active
      limit 1
    )
    and (
      assigned_to is null or exists (
        select 1 from public.staff a
        where a.id = clinical_follow_up_obligations.assigned_to
          and a.clinic_id = clinical_follow_up_obligations.clinic_id
          and a.is_active
      )
    )
    and (
      source_visit_id is null or exists (
        select 1 from public.visits v
        where v.id = clinical_follow_up_obligations.source_visit_id
          and v.clinic_id = clinical_follow_up_obligations.clinic_id
          and v.patient_id = clinical_follow_up_obligations.patient_id
      )
    )
    and (
      source_consultation_id is null or exists (
        select 1 from public.consultations c
        join public.visits v on v.id = c.visit_id
        where c.id = clinical_follow_up_obligations.source_consultation_id
          and c.clinic_id = clinical_follow_up_obligations.clinic_id
          and v.patient_id = clinical_follow_up_obligations.patient_id
      )
    )
  );

drop policy if exists clinical_follow_up_update on public.clinical_follow_up_obligations;
create policy clinical_follow_up_update on public.clinical_follow_up_obligations
  for update to authenticated
  using (
    clinic_id = (select public.current_staff_clinic_id())
    and (select public.current_staff_role()) in ('admin','doctor')
  )
  with check (
    clinic_id = (select public.current_staff_clinic_id())
    and (select public.current_staff_role()) in ('admin','doctor')
    and (
      assigned_to is null or exists (
        select 1 from public.staff a
        where a.id = clinical_follow_up_obligations.assigned_to
          and a.clinic_id = clinical_follow_up_obligations.clinic_id
          and a.is_active
      )
    )
  );

revoke all on public.clinical_follow_up_obligations from anon;
grant select, insert, update on public.clinical_follow_up_obligations to authenticated;
grant all on public.clinical_follow_up_obligations to service_role;
