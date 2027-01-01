// lib/actions/inpatientCare.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'

function friendlyError(label: string, generic: string, err: { message?: string } | null) {
  console.error(`${label} failed:`, err)
  const detail = process.env.NODE_ENV !== 'production' && err?.message ? ` (${err.message})` : ''
  return { error: `${generic}${detail}` }
}

export async function recordRoundNoteAction(admissionId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const note = (formData.get('note') as string)?.trim()
  const roundType = (formData.get('round_type') as string) || 'doctor_round'
  if (!note) return { error: 'La note ne peut pas être vide.' }

  const { error } = await supabase.rpc('record_inpatient_note', {
    p_clinic_id: staff.clinicId,
    p_admission_id: admissionId,
    p_recorded_by: staff.staffId,
    p_note: note,
    p_round_type: roundType,
  })

  if (error) return friendlyError('record_inpatient_note', 'Impossible d\'enregistrer cette note.', error)

  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}

export async function createInpatientPrescriptionAction(admissionId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const rawItems = formData.get('items_json')
  let submittedItems: any[] = []
  if (typeof rawItems === 'string' && rawItems.trim()) {
    try {
      const parsed = JSON.parse(rawItems)
      if (!Array.isArray(parsed)) return { error: 'La liste des médicaments est invalide.' }
      submittedItems = parsed
    } catch {
      return { error: 'Impossible de lire la liste des médicaments.' }
    }
  } else {
    // Backward compatibility for older clients still submitting one item.
    submittedItems = [{
      product_id: formData.get('product_id'),
      freetext_name: formData.get('freetext_name'),
      dose: formData.get('dose'),
      route: formData.get('route'),
      frequency: formData.get('frequency'),
      duration_days: formData.get('duration_days'),
      instructions: formData.get('instructions'),
      quantity: formData.get('quantity'),
    }]
  }

  if (submittedItems.length === 0) return { error: 'Ajoutez au moins un médicament.' }
  if (submittedItems.length > 30) return { error: 'Une ordonnance ne peut pas contenir plus de 30 médicaments.' }

  const items = []
  for (let index = 0; index < submittedItems.length; index++) {
    const row = submittedItems[index] ?? {}
    const productId = typeof row.product_id === 'string' ? row.product_id.trim() : ''
    const freetextName = typeof row.freetext_name === 'string' ? row.freetext_name.trim() : ''
    const quantity = Number.parseInt(String(row.quantity ?? ''), 10)
    const durationDays = row.duration_days === '' || row.duration_days == null
      ? null
      : Number.parseInt(String(row.duration_days), 10)
    const administrationQuantity = Number(row.administration_quantity)
    const administrationUnit = typeof row.administration_unit === 'string' ? row.administration_unit.trim() : ''
    const frequency = typeof row.frequency === 'string' ? row.frequency.trim() : ''
    const isPrn = /prn|as needed|au besoin/i.test(frequency)
    const rawScheduledTimes: unknown[] = Array.isArray(row.scheduled_times)
      ? row.scheduled_times as unknown[]
      : typeof row.scheduled_times === 'string'
        ? row.scheduled_times.split(',')
        : []
    const normalizedScheduledTimes: string[] = rawScheduledTimes
      .map((value: unknown): string => String(value).trim())
      .filter((value: string): value is string => value.length > 0)
    const scheduledTimes: string[] = Array.from(new Set<string>(normalizedScheduledTimes))
    const scheduleStartDate = typeof row.schedule_start_date === 'string' ? row.schedule_start_date.trim() : ''

    if (!productId && !freetextName) return { error: `Médicament ${index + 1} : choisissez un produit ou saisissez un nom.` }
    if (!Number.isInteger(quantity) || quantity <= 0) return { error: `Médicament ${index + 1} : quantité de stock invalide.` }
    if (durationDays !== null && (!Number.isInteger(durationDays) || durationDays <= 0 || durationDays > 90)) return { error: `Médicament ${index + 1} : durée invalide (1 à 90 jours).` }
    if (!Number.isFinite(administrationQuantity) || administrationQuantity <= 0 || !administrationUnit) return { error: `Médicament ${index + 1} : dose administrée par prise et unité requises.` }
    if (scheduledTimes.length > 8 || scheduledTimes.some((time: string) => !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))) return { error: `Médicament ${index + 1} : horaires invalides (HH:MM, 24 h).` }
    if (scheduledTimes.length > 0 && (!durationDays || !/^\\d{4}-\\d{2}-\\d{2}$/.test(scheduleStartDate))) return { error: `Médicament ${index + 1} : date de début et durée requises pour planifier les prises.` }
    if (frequency && !isPrn && scheduledTimes.length === 0) return { error: `Médicament ${index + 1} : ajoutez les heures de prise ou indiquez explicitement PRN / si besoin.` }

    items.push({
      product_id: productId,
      freetext_name: freetextName,
      dose: typeof row.dose === 'string' ? row.dose.trim() : '',
      route: typeof row.route === 'string' ? row.route.trim() : 'PO',
      frequency,
      duration_days: durationDays == null ? '' : String(durationDays),
      administration_quantity: administrationQuantity,
      administration_unit: administrationUnit,
      scheduled_times: scheduledTimes.length > 0 ? scheduledTimes : null,
      schedule_start_date: scheduledTimes.length > 0 ? scheduleStartDate : '',
      instructions: typeof row.instructions === 'string' ? row.instructions.trim() : '',
      quantity,
    })
  }

  const { error } = await supabase.rpc('create_inpatient_prescription', {
    p_clinic_id: staff.clinicId,
    p_admission_id: admissionId,
    p_prescribed_by: staff.staffId,
    p_items: items,
  })

  if (error) return friendlyError('create_inpatient_prescription', 'Impossible d\'envoyer cette prescription à la pharmacie.', error)

  revalidatePath(`/admissions/${admissionId}/care`)
  revalidatePath('/pharmacy/dispensing')
  revalidatePath('/pharmacy')
  return { success: true, itemCount: items.length }
}

export async function orderInpatientLabAction(admissionId: string, visitId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const itemType = formData.get('item_type') as string
  const catalogId = formData.get('catalog_id') as string
  const externalName = (formData.get('external_name') as string)?.trim()

  if (itemType !== 'external' && !catalogId) return { error: 'Sélectionnez un test.' }
  if (itemType === 'external' && !externalName) return { error: 'Indiquez le nom du test externe.' }

  const items = itemType === 'panel'
    ? [{ type: 'panel', panel_id: catalogId }]
    : itemType === 'individual_test'
    ? [{ type: 'individual_test', catalog_id: catalogId }]
    : [{ type: 'external', name: externalName }]

  const { error } = await supabase.rpc('create_lab_order', {
    p_clinic_id: staff.clinicId,
    p_visit_id: visitId,
    p_ordered_by: staff.staffId,
    p_items: items,
  })

  if (error) return friendlyError('create_lab_order', 'Impossible de commander cet examen.', error)

  revalidatePath(`/admissions/${admissionId}/care`)
  revalidatePath('/laboratory')
  return { success: true }
}

export async function recordVitalSignsAction(admissionId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const toIntOrNull = (v: FormDataEntryValue | null) => v && v !== '' ? parseInt(v as string, 10) : null
  const toFloatOrNull = (v: FormDataEntryValue | null) => v && v !== '' ? parseFloat(v as string) : null

  const { error } = await supabase.rpc('record_vital_signs', {
    p_clinic_id: staff.clinicId,
    p_admission_id: admissionId,
    p_recorded_by: staff.staffId,
    p_bp_systolic: toIntOrNull(formData.get('bp_systolic')),
    p_bp_diastolic: toIntOrNull(formData.get('bp_diastolic')),
    p_heart_rate: toIntOrNull(formData.get('heart_rate')),
    p_temperature_celsius: toFloatOrNull(formData.get('temperature_celsius')),
    p_respiratory_rate: toIntOrNull(formData.get('respiratory_rate')),
    p_oxygen_saturation: toIntOrNull(formData.get('oxygen_saturation')),
    p_notes: (formData.get('notes') as string)?.trim() || null,
  })

  if (error) return friendlyError('record_vital_signs', 'Impossible d\'enregistrer ces signes vitaux.', error)

  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}

export async function issueInpatientMedicationAction(
  admissionId: string,
  prescriptionItemId: string,
  formData: FormData,
) {
  const staff = await getCurrentStaff()
  if (!['admin', 'pharmacist', 'nurse'].includes(staff.role)) {
    return { error: 'You are not authorized to issue inpatient medication.' }
  }

  const supabase = await createClient()
  const locationId = String(formData.get('location_id') || '')
  const quantity = Number(formData.get('quantity'))
  const reason = String(formData.get('reason') || '').trim()
  const witnessId = String(formData.get('witness_id') || '').trim() || null

  if (!locationId) return { error: 'Select a ward or emergency stock location.' }
  if (!Number.isInteger(quantity) || quantity <= 0) return { error: 'Issue quantity must be a positive whole number.' }

  const { data, error } = await supabase.rpc('issue_inpatient_medication_from_location', {
    p_admission_id: admissionId,
    p_prescription_item_id: prescriptionItemId,
    p_location_id: locationId,
    p_quantity: quantity,
    p_reason: reason || null,
    p_witness_id: witnessId,
  })

  if (error) return friendlyError('issue_inpatient_medication_from_location', 'Unable to issue this medication from ward stock.', error)

  revalidatePath(`/admissions/${admissionId}/care`)
  revalidatePath('/pharmacy/ward-stock')
  revalidatePath('/pharmacy/dispensing')
  revalidatePath('/pharmacy')
  return { success: true, issue: data }
}

export async function recordMedicationAdministrationAction(admissionId: string, prescriptionItemId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  if (!['admin', 'nurse', 'doctor'].includes(staff.role)) return { error: 'You are not authorized to record medication administration.' }
  const supabase = await createClient()
  const status = String(formData.get('status') || '')
  const notes = String(formData.get('notes') || '').trim()
  const dose = String(formData.get('administered_dose') || '').trim()
  const route = String(formData.get('administered_route') || '').trim()
  const quantity = Number(formData.get('administration_quantity'))
  const unit = String(formData.get('administration_unit') || '').trim()
  const scheduleId = String(formData.get('schedule_id') || '').trim() || null
  if (!['administered', 'refused', 'missed'].includes(status)) return { error: 'Select a valid administration status.' }
  if (status === 'administered' && (!dose || !route || !Number.isFinite(quantity) || quantity <= 0 || !unit)) return { error: 'Record the actual dose, route, quantity and unit.' }
  if (status !== 'administered' && notes.length < 3) return { error: 'A reason is required for a refused or missed dose.' }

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
  if (error) return friendlyError('record_medication_administration', 'Impossible d\'enregistrer cette administration.', error)
  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}

export async function recordCareTaskAction(admissionId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const task = (formData.get('task_description') as string)?.trim()
  if (!task) return { error: 'La description de la tâche est requise.' }

  const { error } = await supabase.rpc('record_care_task', {
    p_clinic_id: staff.clinicId,
    p_admission_id: admissionId,
    p_completed_by: staff.staffId,
    p_task_description: task,
  })

  if (error) return friendlyError('record_care_task', 'Impossible d\'enregistrer cette tâche.', error)

  revalidatePath(`/admissions/${admissionId}/care`)
  return { success: true }
}
