'use client'

import { useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { issueInpatientMedicationAction } from '@/lib/actions/inpatientCare'
import { recordMedicationAdministrationAction, correctMedicationAdministrationAction, correctInpatientPrescriptionPackageSnapshotAction } from '@/lib/actions/medicationAdministration'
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

function LogAdministrationForm({
  admissionId, item, scheduleId, onDone,
}: { admissionId: string; item: PrescriptionItem; scheduleId: string | null; onDone: () => void }) {
  const lang = useLang()
  const t = STR[lang]
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(formData: FormData) {
    setError(null); setSubmitting(true)
    const result = await recordMedicationAdministrationAction(admissionId, item.id, scheduleId, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error); setSubmitting(false)
    } else {
      onDone(); router.refresh()
    }
  }

  return (
    <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7, alignItems: 'end', padding: '9px 0' }}>
      <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>
        {lang === 'fr' ? 'Statut' : 'Status'}
        <select name="status" defaultValue="administered" style={{ display: 'block', width: '100%', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
          <option value="administered">{t.administered}</option>
          <option value="refused">{t.refused}</option>
          <option value="missed">{t.missed}</option>
        </select>
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.dose}
        <input name="administered_dose" defaultValue={item.dose ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.route}
        <input name="administered_route" defaultValue={item.route ?? ''} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.quantity}
        <input name="administration_quantity" type="number" min="0.001" step="0.001" defaultValue={item.administration_quantity ?? 1} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.unit}
        <input name="administration_unit" defaultValue={item.administration_unit ?? 'unit'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>{t.notesPh}
        <input name="notes" placeholder={t.notesPh} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7, fontSize: 12, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
      </label>
      {error && <span style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--color-critical-text)' }}>{error}</span>}
      <button type="submit" disabled={submitting} style={{ gridColumn: '1 / -1', padding: 8, border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: 11 }}>
        {submitting ? '…' : t.log}
      </button>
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

function IssueFromWardStockForm({ admissionId, item, currentStaffRole, witnessOptions }: {
  admissionId: string; item: PrescriptionItem; currentStaffRole: string; witnessOptions: StaffOption[]
}) {
  const lang = useLang()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const remaining = Math.max(0, item.quantity_prescribed - item.quantity_dispensed)
  const isNurse = currentStaffRole === 'nurse'
  const locations = item.locations.filter(location =>
    isNurse ? location.allow_nurse_issue && ['ward','emergency'].includes(location.location_type)
      : ['ward','emergency','pharmacy'].includes(location.location_type)
  )
  if (!['admin','pharmacist','nurse'].includes(currentStaffRole) || !item.product_id || remaining <= 0) return null
  if (item.is_controlled && isNurse) return <p style={{ fontSize: 10, color: 'var(--color-warning-text)', margin: '8px 0 0' }}>
    {lang === 'fr' ? 'Médicament contrôlé : délivrance réservée au pharmacien ou à l’administrateur avec témoin.' : 'Controlled medicine: issue is restricted to a pharmacist or administrator with a witness.'}
  </p>
  if (locations.length === 0) return <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>
    {lang === 'fr' ? 'Aucun stock disponible dans un emplacement autorisé.' : 'No stock is available in an authorized location.'}
  </p>

  async function handleSubmit(formData: FormData) {
    setError(null); setSubmitting(true)
    const result = await issueInpatientMedicationAction(admissionId, item.id, formData)
    if (result && 'error' in result && result.error) { setError(result.error); setSubmitting(false); return }
    setSubmitting(false); router.refresh()
  }

  return (
    <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 90px auto', gap: 6, alignItems: 'end', marginTop: 9, paddingTop: 9, borderTop: '1px dashed var(--color-border)' }}>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Délivrer depuis' : 'Issue from'}
        <select name="location_id" required defaultValue="" style={{ display: 'block', width: '100%', marginTop: 3, padding: 6, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11 }}>
          <option value="" disabled>{lang === 'fr' ? 'Choisir le stock' : 'Select stock'}</option>
          {locations.map(location => <option key={location.id} value={location.id}>{location.name} · {location.available_quantity} {lang === 'fr' ? 'disponible(s)' : 'available'}</option>)}
        </select>
      </label>
      <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Unités de stock' : 'Stock units'}
        <input name="quantity" type="number" min="1" max={remaining} required style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 6, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11 }} />
      </label>
      <button type="submit" disabled={submitting} style={{ padding: '7px 9px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', fontSize: 10, cursor: 'pointer' }}>
        {submitting ? '…' : (lang === 'fr' ? 'Délivrer' : 'Issue')}
      </button>
      <input name="reason" placeholder={lang === 'fr' ? 'Motif / contexte (optionnel)' : 'Reason / context (optional)'} style={{ gridColumn: '1 / -1', width: '100%', boxSizing: 'border-box', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 10 }} />
      {item.is_controlled && (
        <label style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Témoin obligatoire' : 'Required witness'}
          <select name="witness_id" required defaultValue="" style={{ display: 'block', width: '100%', marginTop: 3, padding: 6, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11 }}>
            <option value="" disabled>{lang === 'fr' ? 'Sélectionner un témoin' : 'Select witness'}</option>
            {witnessOptions.map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}
          </select>
        </label>
      )}
      {error && <p style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-critical-text)', margin: 0 }}>{error}</p>}
      <p style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--color-text-secondary)', margin: 0 }}>
        {lang === 'fr' ? 'La délivrance déduit les unités de stock et crée la charge patient. Les doses planifiées peuvent ensuite être administrées à partir de cette réserve.' : 'Issuing deducts stock units and creates the patient charge. Multiple scheduled doses can then be administered from this issued supply.'}
      </p>
    </form>
  )
}


function PrescriptionPackageCorrectionForm({ admissionId, item, onDone }: {
  admissionId: string
  item: PrescriptionItem
  onDone: () => void
}) {
  const lang = useLang()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(formData: FormData) {
    setError(null)
    setSubmitting(true)
    const result = await correctInpatientPrescriptionPackageSnapshotAction(admissionId, item.id, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      setSubmitting(false)
      return
    }
    onDone()
    router.refresh()
  }

  const labelStyle: CSSProperties = { display: 'block', fontSize: 10, color: 'var(--color-text-secondary)' }
  const inputStyle: CSSProperties = {
    display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 7,
    border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11,
  }

  return (
    <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, padding: 10, marginTop: 8, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)' }}>
      <strong style={{ gridColumn: '1 / -1', fontSize: 12 }}>
        {lang === 'fr' ? 'Correction du conditionnement de l’ordonnance' : 'Prescription package-content correction'}
      </strong>
      <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: 10, color: 'var(--color-text-secondary)' }}>
        {lang === 'fr'
          ? 'Corrige uniquement le contenu mémorisé sur cette ordonnance. Le catalogue doit déjà être corrigé. Aucun stock, délivrance ou frais patient ne sera modifié. Disponible uniquement avant toute entrée MAR.'
          : 'Corrects only the package snapshot on this prescription. The product catalogue must already be corrected. Stock, dispensing and patient charges will not change. Available only before any MAR entry exists.'}
      </p>
      <label style={labelStyle}>
        {lang === 'fr' ? 'Contenu par boîte' : 'Contents per pack'}
        <input name="content_quantity" type="number" min="0.001" step="0.001" required placeholder="6" style={inputStyle} />
      </label>
      <label style={labelStyle}>
        {lang === 'fr' ? 'Unité du contenu' : 'Content unit'}
        <input name="content_unit" required placeholder="tablet" style={inputStyle} />
      </label>
      <label style={labelStyle}>
        {lang === 'fr' ? 'Quantité par prise' : 'Quantity per dose'}
        <input name="administration_quantity" type="number" min="0.001" step="0.001" required defaultValue="1" style={inputStyle} />
      </label>
      <label style={labelStyle}>
        {lang === 'fr' ? 'Unité de prise' : 'Dose unit'}
        <input name="administration_unit" required placeholder="tablet" style={inputStyle} />
      </label>
      <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>
        {lang === 'fr' ? 'Motif précis de la correction' : 'Specific reason for correction'}
        <input name="reason" required minLength={5} placeholder={lang === 'fr' ? 'Ex. conditionnement réel : 6 comprimés par boîte' : 'e.g. Actual pack contains 6 tablets'} style={inputStyle} />
      </label>
      {error && <p style={{ gridColumn: '1 / -1', margin: 0, color: 'var(--color-critical-text)', fontSize: 11 }}>{error}</p>}
      <button type="submit" disabled={submitting} style={{ gridColumn: '1 / -1', padding: 8, border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: 11 }}>
        {submitting ? '…' : (lang === 'fr' ? 'Enregistrer la correction auditée' : 'Save audited correction')}
      </button>
    </form>
  )
}

export default function MARTab({ admissionId, items, currentStaffRole, witnessOptions = [] }: {
  admissionId: string; items: PrescriptionItem[]; currentStaffRole: string; witnessOptions?: StaffOption[]
}) {
  const lang = useLang()
  const t = STR[lang]
  const [loggingFor, setLoggingFor] = useState<string | null>(null)
  const [correctingFor, setCorrectingFor] = useState<string | null>(null)
  const [correctingPackageFor, setCorrectingPackageFor] = useState<string | null>(null)
  const canRecord = ['admin','nurse','doctor'].includes(currentStaffRole)
  const canCorrect = ['admin','doctor'].includes(currentStaffRole)

  if (items.length === 0) return <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{t.empty}</p>

  return (
    <div>
      {items.map(item => {
        const scheduled = item.scheduled_doses ?? []
        const administeredCount = item.administrations.filter(a => (a.correction?.kind === 'void' ? false : (a.correction?.status ?? a.status) === 'administered')).length
        const effectiveDispensed = item.dispensed_total
        return (
          <div key={item.id} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start', marginBottom: 8 }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 600, margin: 0 }}>{item.drug_display_name}</p>
                <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>
                  {[item.dose, item.route, item.frequency].filter(Boolean).join(' · ') || '—'} · {item.administration_quantity ?? '—'} {item.administration_unit ?? ''}
                </p>
                <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>{t.dispensedLine(effectiveDispensed)} · {lang === 'fr' ? 'Prises administrées' : 'Doses administered'}: {administeredCount}</p>
              </div>
              {canRecord && scheduled.length === 0 && (
                <button onClick={() => setLoggingFor(loggingFor === item.id ? null : item.id)} style={{ fontSize: 11, padding: '5px 10px', borderRadius: 'var(--radius-sm)', border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer' }}>{t.logAdministration}</button>
              )}
            </div>

            <IssueFromWardStockForm admissionId={admissionId} item={item} currentStaffRole={currentStaffRole} witnessOptions={witnessOptions} />
            {canCorrect && item.product_id && item.administrations.length === 0 && (
              <div style={{ marginTop: 8 }}>
                <button type="button" onClick={() => setCorrectingPackageFor(correctingPackageFor === item.id ? null : item.id)} style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', cursor: 'pointer', padding: '6px 9px', fontSize: 10 }}>
                  {lang === 'fr' ? 'Corriger le conditionnement mémorisé' : 'Correct prescription package snapshot'}
                </button>
                {correctingPackageFor === item.id && (
                  <PrescriptionPackageCorrectionForm admissionId={admissionId} item={item} onDone={() => setCorrectingPackageFor(null)} />
                )}
              </div>
            )}

            {scheduled.length > 0 && (
              <div style={{ marginTop: 10, borderTop: '1px solid var(--color-border-subtle)', paddingTop: 8 }}>
                <strong style={{ fontSize: 11 }}>{lang === 'fr' ? 'Calendrier des prises' : 'Dose schedule'}</strong>
                {scheduled.map(dose => (
                  <div key={dose.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--color-border-subtle)' }}>
                    <div style={{ fontSize: 11 }}>
                      <div>{new Date(dose.due_at).toLocaleString(t.locale)}</div>
                      <span style={{ color: (STATUS_COLORS[dose.status] ?? STATUS_COLORS.pending).text }}>{dose.status === 'pending' ? t.pending : dose.status === 'administered' ? t.administered : dose.status === 'refused' ? t.refused : t.missed}</span>
                    </div>
                    {canRecord && dose.status === 'pending' && (
                      <button type="button" onClick={() => setLoggingFor(loggingFor === dose.id ? null : dose.id)} style={{ fontSize: 10, padding: '5px 8px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', cursor: 'pointer' }}>{t.log}</button>
                    )}
                    {loggingFor === dose.id && canRecord && (
                      <div style={{ flexBasis: '100%' }}>
                        <LogAdministrationForm admissionId={admissionId} item={item} scheduleId={dose.id} onDone={() => setLoggingFor(null)} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {loggingFor === item.id && canRecord && scheduled.length === 0 && (
              <LogAdministrationForm admissionId={admissionId} item={item} scheduleId={null} onDone={() => setLoggingFor(null)} />
            )}

            {item.administrations.length > 0 && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--color-border-subtle)' }}>
                <strong style={{ fontSize: 11 }}>{lang === 'fr' ? 'Historique MAR' : 'MAR history'}</strong>
                {item.administrations.map(a => {
                  const correction = a.correction
                  const effectiveStatus = correction?.kind === 'void' ? 'void' : (correction?.status ?? a.status)
                  const displayDose = correction?.kind === 'amend' ? correction.dose : a.administered_dose
                  const displayRoute = correction?.kind === 'amend' ? correction.route : a.administered_route
                  const displayQuantity = correction?.kind === 'amend' ? correction.quantity : a.administration_quantity
                  const displayUnit = correction?.kind === 'amend' ? correction.unit : a.administration_unit
                  const displayNotes = correction?.kind === 'amend' ? correction.notes : a.notes
                  const colors = STATUS_COLORS[effectiveStatus] ?? STATUS_COLORS.administered
                  return (
                    <div key={a.id} style={{ padding: '7px 0', borderTop: '1px solid var(--color-border-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 11 }}>
                        <span>
                          <span style={{ padding: '1px 7px', borderRadius: 999, background: colors.bg, color: colors.text, marginRight: 6 }}>{effectiveStatus === 'administered' ? t.administered : effectiveStatus === 'refused' ? t.refused : effectiveStatus === 'missed' ? t.missed  : t.voidStatus}</span>
                          {a.staff_name} · {displayDose ?? '—'} · {displayRoute ?? '—'} · {displayQuantity ?? '—'} {displayUnit ?? ''}
                          {displayNotes ? ' — ' + displayNotes : ''}
                        </span>
                        <span style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{a.administered_at ? new Date(a.administered_at).toLocaleString(t.locale) : '—'}</span>
                      </div>
                      {(a.correction_history ?? []).map((entry, correctionIndex) => (
                        <div key={correctionIndex} style={{ marginTop: 5, padding: '6px 8px', background: 'var(--color-bg)', borderRadius: 'var(--radius-sm)', fontSize: 10, color: 'var(--color-text-secondary)' }}>
                          {t.original}: {a.status} · {entry.kind === 'void' ? t.voidStatus : t.amend} · {t.correctionReason}: {entry.reason} · {entry.corrected_by_name} · {new Date(entry.created_at).toLocaleString(t.locale)}
                        </div>
                      ))}
                      {canCorrect && effectiveStatus !== 'void' && (
                        <button type="button" onClick={() => setCorrectingFor(correctingFor === a.id ? null : a.id)} style={{ marginTop: 5, border: 0, background: 'none', color: 'var(--color-accent)', cursor: 'pointer', fontSize: 10 }}>{t.correct}</button>
                      )}
                      {correctingFor === a.id && canCorrect && (
                        <CorrectionForm admissionId={admissionId} administration={a} onDone={() => setCorrectingFor(null)} />
                      )}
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
