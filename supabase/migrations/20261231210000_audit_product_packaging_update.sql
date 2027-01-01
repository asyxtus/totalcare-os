create or replace function public.update_product_dispensing_content(
  p_clinic_id uuid,
  p_product_id uuid,
  p_staff_id uuid,
  p_content_quantity numeric,
  p_content_unit text
)
returns void
language plpgsql
security definer
set search_path=pg_catalog,public,auth
as $function$
declare
  v_actor record;
  v_product record;
begin
  if auth.uid() is null then raise exception 'Authentication is required'; end if;
  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text effective_role
    into v_actor from public.staff s
    where s.auth_user_id=auth.uid() and s.is_active=true;
  if v_actor.id is null then raise exception 'Active staff identity not found'; end if;
  if v_actor.id<>p_staff_id then raise exception 'Updating staff must match the signed-in user'; end if;
  if v_actor.clinic_id<>p_clinic_id then raise exception 'Clinic does not match the signed-in staff member'; end if;
  if v_actor.effective_role not in ('admin','pharmacist') then
    raise exception 'Only pharmacy staff or an administrator may change product package contents';
  end if;
  if p_content_quantity is null or p_content_quantity<=0 or length(trim(coalesce(p_content_unit,'')))=0 then
    raise exception 'Enter a positive content quantity and unit';
  end if;

  select id,name,unit,dispensing_content_quantity,dispensing_content_unit
    into v_product from public.products
    where id=p_product_id and clinic_id=v_actor.clinic_id and is_active=true
    for update;
  if v_product.id is null then raise exception 'Active medication product not found'; end if;

  update public.products
  set dispensing_content_quantity=p_content_quantity,
      dispensing_content_unit=trim(p_content_unit)
  where id=p_product_id and clinic_id=v_actor.clinic_id;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_actor.clinic_id,v_actor.id,'pharmacy.product_dispensing_content_updated',
    'product',p_product_id,
    jsonb_build_object(
      'product_name',v_product.name,
      'previous_content_quantity',v_product.dispensing_content_quantity,
      'previous_content_unit',v_product.dispensing_content_unit,
      'new_content_quantity',p_content_quantity,
      'new_content_unit',trim(p_content_unit)
    ));
end;
$function$;

revoke all on function public.update_product_dispensing_content(uuid,uuid,uuid,numeric,text) from public,anon;
grant execute on function public.update_product_dispensing_content(uuid,uuid,uuid,numeric,text) to authenticated;
