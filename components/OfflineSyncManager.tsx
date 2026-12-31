'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  acknowledgeOfflineOperation,
  listPendingOfflineOperations,
  markOfflineOperationBlocked,
  markOfflineOperationFailed,
  markOfflineOperationProcessing,
} from '@/lib/offline/outbox'
import { registerPatientIdempotent } from '@/lib/actions/patientRegistrationOffline'
import type { OfflinePatientRegistrationPayload } from '@/lib/actions/patientRegistrationOffline'
import { bookAppointmentIdempotent } from '@/lib/actions/appointmentOffline'
import type { OfflineAppointmentPayload } from '@/lib/actions/appointmentOffline'
import { saveTriageIdempotent } from '@/lib/actions/triageOffline'
import type { OfflineTriagePayload } from '@/lib/actions/triageOffline'
import { saveConsultationIdempotent } from '@/lib/actions/consultationOffline'
import type { OfflineConsultationPayload } from '@/lib/actions/consultationOffline'
import { createPrescriptionIdempotent } from '@/lib/actions/prescriptionOffline'
import type { OfflinePrescriptionPayload } from '@/lib/actions/prescriptionOffline'
import { createLabOrderIdempotent } from '@/lib/actions/labOffline'
import type { OfflineLabOrderPayload } from '@/lib/actions/labOffline'
import { hasWorkingConnection, recordOfflineRequestFailure, recordOfflineRequestSuccess } from '@/lib/offline/connectivity'

const DUPLICATE_REVIEW = '[DUPLICATE_REVIEW]'
const TRIAGE_REVIEW = '[TRIAGE_REVIEW]'
const SYNC_LOCK = 'totalcare:offline-sync'
export const SYNC_REQUEST_EVENT = 'totalcare:offline-sync-requested'

export default function OfflineSyncManager() {
  const running = useRef(false)
  const router = useRouter()

  const sync = useCallback(async () => {
    if (running.current || typeof navigator === 'undefined' || !navigator.onLine) return

    const run = async () => {
      if (running.current) return
      running.current = true
      let changed = false

      try {
        if (!(await hasWorkingConnection(4000))) return

        const pending = await listPendingOfflineOperations()
        for (const entry of pending) {
          if (!['patient-registration', 'appointment-booking', 'triage-capture', 'consultation-completion', 'prescription-order', 'lab-order'].includes(entry.operation)) continue

          await markOfflineOperationProcessing(entry.id)
          try {
            if (entry.operation === 'patient-registration') {
              const result = await registerPatientIdempotent(entry.id, entry.payload as OfflinePatientRegistrationPayload)
              if (result.duplicateWarning) {
                const patient = result.existingPatient
                await markOfflineOperationBlocked(entry.id, `${DUPLICATE_REVIEW} ${patient?.fullName ?? 'Existing patient'} (${patient?.patientCode ?? 'unknown code'}). Review before retrying.`)
                changed = true
                continue
              }
              if (result.blocked) {
                await markOfflineOperationBlocked(entry.id, result.error ?? 'Patient registration requires review before synchronization.')
                changed = true
                continue
              }
              if (result.error || !result.newPatientId) {
                await markOfflineOperationFailed(entry.id, result.error ?? 'Patient registration returned no patient ID')
                await recordOfflineRequestFailure()
                continue
              }
            } else if (entry.operation === 'appointment-booking') {
              const result = await bookAppointmentIdempotent(entry.id, entry.payload as OfflineAppointmentPayload)
              if (result.blocked) {
                await markOfflineOperationBlocked(entry.id, result.error ?? 'Appointment requires review before synchronization.')
                changed = true
                continue
              }
              if (result.error || !result.appointmentId) {
                await markOfflineOperationFailed(entry.id, result.error ?? 'Appointment booking returned no appointment ID')
                await recordOfflineRequestFailure()
                continue
              }
            } else if (entry.operation === 'triage-capture') {
              const result = await saveTriageIdempotent(entry.id, entry.payload as OfflineTriagePayload)
              if (result.blocked) {
                await markOfflineOperationBlocked(entry.id, result.error ?? 'Triage requires review before synchronization.')
                changed = true
                continue
              }
              if (result.requiresReview) {
                const criticalCount = (result.flags ?? []).filter((flag: any) => flag?.severity === 'critical').length
                await markOfflineOperationBlocked(entry.id, `${TRIAGE_REVIEW} Critical value${criticalCount === 1 ? '' : 's'} detected. Review the triage values and complete triage from the nursing queue.`)
                changed = true
                continue
              }
              if (result.error || !result.saved || !result.completed) {
                await markOfflineOperationFailed(entry.id, result.error ?? 'Triage synchronization did not complete')
                await recordOfflineRequestFailure()
                continue
              }
            } else if (entry.operation === 'consultation-completion') {
              const result = await saveConsultationIdempotent(entry.id, {
                ...(entry.payload as OfflineConsultationPayload),
                clinicId: entry.clinicId,
                staffId: entry.staffId,
              })
              if (result.blocked) {
                await markOfflineOperationBlocked(entry.id, result.error ?? 'Consultation requires review before synchronization.')
                changed = true
                continue
              }
              if (result.error || !result.saved || !result.completed) {
                await markOfflineOperationFailed(entry.id, result.error ?? 'Consultation synchronization did not complete')
                await recordOfflineRequestFailure()
                continue
              }
            } else if (entry.operation === 'prescription-order') {
              const result = await createPrescriptionIdempotent(entry.id, {
                ...(entry.payload as OfflinePrescriptionPayload),
                clinicId: entry.clinicId,
                staffId: entry.staffId,
              })
              if (result.blocked) {
                await markOfflineOperationBlocked(entry.id, result.error ?? 'Prescription requires review before synchronization.')
                changed = true
                continue
              }
              if (result.error || !result.saved || !result.prescriptionId) {
                await markOfflineOperationFailed(entry.id, result.error ?? 'Prescription synchronization did not complete')
                await recordOfflineRequestFailure()
                continue
              }
            } else {
              const result = await createLabOrderIdempotent(entry.id, {
                ...(entry.payload as OfflineLabOrderPayload),
                clinicId: entry.clinicId,
                staffId: entry.staffId,
              })
              if (result.blocked) {
                await markOfflineOperationBlocked(entry.id, result.error ?? 'Laboratory order requires review before synchronization.')
                changed = true
                continue
              }
              if (result.error || !result.saved || !result.labOrderId) {
                await markOfflineOperationFailed(entry.id, result.error ?? 'Laboratory order synchronization did not complete')
                await recordOfflineRequestFailure()
                continue
              }
            }

            await acknowledgeOfflineOperation(entry.id)
            await recordOfflineRequestSuccess()
            changed = true
          } catch (error) {
            await markOfflineOperationFailed(entry.id, error)
            await recordOfflineRequestFailure()
            break
          }
        }
      } finally {
        running.current = false
        if (changed) router.refresh()
      }
    }

    if ('locks' in navigator && navigator.locks) {
      await navigator.locks.request(SYNC_LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) await run()
      })
    } else {
      await run()
    }
  }, [router])

  useEffect(() => {
    void sync()
    // Failed operations use backoff. Revisit the queue periodically so a
    // transient outage can recover without requiring a page reload or a new
    // browser 'online' event (mobile networks often flap without firing one).
    const retryTimer = window.setInterval(() => { void sync() }, 15_000)
    const handleOnline = () => { void sync() }
    const handleSyncRequest = () => { void sync() }
    window.addEventListener('online', handleOnline)
    window.addEventListener(SYNC_REQUEST_EVENT, handleSyncRequest)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener(SYNC_REQUEST_EVENT, handleSyncRequest)
      window.clearInterval(retryTimer)
    }
  }, [sync])

  return null
}
