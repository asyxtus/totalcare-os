-- TotalCare OS: anthropometry fields, offline triage v2, and timeline calculations.
-- Forward-only migration source for the Test Clinic staging change.

alter table public.vitals
  add column if not exists waist_cm numeric,
  add column if not exists hip_cm numeric;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'vitals_waist_cm_range') then
    alter table public.vitals add constraint vitals_waist_cm_range
      check (waist_cm is null or (waist_cm > 0 and waist_cm <= 300));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'vitals_hip_cm_range') then
    alter table public.vitals add constraint vitals_hip_cm_range
      check (hip_cm is null or (hip_cm > 0 and hip_cm <= 300));
  end if;
end $$;

-- Preserve the existing hardened/idempotent triage logic and derive a new
-- overload that includes waist/hip in validation and the idempotency hash.
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(
    'public.save_triage_idempotent(uuid,uuid,uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text)'::regprocedure
  ) into v_def;

  v_def := replace(v_def,
    'FUNCTION public.save_triage_idempotent(',
    'FUNCTION public.save_triage_idempotent_v2(');
  v_def := replace(v_def,
    'p_height_cm numeric DEFAULT NULL::numeric,',
    'p_height_cm numeric DEFAULT NULL::numeric, p_waist_cm numeric DEFAULT NULL::numeric, p_hip_cm numeric DEFAULT NULL::numeric,');
  v_def := replace(v_def,
    $old$IF p_height_cm IS NOT NULL AND (p_height_cm <= 0 OR p_height_cm > 300) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid height'; END IF;$old$,
    $new$IF p_height_cm IS NOT NULL AND (p_height_cm <= 0 OR p_height_cm > 300) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid height'; END IF;
  IF p_waist_cm IS NOT NULL AND (p_waist_cm <= 0 OR p_waist_cm > 300) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid waist circumference'; END IF;
  IF p_hip_cm IS NOT NULL AND (p_hip_cm <= 0 OR p_hip_cm > 300) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid hip circumference'; END IF;$new$);
  v_def := replace(v_def,
    '''height_cm'', p_height_cm,',
    '''height_cm'', p_height_cm, ''waist_cm'', p_waist_cm, ''hip_cm'', p_hip_cm,');
  v_def := replace(v_def,
    'temperature, spo2, respiratory_rate, weight_kg, height_cm',
    'temperature, spo2, respiratory_rate, weight_kg, height_cm, waist_cm, hip_cm');
  v_def := replace(v_def,
    'p_pulse, p_temperature, p_spo2, p_respiratory_rate, p_weight_kg, p_height_cm',
    'p_pulse, p_temperature, p_spo2, p_respiratory_rate, p_weight_kg, p_height_cm, p_waist_cm, p_hip_cm');

  if position('save_triage_idempotent_v2' in v_def) = 0
     or position('p_waist_cm' in v_def) = 0
     or position('waist_cm, hip_cm' in v_def) = 0 then
    raise exception 'Could not safely derive triage v2 function';
  end if;
  execute v_def;
end $$;

revoke all on function public.save_triage_idempotent_v2(
  uuid,uuid,uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text
) from public, anon;
grant execute on function public.save_triage_idempotent_v2(
  uuid,uuid,uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text
) to authenticated;

-- Backward compatibility: an already-synced triage may be retried by an
-- older encrypted outbox payload that contains no waist/hip keys. Accept its
-- original request hash only when both newly-added values are null.
do $
declare v_def text;
begin
  select pg_get_functiondef(
    'public.save_triage_idempotent_v2(uuid,uuid,uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text)'::regprocedure
  ) into v_def;
  v_def := replace(v_def, 'v_request_hash text;', 'v_request_hash text; v_legacy_request_hash text;');
  v_def := replace(v_def,
    'v_request_hash := pg_catalog.encode(',
    'v_legacy_request_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((v_payload - ''waist_cm'' - ''hip_cm'')::text, ''UTF8'')), ''hex'');' || chr(10) || '  v_request_hash := pg_catalog.encode(');
  v_def := replace(v_def,
    'IF v_saved.request_hash IS NULL OR v_saved.request_hash <> v_request_hash THEN',
    'IF v_saved.request_hash IS NULL OR (v_saved.request_hash <> v_request_hash AND NOT (p_waist_cm IS NULL AND p_hip_cm IS NULL AND v_saved.request_hash = v_legacy_request_hash)) THEN');
  if position('v_legacy_request_hash' in v_def) = 0
     or position('v_saved.request_hash = v_legacy_request_hash' in v_def) = 0 then
    raise exception 'Could not add legacy idempotency compatibility';
  end if;
  execute v_def;
end $;

-- Extend the existing SECURITY INVOKER timeline function in place.
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(
    'public.get_patient_timeline_page(uuid,timestamp with time zone,text,integer)'::regprocedure
  ) into v_def;

  v_def := replace(v_def,
    $old$case when v.height_cm is not null then 'Height '||v.height_cm||' cm' end)$old$,
    $new$case when v.height_cm is not null then 'Height '||v.height_cm||' cm' end,
        case when v.waist_cm is not null then 'Waist '||v.waist_cm||' cm' end,
        case when v.hip_cm is not null then 'Hip '||v.hip_cm||' cm' end,
        case when v.weight_kg > 0 and v.height_cm > 0 then 'BMI '||round((v.weight_kg / power(v.height_cm / 100.0,2))::numeric,1)||' kg/m²' end,
        case when v.waist_cm > 0 and v.height_cm > 0 then 'Waist-to-height '||round((v.waist_cm / v.height_cm)::numeric,2) end,
        case when v.waist_cm > 0 and v.hip_cm > 0 then 'Waist-to-hip '||round((v.waist_cm / v.hip_cm)::numeric,2) end)$new$);

  if position('v.waist_cm' in v_def) = 0 or position('BMI ' in v_def) = 0 then
    raise exception 'Could not safely update timeline summary';
  end if;
  execute v_def;
end $$;
