'use client'

import { useState } from 'react'
import PaymentRefundControls from '@/components/PaymentRefundControls'
import PaymentCorrectionControls from '@/components/PaymentCorrectionControls'

type PaymentTransaction = {
  id: string
  invoice_id?: string | null
  total_amount_xaf: number
  status: string
  created_at: string
  received_by_name?: string | null
  cashier_shift_id?: string | null
  payer_type?: string | null
  insurer_name?: string | null
  reversed_reason?: string | null
  reversed_at?: string | null
  patients?: { full_name?: string | null; patient_code?: string | null } | null
  payment_splits?: Array<{ method: string; amount_xaf: number; provider_transaction_ref?: string | null }>
  refunds?: Array<{ id: string; amount_xaf: number; reason: string; evidence_reference?: string | null; status: string; requested_at: string; approval_note?: string | null; payout_reference?: string | null; proof_reference?: string | null; journal_entry_id?: string | null; financial_account_id?: string | null }>
  corrections?: Array<{ id:string; correction_type:string; proposed_payload:Record<string,unknown>; reason:string; evidence_reference?:string|null; status:string; requested_at:string; requested_by:string; decision_note?:string|null; compensating_journal_entry_id?:string|null; corrected_journal_entry_id?:string|null }>
  payment_allocations?: Array<{
    amount_xaf: number
    payer_type: string
    service_charges?: {
      description?: string | null
      service_date?: string | null
      patients?: { full_name?: string | null; patient_code?: string | null } | null
    } | null
  }>
}

function money(value: number, locale: string) {
  return `${Number(value ?? 0).toLocaleString(locale)} FCFA`
}

function label(value: string, lang: 'fr' | 'en') {
  const labels: Record<string, { en: string; fr: string }> = {
    cash: { en: 'Cash', fr: 'Espèces' },
    momo: { en: 'MTN Mobile Money', fr: 'MTN Mobile Money' },
    orange_money: { en: 'Orange Money', fr: 'Orange Money' },
    deposit: { en: 'Patient deposit', fr: 'Acompte patient' },
    completed: { en: 'Completed', fr: 'Terminé' },
    reversed: { en: 'Reversed', fr: 'Annulé / contrepassé' },
    patient: { en: 'Patient', fr: 'Patient' },
    insurer: { en: 'Insurer', fr: 'Assureur' },
  }
  return labels[value]?.[lang] ?? value.replaceAll('_', ' ')
}

export default function PaymentTransactionList({
  payments,
  lang = 'fr',
  financialAccounts = [],
  canRequestRefund = false,
  canApproveRefund = false,
  canExecuteRefund = false,
  correctionsByPayment = {},
  patients = [],
  canRequestCorrection = false,
  canApproveCorrection = false,
}: {
  payments: PaymentTransaction[]
  lang?: 'fr' | 'en'
  financialAccounts?: Array<{ financial_account_id: string; name: string; account_kind: string; book_balance_xaf?: number }>
  canRequestRefund?: boolean
  canApproveRefund?: boolean
  canExecuteRefund?: boolean
  correctionsByPayment?: Record<string, NonNullable<PaymentTransaction['corrections']>>
  patients?: Array<{ id:string; full_name:string; patient_code:string }>
  canRequestCorrection?: boolean
  canApproveCorrection?: boolean
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const fr = lang === 'fr'

  if (!payments.length) {
    return <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>{fr ? 'Aucun paiement enregistré.' : 'No payments recorded.'}</p>
  }

  return (
    <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(170px, 1.5fr) minmax(110px, 1fr) minmax(110px, 1fr) 90px', gap: '10px', padding: '9px 14px', fontSize: '10px', color: 'var(--color-text-secondary)', textTransform: 'uppercase', borderBottom: '1px solid var(--color-border)' }}>
        <span>{fr ? 'Patient / référence' : 'Patient / reference'}</span>
        <span>{fr ? 'Date' : 'Date'}</span>
        <span style={{ textAlign: 'right' }}>{fr ? 'Montant' : 'Amount'}</span>
        <span style={{ textAlign: 'right' }}>{fr ? 'Détails' : 'Details'}</span>
      </div>
      {payments.map((payment, index) => {
        const expanded = expandedId === payment.id
        const patient = payment.patients?.full_name
          ? payment.patients
          : payment.payment_allocations?.map(a => a.service_charges?.patients).find(p => p?.full_name)
        const methods = [...new Set((payment.payment_splits ?? []).map(s => label(s.method, lang)))]
        return (
          <div key={payment.id} style={{ borderBottom: index < payments.length - 1 ? '1px solid var(--color-border-subtle)' : 'none' }}>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpandedId(expanded ? null : payment.id)}
              style={{
                width: '100%', display: 'grid', gridTemplateColumns: 'minmax(170px, 1.5fr) minmax(110px, 1fr) minmax(110px, 1fr) 90px',
                gap: '10px', alignItems: 'center', padding: '11px 14px', border: 0, background: expanded ? 'var(--color-bg)' : 'transparent',
                color: 'var(--color-text-primary)', textAlign: 'left', cursor: 'pointer', font: 'inherit',
              }}
            >
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: '12px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {patient?.full_name ?? (payment.payer_type === 'insurer' ? payment.insurer_name ?? (fr ? 'Paiement assureur' : 'Insurer payment') : fr ? 'Paiement sans patient lié' : 'Unlinked payment')}
                </span>
                <span style={{ display: 'block', fontSize: '10px', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)', marginTop: 3 }}>
                  {patient?.patient_code ?? payment.id.slice(0, 8).toUpperCase()}
                </span>
              </span>
              <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {new Date(payment.created_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
              <span style={{ textAlign: 'right', fontSize: '12px', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                {money(payment.total_amount_xaf, locale)}
                <span style={{ display: 'block', fontSize: '10px', fontFamily: 'inherit', fontWeight: 400, color: payment.status === 'reversed' ? 'var(--color-critical-text)' : 'var(--color-text-secondary)', marginTop: 3 }}>
                  {label(payment.status, lang)}
                </span>
              </span>
              <span style={{ textAlign: 'right', fontSize: '11px', color: 'var(--color-accent)' }}>
                {expanded ? (fr ? 'Masquer ↑' : 'Hide ↑') : (fr ? 'Ouvrir ↓' : 'Open ↓')}
              </span>
            </button>

            {expanded && (
              <div style={{ padding: '12px 14px 15px', background: 'var(--color-bg)', borderTop: '1px solid var(--color-border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                  <div>
                    <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>{fr ? 'Identifiant de transaction' : 'Transaction ID'}</p>
                    <p style={{ margin: '3px 0 0', fontSize: '11px', fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>{payment.id}</p>
                  </div>
                  <a href={`/print/payments/${payment.id}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-accent)', fontSize: '12px', textDecoration: 'none' }}>
                    {fr ? 'Imprimer le reçu →' : 'Print receipt →'}
                  </a>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginBottom: '13px' }}>
                  <div>
                    <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Type de payeur' : 'Payer type'}</p>
                    <p style={{ margin: '3px 0 0', fontSize: '12px' }}>{label(payment.payer_type ?? 'patient', lang)}{payment.insurer_name ? ` · ${payment.insurer_name}` : ''}</p>
                  </div>
                  <div>
                    <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Enregistré par' : 'Received by'}</p>
                    <p style={{ margin: '3px 0 0', fontSize: '12px' }}>{payment.received_by_name ?? '—'}</p>
                  </div>
                  <div>
                    <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Poste de caisse' : 'Cashier shift'}</p>
                    <p style={{ margin: '3px 0 0', fontSize: '11px', fontFamily: 'var(--font-mono)' }}>{payment.cashier_shift_id ?? (fr ? 'Non affecté' : 'Not assigned')}</p>
                  </div>
                </div>

                <p style={{ margin: '0 0 6px', fontSize: '11px', fontWeight: 650 }}>{fr ? 'Ventilation du paiement' : 'Payment breakdown'}</p>
                {(payment.payment_splits ?? []).length ? (
                  <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden', marginBottom: '12px' }}>
                    {payment.payment_splits!.map((split, i) => (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '12px', padding: '7px 9px', borderBottom: i < payment.payment_splits!.length - 1 ? '1px solid var(--color-border-subtle)' : 'none', fontSize: '11px' }}>
                        <span>{label(split.method, lang)}{split.provider_transaction_ref ? <span style={{ display: 'block', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>{fr ? 'Référence' : 'Reference'}: {split.provider_transaction_ref}</span> : null}</span>
                        <strong style={{ fontFamily: 'var(--font-mono)' }}>{money(split.amount_xaf, locale)}</strong>
                      </div>
                    ))}
                  </div>
                ) : <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>—</p>}

                <p style={{ margin: '0 0 6px', fontSize: '11px', fontWeight: 650 }}>{fr ? 'Charges réglées' : 'Settled charges'}</p>
                {(payment.payment_allocations ?? []).length ? (
                  <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden', marginBottom: '12px' }}>
                    {payment.payment_allocations!.map((allocation, i) => {
                      const charge = allocation.service_charges
                      return (
                        <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '12px', padding: '7px 9px', borderBottom: i < payment.payment_allocations!.length - 1 ? '1px solid var(--color-border-subtle)' : 'none', fontSize: '11px' }}>
                          <span>{charge?.description ?? (fr ? 'Charge liée' : 'Linked charge')}<span style={{ display: 'block', color: 'var(--color-text-secondary)', marginTop: 2 }}>{label(allocation.payer_type, lang)}{charge?.service_date ? ` · ${charge.service_date}` : ''}</span></span>
                          <strong style={{ fontFamily: 'var(--font-mono)' }}>{money(allocation.amount_xaf, locale)}</strong>
                        </div>
                      )
                    })}
                  </div>
                ) : <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>{fr ? 'Aucune ventilation par charge disponible.' : 'No charge allocation details available.'}</p>}

                {payment.status === 'reversed' && (
                  <div style={{ padding: '9px 10px', borderRadius: 'var(--radius-sm)', background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontSize: '11px' }}>
                    <strong>{fr ? 'Paiement contrepassé' : 'Payment reversed'}</strong>
                    {payment.reversed_at ? ` · ${new Date(payment.reversed_at).toLocaleString(locale)}` : ''}
                    {payment.reversed_reason ? <p style={{ margin: '4px 0 0' }}>{payment.reversed_reason}</p> : null}
                  </div>
                )}

                <PaymentRefundControls
                  paymentId={payment.id}
                  paymentStatus={payment.status}
                  payerType={payment.payer_type}
                  refunds={payment.refunds ?? []}
                  accounts={financialAccounts}
                  lang={lang}
                  canRequest={canRequestRefund}
                  canApprove={canApproveRefund}
                  canExecute={canExecuteRefund}
                />
                <PaymentCorrectionControls
                  paymentId={payment.id}
                  invoiceId={payment.invoice_id ?? null}
                  corrections={correctionsByPayment[payment.id] ?? []}
                  patients={patients}
                  accounts={financialAccounts}
                  lang={lang}
                  canRequest={canRequestCorrection}
                  canApprove={canApproveCorrection}
                />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
