'use client'

import { useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { recordMedicationAdministrationAction, correctMedicationAdministrationAction } from '@/lib/actions/medicationAdministration'
import { useLang } from '@/lib/i18n/LangContext'

interface Correction {
  kind: 'amend' | 'void'
  status: string | null
  dose: string | null
  route: string | null
  quantity: number | null
  unit: string | null
  notes: string | null
  reason: string
  corrected_by_name: string
  created_at: string
}
interface Administration {
  id: string
  status: string
  administered_at?: string | null
  administered_dose?: string | null
  administered_route?: string | null
  administration_quantity?: number | null
  administration_unit?: string | null
  notes?: string | null
  staff_name?: string | null
  correction?: Correction | null
  correction_history?: Pick<Correction, 'kind' | 'status' | 'reason' | 'corrected_by_name' | 'created_at'>[]
}
interface ScheduledDose { id: string; due_at: string; status: string; medication_administration_id: string | null }
interface LocationStock { id: string; name: string; location_type: string; allow_nurse_issue: boolean; available_quantity: number }
interface StaffOption { id: string; full_name: string }
interface PrescriptionItem {
  id: string
  product_id: string | null
  quantity_prescribed: number
  quantity_dispensed: number
  is_controlled: boolean
  locations: LocationStock[]
  drug_display_name: string
  dose: string | null
  route: string | null
  frequency: string | null
  administration_quantity: number | null
  administration_unit: string | null
  dispensed_total: number
  scheduled_doses: ScheduledDose[]
  administrations: Administration[]
}

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  administered: { bg: 'var(--color-success-bg)', text: 'var(--color-success-text)' },
  refused: { bg: 'var(--color-critical-bg)', text: 'var(--color-critical-text)' },
  missed: { bg: 'var(--color-warning-bg)', text: 'var(--color-warning-text)' },
  pending: { bg: 'var(--color-warning-bg)', text: 'var(--color-warning-text)' },
  void: { bg: 'var(--color-critical-bg)', text: 'var(--color-critical-text)' },
}

const STR = {
  fr: {
    administered: 'Administré', refused: 'Refusé', missed: 'Manqué', pending: 'À faire', voidStatus: 'Annulé par correction',
    notYetDispensed: '⏳ Pas encore délivré — délivrez d’abord le médicament depuis un stock autorisé.',
    empty: 'Aucun médicament prescrit pendant ce séjour.',
    dispensedLine: (d: number) => 'Unités de stock délivrées : ' + d,
    logAdministration: 'Enregistrer une prise', log: 'Enregistrer',
    notesPh: 'Motif / notes (requis si refusé ou manqué)',
    dose: 'Dose réellement administrée', route: 'Voie réellement utilisée',
    quantity: 'Quantité administrée', unit: 'Unité (comprimé, mL, mg…)',
    correct: 'Corriger', correctionTitle: 'Correction du dossier MAR',
    reason: 'Motif obligatoire de la correction', amend: 'Modifier l’entrée', voidAction: 'Annuler l’entrée erronée',
    original: 'Entrée initiale conservée', correctionReason: 'Motif de correction',
    locale: 'fr-FR',
  },
  en: {
    administered: 'Administered', refused: 'Refused', missed: 'Missed', pending: 'Pending', voidStatus: 'Voided by correction',
    notYetDispensed: '⏳ Not yet issued — issue the medication from an authorized stock location first.',
    empty: 'No medications prescribed during this stay.',
    dispensedLine: (d: number) => 'Stock units issued: ' + d,
    logAdministration: 'Record dose', log: 'Record',
    notesPh: 'Reason / notes (required if refused or missed)',
    dose: 'Actual dose administered', route: 'Actual route used',
    quantity: 'Quantity administered', unit: 'Unit (tablet, mL, mg…)',
    correct: 'Correct', correctionTitle: 'MAR record correction',
    reason: 'Correction reason (required)', amend: 'Amend entry', voidAction: 'Void incorrect entry',
    original: 'Original entry preserved', correctionReason: 'Correction reason',
    locale: 'en-US',
  },
} as const

function LogAdministrationForm({ admissionId, item, onDone }: { admissionId: string; item: PrescriptionItem; onDone: () => void }) {
  const lang = useLang()
  const t = STR[lang]
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  async function handleSubmit(formData: FormData) {
    setError(null); setSubmitting(true)
    const result = await recordMedicationAdministrationAction(admissionId, item.id, null, formData)
    if (result && 'error' in result && result.error) { setError(result.error); setSubmitting(false) }
    else { onDone(); router.refresh() }
  }
  return (
    <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7, alignItems: 'end', padding: '9px 0' }}>
      <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>
        {lang === 'fr' ? 'Statut' : 'Status'}
        <select name="status" defaultValue="administered" style={{ display: 'block', width: '100%', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
          <option value="administered">{t.administered}</option><option value="refused">{t.refused}</option><option value="missed">{t.missed}</option>
        </select>
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.dose}
        <input name="administered_dose" defaultValue={item.dose ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.route}
        <input name="administered_route" defaultValue={item.route ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.notesPh}
        <input name="notes" placeholder={t.notesPh} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      {error && <span style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--color-critical-text)' }}>{error}</span>}
      <button type="submit" disabled={submitting} style={{ gridColumn: '1 / -1', padding: 8, border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: 11 }}>{submitting ? '…' : t.log}</button>
    </form>
  )
}

function CorrectionForm({ admissionId, administration, onDone }: {
  admissionId: string; administration: Administration; onDone: () => void
}) {
  const lang = useLang()
  const t = STR[lang]
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(formData: FormData) {
    setError(null); setSubmitting(true)
    const result = await correctMedicationAdministrationAction(admissionId, administration.id, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error); setSubmitting(false)
    } else {
      onDone(); router.refresh()
    }
  }

  return (
    <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7, padding: '10px 0' }}>
      <strong style={{ gridColumn: '1 / -1', fontSize: 12 }}>{t.correctionTitle}</strong>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Action' : 'Action'}
        <select name="correction_kind" defaultValue="amend" style={{ display: 'block', width: '100%', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
          <option value="amend">{t.amend}</option><option value="void">{t.voidAction}</option>
        </select>
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Statut corrigé' : 'Corrected status'}
        <select name="corrected_status" defaultValue={administration.correction?.status ?? administration.status} style={{ display: 'block', width: '100%', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
          <option value="administered">{t.administered}</option><option value="refused">{t.refused}</option><option value="missed">{t.missed}</option>
        </select>
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.dose}
        <input name="corrected_dose" defaultValue={administration.correction?.dose ?? administration.administered_dose ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.route}
        <input name="corrected_route" defaultValue={administration.correction?.route ?? administration.administered_route ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.quantity}
        <input name="corrected_quantity" type="number" min="0.001" step="0.001" defaultValue={administration.correction?.quantity ?? administration.administration_quantity ?? 1} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.unit}
        <input name="corrected_unit" defaultValue={administration.correction?.unit ?? administration.administration_unit ?? 'unit'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Notes corrigées' : 'Corrected notes'}
        <input name="corrected_notes" defaultValue={administration.correction?.notes ?? administration.notes ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.reason}
        <input name="reason" required minLength={5} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      {error && <span style={{ gridColumn: '1 / -1', color: 'var(--color-critical-text)', fontSize: 11 }}>{error}</span>}
      <button type="submit" disabled={submitting} style={{ gridColumn: '1 / -1', padding: 8, border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: 11 }}>
        {submitting ? '…' : t.correct}
      </button>
    </form>
  )
}

export default function MARTab({ admissionId, items, currentStaffRole }: { admissionId: string; items: PrescriptionItem[]; currentStaffRole: string }) {
  const lang = useLang()
  const t = STR[lang]
  const [loggingFor, setLoggingFor] = useState<string | null>(null)
  const [correctingFor, setCorrectingFor] = useState<string | null>(null)
  const canRecord = ['admin','nurse','doctor'].includes(currentStaffRole)
  const canCorrect = ['admin','doctor'].includes(currentStaffRole)
  if (items.length === 0) return <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{t.empty}</p>
  return (
    <div>
      {items.map(item => {
        const administeredCount = item.administrations.filter(a => a.correction?.kind === 'void' ? false : (a.correction?.status ?? a.status) === 'administered').length
        return (
          <div key={item.id} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start', marginBottom: 8 }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 600, margin: 0 }}>{item.drug_display_name}</p>
                <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>{[item.dose, item.route, item.frequency].filter(Boolean).join(' · ') || '—'}</p>
                <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>{lang === 'fr' ? 'Prises enregistrées' : 'Recorded administrations'}: {administeredCount}</p>
              </div>
              {canRecord && <button onClick={() => setLoggingFor(loggingFor === item.id ? null : item.id)} style={{ fontSize: 11, padding: '5px 10px', borderRadius: 'var(--radius-sm)', border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer' }}>{t.logAdministration}</button>}
            </div>
            {loggingFor === item.id && canRecord && <LogAdministrationForm admissionId={admissionId} item={item} onDone={() => setLoggingFor(null)} />}
            {item.administrations.length > 0 && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--color-border-subtle)' }}>
                <strong style={{ fontSize: 11 }}>{lang === 'fr' ? 'Historique MAR' : 'MAR history'}</strong>
                {item.administrations.map(a => {
                  const correction = a.correction
                  const effectiveStatus = correction?.kind === 'void' ? 'void' : (correction?.status ?? a.status)
                  const displayDose = correction?.kind === 'amend' ? correction.dose : a.administered_dose
                  const displayRoute = correction?.kind === 'amend' ? correction.route : a.administered_route
                  const displayNotes = correction?.kind === 'amend' ? correction.notes : a.notes
                  const colors = STATUS_COLORS[effectiveStatus] ?? STATUS_COLORS.administered
                  return (
                    <div key={a.id} style={{ padding: '7px 0', borderTop: '1px solid var(--color-border-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 11 }}>
                        <span><span style={{ padding: '1px 7px', borderRadius: 999, background: colors.bg, color: colors.text, marginRight: 6 }}>{effectiveStatus === 'administered' ? t.administered : effectiveStatus === 'refused' ? t.refused : effectiveStatus === 'missed' ? t.missed : t.voidStatus}</span>{a.staff_name} · {displayDose ?? '—'} · {displayRoute ?? '—'}{displayNotes ? ' — ' + displayNotes : ''}</span>
                        <span style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{a.administered_at ? new Date(a.administered_at).toLocaleString(t.locale) : '—'}</span>
                      </div>
                      {(a.correction_history ?? []).map((entry, index) => <div key={index} style={{ marginTop: 5, padding: '6px 8px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)', fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.original}: {a.status} · {entry.kind === 'void' ? t.voidStatus : t.amend} · {t.correctionReason}: {entry.reason} · {entry.corrected_by_name} · {new Date(entry.created_at).toLocaleString(t.locale)}</div>)}
                      {canCorrect && effectiveStatus !== 'void' && <button type="button" onClick={() => setCorrectingFor(correctingFor === a.id ? null : a.id)} style={{ marginTop: 5, border: 0, background: 'none', color: 'var(--color-accent)', cursor: 'pointer', fontSize: 10 }}>{t.correct}</button>}
                      {correctingFor === a.id && canCorrect && <CorrectionForm admissionId={admissionId} administration={a} onDone={() => setCorrectingFor(null)} />}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
