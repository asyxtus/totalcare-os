-- 191: optimize authenticated RLS predicates and remove one unused duplicate index.
-- Only scalar auth/helper calls are moved into initplans; ownership and role
-- predicates remain unchanged. The duplicate index has identical columns,
-- with idx_lab_order_items_work_queue observed in active use.

begin;

alter policy consultation_addenda_insert on public.consultation_addenda
with check (
  exists (
    select 1 from public.staff s
    where s.id = consultation_addenda.author_id
      and s.clinic_id = consultation_addenda.clinic_id
      and s.is_active = true
      and s.auth_user_id = (select auth.uid())
      and s.role::text = any (array['doctor','admin','medical_director'])
  )
);

alter policy consultation_addenda_select on public.consultation_addenda
using (
  exists (
    select 1 from public.staff s
    where s.id = consultation_addenda.author_id
      and s.clinic_id = consultation_addenda.clinic_id
      and s.is_active = true
      and s.auth_user_id = (select auth.uid())
  )
  or exists (
    select 1 from public.staff s
    where s.clinic_id = consultation_addenda.clinic_id
      and s.is_active = true
      and s.auth_user_id = (select auth.uid())
      and s.role::text = any (array['admin','doctor','medical_director'])
  )
);

alter policy offline_mutation_idempotency_staff_select on public.offline_mutation_idempotency
using (
  exists (
    select 1 from public.staff s
    where s.id = offline_mutation_idempotency.staff_id
      and s.clinic_id = offline_mutation_idempotency.clinic_id
      and s.auth_user_id = (select auth.uid())
      and s.is_active = true
  )
);

alter policy pos_daily_reconciliations_insert on public.pos_daily_reconciliations
with check (
  clinic_id = (select public.current_staff_clinic_id())
  and (select public.current_staff_role()) = 'admin'::public.staff_role
  and reconciled_by in (
    select s.id from public.staff s
    where s.auth_user_id = (select auth.uid())
      and s.clinic_id = (select public.current_staff_clinic_id())
  )
);

alter policy pos_daily_reconciliations_select on public.pos_daily_reconciliations
using (
  clinic_id = (select public.current_staff_clinic_id())
  and (select public.current_staff_role()) = any (array['admin'::public.staff_role,'auditor'::public.staff_role])
);

alter policy pos_daily_reconciliations_update on public.pos_daily_reconciliations
using (
  clinic_id = (select public.current_staff_clinic_id())
  and (select public.current_staff_role()) = 'admin'::public.staff_role
)
with check (
  clinic_id = (select public.current_staff_clinic_id())
  and (select public.current_staff_role()) = 'admin'::public.staff_role
  and reconciled_by in (
    select s.id from public.staff s
    where s.auth_user_id = (select auth.uid())
      and s.clinic_id = (select public.current_staff_clinic_id())
  )
);

alter policy staff_onboarding_progress_insert on public.staff_onboarding_progress
with check (
  exists (
    select 1 from public.staff s
    where s.id = staff_onboarding_progress.staff_id
      and s.auth_user_id = (select auth.uid())
      and s.clinic_id = staff_onboarding_progress.clinic_id
      and s.is_active = true
  )
);

alter policy staff_onboarding_progress_select on public.staff_onboarding_progress
using (
  exists (
    select 1 from public.staff s
    where s.id = staff_onboarding_progress.staff_id
      and s.auth_user_id = (select auth.uid())
      and s.clinic_id = staff_onboarding_progress.clinic_id
      and s.is_active = true
  )
);

alter policy staff_onboarding_progress_update on public.staff_onboarding_progress
using (
  exists (
    select 1 from public.staff s
    where s.id = staff_onboarding_progress.staff_id
      and s.auth_user_id = (select auth.uid())
      and s.clinic_id = staff_onboarding_progress.clinic_id
      and s.is_active = true
  )
)
with check (
  exists (
    select 1 from public.staff s
    where s.id = staff_onboarding_progress.staff_id
      and s.auth_user_id = (select auth.uid())
      and s.clinic_id = staff_onboarding_progress.clinic_id
      and s.is_active = true
  )
);

alter policy training_attempts_insert on public.training_attempts
with check (
  exists (
    select 1 from public.staff s
    where s.id = training_attempts.staff_id
      and s.auth_user_id = (select auth.uid())
      and s.clinic_id = training_attempts.clinic_id
      and s.is_active = true
  )
);

alter policy training_attempts_select on public.training_attempts
using (
  exists (
    select 1 from public.staff s
    where s.id = training_attempts.staff_id
      and s.auth_user_id = (select auth.uid())
      and s.clinic_id = training_attempts.clinic_id
      and s.is_active = true
  )
);

drop index if exists public.idx_lab_order_items_readiness;

commit;
