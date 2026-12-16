-- 192: replace broad ALL policies with command-specific write policies.
-- SELECT policies already exist for all 28 tables; the old ALL policies
-- duplicated SELECT evaluation. These policies preserve the original
-- USING/WITH CHECK predicates for INSERT, UPDATE, and DELETE.
begin;
drop policy app_settings_write on public.app_settings;
create policy tc_write_app_settings_insert on public.app_settings for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_app_settings_update on public.app_settings for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_app_settings_delete on public.app_settings for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy batches_write on public.batches;
create policy tc_write_batches_insert on public.batches for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_batches_update on public.batches for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_batches_delete on public.batches for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
drop policy beds_write on public.beds;
create policy tc_write_beds_insert on public.beds for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role]))));
create policy tc_write_beds_update on public.beds for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role]))));
create policy tc_write_beds_delete on public.beds for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role]))));
drop policy cashier_shifts_write on public.cashier_shifts;
create policy tc_write_cashier_shifts_insert on public.cashier_shifts for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_cashier_shifts_update on public.cashier_shifts for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_cashier_shifts_delete on public.cashier_shifts for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
drop policy clinic_lab_panels_write on public.clinic_lab_panels;
create policy tc_write_clinic_lab_panels_insert on public.clinic_lab_panels for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_clinic_lab_panels_update on public.clinic_lab_panels for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_clinic_lab_panels_delete on public.clinic_lab_panels for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy clinic_lab_tests_write on public.clinic_lab_tests;
create policy tc_write_clinic_lab_tests_insert on public.clinic_lab_tests for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_clinic_lab_tests_update on public.clinic_lab_tests for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_clinic_lab_tests_delete on public.clinic_lab_tests for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy thresholds_write on public.clinical_thresholds;
create policy tc_write_clinical_thresholds_insert on public.clinical_thresholds for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_clinical_thresholds_update on public.clinical_thresholds for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_clinical_thresholds_delete on public.clinical_thresholds for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy consultation_followup_policies_admin_write on public.consultation_followup_policies;
create policy tc_write_consultation_followup_policies_insert on public.consultation_followup_policies for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_consultation_followup_policies_update on public.consultation_followup_policies for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_consultation_followup_policies_delete on public.consultation_followup_policies for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy consultation_templates_write on public.consultation_templates;
create policy tc_write_consultation_templates_insert on public.consultation_templates for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_consultation_templates_update on public.consultation_templates for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_consultation_templates_delete on public.consultation_templates for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy consultations_write on public.consultations;
create policy tc_write_consultations_insert on public.consultations for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role]))));
create policy tc_write_consultations_update on public.consultations for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role]))));
create policy tc_write_consultations_delete on public.consultations for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role]))));
drop policy controlled_drug_thresholds_write on public.controlled_drug_review_thresholds;
create policy tc_write_controlled_drug_review_thresholds_insert on public.controlled_drug_review_thresholds for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_controlled_drug_review_thresholds_update on public.controlled_drug_review_thresholds for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_controlled_drug_review_thresholds_delete on public.controlled_drug_review_thresholds for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy imaging_catalog_admin_write on public.imaging_catalog;
create policy tc_write_imaging_catalog_insert on public.imaging_catalog for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_imaging_catalog_update on public.imaging_catalog for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_imaging_catalog_delete on public.imaging_catalog for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy insurance_claims_write on public.insurance_claims;
create policy tc_write_insurance_claims_insert on public.insurance_claims for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_insurance_claims_update on public.insurance_claims for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'billing_clerk'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_insurance_claims_delete on public.insurance_claims for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'billing_clerk'::staff_role]))));
drop policy insurers_write on public.insurers;
create policy tc_write_insurers_insert on public.insurers for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_insurers_update on public.insurers for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_insurers_delete on public.insurers for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
drop policy lab_order_items_write on public.lab_order_items;
create policy tc_write_lab_order_items_insert on public.lab_order_items for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'lab_technician'::staff_role]))));
create policy tc_write_lab_order_items_update on public.lab_order_items for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'lab_technician'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'lab_technician'::staff_role]))));
create policy tc_write_lab_order_items_delete on public.lab_order_items for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'lab_technician'::staff_role]))));
drop policy lab_results_write on public.lab_results;
create policy tc_write_lab_results_insert on public.lab_results for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'lab_technician'::staff_role]))));
create policy tc_write_lab_results_update on public.lab_results for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'lab_technician'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'lab_technician'::staff_role]))));
create policy tc_write_lab_results_delete on public.lab_results for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'lab_technician'::staff_role]))));
drop policy patient_insurance_write on public.patient_insurance;
create policy tc_write_patient_insurance_insert on public.patient_insurance for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_patient_insurance_update on public.patient_insurance for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_patient_insurance_delete on public.patient_insurance for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
drop policy pos_sales_write on public.pos_sales;
create policy tc_write_pos_sales_insert on public.pos_sales for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_pos_sales_update on public.pos_sales for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
create policy tc_write_pos_sales_delete on public.pos_sales for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role, 'receptionist'::staff_role, 'billing_clerk'::staff_role]))));
drop policy prescription_items_write on public.prescription_items;
create policy tc_write_prescription_items_insert on public.prescription_items for insert to public with check (((EXISTS ( SELECT 1
   FROM prescriptions p
  WHERE ((p.id = prescription_items.prescription_id) AND (p.clinic_id = current_staff_clinic_id())))) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_prescription_items_update on public.prescription_items for update to public using (((EXISTS ( SELECT 1
   FROM prescriptions p
  WHERE ((p.id = prescription_items.prescription_id) AND (p.clinic_id = current_staff_clinic_id())))) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role])))) with check (((EXISTS ( SELECT 1
   FROM prescriptions p
  WHERE ((p.id = prescription_items.prescription_id) AND (p.clinic_id = current_staff_clinic_id())))) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_prescription_items_delete on public.prescription_items for delete to public using (((EXISTS ( SELECT 1
   FROM prescriptions p
  WHERE ((p.id = prescription_items.prescription_id) AND (p.clinic_id = current_staff_clinic_id())))) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role]))));
drop policy prescriptions_write on public.prescriptions;
create policy tc_write_prescriptions_insert on public.prescriptions for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_prescriptions_update on public.prescriptions for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_prescriptions_delete on public.prescriptions for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'doctor'::staff_role, 'pharmacist'::staff_role]))));
drop policy products_write on public.products;
create policy tc_write_products_insert on public.products for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_products_update on public.products for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_products_delete on public.products for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
drop policy purchase_order_items_write on public.purchase_order_items;
create policy tc_write_purchase_order_items_insert on public.purchase_order_items for insert to public with check ((EXISTS ( SELECT 1
   FROM purchase_orders po
  WHERE ((po.id = purchase_order_items.purchase_order_id) AND (po.clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))))));
create policy tc_write_purchase_order_items_update on public.purchase_order_items for update to public using ((EXISTS ( SELECT 1
   FROM purchase_orders po
  WHERE ((po.id = purchase_order_items.purchase_order_id) AND (po.clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role])))))) with check ((EXISTS ( SELECT 1
   FROM purchase_orders po
  WHERE ((po.id = purchase_order_items.purchase_order_id) AND (po.clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))))));
create policy tc_write_purchase_order_items_delete on public.purchase_order_items for delete to public using ((EXISTS ( SELECT 1
   FROM purchase_orders po
  WHERE ((po.id = purchase_order_items.purchase_order_id) AND (po.clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))))));
drop policy purchase_orders_write on public.purchase_orders;
create policy tc_write_purchase_orders_insert on public.purchase_orders for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_purchase_orders_update on public.purchase_orders for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_purchase_orders_delete on public.purchase_orders for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
drop policy service_prices_write on public.service_prices;
create policy tc_write_service_prices_insert on public.service_prices for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_service_prices_update on public.service_prices for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_service_prices_delete on public.service_prices for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy staff_write on public.staff;
create policy tc_write_staff_insert on public.staff for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_staff_update on public.staff for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
create policy tc_write_staff_delete on public.staff for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = 'admin'::staff_role)));
drop policy staff_secondary_roles_write on public.staff_secondary_roles;
create policy tc_write_staff_secondary_roles_insert on public.staff_secondary_roles for insert to public with check (((current_staff_role() = 'admin'::staff_role) AND (staff_id IN ( SELECT staff.id
   FROM staff
  WHERE (staff.clinic_id = current_staff_clinic_id())))));
create policy tc_write_staff_secondary_roles_update on public.staff_secondary_roles for update to public using (((current_staff_role() = 'admin'::staff_role) AND (staff_id IN ( SELECT staff.id
   FROM staff
  WHERE (staff.clinic_id = current_staff_clinic_id()))))) with check (((current_staff_role() = 'admin'::staff_role) AND (staff_id IN ( SELECT staff.id
   FROM staff
  WHERE (staff.clinic_id = current_staff_clinic_id())))));
create policy tc_write_staff_secondary_roles_delete on public.staff_secondary_roles for delete to public using (((current_staff_role() = 'admin'::staff_role) AND (staff_id IN ( SELECT staff.id
   FROM staff
  WHERE (staff.clinic_id = current_staff_clinic_id())))));
drop policy suppliers_write on public.suppliers;
create policy tc_write_suppliers_insert on public.suppliers for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_suppliers_update on public.suppliers for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
create policy tc_write_suppliers_delete on public.suppliers for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'pharmacist'::staff_role]))));
drop policy wards_write on public.wards;
create policy tc_write_wards_insert on public.wards for insert to public with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role]))));
create policy tc_write_wards_update on public.wards for update to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role])))) with check (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role]))));
create policy tc_write_wards_delete on public.wards for delete to public using (((clinic_id = current_staff_clinic_id()) AND (current_staff_role() = ANY (ARRAY['admin'::staff_role, 'nurse'::staff_role]))));
-- These two UPDATE policies are subsets of the corresponding ALL policies
-- and therefore do not narrow access. Their predicates were checked against
-- the replacement UPDATE policies above; remove the redundant permissive copies.
drop policy staff_admin_update_role_status on public.staff;
drop policy wards_admin_update_rate on public.wards;
commit;
