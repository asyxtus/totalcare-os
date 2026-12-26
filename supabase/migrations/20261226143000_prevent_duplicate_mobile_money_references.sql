-- Prevent the same mobile-money provider reference from being recorded twice
-- within a clinic and tender. This complements collect_patient_payment's
-- operation-id idempotency guard and also protects legacy/manual write paths.

create or replace function public.prevent_duplicate_mobile_money_reference()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_clinic_id uuid;
  v_reference text;
begin
  if new.method::text not in ('momo', 'orange_money') then
    return new;
  end if;

  v_reference := lower(nullif(trim(coalesce(new.provider_transaction_ref, '')), ''));
  if v_reference is null then
    return new;
  end if;

  select p.clinic_id
    into v_clinic_id
  from public.payments p
  where p.id = new.payment_id;

  if v_clinic_id is null then
    raise exception 'Payment split must belong to a valid clinic payment'
      using errcode = '23503';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      v_clinic_id::text || ':' || new.method::text || ':' || v_reference,
      0
    )
  );

  if exists (
    select 1
    from public.payment_splits existing_split
    join public.payments existing_payment
      on existing_payment.id = existing_split.payment_id
    where existing_payment.clinic_id = v_clinic_id
      and existing_split.method = new.method
      and lower(trim(coalesce(existing_split.provider_transaction_ref, ''))) = v_reference
      and existing_split.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) then
    raise exception 'This mobile-money transaction reference has already been recorded for this clinic and payment method. Verify the original receipt before retrying.'
      using errcode = '23505',
            constraint = 'payment_splits_mobile_reference_unique';
  end if;

  return new;
end;
$function$;

revoke all on function public.prevent_duplicate_mobile_money_reference() from public, anon, authenticated;

drop trigger if exists payment_splits_prevent_duplicate_mobile_reference
  on public.payment_splits;

create trigger payment_splits_prevent_duplicate_mobile_reference
before insert or update of payment_id, method, provider_transaction_ref
on public.payment_splits
for each row
execute function public.prevent_duplicate_mobile_money_reference();
