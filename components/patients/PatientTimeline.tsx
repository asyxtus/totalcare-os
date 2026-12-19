import PatientTimelineList from './PatientTimelineList'
import { getPatientTimelinePage } from './actions'

export default async function PatientTimeline({ patientId }: { patientId: string }) {
  const initial = await getPatientTimelinePage(patientId)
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
