-- Trigger helpers are internal implementation details. Existing triggers continue
-- to execute them, but application roles must not call them as RPC functions.
revoke all on function public.guard_consultation_signed_immutability() from public, anon, authenticated, service_role;
revoke all on function public.guard_signed_consultation_diagnoses() from public, anon, authenticated, service_role;
revoke all on function public.prevent_consultation_addendum_mutation() from public, anon, authenticated, service_role;
