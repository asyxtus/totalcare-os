'use client'

import { useState } from 'react'
import {
  requestPaymentRefundAction,
  decidePaymentRefundAction,
  executePaymentRefundAction,
} from '@/lib/actions/finance'

type Refund = {
  id: string
  amount_xaf: number
  reason: string
  evidence_reference?: string | null
  status: string
  requested_at: string
  approval_note?: string | null
  payout_reference?: string | null
  proof_reference?: string | null
  journal_entry_id?: string | null
  financial_account_id?: string | null
}

type Account = {
  financial_account_id: string
  name: string
  account_kind: string
  book_balance_xaf?: number
}

function money(value: number, locale: string) {
  return `${Number(value ?? 0).toLocaleString(locale)} FCFA`
}

function RefundRow({
  refund, accounts, lang, canApprove, canExecute,
}: {
  refund: Refund
  accounts: Account[]
  lang: 'fr' | 'en'
  canApprove: boolean
  canExecute: boolean
}) {
  const fr = lang === 'fr'
  const locale = fr ? 'fr-FR' : 'en-US'
  const [note, setNote] = useState('')
  const [accountId, setAccountId] = useState(accounts[0]?.financial_account_id ?? '')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [reference, setReference] = useState('')
  const [proof, setProof] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const statusLabel: Record<string, string> = fr
    ? { requested: 'En attente d’approbation', approved: 'Approuvé — paiement à effectuer', rejected: 'Refusé', paid: 'Remboursé', cancelled: 'Annulé' }
    : { requested: 'Awaiting approval', approved: 'Approved — awaiting payout', rejected: 'Rejected', paid: 'Refund paid', cancelled: 'Cancelled' }

  async function decide(decision: 'approve' | 'reject') {
    setBusy(true); setMessage('')
    const result = await decidePaymentRefundAction(refund.id, decision, note, crypto.randomUUID())
    setMessage(result.error ?? (fr ? 'Décision enregistrée.' : 'Decision saved.'))
    setBusy(false)
    if (result.success) window.location.reload()
  }

  async function execute() {
    setBusy(true); setMessage('')
    const result = await executePaymentRefundAction(refund.id, accountId, date, reference, proof, crypto.randomUUID())
    setMessage(result.error ?? (fr ? 'Remboursement enregistré.' : 'Refund recorded.'))
    setBusy(false)
    if (result.success) window.location.reload()
  }

  return (
    <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', padding: '10px', marginTop: '8px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: '12px' }}>{money(refund.amount_xaf, locale)}</strong>
        <span style={{ fontSize: '11px', color: refund.status === 'paid' ? 'var(--color-success-text)' : 'var(--color-text-secondary)' }}>{statusLabel[refund.status] ?? refund.status}</span>
      </div>
      <p style={{ margin: '5px 0', fontSize: '11px' }}>{refund.reason}</p>
      {refund.evidence_reference ? <p style={{ margin: '3px 0', fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Preuve initiale' : 'Request evidence'}: {refund.evidence_reference}</p> : null}
      {refund.approval_note ? <p style={{ margin: '3px 0', fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Note de décision' : 'Decision note'}: {refund.approval_note}</p> : null}
      {refund.status === 'requested' && canApprove && (
        <div style={{ display: 'grid', gap: '7px', marginTop: '9px' }}>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder={fr ? 'Note obligatoire de l’administrateur' : 'Administrator decision note (required)'} style={fieldStyle} />
          <div style={{ display: 'flex', gap: '7px' }}>
            <button disabled={busy || note.trim().length < 3} onClick={() => decide('approve')} style={primaryButton}>{fr ? 'Approuver' : 'Approve'}</button>
            <button disabled={busy || note.trim().length < 3} onClick={() => decide('reject')} style={secondaryButton}>{fr ? 'Refuser' : 'Reject'}</button>
          </div>
        </div>
      )}
      {refund.status === 'approved' && canExecute && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '7px', marginTop: '9px' }}>
          <select value={accountId} onChange={e => setAccountId(e.target.value)} style={fieldStyle}>
            <option value="">{fr ? 'Compte de sortie' : 'Payout account'}</option>
            {accounts.map(a => <option key={a.financial_account_id} value={a.financial_account_id}>{a.name} · {a.account_kind}</option>)}
          </select>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={fieldStyle} />
          <input value={reference} onChange={e => setReference(e.target.value)} placeholder={fr ? 'Référence paiement' : 'Payout reference'} style={fieldStyle} />
          <input value={proof} onChange={e => setProof(e.target.value)} placeholder={fr ? 'Référence preuve' : 'Proof reference'} style={fieldStyle} />
          <button disabled={busy || !accountId || (!reference.trim() && !proof.trim())} onClick={execute} style={primaryButton}>{fr ? 'Confirmer le remboursement payé' : 'Confirm refund paid'}</button>
        </div>
      )}
      {refund.status === 'paid' && (
        <p style={{ margin: '6px 0 0', fontSize: '10px', color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>
          {fr ? 'Journal' : 'Journal'}: {refund.journal_entry_id ?? '—'} {refund.payout_reference ? ` · ${refund.payout_reference}` : ''}
        </p>
      )}
      {message ? <p role="status" style={{ margin: '7px 0 0', fontSize: '11px', color: message.includes('could not') || message.includes('failed') ? 'var(--color-critical-text)' : 'var(--color-text-secondary)' }}>{message}</p> : null}
    </div>
  )
}

const fieldStyle: React.CSSProperties = {
  width: '100%', minWidth: 0, padding: '8px 9px', borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)', background: 'var(--color-surface)',
  color: 'var(--color-text-primary)', font: 'inherit', fontSize: '11px',
}
const primaryButton: React.CSSProperties = {
  padding: '8px 10px', border: 0, borderRadius: 'var(--radius-sm)',
  background: 'var(--color-accent)', color: 'white', fontSize: '11px',
  cursor: 'pointer', fontWeight: 600,
}
const secondaryButton: React.CSSProperties = {
  padding: '8px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
  background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontSize: '11px', cursor: 'pointer',
}

export default function PaymentRefundControls({
  paymentId, paymentStatus, payerType, refunds, accounts, lang,
  canRequest, canApprove, canExecute,
}: {
  paymentId: string
  paymentStatus: string
  payerType?: string | null
  refunds: Refund[]
  accounts: Account[]
  lang: 'fr' | 'en'
  canRequest: boolean
  canApprove: boolean
  canExecute: boolean
}) {
  const fr = lang === 'fr'
  const locale = fr ? 'fr-FR' : 'en-US'
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [evidence, setEvidence] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function submit() {
    setBusy(true); setMessage('')
    const result = await requestPaymentRefundAction(paymentId, Number(amount), reason, evidence, crypto.randomUUID())
    setMessage(result.error ?? (fr ? 'Demande de remboursement envoyée.' : 'Refund request submitted.'))
    setBusy(false)
    if (result.success) window.location.reload()
  }

  const eligible = paymentStatus === 'completed' && payerType === 'patient'
  return (
    <section style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--color-border)' }}>
      <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: 650 }}>{fr ? 'Remboursements et corrections' : 'Refunds and corrections'}</p>
      <p style={{ margin: '0 0 8px', fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {fr ? 'Une demande approuvée ne modifie pas la caisse. Le paiement est enregistré uniquement après le décaissement réel.' : 'Approval does not move money. The refund is recorded only when the actual payout is executed.'}
      </p>
      {refunds.map(refund => <RefundRow key={refund.id} refund={refund} accounts={accounts} lang={lang} canApprove={canApprove} canExecute={canExecute} />)}
      {canRequest && eligible && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(100px,0.5fr) minmax(180px,1.5fr)', gap: '7px', marginTop: '10px' }}>
          <input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} placeholder={fr ? 'Montant FCFA' : 'Amount XAF'} style={fieldStyle} />
          <input value={reason} onChange={e => setReason(e.target.value)} placeholder={fr ? 'Motif détaillé (min. 5 caractères)' : 'Reason (at least 5 characters)'} style={fieldStyle} />
          <input value={evidence} onChange={e => setEvidence(e.target.value)} placeholder={fr ? 'Référence de preuve (facultatif)' : 'Evidence reference (optional)'} style={{ ...fieldStyle, gridColumn: '1 / -1' }} />
          <button disabled={busy || !Number.isSafeInteger(Number(amount)) || Number(amount) <= 0 || reason.trim().length < 5} onClick={submit} style={{ ...primaryButton, gridColumn: '1 / -1' }}>
            {fr ? 'Soumettre la demande de remboursement' : 'Submit refund request'}
          </button>
          {message ? <p role="status" style={{ gridColumn: '1 / -1', margin: 0, fontSize: '11px', color: 'var(--color-text-secondary)' }}>{message}</p> : null}
        </div>
      )}
      {!eligible && canRequest ? <p style={{ margin: '7px 0 0', fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Cette procédure concerne uniquement les encaissements patients terminés et entièrement affectés. Les acomptes, paiements assureur et paiements contrepassés nécessitent un examen distinct.' : 'This workflow currently supports completed, fully allocated patient collections only. Deposits, insurer remittances and already reversed payments require separate review.'}</p> : null}
      {refunds.length === 0 && !canRequest ? <p style={{ margin: 0, fontSize: '11px', color: 'var(--color-text-secondary)' }}>{fr ? 'Aucune demande de remboursement.' : 'No refund requests.'}</p> : null}
    </section>
  )
}
