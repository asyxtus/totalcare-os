-- Accrual accounting for supplier invoices and approved insurer claims.
-- Supplier payments and insurer remittances clear the corresponding control accounts.
-- All postings use the existing balanced, idempotent journal engine.

alter table public.supplier_invoices
  add column if not exists journal_entry_id uuid references public.journal_entries(id);

alter table public.supplier_payments
  add column if not exists journal_entry_id uuid references public.journal_entries(id);

alter table public.insurance_claims
  add column if not exists journal_entry_id uuid references public.journal_entries(id);

create index if not exists supplier_invoices_journal_entry_idx
  on public.supplier_invoices (clinic_id, journal_entry_id)
  where journal_entry_id is not null;
create index if not exists supplier_payments_journal_entry_idx
  on public.supplier_payments (clinic_id, journal_entry_id)
  where journal_entry_id is not null;
create index if not exists insurance_claims_journal_entry_idx
  on public.insurance_claims (clinic_id, journal_entry_id)
  where journal_entry_id is not null;

-- Invoice accounting classification:
-- linked purchase orders represent received/procured stock and debit inventory;
-- direct invoices without a purchase order debit medical supplies expense.
-- If a future invoice workflow supports explicit account allocation, it should
-- pass a validated postable account rather than infer this classification.

create or replace function public.record_supplier_invoice(
  p_clinic_id uuid,
  p_supplier_id uuid,
  p_purchase_order_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_total_amount_xaf numeric,
  p_created_by uuid
) returns uuid
language plpgsql
set search_path to 'pg_catalog','public','auth','pg_temp'
as $function$
declare
  v_invoice_id uuid;
  v_terms_days integer;
  v_due_date date;
  v_debit_account_id uuid;
  v_payable_account_id uuid;
  v_journal_id uuid;
  v_invoice_date date := coalesce(p_invoice_date,current_date);
begin
  if p_clinic_id is null or p_supplier_id is null or p_created_by is null
     or p_total_amount_xaf is null or p_total_amount_xaf<=0
     or p_total_amount_xaf<>trunc(p_total_amount_xaf) then
    raise exception 'Clinic, supplier, creator and a positive whole-XAF invoice amount are required';
  end if;

  if not exists (
    select 1 from public.staff s
    where s.id=p_created_by and s.clinic_id=p_clinic_id and s.is_active
  ) then
    raise exception 'Invoice creator is not an active staff member of this clinic' using errcode='42501';
  end if;

  select s.payment_terms_days into v_terms_days
  from public.suppliers s
  where s.id=p_supplier_id and s.clinic_id=p_clinic_id and s.is_active;
  if not found then
    raise exception 'Supplier does not belong to this clinic or is inactive';
  end if;

  if p_purchase_order_id is not null and not exists (
    select 1 from public.purchase_orders po
    where po.id=p_purchase_order_id and po.clinic_id=p_clinic_id
      and po.supplier_id=p_supplier_id
  ) then
    raise exception 'Purchase order does not belong to this supplier and clinic';
  end if;

  v_due_date:=v_invoice_date+coalesce(v_terms_days,0);

  select id into v_debit_account_id
  from public.chart_of_accounts
  where clinic_id=p_clinic_id
    and system_key=case when p_purchase_order_id is not null
                        then 'medical_inventory' else 'medical_supplies_expense' end
    and is_active and is_postable;
  select id into v_payable_account_id
  from public.chart_of_accounts
  where clinic_id=p_clinic_id and system_key='supplier_payables'
    and is_active and is_postable;

  if v_debit_account_id is null or v_payable_account_id is null then
    raise exception 'Supplier invoice ledger accounts are not configured for this clinic';
  end if;

  insert into public.supplier_invoices(
    clinic_id,supplier_id,purchase_order_id,invoice_number,invoice_date,due_date,
    total_amount_xaf,created_by
  ) values (
    p_clinic_id,p_supplier_id,p_purchase_order_id,nullif(trim(p_invoice_number),''),
    v_invoice_date,v_due_date,p_total_amount_xaf,p_created_by
  ) returning id into v_invoice_id;

  v_journal_id:=public.post_automated_finance_journal_entry(
    p_clinic_id,p_created_by,v_invoice_date,
    'Supplier invoice '||coalesce(nullif(trim(p_invoice_number),''),v_invoice_id::text),
    jsonb_build_array(
      jsonb_build_object('account_id',v_debit_account_id,'debit_xaf',p_total_amount_xaf,
        'credit_xaf',0,'description',case when p_purchase_order_id is not null
          then 'Stock received / purchase order' else 'Direct supplier invoice expense' end),
      jsonb_build_object('account_id',v_payable_account_id,'debit_xaf',0,
        'credit_xaf',p_total_amount_xaf,'description','Supplier payable')
    ),
    'supplier-invoice:'||v_invoice_id::text,'supplier_invoice',v_invoice_id
  );

  update public.supplier_invoices
  set journal_entry_id=v_journal_id
  where id=v_invoice_id and clinic_id=p_clinic_id;

  return v_invoice_id;
end;
$function$;

-- Supplier payments reduce AP and credit the actual default financial account.
-- Unknown methods or missing defaults fail closed: no unjournaled payment is saved.
create or replace function public.record_supplier_payment(
  p_supplier_invoice_id uuid,
  p_amount_xaf numeric,
  p_payment_method text,
  p_reference text,
  p_paid_by uuid
) returns void
language plpgsql
security definer
set search_path to 'pg_catalog','public','auth','pg_temp'
as $function$
declare
  v_actor_id uuid;
  v_clinic_id uuid;
  v_role text;
  v_invoice record;
  v_payer_exists boolean;
  v_payment_id uuid;
  v_payable_account_id uuid;
  v_financial_account_id uuid;
  v_cash_account_id uuid;
  v_account_kind text;
  v_journal_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required' using errcode='42501';
  end if;

  select s.id,s.clinic_id,coalesce(s.active_role,s.role)::text
    into v_actor_id,v_clinic_id,v_role
  from public.staff s join public.clinics c on c.id=s.clinic_id
  where s.auth_user_id=auth.uid() and s.is_active and c.is_active
  order by s.id limit 1 for share of s,c;

  if v_actor_id is null or v_clinic_id is null then
    raise exception 'Active staff membership not found' using errcode='42501';
  end if;
  if v_role<>'admin' then
    raise exception 'Only a clinic administrator may record supplier payments' using errcode='42501';
  end if;
  if p_supplier_invoice_id is null or p_amount_xaf is null or p_amount_xaf<=0
     or p_amount_xaf<>trunc(p_amount_xaf)
     or nullif(trim(p_payment_method),'') is null or p_paid_by is null then
    raise exception 'Supplier invoice, positive whole-XAF amount, payment method and payer are required';
  end if;

  if not exists (
    select 1 from public.staff s
    where s.id=p_paid_by and s.clinic_id=v_clinic_id and s.is_active
  ) then
    raise exception 'Paying staff member is not active in this clinic' using errcode='42501';
  end if;

  select si.id,si.clinic_id,si.amount_paid_xaf,si.total_amount_xaf,si.journal_entry_id
    into v_invoice
  from public.supplier_invoices si
  where si.id=p_supplier_invoice_id and si.clinic_id=v_clinic_id
  for update;
  if v_invoice.id is null then
    raise exception 'Supplier invoice not found in this clinic' using errcode='42501';
  end if;
  if v_invoice.journal_entry_id is null then
    raise exception 'Supplier invoice has no posted accrual journal; payment is blocked pending accounting review';
  end if;
  if v_invoice.amount_paid_xaf+p_amount_xaf>v_invoice.total_amount_xaf then
    raise exception 'Payment would exceed the supplier invoice total (% already paid of %)',
      v_invoice.amount_paid_xaf,v_invoice.total_amount_xaf;
  end if;

  v_account_kind:=case lower(trim(p_payment_method))
    when 'cash' then 'cash_drawer'
    when 'bank' then 'bank'
    when 'bank_transfer' then 'bank'
    when 'transfer' then 'bank'
    when 'momo' then 'mtn_momo'
    when 'mtn_momo' then 'mtn_momo'
    when 'orange_money' then 'orange_money'
    else null end;
  if v_account_kind is null then
    raise exception 'Unsupported supplier payment method. Use cash, bank transfer, MTN MoMo or Orange Money.';
  end if;

  select id into v_payable_account_id
  from public.chart_of_accounts
  where clinic_id=v_clinic_id and system_key='supplier_payables'
    and is_active and is_postable;
  select fa.id,fa.ledger_account_id
    into v_financial_account_id,v_cash_account_id
  from public.financial_accounts fa
  where fa.clinic_id=v_clinic_id and fa.account_kind=v_account_kind
    and fa.is_default and fa.is_active
  limit 1;
  if v_payable_account_id is null or v_financial_account_id is null or v_cash_account_id is null then
    raise exception 'Supplier payable account or default financial account is not configured for %',v_account_kind;
  end if;

  insert into public.supplier_payments(
    clinic_id,supplier_invoice_id,amount_xaf,payment_method,reference,paid_by
  ) values (
    v_clinic_id,p_supplier_invoice_id,p_amount_xaf,trim(p_payment_method),
    nullif(trim(p_reference),''),p_paid_by
  ) returning id into v_payment_id;

  update public.supplier_invoices
  set amount_paid_xaf=amount_paid_xaf+p_amount_xaf,
      status=case when amount_paid_xaf+p_amount_xaf>=total_amount_xaf
                  then 'paid' else 'partial' end::public.supplier_invoice_status
  where id=p_supplier_invoice_id and clinic_id=v_clinic_id;

  v_journal_id:=public.post_automated_finance_journal_entry(
    v_clinic_id,p_paid_by,date(timezone('Africa/Douala',now())),
    'Supplier payment — '||v_payment_id::text,
    jsonb_build_array(
      jsonb_build_object('account_id',v_payable_account_id,'debit_xaf',p_amount_xaf,
        'credit_xaf',0,'description','Settle supplier payable'),
      jsonb_build_object('account_id',v_cash_account_id,'financial_account_id',v_financial_account_id,
        'debit_xaf',0,'credit_xaf',p_amount_xaf,'description','Supplier payment via '||trim(p_payment_method))
    ),
    'supplier-payment:'||v_payment_id::text,'supplier_payment',v_payment_id
  );

  update public.supplier_payments set journal_entry_id=v_journal_id
  where id=v_payment_id and clinic_id=v_clinic_id;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(v_clinic_id,v_actor_id,'finance.supplier_payment_recorded','supplier_payment',v_payment_id,
    jsonb_build_object('supplier_invoice_id',p_supplier_invoice_id,'amount_xaf',p_amount_xaf,
      'payment_method',trim(p_payment_method),'reference',nullif(trim(p_reference),''),
      'paid_by',p_paid_by,'journal_entry_id',v_journal_id));
end;
$function$;

-- Post insurer receivables only once the insurer has approved the claim.
-- Patient collections already recognize the patient share; this entry recognizes
-- only the approved insurer share. Insurer remittance postings debit cash and
-- credit insurance_receivables through the existing payment posting pipeline.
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

  v_approved:=case when p_status in ('approved','partially_approved')
    then coalesce(p_total_approved_xaf,v_claim.total_approved_xaf,v_claim.total_claimed_xaf)
    else v_claim.total_approved_xaf end;

  if p_status in ('approved','partially_approved') then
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
        then v_approved else coalesce(p_total_approved_xaf,total_approved_xaf) end,
      notes=coalesce(p_notes,notes)
  where id=p_claim_id and clinic_id=p_clinic_id;

  if p_status in ('approved','partially_approved') and v_claim.journal_entry_id is null then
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
        sum(least(ici.amount_xaf,greatest(coalesce(sc.insurer_portion_xaf,0)-sc.insurer_paid_xaf,0))) as eligible_xaf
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
      raise exception 'Approved claim amount exceeds eligible, unremitted claim item value by % XAF',v_remaining;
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
      'journal_entry_id',case when p_status in ('approved','partially_approved')
        then coalesce(v_claim.journal_entry_id,v_journal_id) else v_claim.journal_entry_id end));
end;
$function$;

-- Existing insurer remittance posting already debits the selected financial
-- account and credits insurance_receivables; the new accrual completes that
-- control-account lifecycle without recognizing revenue twice.

