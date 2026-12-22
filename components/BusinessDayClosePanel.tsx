'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { finalizeBusinessDayCloseAction } from '@/lib/actions/billing'
import { useLang } from '@/lib/i18n/LangContext'

type TenderSummary = {
  tender_code: string
  expected_amount_xaf: number
  declared_amount_xaf: number
  variance_xaf: number
  transaction_count: number
}

export default function BusinessDayClosePanel({
  businessDate,
  isAdmin,
  openShiftCount,
  unreviewedVarianceCount,
  existingClose,
  posSalesCount,
  posReconciliationComplete,
  unassignedReceiptCount,
}: {
  businessDate: string
  isAdmin: boolean
  openShiftCount: number
  unreviewedVarianceCount: number
  existingClose: { status: string; closed_at: string; summary: any } | null
  posSalesCount: number
  posReconciliationComplete: boolean
  unassignedReceiptCount: number
}) {
  const lang = useLang()
  const router = useRouter()
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const finalized = existingClose?.status === 'finalized'
  const canFinalize = isAdmin && !finalized && openShiftCount === 0 && unreviewedVarianceCount === 0 && posReconciliationComplete && unassignedReceiptCount === 0
  const tenders = (existingClose?.summary?.tenders ?? []) as TenderSummary[]
  const money = (value: number) => Number(value ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')

  async function finalize() {
    setBusy(true)
    setError(null)
    const result = await finalizeBusinessDayCloseAction(businessDate, notes)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      setBusy(false)
      return
    }
    setBusy(false)
    setExpanded(false)
    router.refresh()
  }

  return (
    <section style={{
      border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)',
      background: 'var(--color-surface)', padding: '14px 16px', margin: '0 0 16px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '14px' }}>{lang === 'fr' ? 'Clôture de la journée clinique' : 'Clinic business-day close'}</strong>
            <span style={{
              fontSize: '10px', padding: '3px 7px', borderRadius: '999px',
              background: finalized ? 'var(--color-success-bg)' : 'var(--color-warning-bg)',
              color: finalized ? 'var(--color-success-text)' : 'var(--color-warning-text)',
            }}>
              {finalized ? (lang === 'fr' ? 'JOURNÉE CLÔTURÉE' : 'DAY FINALIZED') : (lang === 'fr' ? 'EN ATTENTE' : 'PENDING')}
            </span>
          </div>
          <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
            {businessDate} · {lang === 'fr' ? 'Les postes de caisse sont clôturés séparément avant la validation finale.' : 'Cashier shifts close individually before the final clinic sign-off.'}
          </p>
        </div>
        <button type="button" onClick={() => setExpanded(v => !v)} style={{
          padding: '7px 11px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
          background: 'transparent', color: 'var(--color-text-primary)', fontSize: '12px', cursor: 'pointer',
        }}>
          {expanded ? (lang === 'fr' ? 'Masquer' : 'Hide') : (lang === 'fr' ? 'Voir le contrôle' : 'Review close')}
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: '12px', borderTop: '1px solid var(--color-border-subtle)', paddingTop: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
            <div style={{ padding: '9px 10px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Postes encore ouverts' : 'Open cashier shifts'}</div>
              <strong style={{ fontSize: '18px', color: openShiftCount ? 'var(--color-warning-text)' : 'var(--color-success-text)' }}>{openShiftCount}</strong>
            </div>
            <div style={{ padding: '9px 10px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Écarts non examinés' : 'Unreviewed variances'}</div>
              <strong style={{ fontSize: '18px', color: unreviewedVarianceCount ? 'var(--color-critical-text)' : 'var(--color-success-text)' }}>{unreviewedVarianceCount}</strong>
            </div>
            <div style={{ padding: '9px 10px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Ventes POS' : 'POS sales'}</div>
              <strong style={{ fontSize: '18px', color: posReconciliationComplete ? 'var(--color-success-text)' : 'var(--color-warning-text)' }}>{posSalesCount}</strong>
              <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{posReconciliationComplete ? (lang === 'fr' ? 'Rapprochées' : 'Reconciled') : (lang === 'fr' ? 'Rapprochement requis' : 'Reconciliation required')}</div>
            </div>
            <div style={{ padding: '9px 10px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Encaissements sans caisse' : 'Unassigned receipts'}</div>
              <strong style={{ fontSize: '18px', color: unassignedReceiptCount ? 'var(--color-critical-text)' : 'var(--color-success-text)' }}>{unassignedReceiptCount}</strong>
            </div>
          </div>

          {finalized && (
            <div style={{ marginTop: '12px' }}>
              <p style={{ fontSize: '12px', color: 'var(--color-success-text)', margin: '0 0 8px' }}>
                {lang === 'fr' ? 'Clôture finalisée le' : 'Finalized at'} {new Date(existingClose!.closed_at).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}
              </p>
              {existingClose!.summary?.pos_reconciliation && (
                <div style={{ margin: '10px 0', padding: '9px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)' }}>
                  <strong style={{ fontSize: '11px' }}>{lang === 'fr' ? 'Rapprochement POS' : 'POS reconciliation'}</strong>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)', marginTop: '3px' }}>
                    {lang === 'fr' ? 'Ventes' : 'Sales'}: {existingClose!.summary.pos_reconciliation.sales_count ?? 0}
                    {' · '}{lang === 'fr' ? 'Espèces attendues' : 'Expected cash'}: {money(existingClose!.summary.pos_reconciliation.expected?.cash ?? 0)} FCFA
                    {' · '}MoMo: {money(existingClose!.summary.pos_reconciliation.expected?.momo ?? 0)} FCFA
                    {' · '}Orange Money: {money(existingClose!.summary.pos_reconciliation.expected?.orange_money ?? 0)} FCFA
                  </div>
                </div>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                  <thead><tr><th style={{ textAlign: 'left', padding: '6px' }}>Tender</th><th style={{ textAlign: 'right', padding: '6px' }}>Expected</th><th style={{ textAlign: 'right', padding: '6px' }}>Declared</th><th style={{ textAlign: 'right', padding: '6px' }}>Variance</th></tr></thead>
                  <tbody>{tenders.map(t => <tr key={t.tender_code}>
                    <td style={{ padding: '6px', borderTop: '1px solid var(--color-border-subtle)' }}>{t.tender_code}</td>
                    <td style={{ textAlign: 'right', padding: '6px', borderTop: '1px solid var(--color-border-subtle)' }}>{money(t.expected_amount_xaf)} FCFA</td>
                    <td style={{ textAlign: 'right', padding: '6px', borderTop: '1px solid var(--color-border-subtle)' }}>{money(t.declared_amount_xaf)} FCFA</td>
                    <td style={{ textAlign: 'right', padding: '6px', borderTop: '1px solid var(--color-border-subtle)' }}>{money(t.variance_xaf)} FCFA</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </div>
          )}

          {!finalized && isAdmin && (
            <div style={{ marginTop: '12px' }}>
              {openShiftCount > 0 && <p style={{ fontSize: '12px', color: 'var(--color-warning-text)', margin: '0 0 5px' }}>• {lang === 'fr' ? 'Tous les postes doivent être clôturés.' : 'All cashier shifts must be closed.'}</p>}
              {unreviewedVarianceCount > 0 && <p style={{ fontSize: '12px', color: 'var(--color-critical-text)', margin: '0 0 5px' }}>• {lang === 'fr' ? 'Les écarts doivent être examinés.' : 'Cash variances must be reviewed.'}</p>}
              {!posReconciliationComplete && <p style={{ fontSize: '12px', color: 'var(--color-warning-text)', margin: '0 0 5px' }}>
                • {lang === 'fr' ? 'Les ventes POS doivent être rapprochées par mode de paiement.' : 'POS sales must be reconciled by payment method.'}
                {' '}<Link href={`/pharmacy/pos/sales?date=${businessDate}`} style={{ color: 'var(--color-accent)' }}>{lang === 'fr' ? 'Ouvrir le rapprochement POS' : 'Open POS reconciliation'}</Link>
              </p>}
              {unassignedReceiptCount > 0 && <p style={{ fontSize: '12px', color: 'var(--color-critical-text)', margin: '0 0 5px' }}>
                • {lang === 'fr' ? 'Des encaissements patient ne sont rattachés à aucune session de caisse. Ils doivent être examinés avant la clôture.' : 'Patient cash/mobile receipts are not attached to a cashier shift. Review them before final close.'}
                {' '}<Link href="/billing" style={{ color: 'var(--color-accent)' }}>{lang === 'fr' ? 'Ouvrir la facturation' : 'Open billing'}</Link>
              </p>}
              <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
                placeholder={lang === 'fr' ? 'Note de clôture (facultatif)' : 'Closing note (optional)'}
                style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', margin: '7px 0', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', font: 'inherit', fontSize: '12px' }} />
              {error && <p style={{ color: 'var(--color-critical-text)', fontSize: '12px' }}>{error}</p>}
              <button type="button" disabled={!canFinalize || busy} onClick={finalize} style={{
                padding: '8px 13px', border: 'none', borderRadius: 'var(--radius-sm)',
                background: 'var(--color-accent)', color: 'var(--color-accent-text-on)',
                opacity: !canFinalize || busy ? 0.5 : 1, cursor: canFinalize ? 'pointer' : 'not-allowed',
                fontSize: '12px',
              }}>
                {busy ? '…' : (lang === 'fr' ? 'Finaliser la journée' : 'Finalize business day')}
              </button>
            </div>
          )}
          {!isAdmin && <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'La validation finale est réservée à un administrateur.' : 'Final sign-off is restricted to a clinic administrator.'}</p>}
        </div>
      )}
    </section>
  )
}
