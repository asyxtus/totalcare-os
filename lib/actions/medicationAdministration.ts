'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'

export async function recordMedicationAdministrationAction(
  admissionId: string,
  prescriptionItemId: string,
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

  if (!['administered', 'refused', 'missed'].includes(status)) {
    return { error: 'Select a valid medication administration status.' }
  }
  if (status === 'administered' && (!dose || !route)) {
    return { error: 'Record the actual dose and route administered.' }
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
  })

  if (error) {
    console.error('record_medication_administration failed:', error)
    return { error: error.message || 'Unable to record this medication administration.' }
  }

  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}
