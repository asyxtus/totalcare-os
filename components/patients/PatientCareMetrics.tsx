import {
  addPatientChronicCondition,
  recordChronicCareAssessment,
  submitPatientExperience,
} from '@/app/(authenticated)/patients/[id]/care-actions'

type VisitRow = { id: string; created_at: string; status: string }
type ConditionRow = {
  id: string
  condition_type: string
  diagnosis_code: string | null
  diagnosed_at: string
  status: string
  target_systolic: number
  target_diastolic: number
  target_hba1c: number
}
type AssessmentRow = {
  id: string
  patient_chronic_condition_id: string
  assessed_at: string
  systolic_bp: number | null
  diastolic_bp: number | null
  hba1c_pct: number | null
  notes: string | null
}
type BloodPressureRow = { systolic_bp: number | null; diastolic_bp: number | null; recorded_at: string }
type Hba1cRow = { numeric_value: number | null; recorded_at: string }

export default function PatientCareMetrics({
  patientId,
  role,
  lang,
  visits,
  conditions,
  assessments,
  feedbackVisitIds,
  latestBp,
  latestHba1c,
}: {
  patientId: string
  role: string
  lang: 'fr' | 'en'
  visits: VisitRow[]
  conditions: ConditionRow[]
  assessments: AssessmentRow[]
  feedbackVisitIds: string[]
  latestBp: BloodPressureRow | null
  latestHba1c: Hba1cRow | null
}) {
  const fr = lang === 'fr'
  const canCaptureFeedback = ['admin', 'receptionist', 'nurse', 'billing_clerk'].includes(role)
  const canManageConditions = ['admin', 'doctor'].includes(role)
  const canRecordAssessment = ['admin', 'doctor', 'nurse'].includes(role)
  const latestByCondition = new Map<string, AssessmentRow>()
  for (const assessment of assessments) {
    if (!latestByCondition.has(assessment.patient_chronic_condition_id)) latestByCondition.set(assessment.patient_chronic_condition_id, assessment)
  }
  const completedVisits = visits.filter(v => ['discharged', 'admitted'].includes(v.status))
  const unreviewedVisits = completedVisits.filter(v => !feedbackVisitIds.includes(v.id))

  return (
    <section style={{ margin: '1rem 0', display: 'grid', gap: 12 }}>
      <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: 14 }}>
        <h2 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 5px' }}>{fr ? 'Expérience du patient' : 'Patient experience'}</h2>
        <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>
          {fr ? 'Recueillir un retour volontaire après une visite. Une réponse au maximum par visite.' : 'Record voluntary feedback after a visit. One response per visit.'}
        </p>
        {!canCaptureFeedback && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>{fr ? 'La saisie du retour patient est réservée à la réception, à la facturation, aux infirmiers et aux administrateurs.' : 'Feedback entry is limited to reception, billing, nursing and administrators.'}</p>}
        {canCaptureFeedback && completedVisits.length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>{fr ? 'Aucune visite terminée disponible pour un retour.' : 'No completed visit is available for feedback yet.'}</p>}
        {canCaptureFeedback && completedVisits.length > 0 && unreviewedVisits.length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>{fr ? 'Un retour a déjà été enregistré pour chaque visite terminée affichée.' : 'Feedback has already been recorded for every completed visit shown.'}</p>}
        {canCaptureFeedback && completedVisits.length > 0 && unreviewedVisits.length > 0 && (
          <form action={submitPatientExperience} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 8 }}>
            <input type="hidden" name="patient_id" value={patientId} />
            <label style={{ display: 'grid', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {fr ? 'Visite concernée' : 'Visit'}
              <select name="visit_id" required defaultValue={unreviewedVisits[0]?.id ?? ''} disabled={unreviewedVisits.length === 0} style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                <option value="" disabled>{fr ? 'Sélectionner une visite non évaluée' : 'Select an unrated visit'}</option>
                {unreviewedVisits.map(v => <option key={v.id} value={v.id}>{new Date(v.created_at).toLocaleDateString(fr ? 'fr-FR' : 'en-US', { timeZone: 'Africa/Douala' })}</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {fr ? 'Satisfaction globale (1–5)' : 'Overall satisfaction (1–5)'}
              <select name="overall_rating" required defaultValue="" style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                <option value="" disabled>{fr ? 'Note' : 'Rating'}</option>
                {[5,4,3,2,1].map(n => <option key={n} value={n}>{n} / 5</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {fr ? 'Temps d’attente (facultatif)' : 'Waiting time (optional)'}
              <select name="waiting_rating" defaultValue="" style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                <option value="">{fr ? 'Non évalué' : 'Not rated'}</option>
                {[5,4,3,2,1].map(n => <option key={n} value={n}>{n} / 5</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {fr ? 'Communication (facultatif)' : 'Communication (optional)'}
              <select name="communication_rating" defaultValue="" style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                <option value="">{fr ? 'Non évalué' : 'Not rated'}</option>
                {[5,4,3,2,1].map(n => <option key={n} value={n}>{n} / 5</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {fr ? 'Propreté (facultatif)' : 'Cleanliness (optional)'}
              <select name="cleanliness_rating" defaultValue="" style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                <option value="">{fr ? 'Non évalué' : 'Not rated'}</option>
                {[5,4,3,2,1].map(n => <option key={n} value={n}>{n} / 5</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', alignItems: 'start', gap: 7, fontSize: 11, color: 'var(--color-text-secondary)', gridColumn: '1 / -1' }}>
              <input type="checkbox" name="consent" required />
              <span>{fr ? 'Le patient accepte volontairement de donner ce retour.' : 'The patient voluntarily agrees to provide this feedback.'}</span>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, color: 'var(--color-text-secondary)', gridColumn: '1 / -1' }}>
              {fr ? 'Commentaire facultatif' : 'Optional comment'}
              <textarea name="comments" maxLength={2000} rows={2} style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg)', color: 'var(--color-text-primary)', resize: 'vertical' }} />
            </label>
            <button type="submit" disabled={unreviewedVisits.length === 0} style={{ justifySelf: 'start', padding: '7px 12px', border: 0, borderRadius: 6, background: 'var(--color-accent)', color: 'white', fontSize: 11, cursor: 'pointer' }}>{fr ? 'Enregistrer le retour' : 'Save feedback'}</button>
          </form>
        )}
      </div>

      <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', padding: 14 }}>
        <h2 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 5px' }}>{fr ? 'Registre des maladies chroniques' : 'Chronic disease registry'}</h2>
        <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>
          {fr ? 'Inscrire explicitement les patients suivis pour HTA ou diabète. Les patients sans mesure récente restent dans le dénominateur, mais ne sont pas comptés comme contrôlés.' : 'Explicitly register patients followed for hypertension or diabetes. Patients without a recent measurement remain in the denominator and are not counted as controlled.'}
        </p>
        {conditions.length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>{fr ? 'Aucune maladie chronique inscrite dans ce registre.' : 'No chronic condition has been registered here yet.'}</p>}
        {conditions.map(condition => {
          const latest = latestByCondition.get(condition.id)
          const latestBpIsNewer = latestBp && (!latest?.assessed_at || new Date(latestBp.recorded_at).getTime() >= new Date(latest.assessed_at).getTime())
          const bpText = latestBpIsNewer && latestBp.systolic_bp != null && latestBp.diastolic_bp != null ? latestBp.systolic_bp + '/' + latestBp.diastolic_bp + ' mmHg' : latest?.systolic_bp != null && latest.diastolic_bp != null ? latest.systolic_bp + '/' + latest.diastolic_bp + ' mmHg' : null
          const bpDate = latestBpIsNewer && latestBp.systolic_bp != null && latestBp.diastolic_bp != null ? latestBp.recorded_at : latest?.systolic_bp != null && latest.diastolic_bp != null ? latest.assessed_at : null
          const labIsNewer = latestHba1c && (!latest?.assessed_at || new Date(latestHba1c.recorded_at).getTime() >= new Date(latest.assessed_at).getTime())
          const hba1cText = labIsNewer && latestHba1c.numeric_value != null ? latestHba1c.numeric_value + '%' : latest?.hba1c_pct != null ? latest.hba1c_pct + '%' : null
          const hba1cDate = labIsNewer && latestHba1c.numeric_value != null ? latestHba1c.recorded_at : latest?.hba1c_pct != null ? latest.assessed_at : null
          const label = condition.condition_type === 'hypertension' ? (fr ? 'Hypertension artérielle' : 'Hypertension') : (fr ? 'Diabète' : 'Diabetes')
          return (
            <div key={condition.id} style={{ borderTop: '1px solid var(--color-border-subtle)', padding: '10px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 12 }}>{label}</strong>
                <span style={{ fontSize: 10, color: condition.status === 'active' ? 'var(--color-success-text)' : 'var(--color-text-secondary)' }}>{condition.status}</span>
              </div>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '3px 0 8px' }}>
                {condition.condition_type === 'hypertension' ? (fr ? 'Cible' : 'Target') + ': ' + condition.target_systolic + '/' + condition.target_diastolic + ' mmHg' : (fr ? 'Cible HbA1c' : 'HbA1c target') + ': ' + condition.target_hba1c + '%'}
                {condition.diagnosis_code ? ' · ' + condition.diagnosis_code : ''}
                {condition.condition_type === 'hypertension'
                  ? bpText ? ' · ' + new Date(bpDate!).toLocaleDateString(fr ? 'fr-FR' : 'en-US', { timeZone: 'Africa/Douala' }) + ': ' + bpText : (fr ? ' · Aucune PA enregistrée' : ' · No BP recorded')
                  : hba1cText ? ' · ' + new Date(hba1cDate!).toLocaleDateString(fr ? 'fr-FR' : 'en-US', { timeZone: 'Africa/Douala' }) + ': HbA1c ' + hba1cText : (fr ? ' · Aucune HbA1c enregistrée' : ' · No HbA1c recorded')}
              </p>
              {condition.status === 'active' && condition.condition_type === 'hypertension' && (
                <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: 0 }}>
                  {fr ? 'La PA est reprise des constantes habituelles de triage et des signes vitaux hospitaliers; évitez une double saisie ici.' : 'BP is read from routine triage vitals and inpatient vital signs; do not enter it a second time here.'}
                </p>
              )}
              {condition.status === 'active' && condition.condition_type === 'diabetes' && canRecordAssessment && (
                <form action={recordChronicCareAssessment} style={{ display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'end' }}>
                  <input type="hidden" name="patient_id" value={patientId} />
                  <input type="hidden" name="condition_id" value={condition.id} />
                  <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>HbA1c (%) — {fr ? 'résultat externe uniquement si absent du laboratoire' : 'external result only if not already in laboratory'}<input name="hba1c_pct" type="number" min="3" max="25" step="0.1" required style={{ width: 100, padding: 6, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} /></label>
                  <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Notes / source' : 'Notes / source'}<input name="notes" maxLength={1000} style={{ width: 180, padding: 6, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} /></label>
                  <button type="submit" style={{ padding: '7px 10px', border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 10, cursor: 'pointer' }}>{fr ? 'Enregistrer HbA1c' : 'Record HbA1c'}</button>
                </form>
              )}
            </div>
          )
        })}
        {canManageConditions && (
          <form action={addPatientChronicCondition} style={{ borderTop: '1px solid var(--color-border-subtle)', paddingTop: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 7 }}>
            <input type="hidden" name="patient_id" value={patientId} />
            <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>
              {fr ? 'Ajouter une maladie' : 'Add condition'}
              <select name="condition_type" required defaultValue="" style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}>
                <option value="" disabled>{fr ? 'Choisir' : 'Select'}</option><option value="hypertension">{fr ? 'HTA' : 'Hypertension'}</option><option value="diabetes">{fr ? 'Diabète' : 'Diabetes'}</option>
              </select>
            </label>
            <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Code CIM-10' : 'ICD-10 code'}<input name="diagnosis_code" placeholder="I10 / E11" maxLength={20} style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} /></label>
            <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Cible SBP' : 'SBP target'}<input name="target_systolic" type="number" defaultValue="140" min="70" max="250" style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} /></label>
            <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Cible DBP' : 'DBP target'}<input name="target_diastolic" type="number" defaultValue="90" min="40" max="150" style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} /></label>
            <label style={{ display: 'grid', gap: 3, fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Cible HbA1c' : 'HbA1c target'}<input name="target_hba1c" type="number" step="0.1" defaultValue="7" min="4" max="15" style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} /></label>
            <button type="submit" style={{ alignSelf: 'end', padding: '8px 10px', border: 0, borderRadius: 5, background: 'var(--color-accent)', color: 'white', fontSize: 10, cursor: 'pointer' }}>{fr ? 'Inscrire' : 'Register'}</button>
          </form>
        )}
      </div>
    </section>
  )
}
