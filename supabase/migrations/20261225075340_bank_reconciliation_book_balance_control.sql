alter table public.bank_statements
 add column if not exists ledger_closing_balance_xaf numeric(14,2),
 add column if not exists reconciliation_difference_xaf numeric(14,2);
-- Reconciliation approval posts bank charges, then snapshots the statement-period book balance.
-- Non-zero differences are retained and require an administrator's written explanation.
create or replace function public.approve_bank_statement(p_statement_id uuid,p_approval_note text default null)
returns void language plpgsql security definer set search_path to 'pg_catalog','public','auth','pg_temp' as $$
declare v_actor uuid; v_clinic uuid; v_role text; v_statement record; v_line record; v_expense uuid; v_journal uuid; v_ledger_balance numeric(14,2); v_difference numeric(14,2);
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text into v_actor,v_clinic,v_role from public.staff s join public.clinics c on c.id=s.clinic_id where s.auth_user_id=auth.uid() and s.is_active and c.is_active order by s.id limit 1 for share of s,c;
 if v_actor is null or v_role<>'admin' then raise exception 'Only an administrator may approve bank reconciliation' using errcode='42501'; end if;
 select bs.*,fa.ledger_account_id into v_statement from public.bank_statements bs join public.financial_accounts fa on fa.id=bs.financial_account_id and fa.clinic_id=bs.clinic_id where bs.id=p_statement_id and bs.clinic_id=v_clinic for update of bs;
 if v_statement.id is null or v_statement.status<>'review' then raise exception 'Statement is not awaiting approval'; end if;
 if exists(select 1 from public.bank_statement_lines where statement_id=p_statement_id and status='unmatched') then raise exception 'All statement transactions must be matched or classified before approval'; end if;
 select id into v_expense from public.chart_of_accounts where clinic_id=v_clinic and system_key='bank_charges' and is_active and is_postable;
 if exists(select 1 from public.bank_statement_lines where statement_id=p_statement_id and status='bank_charge') and v_expense is null then raise exception 'Bank charges expense account is not configured'; end if;
 for v_line in select * from public.bank_statement_lines where statement_id=p_statement_id and status='bank_charge' order by line_number for update loop
  v_journal:=public.post_finance_journal_entry(v_line.transaction_date,'Bank charge — '||left(v_line.description,180),jsonb_build_array(jsonb_build_object('account_id',v_expense,'debit_xaf',abs(v_line.amount_xaf),'credit_xaf',0),jsonb_build_object('account_id',v_statement.ledger_account_id,'financial_account_id',v_statement.financial_account_id,'debit_xaf',0,'credit_xaf',abs(v_line.amount_xaf))),'bank-charge:'||v_line.id::text,'bank_charge',v_line.id);
  update public.bank_statement_lines set bank_charge_journal_entry_id=v_journal where id=v_line.id;
 end loop;
 select coalesce(sum(jl.debit_xaf-jl.credit_xaf),0) into v_ledger_balance from public.journal_lines jl join public.journal_entries je on je.id=jl.journal_entry_id and je.clinic_id=jl.clinic_id where jl.clinic_id=v_clinic and jl.financial_account_id=v_statement.financial_account_id and je.status='posted' and je.entry_date<=v_statement.period_end;
 v_difference:=round(v_statement.closing_balance_xaf-v_ledger_balance,2);
 if v_difference<>0 and length(trim(coalesce(p_approval_note,'')))<10 then raise exception 'Statement closing balance differs from the book balance by % FCFA. Document outstanding deposits, cheques or other timing differences in an approval note (at least 10 characters).',v_difference; end if;
 update public.bank_statements set status='approved',approved_by=v_actor,approved_at=now(),approval_note=nullif(trim(p_approval_note),''),ledger_closing_balance_xaf=v_ledger_balance,reconciliation_difference_xaf=v_difference where id=p_statement_id;
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details) values(v_clinic,v_actor,'finance.bank_reconciliation_approved','bank_statement',p_statement_id,jsonb_build_object('statement_number',v_statement.statement_number,'line_count',v_statement.line_count,'ledger_closing_balance_xaf',v_ledger_balance,'reconciliation_difference_xaf',v_difference,'note',p_approval_note));
end $$;
