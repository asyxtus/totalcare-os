// lib/actions/patientAccount.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export async function searchPatientsForAccount(query: string) {
  if (query.trim().length < 2) return []
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const { data } = await supabase
    .from('patients')
    .select('id, full_name, patient_code')
    .eq('clinic_id', staff.clinicId)
    .or(`full_name.ilike.%${query}%,patient_code.ilike.%${query}%`)
    .limit(8)

  return data ?? []
}

export async function getPatientAccountData(patientId: string) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const { data: patient, error: patientError } = await supabase
    .from('patients')
    .select('id, full_name, patient_code, phone')
    .eq('id', patientId)
    .maybeSingle()

  if (patientError || !patient) return { error: 'Patient introuvable.' }

  // Migration-186 reconciliation columns are not present in every deployed
  // database. Try the modern projection first, then use schema-stable fields.
  const modernInvoices = await supabase
    .from('invoices')
    .select('id, invoice_number, total_amount_xaf, payment_reconciliation_required, payment_reconciliation_reason, created_at, invoice_items(id, service_charge_id, amount_xaf, service_charges(description, category, insurer_portion_xaf, patient_portion_xaf, patient_paid_xaf, insurer_paid_xaf, payment_reconciliation_required, payment_reconciliation_reason))')
    .eq('patient_id', patientId)
    .order('created_at', { ascending: false })

  let invoices = modernInvoices.data as any[] | null
  let invoicesError = modernInvoices.error
  if (invoicesError) {
    const legacyInvoices = await supabase
      .from('invoices')
      .select('id, invoice_number, total_amount_xaf, created_at, invoice_items(id, service_charge_id, amount_xaf, service_charges(description, category, insurer_portion_xaf, patient_portion_xaf, amount_paid_xaf))')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false })
    invoices = legacyInvoices.data as any[] | null
    invoicesError = legacyInvoices.error
  }

  const invoiceChargeRows = (invoices ?? []).flatMap((inv: any) =>
    (inv.invoice_items ?? []).map((item: any) => ({ ...item, invoice_reconciliation_required: Boolean(inv.payment_reconciliation_required) }))
  )
  const invoicedChargeIds = new Set(invoiceChargeRows.map((item: any) => item.service_charge_id).filter(Boolean))
  const collectibleRows = invoiceChargeRows.filter((item: any) =>
    !item.invoice_reconciliation_required && !item.service_charges?.payment_reconciliation_required
  )

  // Include charges that have not yet been attached to an invoice. These are
  // still legitimate patient liabilities and must remain visible in the account.
  const { data: pendingCharges, error: pendingChargesError } = await supabase
    .from('service_charges')
    .select('id, description, category, amount_xaf, patient_portion_xaf, insurer_portion_xaf, amount_paid_xaf, patient_paid_xaf, insurer_paid_xaf, payment_reconciliation_required, payment_reconciliation_reason, status, created_at')
    .eq('patient_id', patientId)
    .neq('status', 'void')
    .order('created_at', { ascending: false })

  if (invoicesError || pendingChargesError) {
    return { error: [invoicesError?.message, pendingChargesError?.message].filter(Boolean).join(' · ') }
  }

  const uninvoicedCharges = (pendingCharges ?? []).filter((charge: any) =>
    !invoicedChargeIds.has(charge.id)
  )
  const patientChargeIds = [...new Set([
    ...invoiceChargeRows.map((item: any) => item.service_charge_id),
    ...uninvoicedCharges.map((charge: any) => charge.id),
  ].filter(Boolean))]
  const collectibleChargeIds = new Set([
    ...collectibleRows.map((item: any) => item.service_charge_id),
    ...uninvoicedCharges.filter((charge: any) => !charge.payment_reconciliation_required).map((charge: any) => charge.id),
  ])
  const { data: allocations, error: allocationsError } = patientChargeIds.length > 0
    ? await supabase
        .from('payment_allocations')
        .select('service_charge_id, amount_xaf, payer_type, payments(id, patient_id, insurer_id, payer_type, total_amount_xaf, status, created_at, payment_splits(method, amount_xaf))')
        .in('service_charge_id', patientChargeIds)
    : { data: [], error: null }

  if (allocationsError) {
    return { error: allocationsError.message }
  }

  const paymentMap = new Map<string, any>()
  const paidByCharge = new Map<string, number>()
  const insurerPaidByCharge = new Map<string, number>()
  let totalPaid = 0
  let insurerPaid = 0
  for (const allocation of allocations ?? []) {
    const rawPayment = allocation.payments as any
    const payment = Array.isArray(rawPayment) ? rawPayment[0] : rawPayment
    if (!payment) continue
    if (payment.status === 'completed' && collectibleChargeIds.has(allocation.service_charge_id)) {
      const amount = Number(allocation.amount_xaf)
      const payerType = (allocation as any).payer_type ?? payment.payer_type ?? 'patient'
      if (payerType === 'insurer') {
        insurerPaid += amount
        insurerPaidByCharge.set(allocation.service_charge_id, (insurerPaidByCharge.get(allocation.service_charge_id) ?? 0) + amount)
      } else {
        totalPaid += amount
        paidByCharge.set(allocation.service_charge_id, (paidByCharge.get(allocation.service_charge_id) ?? 0) + amount)
      }
    }
    const existing = paymentMap.get(payment.id) ?? {
      ...payment, allocatedAmount: 0, payerType: payment.payer_type ?? (allocation as any).payer_type ?? 'patient',
    }
    existing.allocatedAmount += Number(allocation.amount_xaf)
    paymentMap.set(payment.id, existing)
  }
  const payments = [...paymentMap.values()].sort((a, b) =>
    new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )

  const uninvoicedPatientBalances = uninvoicedCharges.map((charge: any) => {
    const patientPortion = charge.patient_portion_xaf != null
      ? Number(charge.patient_portion_xaf)
      : Math.max(0, Number(charge.amount_xaf) - Number(charge.insurer_portion_xaf ?? 0))
    const allocatedPaid = paidByCharge.get(charge.id) ?? 0
    // Older deployments may have a denormalized amount_paid_xaf without a
    // corresponding allocation row; do not lose that historical payment.
    const paid = Math.max(allocatedPaid, Number(charge.patient_paid_xaf ?? charge.amount_paid_xaf ?? 0))
    const held = Boolean(charge.payment_reconciliation_required)
    return { ...charge, patient_portion_xaf: patientPortion, patient_paid_xaf: paid, balance_xaf: Math.max(0, patientPortion - paid), held }
  })
  const collectibleUninvoiced = uninvoicedPatientBalances.filter((charge: any) => !charge.held)
  const legacyUnallocatedPaid = collectibleUninvoiced.reduce((sum: number, charge: any) =>
    sum + Math.max(0, Number(charge.patient_paid_xaf) - (paidByCharge.get(charge.id) ?? 0)), 0)
  totalPaid += legacyUnallocatedPaid

  const totalCharged = collectibleRows.reduce((sum: number, item: any) => {
    const charge = item.service_charges
    const patientPortion = charge?.patient_portion_xaf != null
      ? Number(charge.patient_portion_xaf)
      : Math.max(0, Number(item.amount_xaf) - Number(charge?.insurer_portion_xaf ?? 0))
    return sum + patientPortion
  }, 0) + collectibleUninvoiced.reduce((sum: number, charge: any) => sum + Number(charge.patient_portion_xaf), 0)
  const insurerCharged = collectibleRows.reduce((sum: number, item: any) => {
    return sum + Number(item.service_charges?.insurer_portion_xaf ?? 0)
  }, 0) + collectibleUninvoiced.reduce((sum: number, charge: any) => sum + Number(charge.insurer_portion_xaf ?? 0), 0)
  const balance = Math.max(0, totalCharged - totalPaid)
  const reconciliationHeldCharges = [
    ...invoiceChargeRows.filter((item: any) => item.invoice_reconciliation_required || item.service_charges?.payment_reconciliation_required)
      .map((item: any) => ({ id: item.service_charge_id, description: item.service_charges?.description ?? 'Charge', reason: item.service_charges?.payment_reconciliation_reason ?? 'Invoice reconciliation required' })),
    ...uninvoicedPatientBalances.filter((charge: any) => charge.held)
      .map((charge: any) => ({ id: charge.id, description: charge.description, reason: charge.payment_reconciliation_reason ?? 'Payment reconciliation required' })),
  ]
  const uniqueHeldCharges = [...new Map(reconciliationHeldCharges.map((charge: any) => [charge.id, charge])).values()]
  const insurerBalance = Math.max(0, insurerCharged - insurerPaid)

  const { data: depositBalance } = await supabase.rpc('get_patient_deposit_balance', {
    p_clinic_id: staff.clinicId,
    p_patient_id: patientId,
  })

  // patient_insurance has a single FK to insurers — safe direct join.
  const { data: activeInsurance } = await supabase
    .from('patient_insurance')
    .select('id, policy_number, policyholder_name, coverage_start_date, coverage_end_date, insurers(id, name, payer_type, coverage_percentage)')
    .eq('patient_id', patientId)
    .eq('is_active', true)
    .maybeSingle()

  const { data: allInsurers } = await supabase
    .from('insurers')
    .select('id, name, payer_type')
    .eq('is_active', true)
    .order('name')

  return {
    patient,
    invoices: invoices ?? [],
    uninvoicedCharges: uninvoicedPatientBalances,
    reconciliationHeldCharges: uniqueHeldCharges,
    payments,
    totals: { charged: totalCharged, paid: totalPaid, balance, insurerCharged, insurerPaid, insurerBalance, reconciliationHoldCount: uniqueHeldCharges.length },
    depositBalance: Number(depositBalance ?? 0),
    activeInsurance: activeInsurance ? {
      id: activeInsurance.id,
      policy_number: activeInsurance.policy_number,
      policyholder_name: activeInsurance.policyholder_name,
      insurer_name: (activeInsurance.insurers as any)?.name ?? '—',
      payer_type: (activeInsurance.insurers as any)?.payer_type ?? '—',
      coverage_percentage: (activeInsurance.insurers as any)?.coverage_percentage ?? 0,
    } : null,
    allInsurers: allInsurers ?? [],
  }
}
