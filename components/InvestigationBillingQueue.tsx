'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { prepareSelectedLabPayment } from '@/lib/actions/labBilling'

type LabItem = {
  id: string
  status: string
  billing_status: string
  item_type: string
  price_xaf: number
  name: string
  payment_reconciliation_required?: boolean
}
type LabVisit = {
  visitId: string
  patientName: string
  patientCode: string
  isEmergency: boolean
  items: LabItem[]
}

const money = (n: number, locale: string) => new Intl.NumberFormat(locale).format(n) + ' FCFA'

export default function InvestigationBillingQueue({ rows, lang, canPrepare = true }: {
  rows: LabVisit[]
  lang: 'fr' | 'en'
  canPrepare?: boolean
}) {
  const router = useRouter()
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const selectable = useMemo(() => rows.flatMap(row => row.items
    .filter(item => ['pending_payment', 'deferred'].includes(item.billing_status)
      && !item.payment_reconciliation_required && Number(item.price_xaf) > 0)
    .map(item => ({ ...item, visitId: row.visitId }))), [rows])
  const selectedItems = selectable.filter(item => selected[item.id])
  const selectedVisitId = selectedItems[0]?.visitId ?? null
  const total = selectedItems.reduce((sum, item) => sum + Number(item.price_xaf || 0), 0)

  async function prepare() {
    if (!selectedItems.length || busy || !canPrepare) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await prepareSelectedLabPayment(selectedItems.map(item => item.id))
      if (result.error) {
        setError(result.error)
      } else {
        setNotice(lang === 'fr'
          ? 'Facture préparée. Elle est maintenant disponible dans la file de caisse pour encaissement.'
          : 'Bill prepared. It is now available in the cashier payment queue for collection.')
        setSelected({})
        router.refresh()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Préparation impossible.' : 'Unable to prepare the bill.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page-stack" aria-label={lang === 'fr' ? 'Examens à facturer' : 'Investigation orders to bill'}>
      <div>
        <h2 style={{ fontSize: 15, fontWeight: 650, margin: 0 }}>
          {lang === 'fr' ? 'Examens prescrits à facturer' : 'Ordered investigations'}
        </h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
          {lang === 'fr'
            ? 'Sélectionnez avec le patient les examens qu’il souhaite régler maintenant. Traitez un patient à la fois ; les examens non sélectionnés restent disponibles pour une facturation ultérieure.'
            : 'Select with the patient which prescribed investigations they wish to pay for now. Process one patient at a time; unselected orders remain available for later billing.'}
        </p>
      </div>

      {!rows.length ? (
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 18, background: 'var(--color-surface)' }}>
          <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: 0 }}>
            {lang === 'fr' ? 'Aucun examen prescrit en attente de facturation.' : 'No ordered investigations are awaiting billing.'}
          </p>
        </div>
      ) : rows.map(row => (
        <article key={row.visitId} style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', overflow: 'hidden' }}>
          <header style={{ padding: '12px 14px', borderBottom: '1px solid var(--color-border-subtle)', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
            <div>
              <strong style={{ fontSize: 13 }}>{row.patientName}</strong>
              {row.isEmergency && <span style={{ marginLeft: 8, fontSize: 10, color: 'var(--color-critical-text)', fontWeight: 700 }}>{lang === 'fr' ? 'URGENCE' : 'EMERGENCY'}</span>}
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 3 }}>{row.patientCode}</div>
            </div>
            <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {row.items.length} {lang === 'fr' ? 'examen(s)' : 'test(s)'}
            </span>
          </header>
          {row.items.map(item => {
            const belongsToAnotherPatient = Boolean(selectedVisitId && selectedVisitId !== row.visitId)
            const canSelect = canPrepare && !belongsToAnotherPatient && ['pending_payment', 'deferred'].includes(item.billing_status)
              && !item.payment_reconciliation_required && Number(item.price_xaf) > 0
            const statusLabel = item.payment_reconciliation_required
              ? (lang === 'fr' ? 'Rapprochement requis' : 'Reconciliation hold')
              : item.billing_status === 'deferred'
                ? (lang === 'fr' ? 'Différé' : 'Deferred')
                : (lang === 'fr' ? 'À facturer' : 'Awaiting bill')
            return (
              <label key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--color-border-subtle)', opacity: canSelect ? 1 : .62, cursor: canSelect ? 'pointer' : 'default' }}>
                <input
                  type="checkbox"
                  disabled={!canSelect || busy}
                  checked={!!selected[item.id]}
                  onChange={event => setSelected(current => ({ ...current, [item.id]: event.target.checked }))}
                  aria-label={item.name}
                />
                <span style={{ flex: 1, minWidth: 0, fontSize: 12 }}>{item.name}</span>
                <span style={{ fontSize: 12, fontWeight: 650, whiteSpace: 'nowrap' }}>{money(Number(item.price_xaf), locale)}</span>
                <span style={{ fontSize: 10, color: item.payment_reconciliation_required ? 'var(--color-critical-text)' : 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{statusLabel}</span>
              </label>
            )
          })}
        </article>
      ))}

      {canPrepare && (
        <div style={{ position: 'sticky', bottom: 8, zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '12px 14px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', boxShadow: '0 6px 22px rgba(15,23,42,.08)' }}>
          <div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Examens sélectionnés' : 'Selected investigations'}: {selectedItems.length}</div>
            <strong style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums' }}>{money(total, locale)}</strong>
          </div>
          <button type="button" disabled={!selectedItems.length || busy} onClick={prepare} style={{ minHeight: 42, padding: '10px 16px', border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 650, cursor: !selectedItems.length || busy ? 'not-allowed' : 'pointer', opacity: !selectedItems.length || busy ? .55 : 1 }}>
            {busy ? (lang === 'fr' ? 'Préparation…' : 'Preparing…') : (lang === 'fr' ? 'Préparer la facture' : 'Prepare bill')}
          </button>
        </div>
      )}
      {!canPrepare && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'La préparation des factures est réservée au personnel autorisé de la caisse.' : 'Bill preparation is restricted to authorised cashier staff.'}</p>}
      {notice && <p role="status" style={{ color: 'var(--color-success-text)', fontSize: 12, margin: 0 }}>{notice}</p>}
      {error && <p role="alert" style={{ color: 'var(--color-critical-text)', fontSize: 12, margin: 0 }}>{error}</p>}
    </section>
  )
}
