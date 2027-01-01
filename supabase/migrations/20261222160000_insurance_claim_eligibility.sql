-- Phase 5: keep pending, denied, excluded and non-covered items out of insurer claims.
-- Legacy flat-coverage charges remain eligible through the existing insurer_portion_xaf path.
create or replace function public.create_insurance_claim(
  p_clinic_id uuid,
  p_insurer_id uuid,
  p_created_by uuid
) returns uuid
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_claim_id uuid;
  v_claim_number text;
  v_total numeric(12,2);
begin
  if not exists (
    select 1 from public.insurers
    where id=p_insurer_id and clinic_id=p_clinic_id
  ) then
    raise exception 'Insurer does not belong to this clinic';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_clinic_id::text||'_claim',0)
  );

  select coalesce(sum(greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)),0)
    into v_total
  from public.service_charges sc
  where sc.clinic_id=p_clinic_id
    and sc.insurer_id=p_insurer_id
    and sc.status<>'void'
    and not sc.payment_reconciliation_required
    and coalesce(sc.insurer_pending_xaf,0)=0
    and coalesce(sc.insurance_authorization_status,'not_required')<>'pending'
    and coalesce(sc.insurance_adjudication_status,'legacy') not in
      ('excluded','pending_authorization','no_policy','authorization_denied')
    and greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)>0
    and not exists (
      select 1 from public.insurance_claim_items ici
      where ici.service_charge_id=sc.id
    );

  if v_total<=0 then
    raise exception 'No eligible unclaimed insurer balance exists for this insurer';
  end if;

  v_claim_number:=public.generate_next_claim_number(p_clinic_id);
  insert into public.insurance_claims(
    clinic_id,insurer_id,claim_number,total_claimed_xaf,created_by
  ) values (
    p_clinic_id,p_insurer_id,v_claim_number,v_total,p_created_by
  ) returning id into v_claim_id;

  insert into public.insurance_claim_items(claim_id,service_charge_id,amount_xaf)
  select v_claim_id,sc.id,
    greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)
  from public.service_charges sc
  where sc.clinic_id=p_clinic_id
    and sc.insurer_id=p_insurer_id
    and sc.status<>'void'
    and not sc.payment_reconciliation_required
    and coalesce(sc.insurer_pending_xaf,0)=0
    and coalesce(sc.insurance_authorization_status,'not_required')<>'pending'
    and coalesce(sc.insurance_adjudication_status,'legacy') not in
      ('excluded','pending_authorization','no_policy','authorization_denied')
    and greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0)>0
    and not exists (
      select 1 from public.insurance_claim_items ici
      where ici.service_charge_id=sc.id
    );

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(
    p_clinic_id,p_created_by,'insurance.claim_created','insurance_claim',v_claim_id,
    jsonb_build_object('claim_number',v_claim_number,'total_xaf',v_total)
  );
  return v_claim_id;
end;
$$;

revoke all on function public.create_insurance_claim(uuid,uuid,uuid) from public, anon;
grant execute on function public.create_insurance_claim(uuid,uuid,uuid) to authenticated;