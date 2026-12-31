-- Move investigation bill preparation from Reception to the cashier role.
-- Keep the public RPC as the only entry point; its SECURITY DEFINER wrapper
-- validates the effective staff role before invoking the legacy helper.

DO $migration$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef('public.prepare_selected_lab_payment(uuid[], uuid)'::regprocedure)
    INTO v_definition;

  IF position('Staff role is not authorized to prepare laboratory bills' IN v_definition) = 0 THEN
    v_updated := replace(
      v_definition,
      '  v_deferred_count integer;',
      '  v_deferred_count integer;' || chr(10) || '  v_role text;'
    );

    v_updated := replace(
      v_updated,
      'begin' || chr(10) || '  if auth.uid() is null',
      'begin' || chr(10) ||
      '  select coalesce(active_role, role)::text' || chr(10) ||
      '    into v_role' || chr(10) ||
      '  from public.staff' || chr(10) ||
      '  where id = p_staff_id' || chr(10) ||
      '    and auth_user_id = auth.uid()' || chr(10) ||
      '    and is_active = true;' || chr(10) ||
      '  if v_role is null or v_role not in (''admin'', ''billing_clerk'') then' || chr(10) ||
      '    raise exception ''Staff role is not authorized to prepare laboratory bills'';' || chr(10) ||
      '  end if;' || chr(10) ||
      '  if auth.uid() is null'
    );

    IF position('v_role text;' IN v_updated) = 0
       OR position('Staff role is not authorized to prepare laboratory bills' IN v_updated) = 0 THEN
      RAISE EXCEPTION 'Could not safely add cashier role validation to prepare_selected_lab_payment';
    END IF;

    EXECUTE v_updated;
  END IF;

  SELECT pg_get_functiondef('public.prepare_selected_lab_payment_legacy(uuid[], uuid)'::regprocedure)
    INTO v_definition;

  IF position('Cashier selected other investigations for payment' IN v_definition) = 0 THEN
    v_updated := replace(
      v_definition,
      'Reception selected other investigations for payment',
      'Cashier selected other investigations for payment'
    );
    IF v_updated = v_definition THEN
      RAISE EXCEPTION 'Could not update the investigation billing audit description';
    END IF;
    EXECUTE v_updated;
  END IF;
END
$migration$;

REVOKE EXECUTE ON FUNCTION public.prepare_selected_lab_payment_legacy(uuid[], uuid)
  FROM PUBLIC, anon, authenticated;
