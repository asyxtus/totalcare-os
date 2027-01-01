'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createStockTransferAction, receiveStockTransferAction } from '@/lib/actions/pharmacy'
import { useLang } from '@/lib/i18n/LangContext'

type Location = { id: string; name: string; location_type: string; allow_nurse_issue: boolean }
type Batch = { batch_id: string; product_id: string; product_name: string; batch_number: string; expiry_date: string; available_quantity: number }
type Transfer = { id: string; quantity: number; batch_number: string; product_name: string; from_name: string; to_name: string; dispatched_at: string; notes: string | null }
type StockRow = { location_id: string; location_name: string; location_type: string; product_name: string; available_quantity: number }

export default function StockTransferWorkspace({
  locations, centralBatches, transfers, stockRows, canDispatch, canReceive,
}: {
  locations: Location[]
  centralBatches: Batch[]
  transfers: Transfer[]
  stockRows: StockRow[]
  canDispatch: boolean
  canReceive: boolean
}) {
  const lang = useLang()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [selectedBatchId, setSelectedBatchId] = useState(centralBatches[0]?.batch_id ?? '')
  const selectedBatch = centralBatches.find(b => b.batch_id === selectedBatchId)

  async function dispatch(formData: FormData) {
    setBusy(true); setError(null); setMessage(null)
    const result = await createStockTransferAction(formData)
    if (result && 'error' in result && result.error) setError(result.error)
    else setMessage(lang === 'fr' ? 'Transfert envoyé. Le stock sera disponible après confirmation de réception.' : 'Transfer dispatched. Stock becomes available after receipt is confirmed.')
    setBusy(false)
    router.refresh()
  }

  async function receive(id: string) {
    setBusy(true); setError(null); setMessage(null)
    const result = await receiveStockTransferAction(id)
    if (result && 'error' in result && result.error) setError(result.error)
    else setMessage(lang === 'fr' ? 'Réception confirmée.' : 'Receipt confirmed.')
    setBusy(false)
    router.refresh()
  }

  const money = (n: number) => Number(n ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {canDispatch && (
        <section style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: '14px' }}>
          <h2 style={{ fontSize: '14px', margin: '0 0 4px' }}>{lang === 'fr' ? 'Envoyer du stock vers un service' : 'Dispatch stock to a care area'}</h2>
          <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '0 0 12px' }}>
            {lang === 'fr' ? 'Le stock est déduit de la pharmacie centrale à l’envoi et ajouté au service uniquement après confirmation de réception.' : 'Stock leaves central pharmacy when dispatched and becomes available to the destination only after receipt is confirmed.'}
          </p>
          {centralBatches.length === 0 ? (
            <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucun lot utilisable disponible dans la pharmacie centrale.' : 'No usable batches available in central pharmacy.'}</p>
          ) : (
            <form action={dispatch} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '9px', alignItems: 'end' }}>
              <input type="hidden" name="from_location_id" value={locations.find(l => l.location_type === 'pharmacy')?.id ?? ''} />
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {lang === 'fr' ? 'Lot à transférer' : 'Batch to transfer'}
                <select name="batch_id" value={selectedBatchId} onChange={e => setSelectedBatchId(e.target.value)} required style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                  {centralBatches.map(b => <option key={b.batch_id} value={b.batch_id}>{b.product_name} · {b.batch_number} · {b.available_quantity} {lang === 'fr' ? 'disponible(s)' : 'available'} · exp {b.expiry_date}</option>)}
                </select>
              </label>
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {lang === 'fr' ? 'Destination' : 'Destination'}
                <select name="to_location_id" required defaultValue="" style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                  <option value="" disabled>{lang === 'fr' ? 'Choisir un service' : 'Choose a care area'}</option>
                  {locations.filter(l => l.location_type === 'ward' || l.location_type === 'emergency' || l.location_type === 'theatre' || l.location_type === 'procedure').map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {lang === 'fr' ? 'Quantité' : 'Quantity'}
                <input name="quantity" type="number" min="1" max={selectedBatch?.available_quantity ?? 1} required placeholder={selectedBatch ? `Max ${selectedBatch.available_quantity}` : ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '4px', padding: '8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
              </label>
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {lang === 'fr' ? 'Motif / commentaire' : 'Reason / note'}
                <input name="notes" placeholder={lang === 'fr' ? 'Ex. stock de garde' : 'e.g. night-shift stock'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '4px', padding: '8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
              </label>
              <button type="submit" disabled={busy || !locations.some(l => l.location_type === 'pharmacy')} style={{ padding: '9px 12px', border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: '12px', opacity: busy ? .6 : 1 }}>
                {busy ? '…' : (lang === 'fr' ? 'Envoyer le transfert' : 'Dispatch transfer')}
              </button>
            </form>
          )}
        </section>
      )}

      {message && <p style={{ fontSize: '12px', color: 'var(--color-success-text)' }}>{message}</p>}
      {error && <p style={{ fontSize: '12px', color: 'var(--color-critical-text)' }}>{error}</p>}

      <section style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: '14px' }}>
        <h2 style={{ fontSize: '14px', margin: '0 0 10px' }}>{lang === 'fr' ? 'Transferts en attente de réception' : 'Transfers awaiting receipt'}</h2>
        {transfers.length === 0 ? <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucun transfert en transit.' : 'No transfers in transit.'}</p> : transfers.map(t => (
          <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center', flexWrap: 'wrap', padding: '9px 0', borderTop: '1px solid var(--color-border-subtle)' }}>
            <div>
              <strong style={{ fontSize: '12px' }}>{t.product_name} · {t.batch_number}</strong>
              <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>{t.quantity} {lang === 'fr' ? 'unité(s)' : 'unit(s)'} · {t.from_name} → {t.to_name} · {new Date(t.dispatched_at).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}</div>
              {t.notes && <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{t.notes}</div>}
            </div>
            {canReceive && (
              <button type="button" disabled={busy} onClick={() => receive(t.id)} style={{ padding: '7px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: '11px' }}>
                {lang === 'fr' ? 'Confirmer réception' : 'Confirm receipt'}
              </button>
            )}
          </div>
        ))}
      </section>

      <section style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: '14px' }}>
        <h2 style={{ fontSize: '14px', margin: '0 0 10px' }}>{lang === 'fr' ? 'Stock par emplacement' : 'Stock by location'}</h2>
        {stockRows.length === 0 ? <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucun stock utilisable par emplacement.' : 'No usable stock by location.'}</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
              <thead><tr><th style={{ textAlign: 'left', padding: '7px' }}>{lang === 'fr' ? 'Emplacement' : 'Location'}</th><th style={{ textAlign: 'left', padding: '7px' }}>{lang === 'fr' ? 'Produit' : 'Product'}</th><th style={{ textAlign: 'right', padding: '7px' }}>{lang === 'fr' ? 'Quantité' : 'Quantity'}</th></tr></thead>
              <tbody>{stockRows.map((r, i) => <tr key={`${r.location_id}-${r.product_name}-${i}`}>
                <td style={{ padding: '7px', borderTop: '1px solid var(--color-border-subtle)' }}>{r.location_name}</td>
                <td style={{ padding: '7px', borderTop: '1px solid var(--color-border-subtle)' }}>{r.product_name}</td>
                <td style={{ textAlign: 'right', padding: '7px', borderTop: '1px solid var(--color-border-subtle)' }}>{money(r.available_quantity)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
