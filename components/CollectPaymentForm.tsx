'use client'

// components/CollectPaymentForm.tsx

import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { collectPayment, collectChargesDirectly } from '@/lib/actions/billing'
import { useLang } from '@/lib/i18n/LangContext'

export default function CollectPaymentForm({
  invoiceId, chargeIds, patientId, balance, totalOwed, onSuccess, lang: langProp,
}: {
  invoiceId: string | null
  chargeIds?: string[]
  patientId?: string
  balance?: number
  totalOwed?: number
  onSuccess?: () => void
  lang?: 'fr' | 'en'
  locale?: string
}) {
  const langCtx = useLang()
  const lang = langProp ?? langCtx
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submitLockRef = useRef(false)
  const operationIdRef = useRef<string | null>(null)

  const defaultAmount = balance ?? totalOwed ?? 0

  const inputStyle: React.CSSProperties = {
    padding: '7px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    fontSize: '12px', background: 'var(--color-bg)', color: 'var(--color-text-primary)',
  }

  async function handleSubmit(formData: FormData) {
    if (submitLockRef.current) return
    submitLockRef.current = true
    setError(null)
    setSubmitting(true)

    try {
      let result
      if (invoiceId) {
        result = await collectPayment(invoiceId, formData, operationIdRef.current ?? (operationIdRef.current = crypto.randomUUID()), chargeIds)
      } else if (chargeIds && chargeIds.length > 0) {
        result = await collectChargesDirectly(chargeIds, formData, patientId, operationIdRef.current ?? (operationIdRef.current = crypto.randomUUID()))
      } else {
        setError('No invoice or charges to collect.')
        return
      }
      if (result && 'error' in result && result.error) {
        setError(result.error)
      } else {
        // Open the printable receipt in a new tab
        if ('paymentId' in result && result.paymentId) {
          window.open(`/print/payments/${result.paymentId}`, '_blank')
        }
        operationIdRef.current = null
        router.refresh()
        onSuccess?.()
      }
    } catch (err) {
      console.error('Payment submission failed:', err)
      setError(lang === 'fr' ? 'Impossible d’enregistrer le paiement.' : 'Unable to record the payment.')
    } finally {
      setSubmitting(false)
      submitLockRef.current = false
    }
  }

  return (
    <form action={handleSubmit} aria-busy={submitting} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
      <input name="amount_xaf" type="number" step="any" defaultValue={defaultAmount || undefined}
        onChange={() => { operationIdRef.current = null }}
        placeholder={lang === 'fr' ? 'Montant' : 'Amount'} required style={{ ...inputStyle, width: '110px' }} />
      <select name="payment_method" style={inputStyle} onChange={() => { operationIdRef.current = null }}>
        <option value="cash">{lang === 'fr' ? 'Comptant' : 'Cash'}</option>
        <option value="momo">MTN MoMo</option>
        <option value="orange_money">Orange Money</option>
      </select>
      <input name="reference" placeholder={lang === 'fr' ? 'Réf. transaction (optionnel)' : 'Transaction ref. (optional)'}
        style={{ ...inputStyle, width: '160px' }} onChange={() => { operationIdRef.current = null }} />
      <button type="submit" disabled={submitting} style={{
        fontSize: '12px', padding: '7px 14px', borderRadius: 'var(--radius-sm)', border: 'none',
        background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: submitting ? 'not-allowed' : 'pointer',
      }}>
        {submitting ? '…' : (lang === 'fr' ? 'Encaisser' : 'Collect')}
      </button>
      {error && <p style={{ fontSize: '11px', color: 'var(--color-critical-text)', width: '100%', margin: 0 }}>{error}</p>}
    </form>
  )
}
