'use client'

// components/inpatient/MARTab.tsx

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { issueInpatientMedicationAction } from '@/lib/actions/inpatientCare'
import { recordMedicationAdministrationAction } from '@/lib/actions/medicationAdministration'
import { useLang } from '@/lib/i18n/LangContext'

interface Administration {
  id: string
  status: string
  administered_at?: string | null
  administered_dose?: string | null
  administered_route?: string | null
  notes?: string | null
  staff_name?: string | null
}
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
  dispensed_total: number
  administrations: Administration[]
}

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  administered: { bg: 'var(--color-success-bg)', text: 'var(--color-success-text)' },
  refused: { bg: 'var(--color-critical-bg)', text: 'var(--color-critical-text)' },
  missed: { bg: 'var(--color-warning-bg)', text: 'var(--color-warning-text)' },
}

const STR = {
  fr: {
    administered: 'Administré',
    notYetDispensed: '⏳ Pas encore délivré — délivrez d’abord le médicament depuis un stock autorisé.',
    notDispensedSuffix: ' (pas encore délivré)',
    empty: 'Aucun médicament prescrit pendant ce séjour.',
    dispensedLine: (d: number, a: number) => `Délivré ${d} · Administré ${a}`,
    awaitingLine: (d: number, a: number) => `⏳ ${d} délivré(s), ${a} déjà administré(s)`,
    log: 'Enregistrer',
    logAdministration: 'Enregistrer une administration',
    notesPh: 'Motif / notes (requis si refusé ou manqué)',
    dose: 'Dose réellement administrée',
    route: 'Voie réellement utilisée',
    refused: 'Refusé',
    missed: 'Manqué',
    statusLabel: { administered: 'administré', refused: 'refusé', missed: 'manqué' } as Record<string, string>,
    locale: 'fr-FR',
  },
  en: {
    administered: 'Administered',
    notYetDispensed: '⏳ Not yet issued — issue the medication from an authorized stock location first.',
    notDispensedSuffix: ' (not yet issued)',
    empty: 'No medications prescribed during this stay.',
    dispensedLine: (d: number, a: number) => `Issued ${d} · Administered ${a}`,
    awaitingLine: (d: number, a: number) => `⏳ ${d} issued, ${a} already administered`,
    log: 'Record',
    logAdministration: 'Record administration',
    notesPh: 'Reason / notes (required if refused or missed)',
    dose: 'Actual dose administered',
    route: 'Actual route used',
    refused: 'Refused',
    missed: 'Missed',
    statusLabel: { administered: 'administered', refused: 'refused', missed: 'missed' } as Record<string, string>,
    locale: 'en-US',
  },
} as const

function LogAdministrationForm({
  admissionId, item, onDone, canLogAdministered,
}: { admissionId: string; item: PrescriptionItem; onDone: () => void; canLogAdministered: boolean }) {
  const lang = useLang()
  const t = STR[lang]
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(formData: FormData) {
    setError(null)
    setSubmitting(true)
    const result = await recordMedicationAdministrationAction(admissionId, item.id, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      setSubmitting(false)
    } else {
      onDone()
      router.refresh()
    }
  }

  return (
    <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px', alignItems: 'end', padding: '9px 0' }}>
      <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {lang === 'fr' ? 'Statut' : 'Status'}
        <select name="status" defaultValue={canLogAdministered ? 'administered' : 'missed'} style={{ display: 'block', width: '100%', marginTop: '3px', fontSize: '12px', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
          <option value="administered" disabled={!canLogAdministered}>{t.administered}{canLogAdministered ? '' : t.notDispensedSuffix}</option>
          <option value="refused">{t.refused}</option>
          <option value="missed">{t.missed}</option>
        </select>
      </label>
      <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {t.dose}
        <input name="administered_dose" defaultValue={item.dose ?? ''} placeholder={item.dose ?? 'e.g. 500 mg'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '3px', fontSize: '12px', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {t.route}
        <input name="administered_route" defaultValue={item.route ?? ''} placeholder={item.route ?? 'PO / IV / IM'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '3px', fontSize: '12px', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {t.notesPh}
        <input name="notes" placeholder={t.notesPh} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '3px', fontSize: '12px', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      {!canLogAdministered && (
        <span style={{ gridColumn: '1 / -1', fontSize: '10px', color: 'var(--color-warning-text)' }}>{t.notYetDispensed}</span>
      )}
      {error && <span style={{ gridColumn: '1 / -1', fontSize: '10px', color: 'var(--color-critical-text)' }}>{error}</span>}
      <button type="submit" disabled={submitting} style={{ gridColumn: '1 / -1', fontSize: '11px', padding: '7px 12px', borderRadius: 'var(--radius-sm)', border: 'none', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer' }}>
        {submitting ? '…' : t.log}
      </button>
    </form>
  )
}

function IssueFromWardStockForm({
  admissionId, item, currentStaffRole, witnessOptions,
}: {
  admissionId: string
  item: PrescriptionItem
  currentStaffRole: string
  witnessOptions: StaffOption[]
}) {
  const lang = useLang()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const remaining = Math.max(0, item.quantity_prescribed - item.quantity_dispensed)
  const isNurse = currentStaffRole === 'nurse'
  const controlledBlocked = item.is_controlled && isNurse
  const locations = item.locations.filter(location =>
    isNurse
      ? location.allow_nurse_issue && ['ward','emergency'].includes(location.location_type)
      : ['ward','emergency','pharmacy'].includes(location.location_type)
  )

  if (!['admin','pharmacist','nurse'].includes(currentStaffRole) || !item.product_id || remaining <= 0) return null
  if (controlledBlocked) {
    return <p style={{ fontSize: '10px', color: 'var(--color-warning-text)', margin: '8px 0 0' }}>
      {lang === 'fr'
        ? 'Médicament contrôlé : délivrance réservée au pharmacien ou à l’administrateur avec témoin.'
        : 'Controlled medicine: issue is restricted to a pharmacist or administrator with a witness.'}
    </p>
  }
  if (locations.length === 0) {
    return <p style={{ fontSize: '10px', color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>
      {lang === 'fr' ? 'Aucun stock disponible dans un emplacement autorisé.' : 'No stock is available in an authorized location.'}
    </p>
  }

  async function handleSubmit(formData: FormData) {
    setError(null)
    setSubmitting(true)
    const result = await issueInpatientMedicationAction(admissionId, item.id, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      setSubmitting(false)
      return
    }
    setSubmitting(false)
    router.refresh()
  }

  return (
    <form action={handleSubmit} style={{
      display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px auto',
      gap: '6px', alignItems: 'end', marginTop: '9px',
      paddingTop: '9px', borderTop: '1px dashed var(--color-border)',
    }}>
      <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {lang === 'fr' ? 'Délivrer depuis' : 'Issue from'}
        <select name="location_id" required defaultValue="" style={{ display: 'block', width: '100%', marginTop: '3px', padding: '6px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: '11px' }}>
          <option value="" disabled>{lang === 'fr' ? 'Choisir le stock' : 'Select stock'}</option>
          {locations.map(location => <option key={location.id} value={location.id}>
            {location.name} · {location.available_quantity} {lang === 'fr' ? 'disponible(s)' : 'available'}
          </option>)}
        </select>
      </label>
      <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
        {lang === 'fr' ? 'Quantité' : 'Quantity'}
        <input name="quantity" type="number" min="1" max={remaining} required style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '3px', padding: '6px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: '11px' }} />
      </label>
      <button type="submit" disabled={submitting} style={{ padding: '7px 9px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', fontSize: '10px', cursor: 'pointer' }}>
        {submitting ? '…' : (lang === 'fr' ? 'Délivrer' : 'Issue')}
      </button>
      <input name="reason" placeholder={lang === 'fr' ? 'Motif / contexte (optionnel)' : 'Reason / context (optional)'} style={{ gridColumn: '1 / -1', width: '100%', boxSizing: 'border-box', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: '10px' }} />
      {item.is_controlled && (
        <label style={{ gridColumn: '1 / -1', fontSize: '10px', color: 'var(--color-text-secondary)' }}>
          {lang === 'fr' ? 'Témoin obligatoire' : 'Required witness'}
          <select name="witness_id" required defaultValue="" style={{ display: 'block', width: '100%', marginTop: '3px', padding: '6px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: '11px' }}>
            <option value="" disabled>{lang === 'fr' ? 'Sélectionner un témoin' : 'Select witness'}</option>
            {witnessOptions.map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}
          </select>
        </label>
      )}
      {error && <p style={{ gridColumn: '1 / -1', fontSize: '10px', color: 'var(--color-critical-text)', margin: 0 }}>{error}</p>}
      <p style={{ gridColumn: '1 / -1', fontSize: '10px', color: 'var(--color-text-secondary)', margin: 0 }}>
        {lang === 'fr'
          ? 'La délivrance déduit le lot et crée la charge patient. Chaque dose administrée sera ensuite liée à cette délivrance dans le dossier MAR.'
          : 'Issuing deducts the batch and creates the patient charge. Each administered dose is then linked to this supply in the MAR.'}
      </p>
    </form>
  )
}

export default function MARTab({
  admissionId, items, currentStaffRole, witnessOptions = [],
}: {
  admissionId: string
  items: PrescriptionItem[]
  currentStaffRole: string
  witnessOptions?: StaffOption[]
}) {
  const lang = useLang()
  const t = STR[lang]
  const [loggingFor, setLoggingFor] = useState<string | null>(null)
  const canRecordAdministration = ['admin','nurse','doctor'].includes(currentStaffRole)

  if (items.length === 0) {
    return <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>{t.empty}</p>
  }

  return (
    <div>
      {items.map((item) => {
        const administeredCount = item.administrations.filter((a) => a.status === 'administered').length
        const canLogAdministered = administeredCount < item.dispensed_total
        return (
          <div key={item.id} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
              <div>
                <p style={{ fontSize: '13px', fontWeight: 600, margin: 0 }}>{item.drug_display_name}</p>
                <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>
                  {[item.dose, item.route, item.frequency].filter(Boolean).join(' · ') || '—'}
                </p>
                <p style={{ fontSize: '11px', margin: '4px 0 0', color: canLogAdministered ? 'var(--color-text-secondary)' : 'var(--color-warning-text)' }}>
                  {canLogAdministered
                    ? t.dispensedLine(item.dispensed_total, administeredCount)
                    : t.awaitingLine(item.dispensed_total, administeredCount)}
                </p>
              </div>
              {canRecordAdministration && (
                <button onClick={() => setLoggingFor((l) => l === item.id ? null : item.id)} style={{
                  fontSize: '11px', padding: '5px 10px', borderRadius: 'var(--radius-sm)', border: 'none',
                  background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer',
                }}>
                  {t.logAdministration}
                </button>
              )}
            </div>

            <IssueFromWardStockForm admissionId={admissionId} item={item} currentStaffRole={currentStaffRole} witnessOptions={witnessOptions} />

            {loggingFor === item.id && canRecordAdministration && (
              <LogAdministrationForm admissionId={admissionId} item={item} onDone={() => setLoggingFor(null)} canLogAdministered={canLogAdministered} />
            )}

            {item.administrations.length > 0 && (
              <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--color-border-subtle)' }}>
                {item.administrations.map((a) => {
                  const colors = STATUS_COLORS[a.status] ?? STATUS_COLORS.administered
                  return (
                    <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', padding: '4px 0' }}>
                      <span>
                        <span style={{ padding: '1px 8px', borderRadius: '999px', background: colors.bg, color: colors.text, marginRight: '6px', fontSize: '11px' }}>{t.statusLabel[a.status] ?? a.status}</span>
                        {a.staff_name}
                        {a.administered_dose ? ` · ${a.administered_dose}` : ''}
                        {a.administered_route ? ` · ${a.administered_route}` : ''}
                        {a.notes ? ` — ${a.notes}` : ''}
                      </span>
                      <span style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{a.administered_at ? new Date(a.administered_at).toLocaleString(t.locale) : '—'}</span>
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
