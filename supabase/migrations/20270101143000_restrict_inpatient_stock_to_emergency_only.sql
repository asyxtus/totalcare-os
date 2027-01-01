do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.create_ward_stock_replenishment_request(uuid,uuid,uuid,integer,text,text)'::regprocedure);
  v_old := 'and location_type in (''ward'',''emergency'');';
  v_new := 'and location_type = ''emergency'';';
  if position(v_old in v_def) = 0 then raise exception 'Emergency replenishment location guard pattern not found'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_def := replace(v_def, 'Select an active ward or emergency stock location', 'Select an active emergency stock location');
  execute v_def;

  v_def := pg_get_functiondef('public.dispatch_ward_stock_replenishment_request(uuid,uuid,integer,text)'::regprocedure);
  v_old := 'if v_request.id is null then raise exception ''Open replenishment request not found''; end if;';
  v_new := v_old || E'\n  if not exists (select 1 from public.stock_locations sl where sl.id=v_request.location_id and sl.clinic_id=v_actor.clinic_id and sl.location_type=''emergency'' and sl.is_active=true) then raise exception ''Only emergency-stock replenishment requests can be dispatched''; end if;';
  if position(v_old in v_def) = 0 then raise exception 'Replenishment dispatch guard pattern not found'; end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;

  v_def := pg_get_functiondef('public.issue_inpatient_medication_from_location(uuid,uuid,uuid,integer,text,uuid)'::regprocedure);
  v_old := E'  if v_location.location_type = ''ward'' and v_location.ward_id is distinct from v_admission.ward_id then\n    raise exception ''Ward stock can only be issued to a patient admitted in that ward'';\n  end if;\n  if v_actor.effective_role = ''nurse''\n     and (not v_location.allow_nurse_issue or v_location.location_type not in (''ward'',''emergency'')) then\n    raise exception ''Nursing staff may issue only from authorized ward or emergency stock locations'';\n  end if;\n  if v_location.location_type not in (''ward'',''emergency'',''pharmacy'') then\n    raise exception ''This stock location is not configured for patient medication issue'';\n  end if;';
  v_new := E'  if v_actor.effective_role = ''nurse''\n     and (not v_location.allow_nurse_issue or v_location.location_type <> ''emergency'') then\n    raise exception ''Nursing staff may issue only from authorized emergency stock'';\n  end if;\n  if v_location.location_type not in (''emergency'',''pharmacy'') then\n    raise exception ''Only emergency or central pharmacy stock may be issued through this workflow'';\n  end if;';
  if position(v_old in v_def) = 0 then raise exception 'Inpatient stock issue location guard pattern not found'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_def := replace(v_def, 'when ''ward'' then ''ward_stock''', 'when ''emergency'' then ''emergency_stock''');
  v_def := replace(v_def, '''inpatient_ward_issue''', '''inpatient_emergency_issue''');
  v_def := replace(v_def, '''pharmacy.inpatient_ward_stock_issued''', '''pharmacy.inpatient_emergency_stock_issued''');
  execute v_def;
end;
$migration$;

notify pgrst, 'reload schema';
