'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { getPatientTimelinePage } from './actions'\nimport type { PatientTimelineCursor, PatientTimelinePageEvent } from './data'

export default function PatientTimelineList({
  patientId,
  initialEvents,
  initialCursor,
  initialHasMore,
  lang,
}: {
  patientId: string
  initialEvents: PatientTimelinePageEvent[]
  initialCursor: PatientTimelineCursor | null
  initialHasMore: boolean
  lang: string
}) {
  const [events, setEvents] = useState(initialEvents)
  const [cursor, setCursor] = useState(initialCursor)
  const [hasMore, setHasMore] = useState(initialHasMore)
  const [filter, setFilter] = useState('all')
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const categories = useMemo(() => [...new Set(events.map((event) => event.category))], [events])
  const filtered = filter === 'all' ? events : events.filter((event) => event.category === filter)

  const labels: Record<string, string> = lang === 'fr' ? {
    registration: 'Inscription', visit: 'Visites', consultation: 'Consultations',
    vitals: 'Constantes', triage: 'Triage', laboratory: 'Laboratoire', result: 'Résultats',
    imaging: 'Imagerie', medication: 'Ordonnances', admission: 'Hospitalisations',
    appointment: 'Rendez-vous', referral: 'Références',
  } : {
    registration: 'Registration', visit: 'Visits', consultation: 'Consultations',
    vitals: 'Vitals', triage: 'Triage', laboratory: 'Laboratory', result: 'Results',
    imaging: 'Imaging', medication: 'Prescriptions', admission: 'Admissions',
    appointment: 'Appointments', referral: 'Referrals',
  }
  const chip = (active: boolean): React.CSSProperties => ({
    border: '1px solid var(--color-border)',
    background: active ? 'var(--color-accent)' : 'var(--color-surface)',
    color: active ? 'var(--color-accent-text-on)' : 'var(--color-text-secondary)',
    borderRadius: 999, padding: '5px 10px', fontSize: 11, cursor: 'pointer',
  })

  const loadNextPage = async () => {
    if (!cursor || isLoading) return
    setLoadError(null)
    setIsLoading(true)
    try {
        const page = await getPatientTimelinePage(patientId, cursor)
        setEvents((current) => {
          const seen = new Set(current.map((event) => event.id))
          return [...current, ...page.events.filter((event) => !seen.has(event.id))]
        })
        setCursor(page.nextCursor)
        setHasMore(page.hasMore)
    } catch {
      setLoadError(lang === 'fr' ? 'Impossible de charger les événements plus anciens. Réessayez.' : 'Could not load older timeline events. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <section style={{ margin: '1.5rem 0', maxWidth: 900 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>{lang === 'fr' ? 'Chronologie médicale du patient' : 'Patient health timeline'}</h2>
          <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>
            {lang === 'fr' ? 'Historique chronologique chargé depuis le dossier de la clinique.' : 'Chronological history loaded securely from the clinic record.'}
          </p>
        </div>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{events.length} {lang === 'fr' ? 'événements chargés' : 'events loaded'}</span>
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <button type="button" onClick={() => setFilter('all')} style={chip(filter === 'all')}>{lang === 'fr' ? 'Tout' : 'All'}</button>
        {categories.map((category) => (
          <button type="button" key={category} onClick={() => setFilter(category)} style={chip(filter === category)}>
            {labels[category] ?? category}
          </button>
        ))}
      </div>

      {!filtered.length ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucun événement dans cette catégorie.' : 'No timeline events in this category yet.'}</p>
      ) : (
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
          {filtered.map((event, index) => (
            <article key={event.id} style={{
              display: 'grid', gridTemplateColumns: 'minmax(105px,145px) 10px minmax(0,1fr)',
              gap: 10, padding: '12px 14px',
              borderBottom: index < filtered.length - 1 ? '1px solid var(--color-border-subtle)' : 'none',
            }}>
              <time dateTime={event.date} style={{ fontSize: 11, color: 'var(--color-text-secondary)', paddingTop: 2 }}>
                {new Date(event.date).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Africa/Douala', dateStyle: 'medium', timeStyle: 'short' })}
              </time>
              <span aria-hidden="true" style={{
                width: 9, height: 9, borderRadius: 9, marginTop: 4,
                background: event.emphasis === 'critical' ? 'var(--color-critical-text)' : event.emphasis === 'warning' ? 'var(--color-warning-text)' : 'var(--color-accent)',
              }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>{event.title}</strong>
                  <span style={{ fontSize: 10, color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>{labels[event.category] ?? event.category}</span>
                  {event.emphasis && <strong style={{ fontSize: 10, color: event.emphasis === 'critical' ? 'var(--color-critical-text)' : 'var(--color-warning-text)' }}>
                    {event.emphasis === 'critical' ? 'CRITICAL' : 'ABNORMAL'}
                  </strong>}
                </div>
                {event.summary && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>{event.summary}</p>}
                {event.href && <Link href={event.href} style={{ display: 'inline-block', fontSize: 11, color: 'var(--color-accent)', marginTop: 5 }}>{lang === 'fr' ? 'Ouvrir le dossier →' : 'Open record →'}</Link>}
              </div>
            </article>
          ))}
        </div>
      )}

      {loadError && <p role="alert" style={{ color: 'var(--color-critical-text)', fontSize: 12 }}>{loadError}</p>}
      {hasMore && (
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <button type="button" disabled={isLoading} onClick={loadNextPage} style={{
            border: '1px solid var(--color-border)', background: 'var(--color-surface)',
            color: 'var(--color-text-primary)', borderRadius: 'var(--radius-sm)',
            padding: '8px 14px', fontSize: 12, cursor: isLoading ? 'wait' : 'pointer',
          }}>
            {isLoading ? (lang === 'fr' ? 'Chargement…' : 'Loading…') : (lang === 'fr' ? 'Charger 30 événements plus anciens' : 'Load 30 older events')}
          </button>
        </div>
      )}
    </section>
  )
}
