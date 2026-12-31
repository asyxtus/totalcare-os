-- Allow safe accrual backfill for legacy insurer claims already marked paid.
-- Claim-item amounts are the original submitted insurer portions; do not subtract
-- remittances here, because remittance journals already credit the receivable.

create or replace function public.update_claim_status(
  p_clinic_id uuid,
  p_claim_id uuid,
  p_status text,
  p_updated_by uuid,
  p_total_approved_xaf numeric default null,
  p_notes text default null
) returns void
language plpgsql
set search_path to 'pg_catalog','public','auth','pg_temp'
as $function$
declare
  v_claim public.insurance_claims%rowtype;
  v_approved numeric(14,2);
  v_existing_amount numeric(14,2);
  v_receivable_account_id uuid;
  v_revenue_account_id uuid;
  v_lines jsonb;
  v_item record;
  v_alloc numeric(14,2);
  v_remaining numeric(14,2);
  v_journal_id uuid;
  v_revenue_key text;
begin
  if p_clinic_id is null or p_claim_id is null or p_updated_by is null then
    raise exception 'Clinic, claim and updating staff member are required';
  end if;
  if p_status not in ('under_review','approved','partially_approved','denied','paid') then
    raise exception 'Invalid claim status: %',p_status;
  end if;
  if not exists (
    select 1 from public.staff s
    where s.id=p_updated_by and s.clinic_id=p_clinic_id and s.is_active
  ) then
    raise exception 'Claim reviewer is not active in this clinic' using errcode='42501';
  end if;

  select * into v_claim
  from public.insurance_claims
  where id=p_claim_id and clinic_id=p_clinic_id
  for update;
  if v_claim.id is null then raise exception 'Claim not found in this clinic'; end if;

  if v_claim.journal_entry_id is not null then
    if p_status not in ('approved','partially_approved','paid') then
      raise exception 'An accrued insurer claim cannot be downgraded or denied; use the controlled journal correction workflow';
    end if;
    select coalesce(sum(jl.credit_xaf),0) into v_existing_amount
    from public.journal_lines jl
    where jl.journal_entry_id=v_claim.journal_entry_id
      and jl.clinic_id=p_clinic_id;
  end if;

  if p_status='paid' then
    v_approved:=v_claim.total_approved_xaf;
    if v_claim.journal_entry_id is null and (v_approved is null or v_approved<=0) then
      raise exception 'A paid legacy claim must have a recorded approved amount before accrual backfill';
    end if;
  elsif p_status in ('approved','partially_approved') then
    v_approved:=coalesce(p_total_approved_xaf,v_claim.total_approved_xaf,v_claim.total_claimed_xaf);
  else
    v_approved:=v_claim.total_approved_xaf;
  end if;

  if p_status in ('approved','partially_approved','paid') then
    if v_approved is null or v_approved<=0 or v_approved>v_claim.total_claimed_xaf
       or v_approved<>trunc(v_approved) then
      raise exception 'Approved claim amount must be a positive whole-XAF amount not exceeding the claim total';
    end if;
    if v_claim.journal_entry_id is not null and v_existing_amount<>v_approved then
      raise exception 'Approved claim value is already posted. Use the controlled journal correction workflow to amend it.';
    end if;
  end if;

  update public.insurance_claims
  set status=p_status,
      total_approved_xaf=case when p_status in ('approved','partially_approved')
        then v_approved else coalesce(total_approved_xaf,v_approved) end,
      notes=coalesce(p_notes,notes)
  where id=p_claim_id and clinic_id=p_clinic_id;

  if p_status in ('approved','partially_approved','paid') and v_claim.journal_entry_id is null then
    select id into v_receivable_account_id
    from public.chart_of_accounts
    where clinic_id=p_clinic_id and system_key='insurance_receivables'
      and is_active and is_postable;
    if v_receivable_account_id is null then
      raise exception 'Insurance receivable account is not configured for this clinic';
    end if;

    v_lines:=jsonb_build_array(jsonb_build_object(
      'account_id',v_receivable_account_id,'debit_xaf',v_approved,
      'credit_xaf',0,'description','Approved insurer claim receivable'
    ));
    v_remaining:=v_approved;

    for v_item in
      select sc.category,
        sum(least(ici.amount_xaf,coalesce(sc.insurer_portion_xaf,ici.amount_xaf))) as eligible_xaf
      from public.insurance_claim_items ici
      join public.service_charges sc on sc.id=ici.service_charge_id
      where ici.claim_id=p_claim_id and sc.clinic_id=p_clinic_id
        and sc.insurer_id=v_claim.insurer_id and sc.status<>'void'
        and not sc.payment_reconciliation_required
      group by sc.category
      order by sc.category
    loop
      exit when v_remaining<=0;
      v_alloc:=least(v_item.eligible_xaf,v_remaining);
      if v_alloc<=0 then continue; end if;

      v_revenue_key:=case lower(coalesce(v_item.category,''))
        when 'consultation' then 'consultation_revenue'
        when 'laboratory' then 'laboratory_revenue'
        when 'lab' then 'laboratory_revenue'
        when 'imaging' then 'imaging_revenue'
        when 'procedure' then 'imaging_revenue'
        when 'pharmacy' then 'pharmacy_revenue'
        else 'other_clinical_revenue' end;

      select id into v_revenue_account_id
      from public.chart_of_accounts
      where clinic_id=p_clinic_id and system_key=v_revenue_key
        and is_active and is_postable;
      if v_revenue_account_id is null then
        raise exception 'Revenue account % is not configured for insurer claim posting',v_revenue_key;
      end if;

      v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
        'account_id',v_revenue_account_id,'debit_xaf',0,'credit_xaf',v_alloc,
        'description','Insurer share of '||coalesce(v_item.category,'clinical service')
      ));
      v_remaining:=v_remaining-v_alloc;
    end loop;

    if v_remaining<>0 then
      raise exception 'Approved claim amount exceeds original claim item value by % XAF',v_remaining;
    end if;

    v_journal_id:=public.post_automated_finance_journal_entry(
      p_clinic_id,p_updated_by,date(timezone('Africa/Douala',now())),
      'Approved insurer claim — '||coalesce(v_claim.claim_number,p_claim_id::text),
      v_lines,'insurance-claim-accrual:'||p_claim_id::text,
      'insurer_claim_accrual',p_claim_id
    );

    update public.insurance_claims
    set journal_entry_id=v_journal_id
    where id=p_claim_id and clinic_id=p_clinic_id;
  end if;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(p_clinic_id,p_updated_by,'insurance.claim_status_updated','insurance_claim',p_claim_id,
    jsonb_build_object('status',p_status,'total_approved_xaf',p_total_approved_xaf,
      'journal_entry_id',case when p_status in ('approved','partially_approved','paid')
        then coalesce(v_claim.journal_entry_id,v_journal_id) else v_claim.journal_entry_id end));
end;
$function$;
