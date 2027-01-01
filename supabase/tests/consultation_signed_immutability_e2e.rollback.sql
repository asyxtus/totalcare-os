-- Rollback-only synthetic end-to-end regression for signed consultation immutability.
-- Run with: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/consultation_signed_immutability_e2e.rollback.sql
-- Uses an existing active doctor identity only for auth binding; the patient, visit and
-- consultation rows are synthetic and all writes are rolled back at the end.

begin;

do $test$
declare
  v_clinic uuid;
  v_staff uuid;
  v_auth uuid;
  v_patient uuid := gen_random_uuid();
  v_visit uuid := gen_random_uuid();
  v_consultation uuid := gen_random_uuid();
  v_unsigned_consultation uuid := gen_random_uuid();
  v_addendum uuid;
  v_signed timestamptz;
  v_count integer;
begin
  select s.clinic_id, s.id, s.auth_user_id
    into v_clinic, v_staff, v_auth
  from public.staff s
  where s.is_active = true
    and coalesce(s.active_role, s.role)::text = 'doctor'
    and s.auth_user_id is not null
  order by s.id
  limit 1;

  if v_staff is null then
    raise exception 'Test prerequisite missing: an active doctor with an auth user is required';
  end if;

  insert into public.patients(id, clinic_id, patient_code, full_name)
  values(v_patient, v_clinic, 'SYN-IMM-' || left(v_patient::text, 8), 'SYNTHETIC - SIGNED NOTE TEST');

  insert into public.visits(id, clinic_id, patient_id, status, assigned_doctor_id, registered_by)
  values(v_visit, v_clinic, v_patient, 'in_consultation', v_staff, v_staff);

  insert into public.consultations(id, clinic_id, visit_id, doctor_id, chief_complaint)
  values(v_consultation, v_clinic, v_visit, v_staff, 'Synthetic note immutability test');

  insert into public.consultations(id, clinic_id, visit_id, doctor_id, chief_complaint)
  values(v_unsigned_consultation, v_clinic, v_visit, v_staff, 'Synthetic direct-sign bypass test');

  perform set_config('request.jwt.claim.sub', v_auth::text, true);

  -- Autosave followed by a fresh database read simulates refresh and draft recovery.
  perform public.save_consultation_diagnoses(
    v_clinic, v_consultation, v_staff,
    'Synthetic HPI autosaved before refresh',
    'Synthetic examination autosaved',
    'Synthetic plan autosaved',
    '[{"diagnosis":"Synthetic test diagnosis","icd10Code":"Z00.0","isPrimary":true,"sequence":1}]'::jsonb
  );

  select count(*) into v_count
  from public.consultation_diagnoses
  where consultation_id = v_consultation
    and diagnosis = 'Synthetic test diagnosis';
  if v_count <> 1 then
    raise exception 'FAIL: structured diagnosis was not recoverable after re-read';
  end if;

  if (select subjective_notes from public.consultations where id = v_consultation)
       <> 'Synthetic HPI autosaved before refresh'
     or (select treatment_plan from public.consultations where id = v_consultation)
       <> 'Synthetic plan autosaved' then
    raise exception 'FAIL: SOAP draft was not recoverable after re-read';
  end if;

  -- Completion then signing through the authenticated RPC.
  update public.consultations
  set completed_at = now()
  where id = v_consultation;

  perform public.sign_consultation(v_consultation, v_staff);

  select signed_at into v_signed
  from public.consultations
  where id = v_consultation;
  if v_signed is null then
    raise exception 'FAIL: completed consultation did not sign';
  end if;

  select count(*) into v_count
  from public.audit_log
  where entity_id = v_consultation
    and action = 'consultation.note_signed'
    and staff_id = v_staff;
  if v_count <> 1 then
    raise exception 'FAIL: signing audit event missing';
  end if;

  -- Duplicate signing must be rejected.
  begin
    perform public.sign_consultation(v_consultation, v_staff);
    raise exception 'FAIL: duplicate signing was accepted';
  exception when others then
    if sqlerrm = 'FAIL: duplicate signing was accepted' then raise; end if;
  end;

  -- The parent note must reject direct updates and deletion.
  begin
    update public.consultations
    set subjective_notes = 'Synthetic tampering attempt'
    where id = v_consultation;
    raise exception 'FAIL: signed consultation update was accepted';
  exception when sqlstate '55000' then null; end;

  begin
    delete from public.consultations where id = v_consultation;
    raise exception 'FAIL: signed consultation deletion was accepted';
  exception when sqlstate '55000' then null; end;

  -- Child diagnoses must reject insert, update and delete after signing.
  begin
    update public.consultation_diagnoses
    set diagnosis = 'Synthetic tampering attempt'
    where consultation_id = v_consultation;
    raise exception 'FAIL: signed diagnosis update was accepted';
  exception when sqlstate '55000' then null; end;

  begin
    delete from public.consultation_diagnoses
    where consultation_id = v_consultation;
    raise exception 'FAIL: signed diagnosis deletion was accepted';
  exception when sqlstate '55000' then null; end;

  begin
    insert into public.consultation_diagnoses(
      clinic_id, consultation_id, diagnosis, is_primary, sequence, created_by
    ) values(v_clinic, v_consultation, 'Synthetic late diagnosis', false, 2, v_staff);
    raise exception 'FAIL: diagnosis insertion on signed note was accepted';
  exception when sqlstate '55000' then null; end;

  -- Direct signature-field writes on an unsigned note must not bypass the signing RPC.
  begin
    update public.consultations
    set signed_at = now(), signed_by = v_staff
    where id = v_unsigned_consultation;
    raise exception 'FAIL: direct signature write was accepted';
  exception when sqlstate '42501' then null; end;

  -- Addenda are the only post-sign correction route and are append-only.
  insert into public.consultation_addenda(
    clinic_id, visit_id, consultation_id, author_id, section, reason, content
  ) values(
    v_clinic, v_visit, v_consultation, v_staff,
    'plan', 'Synthetic correction test', 'Clarifying addendum'
  ) returning id into v_addendum;

  begin
    update public.consultation_addenda
    set content = 'Synthetic overwritten addendum'
    where id = v_addendum;
    raise exception 'FAIL: addendum update was accepted';
  exception when sqlstate '55000' then null; end;

  begin
    delete from public.consultation_addenda where id = v_addendum;
    raise exception 'FAIL: addendum deletion was accepted';
  exception when sqlstate '55000' then null; end;

  raise notice 'PASS: autosave/recovery -> completion -> signing -> signed-note lock; diagnosis lock; audit; append-only addenda';
end
$test$;

rollback;
