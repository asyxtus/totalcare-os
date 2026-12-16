'use client'

import { useMemo, useState } from 'react'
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

const money = (n: number) => new Intl.NumberFormat('fr-FR').format(n) + ' FCFA'

export default function ReceptionLabPaymentQueue({ rows, lang }: { rows: LabVisit[]; lang: 'fr' | 'en' }) {
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const selectable = useMemo(() => rows.flatMap(r => r.items
    .filter(i => ['pending_payment', 'deferred'].includes(i.billing_status) && !i.payment_reconciliation_required && Number(i.price_xaf) > 0)
    .map(i => ({ ...i, visitId: r.visitId }))), [rows])
  const selectedItems = selectable.filter(i => selected[i.id])
  const total = selectedItems.reduce((sum, i) => sum + Number(i.price_xaf || 0), 0)

  async function prepare() {
    if (!selectedItems.length) return
    setBusy(true); setError(null); setNotice(null)
    const result = await prepareSelectedLabPayment(selectedItems.map(i => i.id))
    if (result.error) setError(result.error)
    else {
      setNotice(lang === 'fr'
        ? 'Facture préparée. Le paiement peut maintenant être encaissé dans le module Facturation & Caisse.'
        : 'Invoice prepared. Payment can now be collected in the Billing & Cashier module.')
      setSelected({})
    }
    setBusy(false)
  }

  return (
    <section style={{ marginTop: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 8 }}>
        <div>
          <h2 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>{lang === 'fr' ? 'Examens à facturer' : 'Investigations to bill'}</h2>
          <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>
            {lang === 'fr' ? 'Sélectionnez les examens à ajouter à une facture. Aucun paiement n’est encaissé à la réception.' : 'Select investigations to add to an invoice. Reception does not collect payments.'}
          </p>
        </div>
        {selectedItems.length > 0 && <strong style={{ fontSize: 12 }}>{money(total)}</strong>}
      </div>
      {rows.length === 0 ? <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucun examen en attente de facturation.' : 'No investigations awaiting billing.'}</p> : rows.map(row => (
        <div key={row.visitId} style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', marginBottom: 10, overflow: 'hidden' }}>
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--color-border-subtle)' }}>
            <strong style={{ fontSize: 13 }}>{row.patientName}</strong>
            {row.isEmergency && <span style={{ marginLeft: 7, fontSize: 10, color: 'var(--color-critical-text)' }}>{lang === 'fr' ? 'URGENCE' : 'EMERGENCY'}</span>}
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 2 }}>{row.patientCode}</div>
          </div>
          {row.items.map(item => {
            const canSelect = ['pending_payment', 'deferred'].includes(item.billing_status) && !item.payment_reconciliation_required && Number(item.price_xaf) > 0
            return <label key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 12px', borderBottom: '1px solid var(--color-border-subtle)', opacity: canSelect ? 1 : .55, cursor: canSelect ? 'pointer' : 'default' }}>
              <input type="checkbox" disabled={!canSelect} checked={!!selected[item.id]} onChange={e => setSelected(s => ({ ...s, [item.id]: e.target.checked }))} />
              <span style={{ flex: 1, fontSize: 12 }}>{item.name}</span>
              <span style={{ fontSize: 11, fontWeight: 600 }}>{money(Number(item.price_xaf))}</span>
              <span style={{ fontSize: 10, color: item.payment_reconciliation_required ? 'var(--color-critical-text)' : 'var(--color-text-secondary)' }}>
                {item.payment_reconciliation_required ? (lang === 'fr' ? 'Rapprochement requis' : 'Reconciliation required') : item.billing_status === 'deferred' ? (lang === 'fr' ? 'Différé' : 'Deferred') : (lang === 'fr' ? 'À facturer' : 'To bill')}
              </span>
            </label>
          })}
        </div>
      ))}
      {selectedItems.length > 0 && <button type="button" disabled={busy} onClick={prepare} style={{ width: '100%', padding: '10px 14px', border: 'none', borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 600, cursor: 'pointer' }}>
        {busy ? '…' : (lang === 'fr' ? `Préparer la facture — ${money(total)}` : `Prepare invoice — ${money(total)}`)}
      </button>}
      {notice && <p role="status" style={{ color: 'var(--color-success-text)', fontSize: 12, marginTop: 8 }}>{notice}</p>}
      {error && <p role="alert" style={{ color: 'var(--color-critical-text)', fontSize: 12, marginTop: 8 }}>{error}</p>}
    </section>
  )
}
