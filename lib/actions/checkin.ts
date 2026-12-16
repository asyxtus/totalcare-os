// lib/actions/checkin.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

function friendlyError(label: string, genericMessage: string, err: { message?: string; code?: string } | null): { error: string } {
  console.error(`${label} failed:`, err)
  const message = err?.message ?? ''

  const known: Array<[string, string]> = [
    ['This patient already has an active visit in progress', 'Ce patient a déjà une visite en cours. Vérifiez la file d’attente avant de commencer une nouvelle visite.'],
    ['Appointment is invalid, cancelled, already used, or belongs to another patient/clinic', 'Ce rendez-vous est invalide, déjà utilisé, annulé ou ne correspond pas à ce patient.'],
    ['This appointment is too old to be used for check-in', 'Ce rendez-vous a dépassé sa fenêtre de validité de 24 heures.'],
    ['The selected consultation type does not match the appointment', 'Le type de consultation sélectionné ne correspond pas au rendez-vous.'],
    ['Appointment has an invalid financial entitlement', 'Le rendez-vous possède un avantage tarifaire invalide. Contactez un administrateur.'],
    ['This appointment financial entitlement has already been used or cancelled', 'L’avantage tarifaire de ce rendez-vous a déjà été utilisé ou annulé.'],
    ['This appointment financial entitlement is not active yet', 'L’avantage tarifaire n’est pas encore actif.'],
    ['This appointment financial entitlement has expired', 'L’avantage tarifaire de ce rendez-vous a expiré.'],
    ['The appointment could not be marked as arrived', 'Le rendez-vous n’a pas pu être marqué comme arrivé. Actualisez la page et réessayez.'],
    ['Service price', 'Le tarif de consultation sélectionné est introuvable ou inactif.'],
    ['Registering staff member is not active in this clinic', 'Votre compte n’est pas actif dans cette clinique.'],
    ['record "v_entitlement" is not assigned yet', 'La fonction de contrôle du rendez-vous n’est pas à jour. Exécutez la migration 149 puis réessayez.'],
    ['Could not find the function public.register_visit_with_charge', 'La base de données n’a pas encore la fonction de démarrage de visite à jour. Exécutez les migrations 147, 148 et 149.'],
    ['function public.register_visit_with_charge', 'La fonction de démarrage de visite n’est pas synchronisée avec l’application. Vérifiez les migrations 147–149.'],
  ]

  const match = known.find(([needle]) => message.toLowerCase().includes(needle.toLowerCase()))
  if (match) return { error: match[1] }

  // Keep the unexpected RPC error visible during this migration rollout so
  // database failures can be diagnosed from the UI instead of collapsing into
  // the same generic message. The error text contains no patient data.
  if (label === 'register_visit_with_charge' && message) {
    return { error: `${genericMessage} Code${err?.code ? ` [${err.code}]` : ''}: ${message}` }
  }

  const detail = process.env.NODE_ENV !== 'production' && message ? ` (${message})` : ''
  return { error: `${genericMessage}${detail}` }
}

export async function startCheckIn(patientId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const visitReason = (formData.get('visit_reason') as string)?.trim()
  const servicePriceId = formData.get('service_price_id') as string
  const appointmentId = (formData.get('appointment_id') as string)?.trim()

  if (!servicePriceId) return { error: 'Sélectionnez un type de consultation.' }

  const { data: registerResult, error: registerError } = await supabase.rpc('register_visit_with_charge', {
    p_clinic_id: staff.clinicId,
    p_patient_id: patientId,
    p_visit_reason: visitReason || null,
    p_service_price_id: servicePriceId,
    p_registered_by: staff.staffId,
    p_appointment_id: appointmentId || null,
  })

  if (registerError || !registerResult?.[0]) {
    return friendlyError('register_visit_with_charge', 'Impossible de démarrer la visite. Réessayez.', registerError)
  }

  const { service_charge_id, visit_id } = registerResult[0]

  const { error: invoiceError } = await supabase.rpc('open_invoice_for_charge', {
    p_service_charge_id: service_charge_id,
    p_created_by: staff.staffId,
  })

  if (invoiceError) {
    return friendlyError(
      'open_invoice_for_charge',
      'Visite créée, mais la facture n\'a pas pu être ouverte. Contactez un administrateur.',
      invoiceError
    )
  }

  revalidatePath(`/patients/${patientId}`)
  revalidatePath('/reception')
  return { success: true, visitId: visit_id, serviceChargeId: service_charge_id }
}

export async function collectPaymentAndProceed(
  visitId: string,
  invoiceId: string,
  serviceChargeId: string,
  amount: number,
  formData: FormData,
  operationId: string,
) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  const method = String(formData.get('payment_method') || 'cash')
  const providerRef = String(formData.get('provider_transaction_ref') || '').trim()

  if (!visitId || !invoiceId || !serviceChargeId || !operationId) return { error: 'Visite, facture et identifiant de paiement requis.' }
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Montant invalide.' }
  if (!['cash', 'momo', 'orange_money'].includes(method)) return { error: 'Mode de paiement non pris en charge.' }

  const { data: invoice, error: invoiceError } = await supabase
    .from('invoices')
    .select('patient_id, invoice_items(service_charge_id)')
    .eq('id', invoiceId)
    .eq('visit_id', visitId)
    .maybeSingle()

  if (invoiceError || !invoice) return friendlyError('collectPaymentAndProceed', 'Facture introuvable pour cette visite.', invoiceError)
  const invoiceChargeIds = new Set((invoice.invoice_items ?? []).map((item: any) => item.service_charge_id))
  if (!invoiceChargeIds.has(serviceChargeId)) return { error: 'Les frais de consultation ne correspondent pas à cette facture.' }

  const splits = [{ method, amount, provider_transaction_ref: providerRef || null }]
  let paymentId: string | null = null
  const { data: atomicPaymentId, error: atomicPaymentError } = await supabase.rpc('collect_patient_payment', {
    p_patient_id: invoice.patient_id,
    p_service_charge_ids: [serviceChargeId],
    p_total_amount_xaf: amount,
    p_splits: splits,
    p_operation_id: operationId,
  })

  if (!atomicPaymentError) {
    paymentId = atomicPaymentId as string
  } else {
    const missingAtomicRpc =
      atomicPaymentError.code === 'PGRST202' ||
      atomicPaymentError.code === '42883' ||
      /could not find the function public\.collect_patient_payment|function public\.collect_patient_payment.*does not exist/i.test(atomicPaymentError.message ?? '')

    if (!missingAtomicRpc) {
      return friendlyError('collect_patient_payment', 'Le paiement n\'a pas pu être enregistré. Réessayez.', atomicPaymentError)
    }

    // Compatibility path for databases that have not yet applied migration 186.
    // create_payment is the pre-186 invoice payment RPC. It is deliberately
    // attempted only when PostgREST confirms that the newer RPC is unavailable.
    const { data: legacyPaymentId, error: legacyPaymentError } = await supabase.rpc('create_payment', {
      p_invoice_id: invoiceId,
      p_total_amount_xaf: amount,
      p_received_by: staff.staffId,
      p_splits: splits,
    })
    if (legacyPaymentError || !legacyPaymentId) {
      return friendlyError('create_payment', 'Le paiement n\'a pas pu être enregistré. Réessayez.', legacyPaymentError)
    }
    paymentId = legacyPaymentId as string
  }

  const { error: advanceError } = await supabase.rpc('advance_past_reception', {
    p_visit_id: visitId,
    p_staff_id: staff.staffId,
  })
  if (advanceError) {
    // The payment has already been committed. Do not invite the cashier to
    // submit it again; the visit can be advanced from the paid-visit recovery
    // state after refresh.
    console.error('advance_past_reception failed after payment was recorded:', advanceError)
  }

  revalidatePath(`/patients/${invoice.patient_id}`)
  revalidatePath('/billing')
  revalidatePath('/reception')
  revalidatePath('/dashboard')
  return { success: true, paymentId: paymentId as string }
}

export async function proceedPastGateOnly(visitId: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  const { error } = await supabase.rpc('advance_registered_visit_to_triage', { p_visit_id: visitId, p_staff_id: staff.staffId })
  if (error) return friendlyError('advance_registered_visit_to_triage', 'Impossible de continuer vers le triage. Vérifiez que la migration 187 est appliquée.', error)
  redirect('/dashboard')
}

export async function flagEmergencyAndProceed(visitId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  const reason = (formData.get('emergency_reason') as string)?.trim()
  if (!reason) return { error: 'Un motif est requis pour signaler une urgence.' }
  const { error: flagError } = await supabase.rpc('flag_visit_emergency', { p_visit_id: visitId, p_flagged_by: staff.staffId, p_reason: reason })
  if (flagError) return friendlyError('flag_visit_emergency', 'Impossible de signaler l\'urgence. Réessayez.', flagError)
  const { error: advanceError } = await supabase.rpc('advance_past_reception', { p_visit_id: visitId, p_staff_id: staff.staffId })
  if (advanceError) return friendlyError('advance_past_reception', 'Urgence signalée, mais la visite n\'a pas pu avancer. Contactez un administrateur.', advanceError)
  redirect('/dashboard')
}
