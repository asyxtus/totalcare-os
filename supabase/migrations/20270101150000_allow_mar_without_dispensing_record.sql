-- Simple MAR entries may be recorded directly against a prescription.
-- A pharmacy dispensing record is linked when one exists, but is not mandatory.
alter table public.medication_administrations
  drop constraint if exists medication_administrations_administered_supply_required;

notify pgrst, 'reload schema';
