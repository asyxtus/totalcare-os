alter table public.bank_statement_lines drop constraint if exists bank_statement_lines_statement_id_line_hash_key;
-- Identical transaction lines can legitimately occur in one statement; file-level source_hash prevents duplicate imports.
-- Automatic matching is conservative: one exact amount/account candidate within three days, otherwise left unmatched.
