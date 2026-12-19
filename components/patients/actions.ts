"use server"

import { loadPatientTimelinePage, type PatientTimelineCursor } from './data'

export async function getPatientTimelinePage(patientId: string, cursor?: PatientTimelineCursor) {
  return loadPatientTimelinePage(patientId, cursor)
}
