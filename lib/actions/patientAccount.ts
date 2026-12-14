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

  const { data: invoices, error: invoicesError } = await supabase
    .from('invoices')
    .select('id, invoice_number, total_amount_xaf, created_at, invoice_items(id, service_charge_id, amount_xaf, service_charges(description, category, insurer_portion_xaf, patient_portion_xaf))')
    .eq('patient_id', patientId)
    .order('created_at', { ascending: false })

  const invoiceChargeRows = (invoices ?? []).flatMap((inv: any) => inv.invoice_items ?? [])
  const patientChargeIds = [...new Set(invoiceChargeRows.map((item: any) => item.service_charge_id).filter(Boolean))]
  const { data: allocations, error: allocationsError } = patientChargeIds.length > 0
    ? await supabase
        .from('payment_allocations')
        .select('service_charge_id, amount_xaf, payer_type, payments(id, payer_type, total_amount_xaf, status, created_at, payment_splits(method, amount_xaf))')
        .in('service_charge_id', patientChargeIds)
    : { data: [], error: null }

  if (invoicesError || allocationsError) {
    return { error: [invoicesError?.message, allocationsError?.message].filter(Boolean).join(' · ') }
  }

  const paymentMap = new Map<string, any>()
  let totalPaid = 0
  let insurerPaid = 0
  for (const allocation of allocations ?? []) {
    const rawPayment = allocation.payments as any
    const payment = Array.isArray(rawPayment) ? rawPayment[0] : rawPayment
    if (!payment) continue
    if (payment.status === 'completed') {
      if (allocation.payer_type === 'patient') totalPaid += Number(allocation.amount_xaf)
      if (allocation.payer_type === 'insurer') insurerPaid += Number(allocation.amount_xaf)
    }
    const existing = paymentMap.get(payment.id) ?? {
      ...payment, allocatedAmount: 0, payerType: allocation.payer_type ?? payment.payer_type,
    }
    existing.allocatedAmount += Number(allocation.amount_xaf)
    paymentMap.set(payment.id, existing)
  }
  const payments = [...paymentMap.values()].sort((a, b) =>
    new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )

  const totalCharged = invoiceChargeRows.reduce((sum: number, item: any) => {
    const charge = item.service_charges
    const patientPortion = charge?.patient_portion_xaf != null
      ? Number(charge.patient_portion_xaf)
      : Math.max(0, Number(item.amount_xaf) - Number(charge?.insurer_portion_xaf ?? 0))
    return sum + patientPortion
  }, 0)
  const insurerCharged = invoiceChargeRows.reduce((sum: number, item: any) => {
    return sum + Number(item.service_charges?.insurer_portion_xaf ?? 0)
  }, 0)
  const balance = Math.max(0, totalCharged - totalPaid)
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

  // Patient-facing balance must reflect only what the PATIENT owes, not
  // the full charge — matches the same fix already applied to
  // cashier_queue_summary. Computed per line item (not per invoice
  // total), since patient_portion_xaf lives on each service_charge.
  const totalCharged = (invoices ?? []).reduce((sum, inv: any) => {
    const invoiceTotal = (inv.invoice_items ?? []).reduce((itemSum: number, item: any) => {
      const portion = item.service_charges?.patient_portion_xaf
      return itemSum + Number(portion != null ? portion : item.amount_xaf)
    }, 0)
    return sum + invoiceTotal
  }, 0)
  const totalPaid = (payments ?? [])
    .filter((p) => p.status === 'completed')
    .reduce((sum, p) => sum + Number(p.total_amount_xaf), 0)
  const balance = totalCharged - totalPaid

  const { data: allInsurers } = await supabase
    .from('insurers')
    .select('id, name, payer_type')
    .eq('is_active', true)
    .order('name')

  return {
    patient,
    invoices: invoices ?? [],
    payments,
    totals: { charged: totalCharged, paid: totalPaid, balance, insurerCharged, insurerPaid, insurerBalance },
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
