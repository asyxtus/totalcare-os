'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'

export async function recordMedicationAdministrationAction(
  admissionId: string,
  prescriptionItemId: string,
  scheduleId: string | null,
  formData: FormData,
) {
  const staff = await getCurrentStaff()
  if (!['admin', 'nurse', 'doctor'].includes(staff.role)) {
    return { error: 'You are not authorized to record medication administration.' }
  }

  const status = String(formData.get('status') || '')
  const notes = String(formData.get('notes') || '').trim()
  const dose = String(formData.get('administered_dose') || '').trim()
  const route = String(formData.get('administered_route') || '').trim()
  const quantity = Number(formData.get('administration_quantity'))
  const unit = String(formData.get('administration_unit') || '').trim()

  if (!['administered', 'refused', 'missed'].includes(status)) {
    return { error: 'Select a valid medication administration status.' }
  }
  if (status === 'administered' && (!dose || !route || !Number.isFinite(quantity) || quantity <= 0 || !unit)) {
    return { error: 'Record the actual dose, route, quantity and unit administered.' }
  }
  if (status !== 'administered' && notes.length < 3) {
    return { error: 'A reason is required for a refused or missed dose.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('record_medication_administration', {
    p_clinic_id: staff.clinicId,
    p_prescription_item_id: prescriptionItemId,
    p_admission_id: admissionId,
    p_administered_by: staff.staffId,
    p_status: status,
    p_notes: notes || null,
    p_administered_dose: dose || null,
    p_administered_route: route || null,
    p_schedule_id: scheduleId,
    p_administration_quantity: status === 'administered' ? quantity : null,
    p_administration_unit: status === 'administered' ? unit : null,
  })

  if (error) {
    console.error('record_medication_administration failed:', error)
    return { error: error.message || 'Unable to record this medication administration.' }
  }

  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}

export async function correctMedicationAdministrationAction(
  admissionId: string,
  administrationId: string,
  formData: FormData,
) {
  const staff = await getCurrentStaff()
  if (!['admin', 'doctor'].includes(staff.role)) {
    return { error: 'Only a doctor or administrator may correct a medication administration record.' }
  }

  const kind = String(formData.get('correction_kind') || '')
  const status = String(formData.get('corrected_status') || '')
  const dose = String(formData.get('corrected_dose') || '').trim()
  const route = String(formData.get('corrected_route') || '').trim()
  const quantity = Number(formData.get('corrected_quantity'))
  const unit = String(formData.get('corrected_unit') || '').trim()
  const notes = String(formData.get('corrected_notes') || '').trim()
  const reason = String(formData.get('reason') || '').trim()

  if (!['amend', 'void'].includes(kind)) return { error: 'Select amend or void.' }
  if (reason.length < 5) return { error: 'Enter a specific reason for this correction.' }
  if (kind === 'amend' && !['administered', 'refused', 'missed'].includes(status)) return { error: 'Select the corrected administration status.' }
  if (kind === 'amend' && status === 'administered' && (!dose || !route || !Number.isFinite(quantity) || quantity <= 0 || !unit)) {
    return { error: 'An administered correction requires the actual dose, route, quantity and unit.' }
  }
  if (kind === 'amend' && status !== 'administered' && notes.length < 3) {
    return { error: 'Enter a reason for the corrected refused or missed dose.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('correct_medication_administration', {
    p_clinic_id: staff.clinicId,
    p_administration_id: administrationId,
    p_corrected_by: staff.staffId,
    p_correction_kind: kind,
    p_corrected_status: kind === 'amend' ? status : null,
    p_corrected_dose: kind === 'amend' ? dose || null : null,
    p_corrected_route: kind === 'amend' ? route || null : null,
    p_corrected_quantity: kind === 'amend' && status === 'administered' ? quantity : null,
    p_corrected_unit: kind === 'amend' && status === 'administered' ? unit : null,
    p_corrected_notes: kind === 'amend' ? notes || null : null,
    p_reason: reason,
  })
  if (error) {
    console.error('correct_medication_administration failed:', error)
    return { error: error.message || 'Unable to save this correction.' }
  }

  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}

export async function correctInpatientPrescriptionPackageSnapshotAction(
  admissionId: string,
  prescriptionItemId: string,
  formData: FormData,
) {
  const staff = await getCurrentStaff()
  if (!['admin', 'doctor'].includes(staff.role)) {
    return { error: 'Only a doctor or administrator may correct an inpatient prescription package snapshot.' }
  }

  const contentQuantity = Number(formData.get('content_quantity'))
  const contentUnit = String(formData.get('content_unit') || '').trim()
  const administrationQuantity = Number(formData.get('administration_quantity'))
  const administrationUnit = String(formData.get('administration_unit') || '').trim()
  const reason = String(formData.get('reason') || '').trim()

  if (!Number.isFinite(contentQuantity) || contentQuantity <= 0 || !contentUnit) {
    return { error: 'Enter a valid package content quantity and unit.' }
  }
  if (!Number.isFinite(administrationQuantity) || administrationQuantity <= 0 || !administrationUnit) {
    return { error: 'Enter a valid per-dose quantity and unit.' }
  }
  if (contentUnit.toLowerCase() !== administrationUnit.toLowerCase()) {
    return { error: 'The per-dose unit must match the package-content unit.' }
  }
  if (reason.length < 5) return { error: 'Enter a specific reason for this prescription correction.' }

  const supabase = await createClient()
  const { error } = await supabase.rpc('correct_inpatient_prescription_package_snapshot', {
    p_clinic_id: staff.clinicId,
    p_prescription_item_id: prescriptionItemId,
    p_corrected_by: staff.staffId,
    p_content_quantity: contentQuantity,
    p_content_unit: contentUnit,
    p_administration_quantity: administrationQuantity,
    p_administration_unit: administrationUnit,
    p_reason: reason,
  })

  if (error) {
    console.error('correct_inpatient_prescription_package_snapshot failed:', error)
    return { error: error.message || 'Unable to correct this prescription package snapshot.' }
  }

  revalidatePath(`/admissions/${admissionId}/care`)
  revalidatePath('/pharmacy/products')
  return { success: true }
}
