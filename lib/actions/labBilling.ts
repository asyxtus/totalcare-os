'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'
import { randomUUID } from 'node:crypto'

export async function deferLabOrderItem(itemId: string, reason?: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  if (!itemId) return { error: 'Examen requis.' }
  const { error } = await supabase.rpc('defer_lab_order_item', { p_lab_order_item_id: itemId, p_staff_id: staff.staffId, p_reason: reason?.trim() || null })
  if (error) return { error: error.message || "Impossible de différer l'examen." }
  revalidatePath('/billing'); revalidatePath('/laboratory'); revalidatePath('/reception')
  return { success: true }
}

export async function activateDeferredLabOrderItem(itemId: string, billingMode: 'pay_now' | 'charge_to_encounter' = 'pay_now') {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  if (!itemId) return { error: 'Examen requis.' }
  const { data, error } = await supabase.rpc('activate_deferred_lab_order_item', { p_lab_order_item_id: itemId, p_staff_id: staff.staffId, p_billing_mode: billingMode })
  if (error) return { error: error.message || "Impossible de réactiver l'examen." }
  revalidatePath('/billing'); revalidatePath('/laboratory'); revalidatePath('/reception')
  return { success: true, chargeId: data }
}

export async function prepareSelectedLabPayment(itemIds: string[]) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  const ids = [...new Set(itemIds.filter(Boolean))]
  if (!ids.length) return { error: 'Sélectionnez au moins un examen.' }
  const { data, error } = await supabase.rpc('prepare_selected_lab_payment', { p_lab_order_item_ids: ids, p_staff_id: staff.staffId })
  if (error) return { error: error.message || 'Impossible de préparer le paiement des examens.' }
  revalidatePath('/billing'); revalidatePath('/reception'); revalidatePath('/laboratory')
  return { success: true, invoiceId: data as string }
}

export async function collectLabPayment(
  invoiceId: string,
  itemIds: string[],
  amount: number,
  method: string,
  reference?: string,
  operationId?: string,
) {
  await getCurrentStaff()
  const supabase = await createClient()
  const ids = [...new Set((itemIds || []).filter(Boolean))]
  if (!invoiceId || !ids.length) return { error: 'Les examens sélectionnés sont requis.' }
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Montant invalide.' }

  const normalizedMethod = method === 'mobile_money' ? 'momo' : method
  if (!['cash', 'momo', 'orange_money'].includes(normalizedMethod)) {
    return { error: 'Mode de paiement non pris en charge.' }
  }

  const [{ data: invoice, error: invoiceError }, { data: items, error: itemsError }] = await Promise.all([
    supabase.from('invoices').select('patient_id, invoice_items(service_charge_id)').eq('id', invoiceId).maybeSingle(),
    supabase.from('lab_order_items').select('id, service_charge_id').in('id', ids),
  ])
  if (invoiceError || !invoice) return { error: invoiceError?.message || 'Facture introuvable.' }
  if (itemsError || !items || items.length !== ids.length) return { error: itemsError?.message || 'Un examen sélectionné est introuvable.' }

  const invoiceChargeIds = new Set((invoice.invoice_items ?? []).map((row: { service_charge_id: string }) => row.service_charge_id))
  const chargeIds = items.map((row: { service_charge_id: string | null }) => row.service_charge_id).filter((id): id is string => Boolean(id))
  if (chargeIds.length !== ids.length || chargeIds.some(id => !invoiceChargeIds.has(id))) {
    return { error: 'Les examens sélectionnés ne correspondent pas à cette facture.' }
  }

  const { data, error } = await supabase.rpc('collect_patient_payment', {
    p_patient_id: invoice.patient_id,
    p_service_charge_ids: chargeIds,
    p_total_amount_xaf: amount,
    p_splits: [{ method: normalizedMethod, amount, provider_transaction_ref: reference?.trim() || null }],
    p_operation_id: operationId || randomUUID(),
  })
  if (error) return { error: error.message || "Impossible d'encaisser le paiement." }
  revalidatePath('/billing'); revalidatePath('/reception'); revalidatePath('/laboratory'); revalidatePath('/dashboard')
  return { success: true, paymentId: data as string }
}
