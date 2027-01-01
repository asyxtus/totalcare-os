-- Supplier invoices must explicitly select their debit classification.
-- Only the clinic's Medical inventory control account or an active postable
-- expense account may be selected. Supplier payables remains system-controlled.

drop function if exists public.record_supplier_invoice(uuid,uuid,uuid,text,date,numeric,uuid);

create function public.record_supplier_invoice(
  p_clinic_id uuid,
  p_supplier_id uuid,
  p_purchase_order_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_total_amount_xaf numeric,
  p_created_by uuid,
  p_debit_account_id uuid
) returns uuid
language plpgsql
set search_path to 'pg_catalog','public','auth','pg_temp'
as $function$
declare
  v_invoice_id uuid;
  v_terms_days integer;
  v_due_date date;
  v_debit_account_id uuid;
  v_debit_account_name text;
  v_debit_account_type text;
  v_debit_system_key text;
  v_payable_account_id uuid;
  v_journal_id uuid;
  v_invoice_date date := coalesce(p_invoice_date,current_date);
begin
  if p_clinic_id is null or p_supplier_id is null or p_created_by is null
     or p_debit_account_id is null or p_total_amount_xaf is null
     or p_total_amount_xaf<=0 or p_total_amount_xaf<>trunc(p_total_amount_xaf) then
    raise exception 'Clinic, supplier, creator, debit account and a positive whole-XAF invoice amount are required';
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

  -- The account is validated again inside the transaction to prevent a forged
  -- client value or a stale/inactive account from being used for posting.
  select id,account_name,account_type,system_key
    into v_debit_account_id,v_debit_account_name,v_debit_account_type,v_debit_system_key
  from public.chart_of_accounts
  where id=p_debit_account_id and clinic_id=p_clinic_id
    and is_active and is_postable
    and ((account_type='asset' and system_key='medical_inventory')
      or account_type='expense')
  for share;

  if v_debit_account_id is null then
    raise exception 'Selected debit account must be this clinic''s active Medical inventory account or an active postable expense account';
  end if;

  select id into v_payable_account_id
  from public.chart_of_accounts
  where clinic_id=p_clinic_id and system_key='supplier_payables'
    and is_active and is_postable;
  if v_payable_account_id is null then
    raise exception 'Supplier payable account is not configured for this clinic';
  end if;

  v_due_date:=v_invoice_date+coalesce(v_terms_days,0);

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
        'credit_xaf',0,'description','Supplier invoice — '||v_debit_account_name),
      jsonb_build_object('account_id',v_payable_account_id,'debit_xaf',0,
        'credit_xaf',p_total_amount_xaf,'description','Supplier payable')
    ),
    'supplier-invoice:'||v_invoice_id::text,'supplier_invoice',v_invoice_id
  );

  update public.supplier_invoices
  set journal_entry_id=v_journal_id
  where id=v_invoice_id and clinic_id=p_clinic_id;

  insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
  values(p_clinic_id,p_created_by,'finance.supplier_invoice_recorded','supplier_invoice',v_invoice_id,
    jsonb_build_object('supplier_id',p_supplier_id,'invoice_number',nullif(trim(p_invoice_number),''),
      'total_amount_xaf',p_total_amount_xaf,'debit_account_id',v_debit_account_id,
      'debit_account_name',v_debit_account_name,'debit_account_type',v_debit_account_type,
      'debit_system_key',v_debit_system_key,'payable_account_id',v_payable_account_id,
      'journal_entry_id',v_journal_id));

  return v_invoice_id;
end;
$function$;

revoke all on function public.record_supplier_invoice(uuid,uuid,uuid,text,date,numeric,uuid,uuid) from public, anon;
grant execute on function public.record_supplier_invoice(uuid,uuid,uuid,text,date,numeric,uuid,uuid) to authenticated, service_role;
