'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export async function completeClinicalFollowUp(formData: FormData) {
  await getCurrentStaff()
  const supabase = await createClient()
  const obligationId = String(formData.get('obligation_id') ?? '')
  const visitId = String(formData.get('completed_visit_id') ?? '')
  const outcomeNotes = String(formData.get('outcome_notes') ?? '').trim()
  if (!obligationId || !visitId || outcomeNotes.length < 3) throw new Error('Select a completed return visit and document its outcome.')
  const { error } = await supabase.rpc('complete_clinical_follow_up', {
    p_obligation_id: obligationId,
    p_completed_visit_id: visitId,
    p_outcome_notes: outcomeNotes,
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-followups')
  revalidatePath('/patients/[id]', 'page')
}

export async function closeClinicalFollowUp(formData: FormData) {
  await getCurrentStaff()
  const supabase = await createClient()
  const obligationId = String(formData.get('obligation_id') ?? '')
  const terminalStatus = String(formData.get('terminal_status') ?? '')
  const closureReason = String(formData.get('closure_reason') ?? '').trim()
  if (!obligationId || !['cancelled', 'patient_declined'].includes(terminalStatus) || closureReason.length < 3) {
    throw new Error('Choose a valid closure outcome and document the reason.')
  }
  const { error } = await supabase.rpc('close_clinical_follow_up', {
    p_obligation_id: obligationId,
    p_terminal_status: terminalStatus,
    p_closure_reason: closureReason,
  })
  if (error) throw new Error(error.message)
  revalidatePath('/clinical-followups')
  revalidatePath('/patients/[id]', 'page')
}
