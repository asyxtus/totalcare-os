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
    const administrationQuantity = Number(row.administration_quantity ?? 1)
    const administrationUnit = typeof row.administration_unit === 'string' && row.administration_unit.trim() ? row.administration_unit.trim() : 'unit'
    const frequency = typeof row.frequency === 'string' ? row.frequency.trim() : ''
    if (!productId && !freetextName) return { error: `Médicament ${index + 1} : choisissez un produit ou saisissez un nom.` }
    if (!Number.isInteger(quantity) || quantity <= 0) return { error: `Médicament ${index + 1} : quantité de stock invalide.` }
    if (durationDays !== null && (!Number.isInteger(durationDays) || durationDays <= 0 || durationDays > 90)) return { error: `Médicament ${index + 1} : durée invalide (1 à 90 jours).` }
    if (!Number.isFinite(administrationQuantity) || administrationQuantity <= 0 || !administrationUnit) return { error: `Médicament ${index + 1} : dose administrée par prise et unité requises.` }

    items.push({
      product_id: productId,
      freetext_name: freetextName,
      dose: typeof row.dose === 'string' ? row.dose.trim() : '',
      route: typeof row.route === 'string' ? row.route.trim() : 'PO',
      frequency,
      duration_days: durationDays == null ? '' : String(durationDays),
      administration_quantity: administrationQuantity,
      administration_unit: administrationUnit,
      scheduled_times: null,
      schedule_start_date: '',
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

)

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
