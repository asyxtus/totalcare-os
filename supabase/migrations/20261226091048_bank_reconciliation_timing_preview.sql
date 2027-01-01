
create or replace function public.get_bank_reconciliation_preview(p_statement_id uuid)
returns table(statement_id uuid,ledger_closing_balance_xaf numeric,deposits_in_transit_xaf numeric,
 outstanding_cheques_xaf numeric,adjusted_statement_balance_xaf numeric,reconciliation_difference_xaf numeric)
language plpgsql security definer set search_path to 'pg_catalog','public','auth','pg_temp' as $$
declare v_clinic uuid; v_role text; v_statement record;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select s.clinic_id,coalesce(s.active_role,s.role)::text into v_clinic,v_role
 from public.staff s join public.clinics c on c.id=s.clinic_id
 where s.auth_user_id=auth.uid() and s.is_active and c.is_active order by s.id limit 1;
 if v_clinic is null or v_role not in ('admin','billing_clerk','auditor') then
  raise exception 'Not authorized to view bank reconciliation details' using errcode='42501';
 end if;
 select bs.* into v_statement from public.bank_statements bs where bs.id=p_statement_id and bs.clinic_id=v_clinic;
 if v_statement.id is null then raise exception 'Statement not found'; end if;
 return query
 with ledger as (
  select coalesce(sum(jl.debit_xaf-jl.credit_xaf),0)::numeric(14,2) as balance
  from public.journal_lines jl join public.journal_entries je on je.id=jl.journal_entry_id and je.clinic_id=jl.clinic_id
  where jl.clinic_id=v_clinic and jl.financial_account_id=v_statement.financial_account_id
   and je.status='posted' and je.entry_date<=v_statement.period_end
 ), timing as (
  select coalesce(sum(amount_xaf) filter(where item_type='deposit_in_transit' and status='open'),0)::numeric(14,2) as deposits,
   coalesce(sum(amount_xaf) filter(where item_type='outstanding_cheque' and status='open'),0)::numeric(14,2) as cheques
  from public.bank_reconciliation_timing_items where clinic_id=v_clinic
   and financial_account_id=v_statement.financial_account_id and originating_statement_id=p_statement_id
 )
 select p_statement_id,ledger.balance,timing.deposits,timing.cheques,
  (v_statement.closing_balance_xaf+timing.deposits-timing.cheques)::numeric(14,2),
  ((v_statement.closing_balance_xaf+timing.deposits-timing.cheques)-ledger.balance)::numeric(14,2)
 from ledger cross join timing;
end $$;
revoke all on function public.get_bank_reconciliation_preview(uuid) from public,anon;
grant execute on function public.get_bank_reconciliation_preview(uuid) to authenticated;
