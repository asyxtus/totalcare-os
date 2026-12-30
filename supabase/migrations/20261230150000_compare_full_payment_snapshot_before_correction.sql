
do $migration$
declare
  v_definition text;
  v_old text := $old$  if v_req.original_snapshot->'payment'->>'total_amount_xaf' is distinct from v_payment.total_amount_xaf::text
     or v_req.original_snapshot->'payment'->>'patient_id' is distinct from coalesce(v_payment.patient_id::text,'')
     or (select count(*) from public.payment_splits ps where ps.payment_id=v_payment.id)
        <> jsonb_array_length(coalesce(v_req.original_snapshot->'splits','[]'::jsonb))
     or (select count(*) from public.payment_allocations pa where pa.payment_id=v_payment.id)
        <> jsonb_array_length(coalesce(v_req.original_snapshot->'allocations','[]'::jsonb)) then$old$;
  v_new text := $new$  if v_req.original_snapshot->'payment' is distinct from to_jsonb(v_payment)
     or coalesce((select jsonb_agg(to_jsonb(ps) order by ps.id)
          from public.payment_splits ps where ps.payment_id=v_payment.id),'[]'::jsonb)
        is distinct from coalesce(v_req.original_snapshot->'splits','[]'::jsonb)
     or coalesce((select jsonb_agg(to_jsonb(pa) order by pa.id)
          from public.payment_allocations pa where pa.payment_id=v_payment.id),'[]'::jsonb)
        is distinct from coalesce(v_req.original_snapshot->'allocations','[]'::jsonb) then$new$;
begin
  v_definition:=pg_get_functiondef('public.execute_payment_correction(uuid,uuid)'::regprocedure);
  if position(v_old in v_definition)=0 then raise exception 'Original snapshot validation block not found'; end if;
  v_definition:=replace(v_definition,v_old,v_new);
  execute v_definition;
end;
$migration$;
