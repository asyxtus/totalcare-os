drop policy if exists medication_dose_schedule_clinic_read on public.medication_dose_schedule;
create policy medication_dose_schedule_clinic_read on public.medication_dose_schedule
for select to authenticated using (
  exists (select 1 from public.staff s where s.auth_user_id=(select auth.uid())
    and s.clinic_id=medication_dose_schedule.clinic_id and s.is_active=true)
);

drop policy if exists stock_replenishment_requests_clinic_read on public.stock_replenishment_requests;
create policy stock_replenishment_requests_clinic_read on public.stock_replenishment_requests
for select to authenticated using (
  exists (select 1 from public.staff s where s.auth_user_id=(select auth.uid())
    and s.clinic_id=stock_replenishment_requests.clinic_id and s.is_active=true)
);

drop policy if exists medication_administration_corrections_clinic_read on public.medication_administration_corrections;
create policy medication_administration_corrections_clinic_read on public.medication_administration_corrections
for select to authenticated using (
  exists (select 1 from public.staff s where s.auth_user_id=(select auth.uid())
    and s.clinic_id=medication_administration_corrections.clinic_id and s.is_active=true)
);
