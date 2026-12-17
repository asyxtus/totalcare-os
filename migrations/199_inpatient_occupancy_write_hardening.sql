-- Keep occupancy/accrual ledgers writable only through validated RPCs.
-- The RPCs use SECURITY DEFINER but bind every operation to the authenticated
-- staff member's clinic and permitted role before writing.
alter function public.assign_bed(uuid,uuid,uuid,uuid,uuid) security definer;
alter function public.transfer_patient(uuid,uuid,uuid,uuid,uuid,text) security definer;
alter function public.discharge_patient(uuid,uuid,uuid,text,text,text) security definer;

drop policy if exists inpatient_daily_accruals_insert on public.inpatient_daily_accruals;
drop policy if exists inpatient_daily_accruals_update on public.inpatient_daily_accruals;
drop policy if exists inpatient_occupancies_insert on public.inpatient_bed_occupancies;
drop policy if exists inpatient_occupancies_update on public.inpatient_bed_occupancies;

revoke all on function public.assign_bed(uuid,uuid,uuid,uuid,uuid) from public,anon;
revoke all on function public.transfer_patient(uuid,uuid,uuid,uuid,uuid,text) from public,anon;
revoke all on function public.discharge_patient(uuid,uuid,uuid,text,text,text) from public,anon;
grant execute on function public.assign_bed(uuid,uuid,uuid,uuid,uuid) to authenticated;
grant execute on function public.transfer_patient(uuid,uuid,uuid,uuid,uuid,text) to authenticated;
grant execute on function public.discharge_patient(uuid,uuid,uuid,text,text,text) to authenticated;
revoke all on function public.prevent_inpatient_occupancy_tariff_rewrite() from public,anon,authenticated;
