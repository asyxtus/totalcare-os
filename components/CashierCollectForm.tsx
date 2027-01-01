'use client'

// components/CashierCollectForm.tsx
//
// Collects one patient handover across all selected charges. The server
// creates one payment, allocates it FIFO across invoices/charges, and returns
// one receipt. Retries reuse the same operation UUID until the payload changes.

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { collectPatientPaymentAction } from '@/lib/actions/billing'
import { useLang } from '@/lib/i18n/LangContext'

interface ChargeRow {
  id: string
  invoice_id: string | null
  balance: number
}

export default function CashierCollectForm({
  chargeIds = [], charges = [], balanceXaf, patientId, cashierShiftOpen = true,
}: {
  invoiceIds?: string[]
  chargeIds?: string[]
  charges?: ChargeRow[]
  balanceXaf: number
  patientId: string
  cashierShiftOpen?: boolean
}) {
  const lang = useLang()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [amount, setAmount] = useState(String(balanceXaf))
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const submitLock = useRef(false)
  const [operationId, setOperationId] = useState<string | null>(null)

  const inputStyle: React.CSSProperties = {
    padding: '8px 12px', border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-sm)', fontSize: '13px',
    background: 'var(--color-bg)', color: 'var(--color-text-primary)',
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitLock.current) return
    submitLock.current = true

    const total = Number(amount)
    const ids = [...new Set((chargeIds.length ? chargeIds : charges.map(c => c.id)).filter(Boolean))]
    if (!Number.isFinite(total) || total <= 0 || total > balanceXaf) {
      setError(lang === 'fr' ? 'Montant invalide.' : 'Invalid amount.')
      submitLock.current = false
      return
    }
    if (!ids.length) {
      setError(lang === 'fr' ? 'Aucun frais sélectionné.' : 'No service charges selected.')
      submitLock.current = false
      return
    }

    setError(null)
    setSubmitting(true)
    const requestId = operationId ?? crypto.randomUUID()
    setOperationId(requestId)

    try {
      const result = await collectPatientPaymentAction(patientId, ids, total, method, reference, requestId)
      if (result && 'error' in result && result.error) {
        setError(result.error)
        return
      }
      if ('paymentId' in result && result.paymentId) {
        window.open('/print/payments/' + result.paymentId, '_blank')
      }
      setOperationId(null)
      setOpen(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Échec du paiement.' : 'Payment failed.'))
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  if (!open) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '5px' }}>
        {!cashierShiftOpen && (
          <span role="status" style={{ fontSize: '11px', color: 'var(--color-warning-text)', maxWidth: '220px', textAlign: 'right' }}>
            {lang === 'fr' ? 'Ouvrez votre session de caisse en haut de cette page pour encaisser.' : 'Open your cashier shift at the top of this page before collecting.'}
          </span>
        )}
        <button onClick={() => setOpen(true)} disabled={!cashierShiftOpen} style={{
          fontSize: '12px', color: 'var(--color-accent-text-on)',
          background: 'var(--color-accent)', padding: '6px 14px',
          borderRadius: 'var(--radius-sm)', border: 'none',
          cursor: cashierShiftOpen ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap',
          opacity: cashierShiftOpen ? 1 : 0.55,
        }}>
          {lang === 'fr' ? 'Encaisser' : 'Collect'}
        </button>
      </div>
    )
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
      padding: '16px',
    }} onClick={e => { if (e.target === e.currentTarget && !submitting) setOpen(false) }}>
      <div role="dialog" aria-modal="true" style={{
        background: 'var(--color-surface)', borderRadius: 'var(--radius-md)',
        padding: '24px', width: '360px', maxWidth: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.2)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <p style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
            {lang === 'fr' ? 'Encaisser le paiement' : 'Collect payment'}
          </p>
          <button onClick={() => setOpen(false)} disabled={submitting} style={{
            background: 'none', border: 'none', fontSize: '20px',
            cursor: submitting ? 'not-allowed' : 'pointer', color: 'var(--color-text-secondary)', lineHeight: 1, padding: '0 4px',
          }}>×</button>
        </div>

        <p style={{ fontSize: '24px', fontWeight: 700, fontFamily: 'var(--font-mono)', margin: '0 0 4px', color: 'var(--color-accent)' }}>
          {balanceXaf.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA
        </p>
        {new Set(charges.map(c => c.invoice_id ?? 'none')).size > 1 && (
          <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '0 0 16px' }}>
            {lang === 'fr'
              ? 'Un seul paiement et un seul reçu couvriront les frais sélectionnés, même sur plusieurs factures.'
              : 'One payment and one receipt will cover the selected charges across invoices.'}
          </p>
        )}
        {new Set(charges.map(c => c.invoice_id ?? 'none')).size <= 1 && <div style={{ marginBottom: '16px' }} />}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '4px' }}>
              {lang === 'fr' ? 'Montant encaissé (FCFA)' : 'Amount collected (FCFA)'}
            </label>
            <input type="number" value={amount} onChange={e => { setAmount(e.target.value); setOperationId(null) }}
              required min="1" max={balanceXaf} autoFocus disabled={submitting} style={{ ...inputStyle, width: '100%' }} />
          </div>

          <div>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '4px' }}>
              {lang === 'fr' ? 'Mode de paiement' : 'Payment method'}
            </label>
            <select value={method} onChange={e => { setMethod(e.target.value); setOperationId(null) }} disabled={submitting} style={{ ...inputStyle, width: '100%' }}>
              <option value="cash">{lang === 'fr' ? 'Espèces' : 'Cash'}</option>
              <option value="momo">MTN MoMo</option>
              <option value="orange_money">Orange Money</option>
            </select>
          </div>

          {method !== 'cash' && (
            <div>
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '4px' }}>
                {lang === 'fr' ? 'Référence transaction' : 'Transaction reference'}
              </label>
              <input type="text" value={reference} onChange={e => { setReference(e.target.value); setOperationId(null) }}
                placeholder={lang === 'fr' ? 'ex. ID MoMo' : 'e.g. MoMo ID'}
                disabled={submitting} style={{ ...inputStyle, width: '100%' }} />
            </div>
          )}

          {error && <p style={{ fontSize: '12px', color: 'var(--color-critical-text)', margin: 0 }}>{error}</p>}

          <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
            <button type="submit" disabled={submitting} style={{
              flex: 1, padding: '11px', borderRadius: 'var(--radius-sm)', border: 'none',
              background: 'var(--color-accent)', color: 'var(--color-accent-text-on)',
              fontSize: '14px', fontWeight: 600,
              cursor: submitting ? 'not-allowed' : 'pointer', opacity: submitting ? 0.7 : 1,
            }}>
              {submitting ? '…' : (lang === 'fr' ? '✓ Encaisser' : '✓ Collect')}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={submitting} style={{
              padding: '11px 16px', borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)', background: 'none',
              color: 'var(--color-text-secondary)', cursor: submitting ? 'not-allowed' : 'pointer',
            }}>
              {lang === 'fr' ? 'Annuler' : 'Cancel'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
