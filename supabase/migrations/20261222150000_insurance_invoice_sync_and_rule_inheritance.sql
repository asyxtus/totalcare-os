-- Preserve plan defaults when individual rules leave co-pay/deductible blank,
-- and keep invoice payer totals synchronized when pre-authorisation is resolved.
begin;

alter table public.insurance_contract_rules
  alter column copay_percentage drop not null,
  alter column copay_percentage drop default,
  alter column copay_fixed_xaf drop not null,
  alter column copay_fixed_xaf drop default,
  alter column deductible_xaf drop not null,
  alter column deductible_xaf drop default;

create or replace function public.sync_insurance_invoice_totals()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_invoice_id uuid;
begin
  if new.patient_portion_xaf is not distinct from old.patient_portion_xaf
     and new.insurer_portion_xaf is not distinct from old.insurer_portion_xaf then
    return new;
  end if;

  for v_invoice_id in
    select distinct ii.invoice_id
    from public.invoice_items ii
    where ii.service_charge_id = new.id
  loop
    update public.invoices i
    set patient_total_xaf = totals.patient_total,
        insurer_total_xaf = totals.insurer_total,
        total_amount_xaf = totals.gross_total,
        amount_paid_xaf = i.patient_paid_xaf + i.insurer_paid_xaf,
        status = case
          when i.patient_paid_xaf >= totals.patient_total
           and i.insurer_paid_xaf >= totals.insurer_total then 'paid'::public.invoice_status
          when i.patient_paid_xaf > 0 or i.insurer_paid_xaf > 0 then 'partial'::public.invoice_status
          else 'unpaid'::public.invoice_status
        end
    from (
      select
        coalesce(sum(sc.patient_portion_xaf),0) as patient_total,
        coalesce(sum(sc.insurer_portion_xaf),0) as insurer_total,
        coalesce(sum(ii2.amount_xaf),0) as gross_total
      from public.invoice_items ii2
      join public.service_charges sc on sc.id=ii2.service_charge_id
      where ii2.invoice_id=v_invoice_id
    ) totals
    where i.id=v_invoice_id
      and i.clinic_id=new.clinic_id
      and not i.payment_reconciliation_required;
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_sync_insurance_invoice_totals on public.service_charges;
create trigger trg_sync_insurance_invoice_totals
after update of patient_portion_xaf, insurer_portion_xaf on public.service_charges
for each row execute function public.sync_insurance_invoice_totals();

revoke all on function public.sync_insurance_invoice_totals() from public, anon, authenticated;

commit;