'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { resolveLegacyPaymentReconciliationAction } from '@/lib/actions/billing'

type HeldCharge = {
  id: string
  description: string
  amount_xaf: number
  patient_portion_xaf: number | null
  insurer_portion_xaf: number | null
  payment_reconciliation_reason: string | null
  service_date: string
  patients: { full_name: string; patient_code: string } | null
  payment_reconciliation_snapshots: {
    original_amount_paid_xaf: number
    traceable_completed_allocations_xaf: number
    discrepancy_xaf: number
    original_status: string
    reconciliation_reason: string
  } | null
  legacy_payment_reconciliation_events: Array<{
    id: string
    decision: string
    reason: string
    evidence_reference: string | null
    created_at: string
  }>
}

export default function LegacyPaymentReconciliation({ charges, lang }: { charges: HeldCharge[]; lang: 'fr' | 'en' }) {
  const router = useRouter()
  const fr = lang === 'fr'
  const [busyId, setBusyId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Record<string, string>>({})
  const [decisions, setDecisions] = useState<Record<string, string>>({})
  const [methods, setMethods] = useState<Record<string, string>>({})

  const money = (n: number) => Number(n || 0).toLocaleString(fr ? 'fr-FR' : 'en-US') + ' FCFA'

  async function submit(chargeId: string, form: HTMLFormElement) {
    setBusyId(chargeId)
    setMessages(current => ({ ...current, [chargeId]: '' }))
    const data = new FormData(form)
    const rawDate = String(data.get('historical_received_at') || '')
    const result = await resolveLegacyPaymentReconciliationAction({
      serviceChargeId: chargeId,
      decision: String(data.get('decision') || 'unresolved') as 'confirmed_paid' | 'confirmed_unpaid' | 'unresolved',
      reason: String(data.get('reason') || ''),
      evidenceReference: String(data.get('evidence_reference') || ''),
      paymentMethod: String(data.get('payment_method') || ''),
      historicalReceivedAt: rawDate ? new Date(rawDate).toISOString() : '',
    })
    setBusyId(null)
    if ('error' in result) {
      setMessages(current => ({ ...current, [chargeId]: result.error }))
      return
    }
    setMessages(current => ({ ...current, [chargeId]: fr ? 'Décision enregistrée.' : 'Decision recorded.' }))
    router.refresh()
  }

  if (!charges.length) {
    return <p style={{ color: 'var(--color-success-text)', fontSize: 13 }}>{fr ? 'Aucun frais en attente de rapprochement historique.' : 'No legacy charges awaiting reconciliation.'}</p>
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ padding: 12, border: '1px solid var(--color-warning-text)', borderRadius: 8, background: 'var(--color-warning-bg)', fontSize: 13 }}>
        <strong>{fr ? 'Examen financier requis' : 'Finance review required'}</strong>
        <p style={{ margin: '5px 0 0' }}>{fr
          ? 'Ne confirmez un paiement que si un reçu, un relevé bancaire/MoMo ou le registre de caisse prouve que l’argent a été reçu. Une ancienne note d’audit ne suffit pas.'
          : 'Confirm a payment only when a receipt, bank/MoMo statement, or cashbook proves the money was received. An old audit note alone is not sufficient.'}</p>
      </div>
      {charges.map(charge => {
        const snap = charge.payment_reconciliation_snapshots
        const decision = decisions[charge.id] || 'unresolved'
        const events = charge.legacy_payment_reconciliation_events || []
        return (
          <section key={charge.id} style={{ border: '1px solid var(--color-border)', borderRadius: 10, background: 'var(--color-surface)', padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>{charge.patients?.full_name || (fr ? 'Patient inconnu' : 'Unknown patient')}</strong>
                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{charge.patients?.patient_code || '—'} · {charge.service_date}</div>
                <div style={{ marginTop: 6, fontSize: 13 }}>{charge.description}</div>
              </div>
              <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 13 }}>
                <strong>{money(charge.amount_xaf)}</strong>
                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{fr ? 'Montant historique déclaré payé' : 'Historically reported paid'}: {money(snap?.original_amount_paid_xaf || 0)}</div>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8, margin: '12px 0', fontSize: 12 }}>
              <div>{fr ? 'Allocation traçable' : 'Traceable allocation'}: <strong>{money(snap?.traceable_completed_allocations_xaf || 0)}</strong></div>
              <div>{fr ? 'Écart à examiner' : 'Discrepancy to review'}: <strong>{money(snap?.discrepancy_xaf || 0)}</strong></div>
              <div>{fr ? 'Part patient' : 'Patient portion'}: <strong>{money(charge.patient_portion_xaf ?? (charge.amount_xaf - (charge.insurer_portion_xaf || 0)))}</strong></div>
              <div>{fr ? 'Part assureur' : 'Insurer portion'}: <strong>{money(charge.insurer_portion_xaf || 0)}</strong></div>
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 10 }}>
              {fr ? 'Motif initial' : 'Original reason'}: {snap?.reconciliation_reason || charge.payment_reconciliation_reason || '—'}
              {' · '}{fr ? 'Statut antérieur' : 'Previous status'}: {snap?.original_status || '—'}
            </div>
            <form onSubmit={e => { e.preventDefault(); void submit(charge.id, e.currentTarget) }} style={{ display: 'grid', gap: 9 }}>
              <label style={{ fontSize: 12 }}>
                {fr ? 'Décision' : 'Decision'}
                <select name="decision" value={decision} onChange={e => setDecisions(v => ({ ...v, [charge.id]: e.target.value }))} style={fieldStyle}>
                  <option value="unresolved">{fr ? 'Non résolu — conserver le blocage' : 'Unresolved — keep hold'}</option>
                  <option value="confirmed_paid">{fr ? 'Paiement confirmé par preuve' : 'Payment confirmed with evidence'}</option>
                  <option value="confirmed_unpaid">{fr ? 'Paiement non reçu — rétablir le solde dû' : 'Payment not received — restore balance due'}</option>
                </select>
              </label>
              {decision === 'confirmed_paid' && <>
                <label style={{ fontSize: 12 }}>{fr ? 'Mode de paiement réellement reçu' : 'Actual method received'}
                  <select name="payment_method" value={methods[charge.id] || 'cash'} onChange={e => setMethods(v => ({ ...v, [charge.id]: e.target.value }))} style={fieldStyle}>
                    <option value="cash">Cash</option><option value="momo">MTN MoMo</option><option value="orange_money">Orange Money</option>
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>{fr ? 'Date/heure historique (facultatif, si connue)' : 'Historical receipt date/time (optional, if known)'}
                  <input name="historical_received_at" type="datetime-local" style={fieldStyle} />
                </label>
              </>}
              {decision !== 'unresolved' && <label style={{ fontSize: 12 }}>{fr ? 'Référence de preuve (reçu, relevé, clôture caisse)' : 'Evidence reference (receipt, statement, cashbook close)'}
                <input name="evidence_reference" required minLength={3} placeholder={fr ? 'Ex. numéro de reçu ou référence de transaction' : 'e.g. receipt or transaction reference'} style={fieldStyle} />
              </label>}
              <label style={{ fontSize: 12 }}>{fr ? 'Motif et résumé de vérification' : 'Reason and verification summary'}
                <textarea name="reason" required minLength={5} rows={2} placeholder={fr ? 'Décrivez les documents vérifiés et la décision…' : 'Describe evidence checked and why this decision is justified…'} style={{ ...fieldStyle, resize: 'vertical' }} />
              </label>
              {messages[charge.id] && <p style={{ margin: 0, fontSize: 12, color: messages[charge.id].includes('recorded') || messages[charge.id].includes('enregistrée') ? 'var(--color-success-text)' : 'var(--color-critical-text)' }}>{messages[charge.id]}</p>}
              <button type="submit" disabled={busyId === charge.id} style={{ justifySelf: 'start', padding: '9px 13px', border: 0, borderRadius: 6, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 600, cursor: busyId === charge.id ? 'wait' : 'pointer' }}>
                {busyId === charge.id ? '…' : fr ? 'Enregistrer la décision' : 'Record decision'}
              </button>
            </form>
            {events.length > 0 && <div style={{ borderTop: '1px solid var(--color-border)', marginTop: 12, paddingTop: 9, fontSize: 11 }}>
              <strong>{fr ? 'Historique des examens' : 'Review history'}</strong>
              {events.map(event => <div key={event.id} style={{ marginTop: 5, color: 'var(--color-text-secondary)' }}>
                {new Date(event.created_at).toLocaleString(fr ? 'fr-FR' : 'en-US')} · {event.decision} · {event.reason}
                {event.evidence_reference ? ' · ' + event.evidence_reference : ''}
              </div>)}
            </div>}
          </section>
        )
      })}
    </div>
  )
}

const fieldStyle: React.CSSProperties = {
  display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '9px 10px',
  border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)',
  color: 'var(--color-text-primary)', font: 'inherit',
}
