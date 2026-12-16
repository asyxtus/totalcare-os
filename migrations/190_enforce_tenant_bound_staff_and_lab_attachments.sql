-- 190: enforce single active clinic identity and bind lab attachments to their order.
-- Preflight on 2026-12-16:
--   * zero auth users have active staff memberships in multiple clinics
--   * zero lab_result_attachments rows reference a different clinic's lab order
--   * lab-attachments contains 31 JPEGs; largest object is 2,617,033 bytes
-- This migration changes authorization/configuration only; it does not alter clinical rows.

begin;

-- current_staff_clinic_id() resolves one active staff membership per auth user.
-- Prevent creating an ambiguous identity that could be resolved to an arbitrary clinic.
create unique index if not exists staff_one_active_clinic_per_auth_user
  on public.staff (auth_user_id)
  where auth_user_id is not null and is_active = true;

-- An attachment's declared clinic must match the clinic that owns its lab item.
drop policy if exists lab_attachments_select on public.lab_result_attachments;
create policy lab_attachments_select
  on public.lab_result_attachments
  for select
  to authenticated
  using (
    clinic_id = public.current_staff_clinic_id()
    and exists (
      select 1
      from public.lab_order_items loi
      join public.lab_orders lo on lo.id = loi.lab_order_id
      where loi.id = lab_result_attachments.lab_order_item_id
        and lo.clinic_id = public.current_staff_clinic_id()
    )
  );

drop policy if exists lab_attachments_write on public.lab_result_attachments;
create policy lab_attachments_write
  on public.lab_result_attachments
  for all
  to authenticated
  using (
    clinic_id = public.current_staff_clinic_id()
    and public.current_staff_role() = any (array['admin'::public.staff_role, 'lab_technician'::public.staff_role])
    and exists (
      select 1
      from public.lab_order_items loi
      join public.lab_orders lo on lo.id = loi.lab_order_id
      where loi.id = lab_result_attachments.lab_order_item_id
        and lo.clinic_id = public.current_staff_clinic_id()
    )
  )
  with check (
    clinic_id = public.current_staff_clinic_id()
    and public.current_staff_role() = any (array['admin'::public.staff_role, 'lab_technician'::public.staff_role])
    and exists (
      select 1
      from public.lab_order_items loi
      join public.lab_orders lo on lo.id = loi.lab_order_id
      where loi.id = lab_result_attachments.lab_order_item_id
        and lo.clinic_id = public.current_staff_clinic_id()
    )
  );

-- Storage is a separate authorization layer. Require an authenticated clinic
-- staff member and a valid same-clinic lab item in the second path segment.
drop policy if exists lab_attachments_storage_select on storage.objects;
create policy lab_attachments_storage_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'lab-attachments'
    and (storage.foldername(name))[1] = public.current_staff_clinic_id()::text
    and exists (
      select 1
      from public.lab_order_items loi
      join public.lab_orders lo on lo.id = loi.lab_order_id
      where loi.id::text = (storage.foldername(name))[2]
        and lo.clinic_id = public.current_staff_clinic_id()
    )
  );

drop policy if exists lab_attachments_storage_insert on storage.objects;
create policy lab_attachments_storage_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'lab-attachments'
    and (storage.foldername(name))[1] = public.current_staff_clinic_id()::text
    and public.current_staff_role() = any (array['admin'::public.staff_role, 'lab_technician'::public.staff_role])
    and exists (
      select 1
      from public.lab_order_items loi
      join public.lab_orders lo on lo.id = loi.lab_order_id
      where loi.id::text = (storage.foldername(name))[2]
        and lo.clinic_id = public.current_staff_clinic_id()
    )
  );

-- Bound uploads to common result formats and 10 MiB. Existing stored files
-- are JPEG and below this limit.
update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
where id = 'lab-attachments';

do $$
begin
  if not found then
    raise exception 'Expected private storage bucket lab-attachments was not found';
  end if;
end
$$;

commit;
