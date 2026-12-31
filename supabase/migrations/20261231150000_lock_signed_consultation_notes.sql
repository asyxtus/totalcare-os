-- Lock signed clinical notes at the database boundary.
-- The only permitted transition into signed state is the authenticated sign_consultation RPC.
-- Signed consultations and their structured diagnoses cannot be updated or deleted.
-- Addenda remain append-only so corrections never overwrite the signed record.

create or replace function public.guard_consultation_signed_immutability()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_table_owner text;
  v_signing_id text;
begin
  if tg_op = 'INSERT' then
    if new.signed_at is not null or new.signed_by is not null then
      raise exception 'A consultation cannot be inserted as already signed; use sign_consultation'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.signed_at is not null then
      raise exception 'A signed clinical note is immutable and cannot be deleted'
        using errcode = '55000';
    end if;
    return old;
  end if;

  if old.signed_at is not null then
    raise exception 'This clinical note is signed and locked; create an addendum instead'
      using errcode = '55000';
  end if;

  -- signed_by is a signature field too: it cannot be populated independently.
  if new.signed_at is not null or new.signed_by is not null then
    select pg_catalog.pg_get_userbyid(c.relowner)
      into v_table_owner
    from pg_catalog.pg_class c
    where c.oid = 'public.consultations'::pg_catalog.regclass;

    v_signing_id := pg_catalog.current_setting('app.consultation_signing_id', true);

    if new.signed_at is null
       or new.signed_by is distinct from old.doctor_id
       or new.completed_at is null
       or current_user <> v_table_owner
       or v_signing_id is distinct from old.id::text then
      raise exception 'Only sign_consultation may apply a valid doctor signature'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_consultation_signed_immutability on public.consultations;
create trigger trg_consultation_signed_immutability
before insert or update or delete on public.consultations
for each row execute function public.guard_consultation_signed_immutability();

create or replace function public.guard_signed_consultation_diagnoses()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_consultation_id uuid;
  v_signed_at timestamptz;
begin
  if tg_op = 'UPDATE' and new.consultation_id is distinct from old.consultation_id then
    raise exception 'A diagnosis cannot be reassigned to another consultation'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    v_consultation_id := old.consultation_id;
  else
    v_consultation_id := new.consultation_id;
  end if;

  -- Serialize diagnosis edits with the sign RPC, which locks the same consultation row.
  select c.signed_at
    into v_signed_at
  from public.consultations c
  where c.id = v_consultation_id
  for update;

  if v_signed_at is not null then
    raise exception 'Diagnoses on a signed clinical note are immutable'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_signed_consultation_diagnoses on public.consultation_diagnoses;
create trigger trg_signed_consultation_diagnoses
before insert or update or delete on public.consultation_diagnoses
for each row execute function public.guard_signed_consultation_diagnoses();

-- Addenda are the permitted post-signing correction mechanism. They must never be rewritten.
create or replace function public.prevent_consultation_addendum_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Consultation addenda are append-only; create a new addendum instead'
    using errcode = '55000';
end;
$function$;

drop trigger if exists trg_consultation_addenda_append_only on public.consultation_addenda;
create trigger trg_consultation_addenda_append_only
before update or delete on public.consultation_addenda
for each row execute function public.prevent_consultation_addendum_mutation();

-- Replace signing RPC with a transaction-scoped signing capability and immutable audit event.
create or replace function public.sign_consultation(
  p_consultation_id uuid,
  p_staff_id uuid
) returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth', 'pg_temp'
as $function$
declare
  v_consultation record;
  v_signed_at timestamptz := pg_catalog.clock_timestamp();
begin
  if auth.uid() is null or not exists (
    select 1
    from public.staff s
    where s.id = p_staff_id
      and s.auth_user_id = auth.uid()
      and s.is_active = true
  ) then
    raise exception 'Authenticated staff identity does not match the supplied staff record'
      using errcode = '42501';
  end if;

  select c.id, c.clinic_id, c.doctor_id, c.completed_at, c.signed_at
    into v_consultation
  from public.consultations c
  where c.id = p_consultation_id
  for update;

  if not found then
    raise exception 'Consultation not found';
  end if;
  if v_consultation.doctor_id is distinct from p_staff_id then
    raise exception 'Only the consulting doctor can sign this clinical note'
      using errcode = '42501';
  end if;
  if v_consultation.completed_at is null then
    raise exception 'Complete the consultation before signing the clinical note';
  end if;
  if v_consultation.signed_at is not null then
    raise exception 'This clinical note is already signed';
  end if;

  -- This transaction-local marker is checked by the BEFORE UPDATE trigger.
  perform pg_catalog.set_config('app.consultation_signing_id', p_consultation_id::text, true);

  update public.consultations
  set signed_at = v_signed_at,
      signed_by = p_staff_id
  where id = p_consultation_id;

  insert into public.audit_log (
    clinic_id, staff_id, action, entity_type, entity_id, details
  ) values (
    v_consultation.clinic_id,
    p_staff_id,
    'consultation.note_signed',
    'consultation',
    p_consultation_id,
    pg_catalog.jsonb_build_object(
      'signed_at', v_signed_at,
      'signed_by', p_staff_id,
      'immutability', 'database_enforced'
    )
  );
end;
$function$;

comment on function public.guard_consultation_signed_immutability() is
  'Blocks all writes and deletes after signing; only the authenticated sign_consultation RPC can apply the signature.';
comment on function public.guard_signed_consultation_diagnoses() is
  'Serializes diagnosis writes against signing and blocks diagnosis changes after the parent consultation is signed.';
comment on function public.prevent_consultation_addendum_mutation() is
  'Makes consultation addenda append-only; corrections require a new addendum.';
