'use client'

import { useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { createWardStockReplenishmentRequestAction, dispatchWardStockReplenishmentRequestAction } from '@/lib/actions/pharmacy'
import { useLang } from '@/lib/i18n/LangContext'

type Location = { id: string; name: string; location_type: string; allow_nurse_issue: boolean }
type Product = { id: string; name: string; unit: string }
type Batch = { batch_id: string; product_id: string; product_name: string; batch_number: string; expiry_date: string; available_quantity: number }
type Request = {
  id: string; product_id: string; product_name: string; location_id: string; location_name: string
  requested_quantity: number; dispatched_quantity: number; received_quantity: number
  urgency: string; reason: string; status: string; requested_at: string
}

export default function StockReplenishmentWorkspace({
  locations, products, batches, requests, canRequest, canDispatch,
}: {
  locations: Location[]; products: Product[]; batches: Batch[]; requests: Request[]
  canRequest: boolean; canDispatch: boolean
}) {
  const lang = useLang()
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [selectedProduct, setSelectedProduct] = useState(products[0]?.id ?? '')
  const label = (en: string, fr: string) => lang === 'fr' ? fr : en
  const fieldStyle: CSSProperties = {
    display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: 8,
    border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 12,
  }

  async function createRequest(formData: FormData) {
    setBusy('create'); setError(null); setMessage(null)
    const result = await createWardStockReplenishmentRequestAction(formData)
    if (result && 'error' in result && result.error) setError(result.error)
    else setMessage(label('Replenishment request sent to pharmacy.', 'Demande envoyée à la pharmacie.'))
    setBusy(null); router.refresh()
  }

  async function dispatch(requestId: string, formData: FormData) {
    setBusy(requestId); setError(null); setMessage(null)
    const result = await dispatchWardStockReplenishmentRequestAction(requestId, formData)
    if (result && 'error' in result && result.error) setError(result.error)
    else setMessage(label('Transfer dispatched. The care area must confirm receipt.', 'Transfert expédié. Le service doit confirmer la réception.'))
    setBusy(null); router.refresh()
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {canRequest && (
        <section style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: 14 }}>
          <h2 style={{ fontSize: 14, margin: '0 0 5px' }}>{label('Request ward or emergency stock', 'Demander du stock pour le service ou les urgences')}</h2>
          <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '0 0 12px' }}>
            {label('Requests are sent to the pharmacy. Stock is not available until pharmacy dispatches it and the receiving nurse confirms receipt.', 'Les demandes sont transmises à la pharmacie. Le stock devient disponible après expédition et confirmation de réception par le service.')}
          </p>
          {products.length === 0 || locations.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{label('No active medication products or requestable locations are configured.', 'Aucun médicament actif ou emplacement de demande configuré.')}</p>
          ) : (
            <form action={createRequest} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 9, alignItems: 'end' }}>
              <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{label('Destination', 'Destination')}
                <select name="location_id" required defaultValue="" style={fieldStyle}>
                  <option value="" disabled>{label('Choose location', 'Choisir un emplacement')}</option>
                  {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{label('Medication', 'Médicament')}
                <select name="product_id" required value={selectedProduct} onChange={e => setSelectedProduct(e.target.value)} style={fieldStyle}>
                  {products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.unit}</option>)}
                </select>
              </label>
              <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{label('Quantity (stock units)', 'Quantité (unités de stock)')}
                <input name="quantity" type="number" min="1" step="1" required style={fieldStyle} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{label('Priority', 'Priorité')}
                <select name="urgency" defaultValue="routine" style={fieldStyle}>
                  <option value="routine">{label('Routine', 'Normale')}</option>
                  <option value="urgent">{label('Urgent', 'Urgente')}</option>
                  <option value="emergency">{label('Emergency', 'Urgence')}</option>
                </select>
              </label>
              <label style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--color-text-secondary)' }}>{label('Reason', 'Motif')}
                <input name="reason" required minLength={3} placeholder={label('e.g. low par level / admitted patient treatment', 'ex. stock bas / traitement d’un patient hospitalisé')} style={fieldStyle} />
              </label>
              <button type="submit" disabled={busy !== null} style={{ padding: '9px 12px', border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: 12 }}>
                {busy === 'create' ? '…' : label('Submit request', 'Envoyer la demande')}
              </button>
            </form>
          )}
        </section>
      )}

      {message && <p style={{ fontSize: 12, color: 'var(--color-success-text)', margin: 0 }}>{message}</p>}
      {error && <p style={{ fontSize: 12, color: 'var(--color-critical-text)', margin: 0 }}>{error}</p>}

      <section style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: 14 }}>
        <h2 style={{ fontSize: 14, margin: '0 0 10px' }}>{label('Replenishment requests', 'Demandes de réapprovisionnement')}</h2>
        {requests.length === 0 ? <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{label('No outstanding requests.', 'Aucune demande en attente.')}</p> : requests.map(r => {
          const remaining = Math.max(0, r.requested_quantity - r.dispatched_quantity)
          const choices = batches.filter(b => b.product_id === r.product_id && b.available_quantity > 0)
          return (
            <div key={r.id} style={{ borderTop: '1px solid var(--color-border-subtle)', padding: '10px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ fontSize: 12 }}>{r.product_name} · {r.location_name}</strong>
                  <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                    {label('Requested', 'Demandé')}: {r.requested_quantity} · {label('Dispatched', 'Expédié')}: {r.dispatched_quantity} · {label('Received', 'Reçu')}: {r.received_quantity} · {r.urgency.toUpperCase()}
                  </div>
                  <div style={{ fontSize: 11, marginTop: 3 }}>{r.reason}</div>
                  <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 2 }}>{r.status} · {new Date(r.requested_at).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}</div>
                </div>
                {canDispatch && remaining > 0 && (
                  <form action={(fd) => dispatch(r.id, fd)} style={{ display: 'grid', gridTemplateColumns: 'minmax(150px,1fr) 76px auto', gap: 6, alignItems: 'end', minWidth: 290 }}>
                    <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{label('Central batch', 'Lot pharmacie')}
                      <select name="batch_id" required defaultValue="" style={fieldStyle}>
                        <option value="" disabled>{label('Choose batch', 'Choisir un lot')}</option>
                        {choices.map(b => <option key={b.batch_id} value={b.batch_id}>{b.batch_number} · {b.available_quantity} · exp {b.expiry_date}</option>)}
                      </select>
                    </label>
                    <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{label('Qty', 'Qté')}
                      <input name="quantity" type="number" min="1" max={remaining} required style={fieldStyle} />
                    </label>
                    <button type="submit" disabled={busy !== null || choices.length === 0} style={{ padding: '8px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: 11 }}>
                      {busy === r.id ? '…' : label('Dispatch', 'Expédier')}
                    </button>
                    <span style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>{remaining} {label('stock unit(s) remaining to dispatch. The receiving nurse confirms the transfer separately.', 'unité(s) restent à expédier. Le service confirme séparément la réception.')}</span>
                  </form>
                )}
              </div>
            </div>
          )
        })}
      </section>
    </div>
  )
}
