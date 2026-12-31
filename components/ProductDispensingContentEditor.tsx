'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { updateProductDispensingContentAction } from '@/lib/actions/pharmacy'
import { useLang } from '@/lib/i18n/LangContext'

export default function ProductDispensingContentEditor({
  productId, quantity, unit, stockUnit, canEdit,
}: {
  productId: string; quantity: number; unit: string; stockUnit: string; canEdit: boolean
}) {
  const lang = useLang()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  if (!canEdit) return <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 3 }}>
    {lang === 'fr' ? 'Contenu par unité' : 'Content per stock unit'}: {quantity} {unit}
  </div>

  async function submit(formData: FormData) {
    setBusy(true); setError(null); setSaved(false)
    const result = await updateProductDispensingContentAction(productId, formData)
    if (result && 'error' in result && result.error) setError(result.error)
    else { setSaved(true); router.refresh() }
    setBusy(false)
  }

  return (
    <form action={submit} style={{ display: 'flex', alignItems: 'end', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
      <span style={{ fontSize: 10, color: 'var(--color-text-secondary)', alignSelf: 'center' }}>
        {lang === 'fr' ? 'Contenu / unité de stock' : 'Content / stock unit'}
      </span>
      <input name="dispensing_content_quantity" type="number" min="0.001" step="0.001" required defaultValue={quantity} aria-label="Content quantity" style={{ width: 75, padding: '4px 6px', fontSize: 10, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      <input name="dispensing_content_unit" required defaultValue={unit || stockUnit} aria-label="Content unit" style={{ width: 85, padding: '4px 6px', fontSize: 10, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      <button type="submit" disabled={busy} style={{ padding: '5px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', fontSize: 10, cursor: 'pointer' }}>
        {busy ? '…' : (lang === 'fr' ? 'Enregistrer' : 'Save')}
      </button>
      {saved && <span style={{ fontSize: 10, color: 'var(--color-success-text)' }}>✓</span>}
      {error && <span style={{ width: '100%', fontSize: 10, color: 'var(--color-critical-text)' }}>{error}</span>}
    </form>
  )
}
