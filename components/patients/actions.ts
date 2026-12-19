"use server"

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export type PatientTimelineCursor = { date: string; id: string }
export type PatientTimelinePageEvent = {
  id: string
  date: string
  category: string
  title: string
  summary?: string
  href?: string
  emphasis?: 'warning' | 'critical'
}

export async function getPatientTimelinePage(
  patientId: string,
  cursor?: PatientTimelineCursor,
): Promise<{ events: PatientTimelinePageEvent[]; nextCursor: PatientTimelineCursor | null; hasMore: boolean; lang: string }> {
  const staff = await getCurrentStaff()
  if (!staff?.clinicId) throw new Error('Active clinic staff membership required')

  const db = await createClient()
  const { data, error } = await db.rpc('get_patient_timeline_page', {
    p_patient_id: patientId,
    p_before_date: cursor?.date ?? null,
    p_before_id: cursor?.id ?? null,
    p_page_size: 30,
  })
  if (error) {
    console.error('Patient timeline page failed:', error)
    throw new Error('Unable to load the patient timeline')
  }

  const rows = (data ?? []) as Array<{
    event_id: string; event_date: string; category: string; title: string;
    summary: string | null; href: string | null; emphasis: string | null
  }>
  const hasMore = rows.length > 30
  const pageRows = rows.slice(0, 30)
  const events: PatientTimelinePageEvent[] = pageRows.map((row) => ({
    id: row.event_id,
    date: row.event_date,
    category: row.category,
    title: staff.preferredLanguage === 'fr' ? ({
      registration: 'Inscription du patient', visit: 'Visite', consultation: 'Consultation médicale',
      vitals: 'Constantes', triage: 'Évaluation de triage', laboratory: 'Demande de laboratoire',
      imaging: 'Demande d’imagerie', medication: 'Ordonnance', admission: row.event_id.startsWith('discharge-') ? 'Sortie d’hospitalisation' : 'Admission',
      appointment: 'Rendez-vous', referral: 'Référence externe',
    } as Record<string, string>)[row.category] ?? row.title : row.title,
    summary: staff.preferredLanguage === 'fr' ? row.summary?.replace('Patient record created', 'Création du dossier patient').replace('Signed', 'Signée').replace('Unsigned', 'Non signée') : row.summary ?? undefined,
    href: row.href ?? undefined,
    emphasis: row.emphasis === 'critical' || row.emphasis === 'warning' ? row.emphasis : undefined,
  }))
  const last = pageRows[pageRows.length - 1]
  return {
    events,
    hasMore,
    lang: staff.preferredLanguage,
    nextCursor: hasMore && last ? { date: last.event_date, id: last.event_id } : null,
  }
}
