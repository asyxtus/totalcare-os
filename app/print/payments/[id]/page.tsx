// app/print/payments/[id]/page.tsx
import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

const METHOD_LABELS: Record<string, { fr: string; en: string }> = {
  cash: { fr: 'Comptant', en: 'Cash' },
  momo: { fr: 'MTN MoMo', en: 'MTN MoMo' },
  orange_money: { fr: 'Orange Money', en: 'Orange Money' },
  card: { fr: 'Carte bancaire', en: 'Bank card' },
  transfer: { fr: 'Virement', en: 'Transfer' },
  deposit: { fr: 'Dépôt', en: 'Deposit' },
  insurance: { fr: 'Assurance', en: 'Insurance' },
}

export default async function PrintPaymentReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const staff = await getCurrentStaff()
  const lang = staff.preferredLanguage
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const supabase = await createClient()

  const { data: payment, error } = await supabase
    .from('payments')
    .select(`
      id, total_amount_xaf, unapplied_amount_xaf, status, reversed_reason, reversed_at, created_at,
      clinics(name, city, quartier, phone),
      patients(full_name, patient_code),
      insurers(name),
      cashier:staff!payments_received_by_fkey(full_name),
      payment_splits(method, amount_xaf),
      payment_allocations(amount_xaf, payer_type, service_charges(description)),
      invoices(invoice_number, invoice_items(amount_xaf, service_charges(description)))
    `)
    .eq('id', id)
    .maybeSingle()

  // A missing payment is a genuine 404. A failed relationship/query must remain
  // an application error so it is visible in diagnostics rather than disguised.
  if (error) {
    console.error('[payment-receipt] Failed to load receipt data', {
      paymentId: id,
      code: error.code,
      message: error.message,
    })
    throw new Error('Unable to load payment receipt')
  }
  if (!payment) notFound()

  const { data: depositEntries } = await supabase
    .from('patient_deposit_ledger')
    .select('entry_type, notes')
    .eq('payment_id', id)

  const clinic = payment.clinics as any
  const patient = payment.patients as any
  const cashier = payment.cashier as any
  const insurer = payment.insurers as any
  const invoice = payment.invoices as any
  const allocations = (payment.payment_allocations ?? []) as any[]

  return (
    <div>
      <div style={{ textAlign: 'center', marginBottom: '24px', borderBottom: '2px solid #16211E', paddingBottom: '16px' }}>
        <h1 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>{clinic?.name}</h1>
        <p style={{ fontSize: '12px', color: '#5C6B65', margin: '4px 0 0' }}>
          {clinic?.quartier}, {clinic?.city}{clinic?.phone ? ` · ${clinic.phone}` : ''}
        </p>
        <p style={{ fontSize: '13px', margin: '10px 0 0' }}>{lang === 'fr' ? 'Reçu de paiement' : 'Payment Receipt'}</p>
      </div>

      <p style={{ fontSize: '12px', color: '#5C6B65', margin: '0 0 4px' }}>
        {new Date(payment.created_at).toLocaleString(locale)} · {lang === 'fr' ? 'Encaissé par' : 'Collected by'}: {cashier?.full_name}
      </p>
      {patient?.full_name ? (
        <p style={{ fontSize: '14px', margin: '0 0 16px' }}><strong>{patient.full_name}</strong> — {patient.patient_code}</p>
      ) : (
        <p style={{ fontSize: '14px', margin: '0 0 16px' }}>{lang === 'fr' ? 'Assureur' : 'Insurer'}: <strong>{insurer?.name ?? '—'}</strong></p>
      )}

      {payment.status === 'reversed' && <p style={{ fontSize: '12px', fontWeight: 600, color: '#A33', margin: '0 0 10px' }}>{lang === 'fr' ? 'PAIEMENT ANNULÉ' : 'PAYMENT REVERSED'}{payment.reversed_reason ? ` — ${payment.reversed_reason}` : ''}</p>}

      {invoice?.invoice_number && (
        <p style={{ fontSize: '12px', color: '#5C6B65', margin: '0 0 10px' }}>{lang === 'fr' ? 'Facture' : 'Invoice'} {invoice.invoice_number}</p>
      )}

      {allocations.length===0 && !invoice && (depositEntries ?? []).some((entry: any) => entry.entry_type==='deposit') && (
        <p style={{ fontSize: '13px', margin: '2px 0 12px' }}>
          {lang === 'fr' ? 'Dépôt patient reçu' : 'Patient deposit received'}
        </p>
      )}

      {allocations.length > 0 ? allocations.map((allocation: any, i: number) => (
        <p key={i} style={{ fontSize: '13px', margin: '2px 0' }}>
          {allocation.service_charges?.description ?? (lang === 'fr' ? 'Prestation' : 'Service')} — {Number(allocation.amount_xaf).toLocaleString(locale)} FCFA
          <span style={{ color: '#5C6B65', fontSize: '11px' }}> ({allocation.payer_type === 'insurer' ? (lang === 'fr' ? 'assureur' : 'insurer') : 'patient'})</span>
        </p>
      )) : (invoice?.invoice_items ?? []).map((item: any, i: number) => (
        <p key={i} style={{ fontSize: '13px', margin: '2px 0' }}>
          {item.service_charges?.description} — {Number(item.amount_xaf).toLocaleString(locale)} FCFA
        </p>
      ))}

      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '2px solid #16211E', paddingTop: '10px', marginTop: '16px', fontSize: '15px', fontWeight: 600 }}>
        <span>{lang === 'fr' ? 'Montant payé' : 'Amount paid'}</span>
        <span>{Number(payment.total_amount_xaf).toLocaleString(locale)} FCFA</span>
      </div>
      <p style={{ fontSize: '12px', color: '#5C6B65', margin: '6px 0 0', textAlign: 'right' }}>
        {(payment.payment_splits ?? []).map((s: any) => METHOD_LABELS[s.method]?.[lang] ?? s.method).join(', ')}
      </p>
      {Number(payment.unapplied_amount_xaf ?? 0) > 0 && (
        <p style={{ fontSize: '12px', color: '#8A5A00', margin: '8px 0 0', textAlign: 'right' }}>
          {lang === 'fr' ? 'Crédit non affecté / à rapprocher' : 'Unapplied credit / pending reconciliation'}: {Number(payment.unapplied_amount_xaf).toLocaleString(locale)} FCFA
        </p>
      )}

      <p style={{ fontSize: '11px', color: '#5C6B65', marginTop: '40px', textAlign: 'center' }}>
        {lang === 'fr' ? 'Merci de votre confiance.' : 'Thank you for your trust.'}
      </p>
    </div>
  )
}
