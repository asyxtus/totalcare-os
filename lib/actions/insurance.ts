// lib/actions/insurance.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'
import { randomUUID } from 'node:crypto'

function friendlyError(label: string, generic: string, err: { message?: string } | null) {
  console.error(`${label} failed:`, err)
  const detail = process.env.NODE_ENV !== 'production' && err?.message ? ` (${err.message})` : ''
  return { error: `${generic}${detail}` }
}

export async function createInsurerAction(formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const name = (formData.get('name') as string)?.trim()
  const payerType = formData.get('payer_type') as string
  const coveragePct = formData.get('coverage_percentage') as string

  if (!name) return { error: 'Le nom est requis.' }
  if (!coveragePct || parseFloat(coveragePct) <= 0 || parseFloat(coveragePct) > 100) {
    return { error: 'Le pourcentage de couverture doit être entre 1 et 100.' }
  }

  const { error } = await supabase.from('insurers').insert({
    clinic_id: staff.clinicId,
    name,
    payer_type: payerType,
    coverage_percentage: parseFloat(coveragePct),
    contact_name: (formData.get('contact_name') as string)?.trim() || null,
    phone: (formData.get('phone') as string)?.trim() || null,
    email: (formData.get('email') as string)?.trim() || null,
    address: (formData.get('address') as string)?.trim() || null,
  })

  if (error) return friendlyError('createInsurer', 'Impossible de créer cet assureur.', error)

  revalidatePath('/billing')
  revalidatePath('/patients/new')
  return { success: true }
}

export async function addPatientInsuranceAction(patientId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const insurerId = String(formData.get('insurer_id') ?? '').trim()
  const policyNumber = String(formData.get('policy_number') ?? '').trim()
  const policyholderName = String(formData.get('policyholder_name') ?? '').trim()
  const contractPlanId = String(formData.get('contract_plan_id') ?? '').trim() || null
  const coverageStartDate = String(formData.get('coverage_start_date') ?? '').trim()
  const coverageEndDate = String(formData.get('coverage_end_date') ?? '').trim() || null

  if (!insurerId) return { error: 'Select an insurer.' }
  if (!policyNumber) return { error: 'Policy number is required.' }
  if (!coverageStartDate || !/^\\d{4}-\\d{2}-\\d{2}$/.test(coverageStartDate)) return { error: 'Enter a valid coverage start date.' }
  if (coverageEndDate && (!/^\\d{4}-\\d{2}-\\d{2}$/.test(coverageEndDate) || coverageEndDate < coverageStartDate)) {
    return { error: 'Coverage end date cannot precede its start date.' }
  }

  const { error } = await supabase.rpc('enroll_patient_insurance_policy', {
    p_patient_id: patientId,
    p_insurer_id: insurerId,
    p_policy_number: policyNumber,
    p_policyholder_name: policyholderName || null,
    p_contract_plan_id: contractPlanId,
    p_coverage_start_date: coverageStartDate,
    p_coverage_end_date: coverageEndDate,
  })

  if (error) return friendlyError('enroll_patient_insurance_policy', 'Unable to save this insurance policy.', error)
  revalidatePath('/billing')
  revalidatePath(`/patients/${patientId}`)
  return { success: true }
}

export async function createClaimAction(insurerId: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const { error } = await supabase.rpc('create_insurance_claim', {
    p_clinic_id: staff.clinicId,
    p_insurer_id: insurerId,
    p_created_by: staff.staffId,
  })

  if (error) return friendlyError('create_insurance_claim', 'Impossible de créer cette réclamation.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function submitClaimAction(claimId: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const { error } = await supabase.rpc('submit_insurance_claim', {
    p_clinic_id: staff.clinicId,
    p_claim_id: claimId,
    p_submitted_by: staff.staffId,
  })

  if (error) return friendlyError('submit_insurance_claim', 'Impossible de soumettre cette réclamation.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function updateClaimStatusAction(claimId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const status = formData.get('status') as string
  const totalApproved = formData.get('total_approved_xaf') as string
  const notes = (formData.get('notes') as string)?.trim()

  const { error } = await supabase.rpc('update_claim_status', {
    p_clinic_id: staff.clinicId,
    p_claim_id: claimId,
    p_status: status,
    p_updated_by: staff.staffId,
    p_total_approved_xaf: totalApproved ? parseFloat(totalApproved) : null,
    p_notes: notes || null,
  })

  if (error) return friendlyError('update_claim_status', 'Impossible de mettre à jour cette réclamation.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function recordClaimPaymentAction(claimId: string, formData: FormData, operationId?: string) {
  await getCurrentStaff()
  const supabase = await createClient()

  const amount = Number(formData.get('amount_received_xaf'))
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Montant invalide.' }

  const { data, error } = await supabase.rpc('record_insurance_claim_payment', {
    p_claim_id: claimId,
    p_amount_received_xaf: amount,
    p_operation_id: operationId || randomUUID(),
  })

  if (error) return friendlyError('record_insurance_claim_payment', 'Impossible d\'enregistrer ce paiement.', error)

  revalidatePath('/billing')
  return { success: true, paymentId: data as string }
}

export async function resolveInsuranceAuthorizationAction(
  serviceChargeId: string,
  decision: 'approved' | 'partially_approved' | 'denied',
  authorizedAmount: number,
  insurerReference: string,
  notes: string,
) {
  await getCurrentStaff()
  const supabase = await createClient()
  if (!serviceChargeId) return { error: 'Service charge is required.' }
  if (!Number.isFinite(authorizedAmount) || authorizedAmount < 0) return { error: 'Authorized amount is invalid.' }
  const { data, error } = await supabase.rpc('resolve_insurance_authorization', {
    p_service_charge_id: serviceChargeId,
    p_decision: decision,
    p_authorized_amount_xaf: authorizedAmount,
    p_insurer_reference: insurerReference.trim() || null,
    p_notes: notes.trim() || null,
  })
  if (error) return friendlyError('resolve_insurance_authorization', 'Unable to resolve pre-authorisation.', error)
  revalidatePath('/billing')
  return { success: true, authorizationId: data as string }
}
