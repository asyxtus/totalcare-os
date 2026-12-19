import PatientTimelineList from './PatientTimelineList'
import { loadPatientTimelinePage } from './data'

export default async function PatientTimeline({ patientId }: { patientId: string }) {
  const initial = await loadPatientTimelinePage(patientId)
  return (
    <PatientTimelineList
      patientId={patientId}
      initialEvents={initial.events}
      initialCursor={initial.nextCursor}
      initialHasMore={initial.hasMore}
      lang={initial.lang}
    />
  )
}
