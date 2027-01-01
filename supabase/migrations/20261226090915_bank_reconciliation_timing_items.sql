
create table public.bank_reconciliation_timing_items (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete restrict,
 financial_account_id uuid not null references public.financial_accounts(id) on delete restrict,
 originating_statement_id uuid not null references public.bank_statements(id) on delete restrict,
 journal_line_id uuid not null references public.journal_lines(id) on delete restrict,
 item_type text not null check (item_type in ('deposit_in_transit','outstanding_cheque')),
 amount_xaf numeric(14,2) not null check (amount_xaf > 0 and amount_xaf = trunc(amount_xaf)),
 expected_clear_date date,
 note text not null check (length(trim(note)) >= 5),
 status text not null default 'open' check (status in ('open','cleared')),
 cleared_statement_line_id uuid references public.bank_statement_lines(id) on delete restrict,
 created_by uuid not null references public.staff(id) on delete restrict,
 created_at timestamptz not null default now(),
 cleared_at timestamptz,
 constraint bank_recon_timing_clear_consistency check (
  (status='open' and cleared_statement_line_id is null and cleared_at is null)
  or (status='cleared' and cleared_statement_line_id is not null and cleared_at is not null)
 ),
 constraint bank_recon_timing_journal_line_unique unique (journal_line_id)
);
create index bank_recon_timing_open_account_idx
 on public.bank_reconciliation_timing_items(clinic_id,financial_account_id,status,expected_clear_date);
alter table public.bank_reconciliation_timing_items enable row level security;
create policy bank_reconciliation_timing_items_finance_read
 on public.bank_reconciliation_timing_items for select to authenticated
 using (exists(select 1 from public.staff s where s.auth_user_id=auth.uid()
  and s.clinic_id=bank_reconciliation_timing_items.clinic_id and s.is_active
  and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk','auditor')));
grant select on public.bank_reconciliation_timing_items to authenticated;
revoke insert,update,delete,truncate,references,trigger on public.bank_reconciliation_timing_items from anon,authenticated;

create or replace function public.register_bank_reconciliation_timing_item(
 p_statement_id uuid,p_journal_line_id uuid,p_item_type text,p_expected_clear_date date,p_note text
) returns uuid language plpgsql security definer
set search_path to 'pg_catalog','public','auth','pg_temp' as $$
declare v_actor uuid; v_clinic uuid; v_role text; v_statement record; v_journal record; v_id uuid; v_signed numeric(14,2);
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text into v_actor,v_clinic,v_role
 from public.staff s join public.clinics c on c.id=s.clinic_id
 where s.auth_user_id=auth.uid() and s.is_active and c.is_active order by s.id limit 1 for share of s,c;
 if v_actor is null or v_role not in ('admin','billing_clerk') then
  raise exception 'Not authorized to register reconciliation timing items' using errcode='42501';
 end if;
 if p_item_type not in ('deposit_in_transit','outstanding_cheque') or length(trim(coalesce(p_note,'')))<5 then
  raise exception 'Choose a timing item type and provide an explanatory note of at least 5 characters';
 end if;
 select bs.*,fa.ledger_account_id into v_statement
 from public.bank_statements bs join public.financial_accounts fa
  on fa.id=bs.financial_account_id and fa.clinic_id=bs.clinic_id
 where bs.id=p_statement_id and bs.clinic_id=v_clinic for update of bs;
 if v_statement.id is null or v_statement.status<>'review' then
  raise exception 'Timing items can only be registered against a statement under review';
 end if;
 select jl.*,je.entry_date,je.status as journal_status into v_journal
 from public.journal_lines jl join public.journal_entries je
  on je.id=jl.journal_entry_id and je.clinic_id=jl.clinic_id
 where jl.id=p_journal_line_id and jl.clinic_id=v_clinic
  and jl.financial_account_id=v_statement.financial_account_id
 for update of jl;
 if v_journal.id is null or v_journal.journal_status<>'posted' or v_journal.entry_date>v_statement.period_end then
  raise exception 'Select a posted ledger transaction for this bank account dated on or before the statement end';
 end if;
 v_signed:=round(v_journal.debit_xaf-v_journal.credit_xaf,2);
 if (p_item_type='deposit_in_transit' and v_signed<=0)
  or (p_item_type='outstanding_cheque' and v_signed>=0) then
  raise exception 'The selected ledger transaction direction does not match the timing item type';
 end if;
 if exists(select 1 from public.bank_statement_lines where matched_journal_line_id=p_journal_line_id)
  or exists(select 1 from public.bank_reconciliation_timing_items where journal_line_id=p_journal_line_id) then
  raise exception 'This ledger transaction has already been reconciled or recorded as a timing item';
 end if;
 if p_expected_clear_date is not null and p_expected_clear_date<v_statement.period_end then
  raise exception 'Expected clear date cannot be before the statement end date';
 end if;
 insert into public.bank_reconciliation_timing_items(
  clinic_id,financial_account_id,originating_statement_id,journal_line_id,item_type,
  amount_xaf,expected_clear_date,note,created_by
 ) values(v_clinic,v_statement.financial_account_id,p_statement_id,p_journal_line_id,p_item_type,
  abs(v_signed),p_expected_clear_date,trim(p_note),v_actor) returning id into v_id;
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(v_clinic,v_actor,'finance.bank_reconciliation_timing_item_registered',
  'bank_reconciliation_timing_item',v_id,jsonb_build_object(
   'statement_id',p_statement_id,'journal_line_id',p_journal_line_id,'item_type',p_item_type,
   'amount_xaf',abs(v_signed),'expected_clear_date',p_expected_clear_date,'note',p_note));
 return v_id;
exception when unique_violation then
 raise exception 'This ledger transaction already has a reconciliation or timing-item record';
end $$;
revoke all on function public.register_bank_reconciliation_timing_item(uuid,uuid,text,date,text) from public,anon;
grant execute on function public.register_bank_reconciliation_timing_item(uuid,uuid,text,date,text) to authenticated;

create or replace function public.match_bank_statement_line(p_statement_line_id uuid,p_journal_line_id uuid,p_note text default null)
returns void language plpgsql security definer set search_path to 'pg_catalog','public','auth','pg_temp' as $$
declare v_actor uuid; v_clinic uuid; v_role text; v_line record; v_journal record; v_timing_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text into v_actor,v_clinic,v_role
 from public.staff s join public.clinics c on c.id=s.clinic_id where s.auth_user_id=auth.uid() and s.is_active and c.is_active order by s.id limit 1 for share of s,c;
 if v_actor is null or v_role not in ('admin','billing_clerk') then raise exception 'Not authorized' using errcode='42501'; end if;
 select l.*,s.financial_account_id,s.status as statement_status into v_line from public.bank_statement_lines l join public.bank_statements s on s.id=l.statement_id
 where l.id=p_statement_line_id and l.clinic_id=v_clinic for update of l,s;
 if v_line.id is null or v_line.status<>'unmatched' or v_line.statement_status<>'review' then raise exception 'Statement line is not available'; end if;
 select jl.*,je.entry_date,je.status as journal_status into v_journal from public.journal_lines jl join public.journal_entries je on je.id=jl.journal_entry_id
 where jl.id=p_journal_line_id and jl.clinic_id=v_clinic and jl.financial_account_id=v_line.financial_account_id;
 if v_journal.id is null or v_journal.journal_status<>'posted' or round(v_journal.debit_xaf-v_journal.credit_xaf,2)<>v_line.amount_xaf
  or abs(v_journal.entry_date-v_line.transaction_date)>7 then raise exception 'Selected ledger item does not match this bank account, amount and date'; end if;
 if exists(select 1 from public.bank_statement_lines where matched_journal_line_id=p_journal_line_id) then raise exception 'Ledger item already reconciled'; end if;
 update public.bank_statement_lines set status='matched',matched_journal_line_id=p_journal_line_id,match_method='manual',match_note=nullif(trim(p_note),'') where id=p_statement_line_id;
 update public.bank_reconciliation_timing_items set status='cleared',cleared_statement_line_id=p_statement_line_id,cleared_at=now()
 where journal_line_id=p_journal_line_id and status='open' returning id into v_timing_id;
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(v_clinic,v_actor,'finance.bank_statement_line_matched','bank_statement_line',p_statement_line_id,
  jsonb_build_object('journal_line_id',p_journal_line_id,'timing_item_cleared_id',v_timing_id,'note',p_note));
end $$;
revoke all on function public.match_bank_statement_line(uuid,uuid,text) from public,anon;
grant execute on function public.match_bank_statement_line(uuid,uuid,text) to authenticated;

create or replace function public.import_bank_statement(
 p_financial_account_id uuid,p_statement_number text,p_period_start date,p_period_end date,
 p_opening_balance_xaf numeric,p_closing_balance_xaf numeric,p_source_file_name text,p_source_hash text,p_lines jsonb
) returns uuid language plpgsql security definer set search_path to 'pg_catalog','public','auth','pg_temp' as $$
declare v_actor uuid; v_clinic uuid; v_role text; v_id uuid; v_count int; v_sum numeric;
 v_line jsonb; v_no int:=0; v_amount numeric; v_hash text; v_matches int; v_match uuid; v_kind text; v_statement_line_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text into v_actor,v_clinic,v_role
 from public.staff s join public.clinics c on c.id=s.clinic_id where s.auth_user_id=auth.uid() and s.is_active and c.is_active order by s.id limit 1 for share of s,c;
 if v_actor is null or v_role not in ('admin','billing_clerk') then raise exception 'Not authorized to import statements' using errcode='42501'; end if;
 if p_financial_account_id is null or length(trim(coalesce(p_statement_number,''))) not between 2 and 100
  or p_period_start is null or p_period_end<p_period_start or p_opening_balance_xaf<0 or p_closing_balance_xaf<0
  or length(coalesce(p_source_hash,'')) not between 16 and 128 or jsonb_typeof(p_lines)<>'array'
  or jsonb_array_length(p_lines) not between 1 and 10000 then raise exception 'Invalid statement metadata or transaction rows'; end if;
 select account_kind into v_kind from public.financial_accounts where id=p_financial_account_id and clinic_id=v_clinic and is_active for update;
 if v_kind is distinct from 'bank' then raise exception 'Choose an active bank account belonging to this clinic'; end if;
 select count(*),coalesce(sum((x->>'amount_xaf')::numeric),0) into v_count,v_sum from jsonb_array_elements(p_lines) x;
 if round(p_opening_balance_xaf+v_sum,2)<>round(p_closing_balance_xaf,2) then raise exception 'Opening balance plus transactions does not equal the closing balance'; end if;
 insert into public.bank_statements(clinic_id,financial_account_id,statement_number,period_start,period_end,opening_balance_xaf,closing_balance_xaf,source_file_name,source_hash,line_count,imported_by)
 values(v_clinic,p_financial_account_id,trim(p_statement_number),p_period_start,p_period_end,p_opening_balance_xaf,p_closing_balance_xaf,nullif(trim(p_source_file_name),''),p_source_hash,v_count,v_actor) returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_no:=v_no+1; v_amount:=(v_line->>'amount_xaf')::numeric;
  if v_amount=0 or v_amount<>trunc(v_amount) or (v_line->>'transaction_date')::date not between p_period_start and p_period_end or length(trim(coalesce(v_line->>'description','')))<2 then raise exception 'Invalid transaction at imported row %',v_no; end if;
  v_hash:=md5(jsonb_build_object('date',(v_line->>'transaction_date')::date,'description',trim(v_line->>'description'),'reference',nullif(trim(v_line->>'bank_reference'),''),'amount',v_amount)::text);
  insert into public.bank_statement_lines(clinic_id,statement_id,line_number,transaction_date,description,bank_reference,amount_xaf,line_hash)
  values(v_clinic,v_id,v_no,(v_line->>'transaction_date')::date,trim(v_line->>'description'),nullif(trim(v_line->>'bank_reference'),''),v_amount,v_hash) returning id into v_statement_line_id;
  select count(*),(array_agg(jl.id order by je.entry_date desc))[1] into v_matches,v_match
  from public.journal_lines jl join public.journal_entries je on je.id=jl.journal_entry_id and je.clinic_id=jl.clinic_id
  where jl.clinic_id=v_clinic and jl.financial_account_id=p_financial_account_id and round(jl.debit_xaf-jl.credit_xaf,2)=v_amount
   and abs(je.entry_date-(v_line->>'transaction_date')::date)<=3 and je.status='posted'
   and not exists(select 1 from public.bank_statement_lines prior where prior.matched_journal_line_id=jl.id);
  if v_matches=1 then
   update public.bank_statement_lines set status='matched',matched_journal_line_id=v_match,match_method='automatic',match_note='Exact amount; date within 3 days' where id=v_statement_line_id;
   update public.bank_reconciliation_timing_items set status='cleared',cleared_statement_line_id=v_statement_line_id,cleared_at=now() where journal_line_id=v_match and status='open';
  end if;
 end loop;
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(v_clinic,v_actor,'finance.bank_statement_imported','bank_statement',v_id,jsonb_build_object('statement_number',p_statement_number,'line_count',v_count,'source_hash',p_source_hash));
 return v_id;
exception when unique_violation then raise exception 'This statement file or statement number has already been imported. Duplicate import prevented';
end $$;
revoke all on function public.import_bank_statement(uuid,text,date,date,numeric,numeric,text,text,jsonb) from public,anon;
grant execute on function public.import_bank_statement(uuid,text,date,date,numeric,numeric,text,text,jsonb) to authenticated;

create or replace function public.approve_bank_statement(p_statement_id uuid,p_approval_note text default null)
returns void language plpgsql security definer set search_path to 'pg_catalog','public','auth','pg_temp' as $$
declare v_actor uuid; v_clinic uuid; v_role text; v_statement record; v_line record; v_expense uuid; v_journal uuid;
 v_ledger_balance numeric(14,2); v_difference numeric(14,2); v_deposits numeric(14,2); v_cheques numeric(14,2); v_adjusted_bank_balance numeric(14,2);
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text into v_actor,v_clinic,v_role
 from public.staff s join public.clinics c on c.id=s.clinic_id where s.auth_user_id=auth.uid() and s.is_active and c.is_active order by s.id limit 1 for share of s,c;
 if v_actor is null or v_role<>'admin' then raise exception 'Only an administrator may approve bank reconciliation' using errcode='42501'; end if;
 select bs.*,fa.ledger_account_id into v_statement from public.bank_statements bs join public.financial_accounts fa on fa.id=bs.financial_account_id and fa.clinic_id=bs.clinic_id where bs.id=p_statement_id and bs.clinic_id=v_clinic for update of bs;
 if v_statement.id is null or v_statement.status<>'review' then raise exception 'Statement is not awaiting approval'; end if;
 if exists(select 1 from public.bank_statement_lines where statement_id=p_statement_id and status='unmatched') then raise exception 'All statement transactions must be matched or classified before approval'; end if;
 select id into v_expense from public.chart_of_accounts where clinic_id=v_clinic and system_key='bank_charges' and is_active and is_postable;
 if exists(select 1 from public.bank_statement_lines where statement_id=p_statement_id and status='bank_charge') and v_expense is null then raise exception 'Bank charges expense account is not configured'; end if;
 for v_line in select * from public.bank_statement_lines where statement_id=p_statement_id and status='bank_charge' order by line_number for update loop
  v_journal:=public.post_finance_journal_entry(v_line.transaction_date,'Bank charge — '||left(v_line.description,180),
   jsonb_build_array(jsonb_build_object('account_id',v_expense,'debit_xaf',abs(v_line.amount_xaf),'credit_xaf',0),
   jsonb_build_object('account_id',v_statement.ledger_account_id,'financial_account_id',v_statement.financial_account_id,'debit_xaf',0,'credit_xaf',abs(v_line.amount_xaf))),
   'bank-charge:'||v_line.id::text,'bank_charge',v_line.id);
  update public.bank_statement_lines set bank_charge_journal_entry_id=v_journal where id=v_line.id;
 end loop;
 select coalesce(sum(jl.debit_xaf-jl.credit_xaf),0) into v_ledger_balance from public.journal_lines jl
 join public.journal_entries je on je.id=jl.journal_entry_id and je.clinic_id=jl.clinic_id
 where jl.clinic_id=v_clinic and jl.financial_account_id=v_statement.financial_account_id and je.status='posted' and je.entry_date<=v_statement.period_end;
 select coalesce(sum(amount_xaf) filter(where item_type='deposit_in_transit' and status='open'),0),
  coalesce(sum(amount_xaf) filter(where item_type='outstanding_cheque' and status='open'),0)
 into v_deposits,v_cheques from public.bank_reconciliation_timing_items
 where clinic_id=v_clinic and financial_account_id=v_statement.financial_account_id and originating_statement_id=p_statement_id;
 v_adjusted_bank_balance:=round(v_statement.closing_balance_xaf+v_deposits-v_cheques,2);
 v_difference:=round(v_adjusted_bank_balance-v_ledger_balance,2);
 if v_difference<>0 and length(trim(coalesce(p_approval_note,'')))<10 then raise exception 'Adjusted statement balance differs from the book balance by % FCFA. Explain the remaining difference (at least 10 characters).',v_difference; end if;
 update public.bank_statements set status='approved',approved_by=v_actor,approved_at=now(),approval_note=nullif(trim(p_approval_note),''),ledger_closing_balance_xaf=v_ledger_balance,reconciliation_difference_xaf=v_difference where id=p_statement_id;
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(v_clinic,v_actor,'finance.bank_reconciliation_approved','bank_statement',p_statement_id,
  jsonb_build_object('statement_number',v_statement.statement_number,'line_count',v_statement.line_count,
   'statement_closing_balance_xaf',v_statement.closing_balance_xaf,'deposits_in_transit_xaf',v_deposits,
   'outstanding_cheques_xaf',v_cheques,'adjusted_statement_balance_xaf',v_adjusted_bank_balance,
   'ledger_closing_balance_xaf',v_ledger_balance,'reconciliation_difference_xaf',v_difference,'note',p_approval_note));
end $$;
revoke all on function public.approve_bank_statement(uuid,text) from public,anon;
grant execute on function public.approve_bank_statement(uuid,text) to authenticated;
