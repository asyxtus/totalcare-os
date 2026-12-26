// lib/actions/billing.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'
import { randomUUID } from 'node:crypto'

function friendlyError(label: string, generic: string, err: { message?: string } | null) {
  console.error(`${label} failed:`, err)
  const detail = process.env.NODE_ENV !== 'production' && err?.message ? ` (${err.message})` : ''
  return { error: `${generic}${detail}` }
}

export async function addManualChargeAction(patientId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const description = (formData.get('description') as string)?.trim()
  const amount = formData.get('amount_xaf') as string

  if (!description) return { error: 'Une description est requise.' }
  if (!amount || parseFloat(amount) <= 0) return { error: 'Montant invalide.' }

  const { error } = await supabase.rpc('add_manual_charge', {
    p_clinic_id: staff.clinicId,
    p_patient_id: patientId,
    p_description: description,
    p_amount_xaf: parseFloat(amount),
    p_created_by: staff.staffId,
  })

  if (error) return friendlyError('add_manual_charge', 'Impossible d\'ajouter cette charge.', error)

  return { success: true }
}

export async function requestDiscountAction(serviceChargeId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const amount = formData.get('discount_amount_xaf') as string
  const reason = (formData.get('reason') as string)?.trim()

  if (!amount || parseFloat(amount) <= 0) return { error: 'Montant invalide.' }
  if (!reason) return { error: 'Un motif est requis.' }

  const { error } = await supabase.rpc('request_discount', {
    p_service_charge_id: serviceChargeId,
    p_requested_by: staff.staffId,
    p_discount_amount_xaf: parseFloat(amount),
    p_reason: reason,
  })

  if (error) return friendlyError('request_discount', 'Impossible de demander cette remise.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function approveDiscountAction(discountId: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const { error } = await supabase.rpc('approve_discount', {
    p_discount_id: discountId,
    p_approved_by: staff.staffId,
  })

  if (error) return friendlyError('approve_discount', 'Impossible d\'approuver cette remise.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function rejectDiscountAction(discountId: string, reason: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  if (!reason.trim()) return { error: 'Un motif est requis pour rejeter une remise.' }

  const { error } = await supabase.rpc('reject_discount', {
    p_discount_id: discountId,
    p_rejected_by: staff.staffId,
    p_reason: reason,
  })

  if (error) return friendlyError('reject_discount', 'Impossible de rejeter cette remise.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function reviewShiftVarianceAction(shiftId: string, notes: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  if (!notes.trim()) return { error: 'Des notes sont requises pour examiner cet écart.' }

  const { error } = await supabase.rpc('review_shift_variance', {
    p_shift_id: shiftId,
    p_reviewed_by: staff.staffId,
    p_review_notes: notes,
  })

  if (error) return friendlyError('review_shift_variance', 'Impossible d\'examiner cet écart.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function collectPatientPaymentAction(
  patientId: string,
  chargeIds: string[],
  amount: number,
  method: string,
  reference?: string,
  operationId?: string,
) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  const ids = [...new Set((chargeIds ?? []).filter(Boolean))]
  const allowedMethods = new Set(['cash', 'momo', 'orange_money'])

  if (!patientId || ids.length === 0) return { error: 'Patient and service charges are required.' }
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Montant invalide.' }
  if (!allowedMethods.has(method)) return { error: 'Mode de paiement non pris en charge.' }

  // Physical patient receipts must belong to the receiving staff member's
  // open cashier shift. Check before calling the RPC so the cashier receives
  // an actionable message instead of the database trigger's generic failure.
  const { data: openShift, error: shiftLookupError } = await supabase
    .from('cashier_shifts')
    .select('id')
    .eq('clinic_id', staff.clinicId)
    .eq('staff_id', staff.staffId)
    .eq('status', 'open')
    .maybeSingle()
  if (shiftLookupError) return friendlyError('cashier shift lookup', 'Impossible de vérifier votre session de caisse.', shiftLookupError)
  if (!openShift) return { error: staff.preferredLanguage === 'fr' ? 'Ouvrez votre session de caisse en haut de la page Facturation avant tout encaissement.' : 'Open your cashier shift at the top of the Billing page before collecting cash, MTN MoMo or Orange Money.' }

  const splits = [{ method, amount, provider_transaction_ref: reference?.trim() || null }]
  const { data, error } = await supabase.rpc('collect_patient_payment', {
    p_patient_id: patientId,
    p_service_charge_ids: ids,
    p_total_amount_xaf: amount,
    p_splits: splits,
    p_operation_id: operationId || randomUUID(),
  })

  let paymentId = data as string | null
  if (error) {
    const missingAtomicRpc = error.code === 'PGRST202' || error.code === '42883' ||
      /could not find the function public\\.collect_patient_payment|function public\\.collect_patient_payment.*does not exist/i.test(error.message ?? '')
    if (!missingAtomicRpc) return friendlyError('collect_patient_payment', 'Impossible d\'encaisser ce paiement.', error)

    // Safe compatibility path for a pre-migration-186 database: the legacy
    // RPC can collect only one existing invoice. Never split one cashier
    // operation across invoices or accept unlinked charges here.
    const { data: links, error: linksError } = await supabase
      .from('invoice_items')
      .select('invoice_id, service_charge_id')
      .in('service_charge_id', ids)
    if (linksError) return friendlyError('legacy payment invoice lookup', 'Impossible de vérifier les factures associées à ces frais.', linksError)
    const linkedIds = new Set((links ?? []).map((row: any) => row.service_charge_id))
    const invoiceIds = [...new Set((links ?? []).map((row: any) => row.invoice_id))]
    if (linkedIds.size !== ids.length || invoiceIds.length !== 1) {
      return { error: 'Cette sélection couvre plusieurs factures ou contient des frais non facturés. La mise à jour du moteur de paiement est nécessaire avant de pouvoir encaisser en toute sécurité.' }
    }
    const { data: legacyPaymentId, error: legacyError } = await supabase.rpc('create_payment', {
      p_invoice_id: invoiceIds[0],
      p_total_amount_xaf: amount,
      p_received_by: staff.staffId,
      p_splits: splits,
    })
    if (legacyError || !legacyPaymentId) return friendlyError('create_payment', 'Impossible d\'encaisser ce paiement.', legacyError)
    paymentId = legacyPaymentId as string
  }
  revalidatePath('/billing')
  revalidatePath('/reception')
  revalidatePath('/dashboard')
  return { success: true, paymentId: paymentId as string }
}

export async function collectPayment(invoiceId: string, formData: FormData, operationId?: string, selectedChargeIds?: string[]) {
  const supabase = await createClient()
  const { data: invoice, error } = await supabase
    .from('invoices')
    .select('patient_id, payment_reconciliation_required, invoice_items(service_charge_id, service_charges(amount_xaf, patient_portion_xaf, insurer_portion_xaf, patient_paid_xaf, payment_reconciliation_required))')
    .eq('id', invoiceId)
    .maybeSingle()

  if (error || !invoice) return friendlyError('collectPayment', 'Impossible de retrouver cette facture.', error)
  if (invoice.payment_reconciliation_required) return { error: 'This invoice is on reconciliation hold. Resolve the duplicate or legacy invoice issue before collecting it.' }
  const invoiceChargeIds = new Set((invoice.invoice_items ?? []).map((item: any) => item.service_charge_id))
  if (selectedChargeIds?.some(id => !invoiceChargeIds.has(id))) {
    return { error: 'The selected charge does not belong to this invoice.' }
  }
  const eligibleChargeIds = (invoice.invoice_items ?? []).filter((item: any) => {
    const charge = item.service_charges
    return charge && !charge.payment_reconciliation_required &&
      Number(charge.patient_portion_xaf ?? Math.max(Number(charge.amount_xaf) - Number(charge.insurer_portion_xaf ?? 0), 0)) > Number(charge.patient_paid_xaf ?? 0)
  }).map((item: any) => item.service_charge_id)
  if (selectedChargeIds?.some(id => !eligibleChargeIds.includes(id))) return { error: 'One or more selected charges are held for reconciliation or have no outstanding patient balance.' }
  const chargeIds = selectedChargeIds?.length ? selectedChargeIds : eligibleChargeIds
  const amount = Number(formData.get('amount_xaf'))
  const method = String(formData.get('payment_method') || 'cash')
  const reference = String(formData.get('reference') || '').trim()
  return collectPatientPaymentAction(invoice.patient_id, chargeIds, amount, method, reference, operationId)
}

export async function openShift(formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const openingCash = formData.get('opening_cash_xaf') as string
  if (!openingCash || parseFloat(openingCash) < 0) return { error: 'Montant d\'ouverture invalide.' }

  const { error } = await supabase.rpc('open_cashier_shift', {
    p_clinic_id: staff.clinicId,
    p_staff_id: staff.staffId,
    p_opening_cash_xaf: parseFloat(openingCash),
  })

  if (error) return friendlyError('open_cashier_shift', 'Impossible d\'ouvrir la caisse.', error)

  revalidatePath('/billing')
  return { success: true }
}

export async function closeShift(shiftId: string, formData: FormData) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const tenderFields = [
    { tender_code: 'cash', field: 'cash_counted_xaf' },
    { tender_code: 'momo', field: 'momo_counted_xaf', reference: 'momo_reference' },
    { tender_code: 'orange_money', field: 'orange_money_counted_xaf', reference: 'orange_money_reference' },
  ] as const

  const tenderCounts = []
  for (const tender of tenderFields) {
    const raw = formData.get(tender.field)
    const amount = typeof raw === 'string' ? Number(raw) : Number.NaN
    if (!Number.isFinite(amount) || amount < 0) {
      return { error: 'Tous les montants de clôture doivent être renseignés et positifs ou nuls.' }
    }
    tenderCounts.push({
      tender_code: tender.tender_code,
      declared_amount_xaf: amount,
      provider_reference: 'reference' in tender ? String(formData.get(tender.reference) || '').trim() || null : null,
    })
  }

  const notes = (formData.get('notes') as string)?.trim()
  const { error } = await supabase.rpc('close_cashier_shift_controlled', {
    p_shift_id: shiftId,
    p_tender_counts: tenderCounts,
    p_notes: notes || null,
  })

  if (error) return friendlyError('close_cashier_shift_controlled', 'Impossible de clôturer la caisse.', error)

  revalidatePath('/billing')
  revalidatePath('/financial')
  revalidatePath('/dashboard')
  return { success: true, closedBy: staff.staffId }
}

export async function finalizeBusinessDayCloseAction(businessDate: string, notes: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Seul un administrateur peut clôturer la journée de la clinique.' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) return { error: 'Date de clôture invalide.' }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('finalize_business_day_close', {
    p_clinic_id: staff.clinicId,
    p_business_date: businessDate,
    p_notes: notes.trim() || null,
  })

  if (error) return friendlyError('finalize_business_day_close', 'Impossible de finaliser la clôture de la journée.', error)

  revalidatePath('/billing')
  revalidatePath('/financial')
  revalidatePath('/dashboard')
  return { success: true, closing: data }
}

export async function reversePaymentAction(paymentId: string, reason: string, operationId?: string) {
  await getCurrentStaff()
  const supabase = await createClient()

  if (!reason.trim()) return { error: 'Un motif est requis pour annuler un paiement.' }

  const { error } = await supabase.rpc('reverse_payment_atomic', {
    p_payment_id: paymentId,
    p_reason: reason,
    p_operation_id: operationId || randomUUID(),
  })

  if (error) return friendlyError('reverse_payment_atomic', 'Impossible d\'annuler ce paiement.', error)

  revalidatePath('/billing')
  return { success: true }
}

// Collect payment for service charges that have no invoice —
// common for lab charges ordered after the consultation invoice was created.
// Marks each charge as paid and records the payment in payment_receipts.
// Compatibility wrapper for uninvoiced charges. It delegates to the same
// atomic, actor-verified patient payment operation used by the cashier queue.
export async function collectChargesDirectly(
  chargeIds: string[],
  formData: FormData,
  patientId?: string,
  operationId?: string,
) {
  const supabase = await createClient()
  let resolvedPatientId = patientId
  if (!resolvedPatientId && chargeIds.length) {
    const { data, error } = await supabase.from('service_charges')
      .select('patient_id').eq('id', chargeIds[0]).maybeSingle()
    if (error || !data) return friendlyError('collectChargesDirectly', 'Impossible de retrouver le patient associé à ces frais.', error)
    resolvedPatientId = data.patient_id
  }
  return collectPatientPaymentAction(
    resolvedPatientId || '',
    chargeIds,
    Number(formData.get('amount_xaf')),
    String(formData.get('payment_method') || 'cash'),
    String(formData.get('reference') || ''),
    operationId,
  )
}


export async function resolveLegacyPaymentReconciliationAction(input: {
  serviceChargeId: string
  decision: 'confirmed_paid' | 'confirmed_unpaid' | 'unresolved'
  reason: string
  evidenceReference?: string
  paymentMethod?: string
  historicalReceivedAt?: string
}) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator may resolve legacy payment holds.' }

  if (!input.serviceChargeId || !['confirmed_paid', 'confirmed_unpaid', 'unresolved'].includes(input.decision)) {
    return { error: 'Invalid reconciliation request.' }
  }
  if (input.reason.trim().length < 5) return { error: 'A detailed reason is required.' }
  if (input.decision !== 'unresolved' && (input.evidenceReference ?? '').trim().length < 3) {
    return { error: 'A receipt, statement, or cashbook evidence reference is required.' }
  }
  const methods = new Set(['cash', 'momo', 'orange_money'])
  if (input.decision === 'confirmed_paid' && !methods.has(input.paymentMethod ?? '')) {
    return { error: 'Select the actual payment method received.' }
  }
  let historicalReceivedAt: string | null = null
  if (input.historicalReceivedAt) {
    const parsed = new Date(input.historicalReceivedAt)
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() > Date.now()) {
      return { error: 'Historical receipt date is invalid or in the future.' }
    }
    historicalReceivedAt = parsed.toISOString()
  }

  // This privileged RPC is intentionally executable only by service_role.
  // Authorization is checked here and independently rechecked against the
  // active admin staff record inside the database function.
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc('resolve_legacy_payment_reconciliation', {
    p_service_charge_id: input.serviceChargeId,
    p_decision: input.decision,
    p_reason: input.reason.trim(),
    p_evidence_reference: input.evidenceReference?.trim() || null,
    p_payment_method: input.decision === 'confirmed_paid' ? input.paymentMethod : null,
    p_historical_received_at: historicalReceivedAt,
    p_operation_id: randomUUID(),
    p_actor_staff_id: staff.staffId,
  })
  if (error) return friendlyError('resolve_legacy_payment_reconciliation', 'Unable to record this reconciliation decision.', error)

  revalidatePath('/billing')
  revalidatePath('/reception')
  return { success: true, eventId: data as string }
}
