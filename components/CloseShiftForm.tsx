'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { closeShift } from '@/lib/actions/billing'
import { useLang } from '@/lib/i18n/LangContext'

type TenderKey = 'cash' | 'momo' | 'orange_money'
type ExpectedTenders = Record<TenderKey, number>

export default function CloseShiftForm({
  shiftId,
  openingCash,
  expectedTenders,
}: {
  shiftId: string
  openingCash: number
  expectedTenders: ExpectedTenders
}) {
  const lang = useLang()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const labels: Record<TenderKey, { en: string; fr: string; reference: string }> = {
    cash: { en: 'Physical cash counted (includes opening float)', fr: 'Espèces comptées (fonds initial inclus)', reference: '' },
    momo: { en: 'MTN MoMo statement total', fr: 'Total relevé MTN MoMo', reference: 'MTN MoMo reference / statement' },
    orange_money: { en: 'Orange Money statement total', fr: 'Total relevé Orange Money', reference: 'Orange Money reference / statement' },
  }

  async function handleSubmit(formData: FormData) {
    setError(null)
    setSubmitting(true)
    const result = await closeShift(shiftId, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      setSubmitting(false)
    } else {
      setOpen(false)
      setSubmitting(false)
      router.refresh()
    }
  }

  if (!open) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <span style={{ fontSize: '12px', color: 'var(--color-success-text)' }}>
          ✓ {lang === 'fr' ? 'Caisse ouverte — fonds initial' : 'Shift open — opening float'} {Number(openingCash).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA
        </span>
        <button onClick={() => setOpen(true)} style={{
          fontSize: '13px', padding: '8px 16px', borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--color-border)', background: 'var(--color-surface)',
          color: 'var(--color-text-primary)', cursor: 'pointer',
        }}>
          {lang === 'fr' ? 'Clôturer la caisse' : 'Close shift'}
        </button>
      </div>
    )
  }

  return (
    <form action={handleSubmit} style={{
      width: 'min(100%, 540px)', display: 'grid', gap: '10px',
      padding: '14px', border: '1px solid var(--color-border)',
      borderRadius: 'var(--radius-md)', background: 'var(--color-surface)',
    }}>
      <div>
        <strong style={{ fontSize: '14px' }}>{lang === 'fr' ? 'Rapprochement de fin de poste' : 'Shift reconciliation'}</strong>
        <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>
          {lang === 'fr'
            ? 'Comparez les montants attendus avec les espèces et les relevés réellement comptés.'
            : 'Compare expected collections with the physical cash and provider statements actually counted.'}
        </p>
      </div>
      {(['cash', 'momo', 'orange_money'] as TenderKey[]).map((key) => (
        <div key={key} style={{
          display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(130px, 180px)',
          gap: '8px', alignItems: 'center', padding: '9px 0',
          borderTop: '1px solid var(--color-border-subtle)',
        }}>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600 }}>
              {lang === 'fr' ? labels[key].fr : labels[key].en}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '3px' }}>
              {lang === 'fr' ? 'Attendu' : 'Expected'}: {Number(expectedTenders[key] ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA
            </div>
            {key !== 'cash' && (
              <input
                name={`${key}_reference`}
                placeholder={labels[key].reference}
                style={{ width: '100%', marginTop: '6px', padding: '7px 9px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', fontSize: '11px', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}
              />
            )}
          </div>
          <input
            name={`${key}_counted_xaf`}
            type="number"
            min="0"
            step="0.01"
            required
            placeholder={lang === 'fr' ? 'Montant compté' : 'Counted amount'}
            style={{ width: '100%', boxSizing: 'border-box', padding: '9px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', fontSize: '13px', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}
          />
        </div>
      ))}
      <textarea
        name="notes"
        rows={2}
        placeholder={lang === 'fr' ? 'Notes ou explication des écarts (facultatif)' : 'Notes or variance explanation (optional)'}
        style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', fontSize: '12px', background: 'var(--color-bg)', color: 'var(--color-text-primary)', resize: 'vertical' }}
      />
      {error && <p style={{ fontSize: '11px', color: 'var(--color-critical-text)', margin: 0 }}>{error}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
        <button type="button" disabled={submitting} onClick={() => setOpen(false)} style={{
          fontSize: '12px', padding: '8px 12px', borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-primary)',
        }}>{lang === 'fr' ? 'Annuler' : 'Cancel'}</button>
        <button type="submit" disabled={submitting} style={{
          fontSize: '12px', padding: '8px 14px', borderRadius: 'var(--radius-sm)', border: 'none',
          background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer',
          opacity: submitting ? 0.6 : 1,
        }}>{submitting ? '…' : (lang === 'fr' ? 'Confirmer la clôture' : 'Confirm close')}</button>
      </div>
    </form>
  )
}
