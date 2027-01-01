-- Idempotently backfill historical supplier invoices, approved insurer claims,
-- and insurer remittances into the general ledger. No payment or source rows are
-- rewritten; each source receives a journal link and existing posting engine controls.

do $migration$
declare
  v_invoice record;
  v_claim record;
  v_operation record;
  v_actor_id uuid;
  v_debit_account_id uuid;
  v_payable_account_id uuid;
  v_receivable_account_id uuid;
  v_journal_id uuid;
  v_posted boolean;
begin
  -- Supplier invoice accruals. Linked purchase orders are inventory purchases;
  -- direct invoices are medical supplies expense, matching the live RPC policy.
  for v_invoice in
    select si.* from public.supplier_invoices si
    where si.journal_entry_id is null
    order by si.invoice_date,si.created_at,si.id
    for update
  loop
    if v_invoice.total_amount_xaf is null or v_invoice.total_amount_xaf<=0
       or v_invoice.total_amount_xaf<>trunc(v_invoice.total_amount_xaf) then
      raise exception 'Cannot backfill supplier invoice %: amount is not positive whole XAF',v_invoice.id;
    end if;

    v_actor_id:=v_invoice.created_by;
    if v_actor_id is null or not exists (
      select 1 from public.staff s where s.id=v_actor_id and s.clinic_id=v_invoice.clinic_id
    ) then
      select s.id into v_actor_id from public.staff s
      where s.clinic_id=v_invoice.clinic_id and s.is_active
      order by (coalesce(s.active_role,s.role)::text='admin') desc,s.id
      limit 1;
    end if;
    if v_actor_id is null then
      raise exception 'Cannot backfill supplier invoice %: no staff actor exists for clinic',v_invoice.id;
    end if;

    select id into v_debit_account_id
    from public.chart_of_accounts
    where clinic_id=v_invoice.clinic_id
      and system_key=case when v_invoice.purchase_order_id is not null
                          then 'medical_inventory' else 'medical_supplies_expense' end
      and is_active and is_postable;
    select id into v_payable_account_id
    from public.chart_of_accounts
    where clinic_id=v_invoice.clinic_id and system_key='supplier_payables'
      and is_active and is_postable;
    if v_debit_account_id is null or v_payable_account_id is null then
      raise exception 'Cannot backfill supplier invoice %: required accounts are missing',v_invoice.id;
    end if;

    v_journal_id:=public.post_automated_finance_journal_entry(
      v_invoice.clinic_id,v_actor_id,v_invoice.invoice_date,
      'Supplier invoice '||coalesce(nullif(trim(v_invoice.invoice_number),''),v_invoice.id::text),
      jsonb_build_array(
        jsonb_build_object('account_id',v_debit_account_id,'debit_xaf',v_invoice.total_amount_xaf,
          'credit_xaf',0,'description',case when v_invoice.purchase_order_id is not null
            then 'Stock received / purchase order' else 'Direct supplier invoice expense' end),
        jsonb_build_object('account_id',v_payable_account_id,'debit_xaf',0,
          'credit_xaf',v_invoice.total_amount_xaf,'description','Supplier payable')
      ),
      'supplier-invoice:'||v_invoice.id::text,'supplier_invoice',v_invoice.id
    );
    update public.supplier_invoices
    set journal_entry_id=v_journal_id
    where id=v_invoice.id and clinic_id=v_invoice.clinic_id;
  end loop;

  -- Accrue the approved portion only. For legacy paid claims, use original claim
  -- item amounts: their service charges already reflect the insurer remittance.
  for v_claim in
    select ic.* from public.insurance_claims ic
    where ic.status in ('approved','partially_approved','paid')
      and ic.journal_entry_id is null
    order by ic.created_at,ic.id
  loop
    select s.id into v_actor_id
    from public.staff s
    where s.clinic_id=v_claim.clinic_id and s.is_active
    order by (coalesce(s.active_role,s.role)::text='admin') desc,s.id
    limit 1;
    if v_actor_id is null then
      raise exception 'Cannot backfill insurer claim %: no active staff actor exists',v_claim.id;
    end if;
    perform public.update_claim_status(
      v_claim.clinic_id,v_claim.id,v_claim.status,v_actor_id,
      v_claim.total_approved_xaf,null
    );
  end loop;

  -- Old insurer remittances may predate automatic queue creation. Reuse the
  -- existing payment-to-ledger function; unresolved tender/account cases remain
  -- visible in finance_posting_queue for administrator review.
  for v_operation in
    select por.id
    from public.payment_operation_requests por
    join public.payments p on p.id=por.payment_id
    where por.operation_type='insurer_claim_collection'
      and p.status='completed'
      and not exists (
        select 1 from public.finance_posting_queue q
        where q.clinic_id=por.clinic_id and q.payment_id=por.payment_id
      )
    order by por.created_at,por.id
  loop
    v_posted:=public.post_payment_operation_to_ledger(v_operation.id);
    -- A false result is intentionally retained as a held/pending queue item.
  end loop;
end;
$migration$;
