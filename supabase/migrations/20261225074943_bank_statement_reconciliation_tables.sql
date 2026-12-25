create table if not exists public.bank_statements (
 id uuid primary key default gen_random_uuid(), clinic_id uuid not null references public.clinics(id),
 financial_account_id uuid not null, statement_number text not null, period_start date not null, period_end date not null,
 opening_balance_xaf numeric(14,2) not null check(opening_balance_xaf>=0), closing_balance_xaf numeric(14,2) not null check(closing_balance_xaf>=0),
 currency_code text not null default 'XAF' check(currency_code='XAF'), source_file_name text, source_hash text not null,
 line_count integer not null default 0 check(line_count>=0), status text not null default 'review' check(status in ('review','approved')),
 imported_by uuid not null references public.staff(id), imported_at timestamptz not null default now(),
 approved_by uuid references public.staff(id), approved_at timestamptz, approval_note text, created_at timestamptz not null default now(),
 unique(clinic_id,financial_account_id,source_hash), unique(id,clinic_id),
 foreign key(financial_account_id,clinic_id) references public.financial_accounts(id,clinic_id),
 check(period_end>=period_start), check(length(trim(statement_number)) between 2 and 100)
);
create table if not exists public.bank_statement_lines (
 id uuid primary key default gen_random_uuid(), clinic_id uuid not null references public.clinics(id), statement_id uuid not null,
 line_number integer not null check(line_number>0), transaction_date date not null, description text not null, bank_reference text,
 amount_xaf numeric(14,2) not null check(amount_xaf<>0 and amount_xaf=trunc(amount_xaf)), line_hash text not null,
 status text not null default 'unmatched' check(status in ('unmatched','matched','bank_charge')),
 matched_journal_line_id uuid references public.journal_lines(id), match_method text check(match_method in ('automatic','manual')),
 match_note text, bank_charge_journal_entry_id uuid, classified_by uuid references public.staff(id), classified_at timestamptz,
 created_at timestamptz not null default now(), unique(statement_id,line_number), unique(matched_journal_line_id),
 foreign key(statement_id,clinic_id) references public.bank_statements(id,clinic_id),
 foreign key(bank_charge_journal_entry_id,clinic_id) references public.journal_entries(id,clinic_id)
);
create index if not exists bank_statements_clinic_account_period_idx on public.bank_statements(clinic_id,financial_account_id,period_start desc);
create index if not exists bank_statement_lines_statement_status_idx on public.bank_statement_lines(clinic_id,statement_id,status,transaction_date);
alter table public.bank_statements enable row level security;
alter table public.bank_statement_lines enable row level security;
create policy bank_statements_finance_read on public.bank_statements for select to authenticated using(
 exists(select 1 from public.staff s where s.auth_user_id=auth.uid() and s.clinic_id=bank_statements.clinic_id and s.is_active and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk','auditor')));
create policy bank_statement_lines_finance_read on public.bank_statement_lines for select to authenticated using(
 exists(select 1 from public.staff s where s.auth_user_id=auth.uid() and s.clinic_id=bank_statement_lines.clinic_id and s.is_active and coalesce(s.active_role,s.role)::text in ('admin','billing_clerk','auditor')));
revoke all on public.bank_statements,public.bank_statement_lines from anon,authenticated;
grant select on public.bank_statements,public.bank_statement_lines to authenticated;
