// app/(authenticated)/billing/patients/[id]/page.tsx
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import CollectPaymentForm from '@/components/CollectPaymentForm'
import ReversePaymentButton from '@/components/ReversePaymentButton'
import RequestDiscountButton from '@/components/RequestDiscountButton'

export default async function PatientBillingAccountPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const staff = await getCurrentStaff()
  const lang = staff.preferredLanguage
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const supabase = await createClient()

  const { data: patient, error } = await supabase
    .from('patients')
    .select('id, full_name, patient_code, phone')
    .eq('id', id)
    .maybeSingle()

  if (error || !patient) notFound()

  const modernInvoices = await supabase
    .from('invoices')
    .select('id, invoice_number, total_amount_xaf, patient_total_xaf, patient_paid_xaf, insurer_total_xaf, insurer_paid_xaf, unapplied_amount_xaf, payment_reconciliation_required, payment_reconciliation_reason, created_at, invoice_items(id, service_charge_id, amount_xaf, service_charges(description, category, insurer_portion_xaf, patient_portion_xaf, patient_paid_xaf, insurer_paid_xaf, payment_reconciliation_required, payment_reconciliation_reason))')
    .eq('patient_id', id)
    .order('created_at', { ascending: false })

  let invoices = modernInvoices.data
  let invoicesError = modernInvoices.error
  if (invoicesError) {
    // Migration-186 fields are optional until the live database is upgraded.
    const legacyInvoices = await supabase
      .from('invoices')
      .select('id, invoice_number, total_amount_xaf, amount_paid_xaf, status, created_at, invoice_items(id, service_charge_id, amount_xaf, service_charges(description, category, insurer_portion_xaf, patient_portion_xaf, amount_paid_xaf))')
      .eq('patient_id', id)
      .order('created_at', { ascending: false })
    invoices = legacyInvoices.data as any
    invoicesError = legacyInvoices.error
  }

  // service_charges are linked to invoices through invoice_items, not an
  // invoice_id column on service_charges. Build the set from the actual link.
  const invoicedChargeIds = new Set((invoices ?? []).flatMap((inv: any) =>
    (inv.invoice_items ?? []).map((item: any) => item.service_charge_id)
  ))
  const modernPendingCharges = await supabase
    .from('service_charges')
    .select('id, description, category, amount_xaf, patient_portion_xaf, insurer_portion_xaf, amount_paid_xaf, patient_paid_xaf, insurer_paid_xaf, payment_reconciliation_required, status')
    .eq('patient_id', id)
    .neq('status', 'void')
    .order('created_at', { ascending: false })
  const legacyPendingCharges = modernPendingCharges.error
    ? await supabase.from('service_charges')
        .select('id, description, category, amount_xaf, patient_portion_xaf, insurer_portion_xaf, amount_paid_xaf, status')
        .eq('patient_id', id).neq('status', 'void').order('created_at', { ascending: false })
    : null
  const pendingCharges: any[] = (modernPendingCharges.data ?? legacyPendingCharges?.data ?? []) as any[]
  const uninvoicedCharges = (pendingCharges ?? []).filter(sc =>
    !invoicedChargeIds.has(sc.id) && (sc.payment_reconciliation_required ||
      Number(sc.patient_portion_xaf ?? Math.max(Number(sc.amount_xaf) - Number(sc.insurer_portion_xaf ?? 0), 0)) > Number(sc.patient_paid_xaf ?? sc.amount_paid_xaf ?? 0))
  )

  const patientChargeIds = [...new Set([
    ...invoicedChargeIds,
    ...uninvoicedCharges.map((charge: any) => charge.id),
  ])]
  const { data: paymentAllocations, error: paymentsError } = patientChargeIds.length > 0
    ? await supabase
        .from('payment_allocations')
        .select('service_charge_id, amount_xaf, payer_type, payments(id, payer_type, total_amount_xaf, status, created_at, payment_splits(method, amount_xaf))')
        .in('service_charge_id', patientChargeIds)
    : { data: [], error: null }

  const rpcErrors = [invoicesError?.message, modernPendingCharges.error?.message && !legacyPendingCharges?.data ? modernPendingCharges.error.message : null, paymentsError?.message].filter(Boolean)

  return (
    <div style={{ maxWidth: '750px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
        <Link href="/billing" style={{ color: 'var(--color-text-secondary)', textDecoration: 'none', fontSize: '14px' }}>←</Link>
        <div>
          <h1 style={{ fontSize: '18px', fontWeight: 500, margin: 0 }}>{patient.full_name}</h1>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>
            {patient.patient_code}{patient.phone ? ` · ${patient.phone}` : ''}
          </p>
        </div>
      </div>

      {rpcErrors.length > 0 && (
        <div style={{ background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', padding: '10px 14px', borderRadius: 'var(--radius-sm)', margin: '1rem 0', fontSize: '12px', fontFamily: 'var(--font-mono)' }}>
          {rpcErrors.join(' · ')}
        </div>
      )}

      <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)', margin: '1.25rem 0 8px' }}>{lang === 'fr' ? 'Factures' : 'Invoices'}</p>

      {/* Uninvoiced pending charges — common with lab charges ordered after
          the consultation invoice was already created. Shown prominently so
          cashiers don't miss them when collecting payment. */}
      {(uninvoicedCharges ?? []).length > 0 && (
        <div style={{
          background: 'color-mix(in srgb, var(--color-warning-bg) 60%, transparent)',
          border: '1px solid var(--color-warning-text)',
          borderRadius: 'var(--radius-md)', padding: '12px 16px', marginBottom: '1rem',
        }}>
          <p style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-warning-text)', margin: '0 0 8px' }}>
            {lang === 'fr' ? 'Frais non facturés en attente de paiement' : 'Uninvoiced charges pending payment'}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
            {uninvoicedCharges.map((sc: any) => {
              const owed = Number(sc.patient_portion_xaf ?? Math.max(Number(sc.amount_xaf) - Number(sc.insurer_portion_xaf ?? 0), 0)) - Number(sc.patient_paid_xaf ?? sc.amount_paid_xaf ?? 0)
              const CATEGORY: Record<string, { fr: string; en: string }> = {
                lab: { fr: 'Laboratoire', en: 'Laboratory' },
                pharmacy: { fr: 'Pharmacie', en: 'Pharmacy' },
                consultation: { fr: 'Consultation', en: 'Consultation' },
                admission: { fr: 'Hospitalisation', en: 'Inpatient' },
              }
              const cat = CATEGORY[sc.category] ?? { fr: sc.category, en: sc.category }
              return (
                <div key={sc.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '13px' }}>
                  <span>
                    {sc.description} <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>— {lang === 'fr' ? cat.fr : cat.en}</span>
                    {sc.payment_reconciliation_required && <span style={{ display: 'block', fontSize: '11px', color: 'var(--color-critical-text)' }}>{lang === 'fr' ? 'Rapprochement manuel requis — encaissement bloqué' : 'Manual reconciliation required — collection blocked'}</span>}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{Math.max(0, owed).toLocaleString(locale)} FCFA</span>
                </div>
              )
            })}
          </div>
          {uninvoicedCharges.some((sc: any) => !sc.payment_reconciliation_required) && (
            <CollectPaymentForm
              invoiceId={null}
              patientId={id}
              chargeIds={uninvoicedCharges.filter((sc: any) => !sc.payment_reconciliation_required).map((sc: any) => sc.id)}
              totalOwed={uninvoicedCharges.filter((sc: any) => !sc.payment_reconciliation_required).reduce((sum: number, sc: any) =>
                sum + Math.max(0, Number(sc.patient_portion_xaf ?? Math.max(Number(sc.amount_xaf) - Number(sc.insurer_portion_xaf ?? 0), 0)) - Number(sc.patient_paid_xaf ?? sc.amount_paid_xaf ?? 0)), 0)}
              lang={lang}
              locale={locale}
            />
          )}
        </div>
      )}

      {(!invoices || invoices.length === 0) && (
        <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucune facture pour ce patient.' : 'No invoices for this patient.'}</p>
      )}

      {(invoices ?? []).map((inv: any) => {
        const invoiceCharges = (inv.invoice_items ?? []).map((item: any) => item.service_charges).filter(Boolean)
        const patientOwed = Number(inv.patient_total_xaf ?? (inv.invoice_items ?? []).reduce((sum: number, item: any) =>
          sum + Number(item.service_charges?.patient_portion_xaf ?? Math.max(Number(item.amount_xaf) - Number(item.service_charges?.insurer_portion_xaf ?? 0), 0)), 0))
        const patientPaid = Number(inv.patient_paid_xaf ?? invoiceCharges.reduce((sum: number, sc: any) =>
          sum + Number(sc.patient_paid_xaf ?? sc.amount_paid_xaf ?? 0), 0))
        const balance = Math.max(0, patientOwed - patientPaid)
        const insurerOwed = Number(inv.insurer_total_xaf ?? invoiceCharges.reduce((sum: number, sc: any) => sum + Number(sc.insurer_portion_xaf ?? 0), 0))
        const insurerPaid = Number(inv.insurer_paid_xaf ?? invoiceCharges.reduce((sum: number, sc: any) => sum + Number(sc.insurer_paid_xaf ?? 0), 0))
        const insurerBalance = Math.max(0, insurerOwed - insurerPaid)
        const unappliedCredit = Number(inv.unapplied_amount_xaf ?? 0)
        const hasLegacyHold = Boolean(inv.payment_reconciliation_required) || invoiceCharges.some((sc: any) => sc.payment_reconciliation_required)
        const payableChargeIds = (inv.payment_reconciliation_required ? [] : (inv.invoice_items ?? []).filter((item: any) => {
          const sc = item.service_charges
          return sc && !sc.payment_reconciliation_required &&
            Number(sc.patient_portion_xaf ?? Math.max(Number(item.amount_xaf) - Number(sc.insurer_portion_xaf ?? 0), 0)) > Number(sc.patient_paid_xaf ?? sc.amount_paid_xaf ?? 0)
        }).map((item: any) => item.service_charge_id))
        const invoiceChargeIdSet = new Set((inv.invoice_items ?? []).map((item: any) => item.service_charge_id))
        const invoicePaymentMap = new Map<string, any>()
        for (const allocation of paymentAllocations ?? []) {
          if (!invoiceChargeIdSet.has(allocation.service_charge_id)) continue
          const rawPayment = allocation.payments as any
          const payment = Array.isArray(rawPayment) ? rawPayment[0] : rawPayment
          if (!payment) continue
          const existing = invoicePaymentMap.get(payment.id) ?? {
            ...payment, allocatedAmount: 0, payerType: allocation.payer_type ?? payment.payer_type,
          }
          existing.allocatedAmount += Number(allocation.amount_xaf)
          invoicePaymentMap.set(payment.id, existing)
        }
        const invoicePayments = [...invoicePaymentMap.values()].sort((a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )

        return (
          <div key={inv.id} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
              <div>
                <p style={{ fontSize: '13px', fontWeight: 500, margin: 0 }}>
                  {inv.invoice_number ?? inv.id.slice(0, 8)} · {new Date(inv.created_at).toLocaleDateString(locale)}
                </p>
                {(inv.invoice_items ?? []).map((item: any) => (
                  <div key={item.id} style={{ marginTop: '2px' }}>
                    <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: 0, display: 'inline' }}>
                      {item.service_charges?.description} — {Number(item.amount_xaf).toLocaleString(locale)} FCFA
                      {item.service_charges?.patient_portion_xaf != null && (
                        <span style={{ color: 'var(--color-success-text)' }}>
                          {' '}{lang==='fr'?'(Assurance :':'(Insurance:'} {Number(item.service_charges.insurer_portion_xaf).toLocaleString(locale)} {lang==='fr'?'· Patient :':'· Patient:'} {Number(item.service_charges.patient_portion_xaf).toLocaleString(locale)})
                        </span>
                      )}
                    </p>
                    {balance > 0 && !hasLegacyHold && item.service_charge_id && (
                      <span style={{ marginLeft: '8px' }}>
                        <RequestDiscountButton serviceChargeId={item.service_charge_id} />
                      </span>
                    )}
                  </div>
                ))}
              </div>
              <div style={{ textAlign: 'right' }}>
                <p style={{ fontSize: '15px', fontWeight: 600, margin: 0, fontFamily: 'var(--font-mono)' }}>
                  {Number(inv.total_amount_xaf).toLocaleString(locale)} FCFA
                </p>
                <p style={{ fontSize: '12px', margin: '2px 0 0', color: hasLegacyHold ? 'var(--color-critical-text)' : balance > 0 ? 'var(--color-critical-text)' : insurerBalance > 0 ? 'var(--color-warning-text)' : 'var(--color-success-text)' }}>
                  {hasLegacyHold
                    ? (lang==='fr'?'Rapprochement requis — ne pas encaisser':'Reconciliation required — do not collect')
                    : balance > 0
                      ? `${lang==='fr'?'Solde patient':'Patient balance'} : ${balance.toLocaleString(locale)} FCFA`
                      : insurerBalance > 0
                        ? `${lang==='fr'?'En attente assurance':'Insurer pending'} : ${insurerBalance.toLocaleString(locale)} FCFA`
                        : lang==='fr'?'Payée':'Paid'}
                </p>
                {insurerBalance > 0 && <p style={{ fontSize: '11px', margin: '2px 0 0', color: 'var(--color-text-secondary)' }}>{lang==='fr'?'Solde assurance':'Insurer balance'} : {insurerBalance.toLocaleString(locale)} FCFA</p>}
                {unappliedCredit > 0 && <p style={{ fontSize: '11px', margin: '2px 0 0', color: 'var(--color-warning-text)' }}>{lang==='fr'?'Crédit non affecté':'Unapplied payment credit'} : {unappliedCredit.toLocaleString(locale)} FCFA</p>}
              </div>
            </div>

            {hasLegacyHold && <p style={{ fontSize: '11px', color: 'var(--color-critical-text)' }}>{inv.payment_reconciliation_reason || invoiceCharges.find((sc: any) => sc.payment_reconciliation_required)?.payment_reconciliation_reason || (lang === 'fr' ? 'Un paiement ou un lien de facture doit être rapproché avant tout encaissement.' : 'A payment or invoice link must be reconciled before collection.')}</p>}
            {balance > 0 && !hasLegacyHold && payableChargeIds.length > 0 && <CollectPaymentForm invoiceId={inv.id} chargeIds={payableChargeIds} patientId={id} balance={balance} />}

            {invoicePayments.length > 0 && (
              <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--color-border-subtle)' }}>
                {invoicePayments.map((p: any) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', padding: '3px 0' }}>
                    <span style={{ color: p.status === 'reversed' ? 'var(--color-text-secondary)' : 'var(--color-text-primary)', textDecoration: p.status === 'reversed' ? 'line-through' : 'none' }}>
                      {new Date(p.created_at).toLocaleDateString(locale)} · {Number(p.allocatedAmount).toLocaleString(locale)} FCFA {lang === 'fr' ? 'affectés' : 'allocated'} · {(p.payment_splits ?? []).map((s: any) => s.method).join(', ')}
                    </span>
                    <Link href={`/print/payments/${p.id}`} target="_blank" style={{ fontSize: '11px', color: 'var(--color-accent)' }}>{lang === 'fr' ? 'Reçu' : 'Receipt'}</Link>
                    {p.status === 'completed' && p.payerType === 'patient' && <ReversePaymentButton paymentId={p.id} />}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
