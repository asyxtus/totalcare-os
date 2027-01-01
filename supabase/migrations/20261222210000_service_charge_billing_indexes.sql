-- Complete the service-charge lookup/index coverage used by billing and insurance claims.
begin;
create index if not exists service_charges_created_by_idx on public.service_charges(created_by);
create index if not exists service_charges_insurer_id_idx on public.service_charges(insurer_id);
create index if not exists service_charges_product_id_idx on public.service_charges(product_id);
create index if not exists service_charges_service_price_id_idx on public.service_charges(service_price_id);
create index if not exists service_charges_visit_id_idx on public.service_charges(visit_id);
create index if not exists service_charges_clinic_insurer_date_idx
  on public.service_charges(clinic_id,insurer_id,service_date)
  where insurer_id is not null;
commit;