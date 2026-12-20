import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { closeClinicalFollowUp, completeClinicalFollowUp } from './actions'

export default async function ClinicalFollowUpsPage() {
  const staff = await getCurrentStaff()
  const fr = staff.preferredLanguage === 'fr'
  const supabase = await createClient()

  const { data: refreshedCount, error: refreshError } = await supabase.rpc('refresh_clinical_follow_up_missed', { p_clinic_id: staff.clinicId })
  const { data: obligations, error } = await supabase
    .from('clinical_follow_up_obligations')
    .select('id, patient_id, reason, recommended_action, due_at, status, appointment_id, assigned_to, recommended_by, created_at')
    .eq('clinic_id', staff.clinicId)
    .in('status', ['open', 'scheduled', 'missed'])
    .order('due_at', { ascending: true })
    .limit(300)

  const rows = obligations ?? []
  const patientIds = [...new Set(rows.map(o => o.patient_id))]
  const appointmentIds = [...new Set(rows.map(o => o.appointment_id).filter(Boolean))] as string[]
  const staffIds = [...new Set(rows.flatMap(o => [o.assigned_to, o.recommended_by]).filter(Boolean))] as string[]
  const [{ data: patients }, { data: appointments }, { data: staffRows }] = await Promise.all([
    patientIds.length ? supabase.from('patients').select('id, full_name, patient_code, phone').in('id', patientIds).eq('clinic_id', staff.clinicId) : Promise.resolve({ data: [] as any[] }),
    appointmentIds.length ? supabase.from('appointments').select('id, scheduled_at, status').in('id', appointmentIds).eq('clinic_id', staff.clinicId) : Promise.resolve({ data: [] as any[] }),
    staffIds.length ? supabase.from('staff').select('id, full_name').in('id', staffIds).eq('clinic_id', staff.clinicId) : Promise.resolve({ data: [] as any[] }),
  ])
  const patientMap = new Map((patients ?? []).map(p => [p.id, p]))
  const appointmentMap = new Map((appointments ?? []).map(a => [a.id, a]))
  const staffMap = new Map((staffRows ?? []).map(s => [s.id, s.full_name]))
  const { data: patientVisits } = patientIds.length
    ? await supabase.from('visits').select('id, patient_id, created_at').eq('clinic_id', staff.clinicId).in('patient_id', patientIds).order('created_at', { ascending: false }).limit(300)
    : { data: [] as any[] }
  const visitIds = (patientVisits ?? []).map(v => v.id)
  const { data: completedConsultationRows } = visitIds.length
    ? await supabase.from('consultations').select('visit_id').eq('clinic_id', staff.clinicId).not('completed_at', 'is', null).in('visit_id', visitIds)
    : { data: [] as any[] }
  const completedVisitIds = new Set((completedConsultationRows ?? []).map(c => c.visit_id))
  const visitsByPatient = new Map<string, any[]>()
  for (const visit of patientVisits ?? []) {
    if (!completedVisitIds.has(visit.id)) continue
    const existing = visitsByPatient.get(visit.patient_id) ?? []
    visitsByPatient.set(visit.patient_id, [...existing, visit])
  }
  const now = Date.now()
  const missed = rows.filter(o => o.status === 'missed').length
  const overdue = rows.filter(o => o.status !== 'missed' && new Date(o.due_at).getTime() < now).length
  const upcoming = rows.length - missed - overdue
  const fmt = (value: string) => new Date(value).toLocaleString(fr ? 'fr-FR' : 'en-US', { timeZone: 'Africa/Douala', dateStyle: 'medium', timeStyle: 'short' })

  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 4px' }}>{fr ? 'Suivis cliniques' : 'Clinical follow-up queue'}</h1>
          <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>{fr ? 'Obligations de suivi ouvertes, rendez-vous à venir et rendez-vous manqués.' : 'Open follow-up obligations, upcoming appointments and missed appointments.'}</p>
        </div>
        <Link href="/doctor" style={{ fontSize: 12, color: 'var(--color-accent)', textDecoration: 'none' }}>{fr ? '← Module médecin' : '← Doctor module'}</Link>
      </div>

      {refreshError && <div role="status" style={{ padding: 10, borderRadius: 'var(--radius-sm)', background: 'var(--color-warning-bg)', color: 'var(--color-warning-text)', fontSize: 12, marginBottom: 12 }}>{fr ? 'La détection automatique des rendez-vous manqués n’a pas pu être actualisée. Les suivis existants restent visibles.' : 'Missed-appointment detection could not be refreshed. Existing obligations remain visible.'}</div>}
      {error && <div role="alert" style={{ padding: 10, borderRadius: 'var(--radius-sm)', color: 'var(--color-critical-text)', fontSize: 12 }}>{fr ? 'Impossible de charger la file des suivis.' : 'Unable to load the follow-up queue.'}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginBottom: 18 }}>
        {[
          [fr ? 'À venir' : 'Upcoming', upcoming, 'var(--color-text-primary)'],
          [fr ? 'En retard' : 'Overdue', overdue, 'var(--color-warning-text)'],
          [fr ? 'Rendez-vous manqués' : 'Missed appointments', missed, 'var(--color-critical-text)'],
          [fr ? 'Actualisés maintenant' : 'Marked missed now', Number(refreshedCount ?? 0), 'var(--color-text-secondary)'],
        ].map(([label, value, color]) => <div key={String(label)} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 12 }}>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{label}</div>
          <div style={{ fontSize: 24, fontWeight: 600, color: String(color), marginTop: 4 }}>{value}</div>
        </div>)}
      </div>

      {!error && rows.length === 0 && <div style={{ padding: 24, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', color: 'var(--color-text-secondary)', fontSize: 13 }}>{fr ? 'Aucun suivi ouvert.' : 'No open follow-up obligations.'}</div>}

      {rows.length > 0 && <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
        {rows.map((o, i) => {
          const patient = patientMap.get(o.patient_id)
          const appointment = o.appointment_id ? appointmentMap.get(o.appointment_id) : null
          const isOverdue = o.status === 'missed' || new Date(o.due_at).getTime() < now
          const status = o.status === 'missed' ? (fr ? 'MANQUÉ' : 'MISSED') : isOverdue ? (fr ? 'EN RETARD' : 'OVERDUE') : (fr ? 'À VENIR' : 'UPCOMING')
          const statusColor = o.status === 'missed' ? 'var(--color-critical-text)' : isOverdue ? 'var(--color-warning-text)' : 'var(--color-text-secondary)'
          return <div key={o.id} style={{ padding: '13px 15px', borderBottom: i < rows.length - 1 ? '1px solid var(--color-border-subtle)' : 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <Link href={patient ? `/patients/${patient.id}` : '#'} style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-accent)', textDecoration: 'none' }}>{patient?.full_name ?? (fr ? 'Patient indisponible' : 'Patient unavailable')}</Link>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 2 }}>{patient?.patient_code ?? '—'}{patient?.phone ? ` · ${patient.phone}` : ''}</div>
              </div>
              <span style={{ fontSize: 10, fontWeight: 700, color: statusColor }}>{status}</span>
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, marginTop: 8 }}>{o.reason}</div>
            <p style={{ fontSize: 12, margin: '4px 0 7px' }}>{o.recommended_action}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 10, color: 'var(--color-text-secondary)' }}>
              <span>{fr ? 'Échéance' : 'Due'}: {fmt(o.due_at)}</span>
              <span>{fr ? 'Responsable' : 'Owner'}: {o.assigned_to ? staffMap.get(o.assigned_to) ?? '—' : (fr ? 'File centrale' : 'Central queue')}</span>
              {appointment && <span>{fr ? 'Rendez-vous' : 'Appointment'}: {fmt(appointment.scheduled_at)} · {appointment.status}</span>}
            </div>
            {o.status === 'missed' && <p style={{ color: 'var(--color-critical-text)', fontSize: 11, margin: '7px 0 0' }}>{fr ? 'Obligation toujours ouverte — contacter le patient et documenter la suite.' : 'Obligation remains open — contact the patient and document the next step.'}</p>}
            {['admin', 'doctor'].includes(staff.role) && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 8, marginTop: 10 }}>
              <form action={completeClinicalFollowUp} style={{ display: 'grid', gap: 6, padding: 9, border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-sm)' }}>
                <input type="hidden" name="obligation_id" value={o.id} />
                <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Clôturer après une consultation de retour terminée' : 'Complete after a finished return consultation'}</label>
                <select name="completed_visit_id" required defaultValue="" style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11 }}>
                  <option value="" disabled>{fr ? 'Choisir la visite de retour' : 'Select return visit'}</option>
                  {(visitsByPatient.get(o.patient_id) ?? []).filter(v => new Date(v.created_at).getTime() >= new Date(o.created_at).getTime()).map(v => <option key={v.id} value={v.id}>{new Date(v.created_at).toLocaleDateString(fr ? 'fr-FR' : 'en-US', { timeZone: 'Africa/Douala' })}</option>)}
                </select>
                <textarea name="outcome_notes" required minLength={3} rows={2} placeholder={fr ? 'Résultat clinique / notes de suivi' : 'Clinical outcome / follow-up notes'} style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11, resize: 'vertical' }} />
                <button type="submit" disabled={!(visitsByPatient.get(o.patient_id) ?? []).some(v => new Date(v.created_at).getTime() >= new Date(o.created_at).getTime())} style={{ justifySelf: 'start', padding: '6px 10px', border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontSize: 11, cursor: 'pointer' }}>{fr ? 'Marquer terminé' : 'Mark completed'}</button>
              </form>
              <form action={closeClinicalFollowUp} style={{ display: 'grid', gap: 6, padding: 9, border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-sm)' }}>
                <input type="hidden" name="obligation_id" value={o.id} />
                <label style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{fr ? 'Autre issue documentée' : 'Other documented outcome'}</label>
                <select name="terminal_status" required defaultValue="" style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11 }}>
                  <option value="" disabled>{fr ? 'Choisir une issue' : 'Select outcome'}</option>
                  <option value="cancelled">{fr ? 'Suivi annulé' : 'Follow-up cancelled'}</option>
                  <option value="patient_declined">{fr ? 'Patient a refusé' : 'Patient declined'}</option>
                </select>
                <textarea name="closure_reason" required minLength={3} rows={2} placeholder={fr ? 'Motif documenté et contexte' : 'Documented reason and context'} style={{ padding: 7, border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-bg)', color: 'var(--color-text-primary)', fontSize: 11, resize: 'vertical' }} />
                <button type="submit" style={{ justifySelf: 'start', padding: '6px 10px', border: '1px solid var(--color-border)', borderRadius: 5, background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontSize: 11, cursor: 'pointer' }}>{fr ? 'Enregistrer l’issue' : 'Save outcome'}</button>
              </form>
            </div>}
          </div>
        })}
      </div>}
      <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 8 }}>{fr ? 'Un rendez-vous est marqué manqué uniquement s’il est toujours « programmé » plus de 2 heures après l’heure prévue. Les rendez-vous arrivés ou annulés ne sont pas marqués manqués. La détection ne clôture jamais l’obligation.' : 'An appointment is marked missed only if it remains “scheduled” more than 2 hours after its scheduled time. Arrived or cancelled appointments are excluded. Detection never closes the obligation.'}</p>
    </div>
  )
}
