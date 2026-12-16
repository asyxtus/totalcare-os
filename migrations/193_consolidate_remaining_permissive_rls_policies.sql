-- 193: consolidate the two remaining intentional permissive-policy groups.
-- The OR predicates below preserve the complete prior access paths:
-- clinic admin OR platform admin for clinic updates; and platform owner OR
-- own-clinic staff OR authorized support grant for patient reads.
-- No data rows or table grants are changed.

begin;

drop policy if exists clinics_admin_update_nursing_rate on public.clinics;
drop policy if exists clinics_admin_write on public.clinics;
create policy clinics_admin_update_access
  on public.clinics
  as permissive
  for update
  to public
  using (
    (
      id = public.current_staff_clinic_id()
      and public.current_staff_role() = 'admin'::public.staff_role
    )
    or public.is_platform_admin()
  )
  with check (
    (
      id = public.current_staff_clinic_id()
      and public.current_staff_role() = 'admin'::public.staff_role
    )
    or public.is_platform_admin()
  );

drop policy if exists patients_owner_access on public.patients;
drop policy if exists patients_select on public.patients;
drop policy if exists patients_support_access on public.patients;
create policy patients_select_access
  on public.patients
  as permissive
  for select
  to public
  using (
    public.is_platform_owner()
    or clinic_id = public.current_staff_clinic_id()
    or public.has_active_support_grant(clinic_id)
  );

commit;
