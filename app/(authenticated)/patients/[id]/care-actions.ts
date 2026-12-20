'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

function requiredText(value: FormDataEntryValue | null, label: string, max = 2000) {
  const text = String(value ?? '').trim()
  if (text.length < 2 || text.length > max) throw new Error(label + ' is required.')
  return text
}

function optionalNumber(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const number = Number(text)
  if (!Number.isFinite(number)) throw new Error('Invalid numeric value.')
  return number
}

export async function submitPatientExperience(formData: FormData) {
  const staff = await getCurrentStaff()
  if (!['admin', 'receptionist', 'nurse', 'billing_clerk'].includes(staff.role)) throw new Error('Your role cannot record patient feedback.')
  const supabase = await createClient()
  const patientId = requiredText(formData.get('patient_id'), 'Patient')
  const visitId = requiredText(formData.get('visit_id'), 'Visit')
  if (formData.get('consent') !== 'on') throw new Error('Patient consent is required before recording feedback.')
  const overall = optionalNumber(formData.get('overall_rating'))
  if (overall === null || overall < 1 || overall > 5) throw new Error('Overall rating must be between 1 and 5.')

  const { data: visit } = await supabase.from('visits').select('id')
    .eq('id', visitId).eq('patient_id', patientId).eq('clinic_id', staff.clinicId)
    .in('status', ['discharged', 'admitted']).maybeSingle()
  if (!visit) throw new Error('Completed visit not found in this clinic.')

  const rating = (key: string) => {
    const value = optionalNumber(formData.get(key))
    if (value !== null && (value < 1 || value > 5)) throw new Error('Ratings must be between 1 and 5.')
    return value
  }
  const comments = String(formData.get('comments') ?? '').trim()
  if (comments.length > 2000) throw new Error('Comments are too long.')

  const { error } = await supabase.from('patient_experience_feedback').insert({
    clinic_id: staff.clinicId,
    patient_id: patientId,
    visit_id: visitId,
    overall_rating: overall,
    consent_confirmed: true,
    consent_recorded_at: new Date().toISOString(),
    waiting_rating: rating('waiting_rating'),
    communication_rating: rating('communication_rating'),
    cleanliness_rating: rating('cleanliness_rating'),
    comments: comments || null,
    channel: 'staff_assisted',
    recorded_by: staff.staffId,
  })
  if (error) {
    if (error.code === '23505') throw new Error('Feedback has already been recorded for this visit.')
    throw new Error(error.message)
  }
  revalidatePath('/dashboard')
  revalidatePath('/patients/' + patientId)
}

export async function addPatientChronicCondition(formData: FormData) {
  const staff = await getCurrentStaff()
  if (!['admin', 'doctor'].includes(staff.role)) throw new Error('Only a doctor or administrator can register a chronic condition.')
  const supabase = await createClient()
  const patientId = requiredText(formData.get('patient_id'), 'Patient')
  const conditionType = String(formData.get('condition_type') ?? '')
  if (!['hypertension', 'diabetes'].includes(conditionType)) throw new Error('Invalid chronic condition.')
  const targetSystolic = optionalNumber(formData.get('target_systolic')) ?? 140
  const targetDiastolic = optionalNumber(formData.get('target_diastolic')) ?? 90
  const targetHba1c = optionalNumber(formData.get('target_hba1c')) ?? 7
  if (targetSystolic < 70 || targetSystolic > 250 || targetDiastolic < 40 || targetDiastolic > 150 || targetHba1c < 4 || targetHba1c > 15) {
    throw new Error('One or more clinical targets are outside the permitted range.')
  }
  const { error } = await supabase.from('patient_chronic_conditions').insert({
    clinic_id: staff.clinicId,
    patient_id: patientId,
    condition_type: conditionType,
    diagnosis_code: String(formData.get('diagnosis_code') ?? '').trim() || null,
    diagnosed_at: String(formData.get('diagnosed_at') ?? '') || undefined,
    status: 'active',
    target_systolic: targetSystolic,
    target_diastolic: targetDiastolic,
    target_hba1c: targetHba1c,
    assigned_clinician_id: staff.staffId,
    created_by: staff.staffId,
  })
  if (error) {
    if (error.code === '23505') throw new Error('This condition is already registered. Update the existing registry entry instead of creating a duplicate.')
    throw new Error(error.message)
  }
  revalidatePath('/dashboard')
  revalidatePath('/patients/' + patientId)
}

export async function recordChronicCareAssessment(formData: FormData) {
  const staff = await getCurrentStaff()
  if (!['admin', 'doctor', 'nurse'].includes(staff.role)) throw new Error('Your role cannot record chronic-care measurements.')
  const supabase = await createClient()
  const patientId = requiredText(formData.get('patient_id'), 'Patient')
  const conditionId = requiredText(formData.get('condition_id'), 'Condition')
  const { data: condition } = await supabase.from('patient_chronic_conditions').select('id, condition_type')
    .eq('id', conditionId).eq('patient_id', patientId).eq('clinic_id', staff.clinicId).eq('status', 'active').maybeSingle()
  if (!condition) throw new Error('Active chronic condition not found in this clinic.')

  const systolic = optionalNumber(formData.get('systolic_bp'))
  const diastolic = optionalNumber(formData.get('diastolic_bp'))
  const hba1c = optionalNumber(formData.get('hba1c_pct'))
  if (systolic !== null && (systolic < 40 || systolic > 300)) throw new Error('Invalid systolic blood pressure.')
  if (diastolic !== null && (diastolic < 20 || diastolic > 200)) throw new Error('Invalid diastolic blood pressure.')
  if ((systolic === null) !== (diastolic === null)) throw new Error('Enter both systolic and diastolic blood pressure.')
  if (hba1c !== null && (hba1c < 3 || hba1c > 25)) throw new Error('Invalid HbA1c value.')
  if (systolic === null && hba1c === null) throw new Error('Enter an HbA1c measurement.')
  const notes = String(formData.get('notes') ?? '').trim()
  if (hba1c !== null && notes.length < 3) throw new Error('Document the source of this external HbA1c result.')

  const { error } = await supabase.from('chronic_care_assessments').insert({
    clinic_id: staff.clinicId,
    patient_chronic_condition_id: conditionId,
    patient_id: patientId,
    systolic_bp: systolic,
    diastolic_bp: diastolic,
    hba1c_pct: hba1c,
    notes: notes || null,
    recorded_by: staff.staffId,
  })
  if (error) throw new Error(error.message)
  revalidatePath('/dashboard')
  revalidatePath('/patients/' + patientId)
}
