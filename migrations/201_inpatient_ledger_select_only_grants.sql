-- The ledgers are readable by clinic staff through RLS, but all writes are
-- reserved for validated SECURITY DEFINER admission, transfer, discharge,
-- and scheduler RPCs.
revoke all on table public.inpatient_daily_accruals from public,anon,authenticated;
revoke all on table public.inpatient_bed_occupancies from public,anon,authenticated;
grant select on table public.inpatient_daily_accruals to authenticated;
grant select on table public.inpatient_bed_occupancies to authenticated;
