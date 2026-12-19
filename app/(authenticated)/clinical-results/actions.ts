'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

async function requireClinicalRole() {
  const staff = await getCurrentStaff()
  if (!['admin', 'doctor', 'nurse'].includes(staff.role)) throw new Error('Not authorised')
  return { staff, supabase: await createClient() }
}

export async function assignResultAction(formData: FormData) {
  const { supabase } = await requireClinicalRole()
  const workItemId = String(formData.get('work_item_id') || '')
  const assigneeId = String(formData.get('assignee_id') || '')
  const { error } = await supabase.rpc('assign_abnormal_result_work_item', {
    p_work_item_id: workItemId,
    p_assignee_id: assigneeId || null,
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-results')
}

export async function reviewResultAction(formData: FormData) {
  const { supabase } = await requireClinicalRole()
  const { error } = await supabase.rpc('review_abnormal_result_work_item_v2', {
    p_work_item_id: String(formData.get('work_item_id') || ''),
    p_interpretation: String(formData.get('interpretation') || ''),
    p_action_plan: String(formData.get('action_plan') || ''),
    p_action_required: String(formData.get('action_required') || 'true') === 'true',
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-results')
}

export async function recordResultContactAction(formData: FormData) {
  const { supabase } = await requireClinicalRole()
  const { error } = await supabase.rpc('record_abnormal_result_contact', {
    p_work_item_id: String(formData.get('work_item_id') || ''),
    p_method: String(formData.get('method') || 'phone'),
    p_outcome: String(formData.get('outcome') || 'no_answer'),
    p_notes: String(formData.get('notes') || ''),
    p_next_attempt_at: null,
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-results')
}

export async function closeResultAction(formData: FormData) {
  const { supabase } = await requireClinicalRole()
  const declined = String(formData.get('closure_type') || '') === 'patient_declined_care'
    || formData.has('refusal_details')
  const { error } = await supabase.rpc('close_abnormal_result_work_item_v2', {
    p_work_item_id: String(formData.get('work_item_id') || ''),
    p_closure_type: declined ? 'patient_declined_care' : 'completed',
    p_action_completion_notes: String(formData.get('action_completion_notes') || ''),
    p_refusal_details: String(formData.get('refusal_details') || ''),
    p_clinical_outcome: String(formData.get('clinical_outcome') || ''),
    p_risks_explained: String(formData.get('risks_explained') || ''),
    p_safety_netting: String(formData.get('safety_netting') || ''),
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-results')
}

export async function waiveResultCommunicationAction(formData: FormData) {
  const { supabase } = await requireClinicalRole()
  const { error } = await supabase.rpc('mark_abnormal_result_communication_not_required', {
    p_work_item_id: String(formData.get('work_item_id') || ''),
    p_reason: String(formData.get('reason') || ''),
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-results')
}
