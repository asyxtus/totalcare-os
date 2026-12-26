'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { addPatientInsuranceAction } from '@/lib/actions/insurance'
import { useLang } from '@/lib/i18n/LangContext'

interface Insurance {
  id: string
  policy_number: string
  policyholder_name: string | null
  coverage_start_date: string
  coverage_end_date: string | null
  insurer_name: string
  payer_type: string
  coverage_percentage: number
  plan_name: string | null
}
interface InsurerOption { id: string; name: string; payer_type: string }
interface PlanOption { id: string; insurer_id: string; name: string; plan_code: string; contract_name: string }

export default function PatientInsuranceSection({
  patientId, activeInsurance, allInsurers, plans, onSuccess,
}: {
  patientId: string
  activeInsurance: Insurance | null
  allInsurers: InsurerOption[]
  plans?: PlanOption[]
  onSuccess?: () => void | Promise<void>
}) {
  const lang = useLang()
  const router = useRouter()
  const fr = lang === 'fr'
  const PAYER_TYPE_LABELS: Record<string, string> = {
    private_insurance: fr ? 'Assurance privée' : 'Private insurance',
    employer_scheme: fr ? 'Régime employeur' : 'Employer scheme',
    cnps: 'CNPS',
  }
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [insurerId, setInsurerId] = useState('')
  const inputStyle: React.CSSProperties = {
    padding: '7px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    fontSize: '13px', background: 'var(--color-bg)', color: 'var(--color-text-primary)',
  }

  async function handleSubmit(formData: FormData) {
    setError(null)
    setSubmitting(true)
    const result = await addPatientInsuranceAction(patientId, formData)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      setSubmitting(false)
    } else {
      setSubmitting(false)
      setOpen(false)
      setInsurerId('')
      await onSuccess?.()
      router.refresh()
    }
  }

  return (
    <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <p style={{ fontSize: '13px', fontWeight: 600, margin: '0 0 6px' }}>{fr ? 'Couverture d’assurance' : 'Insurance coverage'}</p>
          {activeInsurance ? <>
            <p style={{ fontSize: '13px', margin: '0 0 2px' }}>
              {activeInsurance.insurer_name} · {PAYER_TYPE_LABELS[activeInsurance.payer_type] ?? activeInsurance.payer_type}
              {activeInsurance.plan_name ? ` · ${activeInsurance.plan_name}` : ` · ${activeInsurance.coverage_percentage}% legacy cover`}
            </p>
            <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: 0 }}>
              {fr ? 'Police' : 'Policy'} {activeInsurance.policy_number}
              {activeInsurance.policyholder_name ? ` · ${fr ? 'Titulaire' : 'Holder'}: ${activeInsurance.policyholder_name}` : ''}
              {' · '}{activeInsurance.coverage_start_date} – {activeInsurance.coverage_end_date ?? '∞'}
            </p>
          </> : <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)', margin: 0 }}>{fr ? 'Aucune couverture active — patient au comptant.' : 'No active coverage — cash patient.'}</p>}
        </div>
        <button type="button" onClick={() => setOpen(o => !o)} style={{ fontSize: '12px', padding: '6px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)', background: 'none', color: 'var(--color-text-primary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
          {activeInsurance ? (fr ? 'Remplacer' : 'Replace') : (fr ? '+ Ajouter' : '+ Add')}
        </button>
      </div>
      {open && <form action={handleSubmit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 8, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--color-border-subtle)' }}>
        <select name="insurer_id" required style={inputStyle} value={insurerId} onChange={e => setInsurerId(e.target.value)}>
          <option value="">{fr ? 'Choisir l’assureur…' : 'Select insurer…'}</option>
          {allInsurers.map(i => <option key={i.id} value={i.id}>{i.name} ({PAYER_TYPE_LABELS[i.payer_type] ?? i.payer_type})</option>)}
        </select>
        <input name="policy_number" placeholder={fr ? 'N° de police / adhérent' : 'Policy / member no.'} required style={inputStyle} />
        <input name="policyholder_name" placeholder={fr ? 'Titulaire (si différent)' : 'Policyholder (if different)'} style={inputStyle} />
        <select name="contract_plan_id" style={inputStyle} defaultValue="">
          <option value="">{fr ? 'Plan contractuel (facultatif — ancien tarif sinon)' : 'Contract plan (optional — legacy cover otherwise)'}</option>
          {(plans ?? []).filter(p => p.insurer_id === insurerId).map(p => <option key={p.id} value={p.id}>{p.contract_name} · {p.plan_code} — {p.name}</option>)}
        </select>
        <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{fr ? 'Début de couverture' : 'Coverage starts'}<input name="coverage_start_date" type="date" required defaultValue={new Date().toISOString().slice(0,10)} style={{ ...inputStyle, display: 'block', width: '100%' }} /></label>
        <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{fr ? 'Fin de couverture (facultatif)' : 'Coverage ends (optional)'}<input name="coverage_end_date" type="date" style={{ ...inputStyle, display: 'block', width: '100%' }} /></label>
        <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="submit" disabled={submitting} style={{ fontSize: '12px', padding: '7px 14px', borderRadius: 'var(--radius-sm)', border: 'none', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer' }}>{submitting ? '…' : (fr ? 'Enregistrer la couverture' : 'Save coverage')}</button>
          <button type="button" onClick={() => setOpen(false)} style={{ ...inputStyle, cursor: 'pointer' }}>{fr ? 'Annuler' : 'Cancel'}</button>
          {error && <p role="alert" style={{ fontSize: '11px', color: 'var(--color-critical-text)', margin: 0 }}>{error}</p>}
        </div>
      </form>}
    </div>
  )
}
