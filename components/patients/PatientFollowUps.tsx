import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export default async function PatientFollowUps({ patientId }: { patientId: string }) {
  const staff = await getCurrentStaff()
  const supabase = await createClient()
  const { data: obligations } = await supabase
    .from('clinical_follow_up_obligations')
    .select('id, reason, recommended_action, due_at, status, appointment_id, outcome_notes, closure_reason, assigned_to, recommended_by')
    .eq('clinic_id', staff.clinicId)
    .eq('patient_id', patientId)
    .order('due_at', { ascending: false })

  if (!obligations?.length) return (
    <section style={{ margin: '1.25rem 0' }}>
      <h2 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 8px' }}>{staff.preferredLanguage === 'fr' ? 'Suivis cliniques' : 'Clinical follow-ups'}</h2>
      <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{staff.preferredLanguage === 'fr' ? 'Aucun suivi clinique enregistré.' : 'No clinical follow-ups recorded.'}</p>
    </section>
  )

  const appointmentIds = obligations.map(o => o.appointment_id).filter(Boolean) as string[]
  const staffIds = [...new Set(obligations.flatMap(o => [o.assigned_to, o.recommended_by]).filter(Boolean))] as string[]
  const [{ data: appointments }, { data: staffRows }] = await Promise.all([
    appointmentIds.length ? supabase.from('appointments').select('id, scheduled_at, status').in('id', appointmentIds).eq('clinic_id', staff.clinicId) : Promise.resolve({ data: [] as any[] }),
    staffIds.length ? supabase.from('staff').select('id, full_name').in('id', staffIds).eq('clinic_id', staff.clinicId) : Promise.resolve({ data: [] as any[] }),
  ])
  const apptMap = new Map((appointments ?? []).map(a => [a.id, a]))
  const staffMap = new Map((staffRows ?? []).map(s => [s.id, s.full_name]))
  const fr = staff.preferredLanguage === 'fr'

  return (
    <section style={{ margin: '1.25rem 0' }}>
      <h2 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 8px' }}>{fr ? 'Suivis cliniques' : 'Clinical follow-ups'}</h2>
      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
        {obligations.map((o, i) => {
          const appointment = o.appointment_id ? apptMap.get(o.appointment_id) : null
          const due = new Date(o.due_at)
          const dueLabel = due.toLocaleString(fr ? 'fr-FR' : 'en-US', { timeZone: 'Africa/Douala', dateStyle: 'medium', timeStyle: 'short' })
          const statusLabel: Record<string, string> = fr
            ? { open: 'À programmer', scheduled: 'Programmé', missed: 'Rendez-vous manqué', completed: 'Terminé', cancelled: 'Annulé', patient_declined: 'Refus du patient' }
            : { open: 'Not scheduled', scheduled: 'Scheduled', missed: 'Missed appointment', completed: 'Completed', cancelled: 'Cancelled', patient_declined: 'Patient declined' }
          const color = o.status === 'missed' ? 'var(--color-critical-text)' : o.status === 'completed' ? 'var(--color-success-text)' : 'var(--color-text-secondary)'
          return (
            <div key={o.id} style={{ padding: '12px 14px', borderBottom: i < obligations.length - 1 ? '1px solid var(--color-border-subtle)' : 'none' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 12 }}>{o.reason}</strong>
                <span style={{ fontSize: 11, fontWeight: 600, color }}>{statusLabel[o.status] ?? o.status}</span>
              </div>
              <p style={{ fontSize: 12, margin: '6px 0 3px' }}>{o.recommended_action}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 11, color: 'var(--color-text-secondary)' }}>
                <span>{fr ? 'Échéance' : 'Due'}: {dueLabel}</span>
                <span>{fr ? 'Responsable' : 'Owner'}: {o.assigned_to ? staffMap.get(o.assigned_to) ?? '—' : (fr ? 'File centrale' : 'Central queue')}</span>
                {appointment && <span>{fr ? 'Rendez-vous' : 'Appointment'}: {appointment.status}</span>}
              </div>
              {o.status === 'missed' && <p style={{ color: 'var(--color-critical-text)', fontSize: 11, margin: '6px 0 0' }}>{fr ? 'Ce suivi reste ouvert et nécessite une action de l’équipe clinique.' : 'This obligation remains open and requires clinical-team action.'}</p>}
              {o.outcome_notes && <p style={{ fontSize: 11, margin: '6px 0 0' }}>{fr ? 'Résultat' : 'Outcome'}: {o.outcome_notes}</p>}
              {o.closure_reason && <p style={{ fontSize: 11, margin: '6px 0 0' }}>{fr ? 'Motif de clôture' : 'Closure reason'}: {o.closure_reason}</p>}
            </div>
          )
        })}
      </div>
      <p style={{ margin: '6px 0 0', fontSize: 10, color: 'var(--color-text-secondary)' }}>
        <Link href="/clinical-followups" style={{ color: 'var(--color-accent)' }}>{fr ? 'Ouvrir la file centrale des suivis →' : 'Open central follow-up queue →'}</Link>
      </p>
    </section>
  )
}
