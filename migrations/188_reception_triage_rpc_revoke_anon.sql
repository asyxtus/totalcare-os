-- 188_reception_triage_rpc_revoke_anon.sql
-- The transition requires an authenticated staff identity. Explicitly revoke
-- anon access as well as PUBLIC access; retain execution for authenticated.
revoke execute on function public.advance_registered_visit_to_triage(uuid, uuid) from anon;
revoke execute on function public.advance_registered_visit_to_triage(uuid, uuid) from public;
grant execute on function public.advance_registered_visit_to_triage(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
