'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export interface OfflineTriagePayload {
  visit_id: string
  clinic_id: string
  systolic_bp: number | null
  diastolic_bp: number | null
  pulse: number | null
  temperature: number | null
  spo2: number | null
  respiratory_rate: number | null
  weight_kg: number | null
  height_cm: number | null
  chief_complaint: string
  medical_history: string
  social_history: string
  triage_priority: 'routine' | 'urgent' | 'critical'
  priority_note: string
}

export interface OfflineTriageResult {
  error?: string
  saved?: boolean
  completed?: boolean
  requiresReview?: boolean
  flags?: any[]
  replayed?: boolean
  blocked?: boolean
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isMissingRpcError(code: string | undefined, message: string): boolean {
  return code === 'PGRST202' || code === '42883' ||
    (/schema cache/i.test(message) && /function/i.test(message))
}

function isPermanentTriageError(code: string | undefined, message: string): boolean {
  if (code && /^(22|23|42501)/.test(code)) return true

  return [
    'Operation ID is required',
    'Operation ID is already used for another operation',
    'Staff authorization failed',
    'Action restricted:',
    'Operation ID belongs to another staff member',
    'Operation ID payload does not match the original triage request',
    'Visit is invalid, already triaged, or belongs to another clinic',
    'Invalid triage priority',
    'Invalid systolic blood pressure',
    'Invalid diastolic blood pressure',
    'Invalid pulse',
    'Invalid temperature',
    'Invalid oxygen saturation',
    'Invalid respiratory rate',
    'Invalid weight',
    'Invalid height',
  ].some((fragment) => message.includes(fragment))
}

export async function saveTriageIdempotent(
  operationId: string,
  payload: OfflineTriagePayload,
): Promise<OfflineTriageResult> {
  const staff = await getCurrentStaff()
  if (!['nurse', 'admin'].includes(staff.role)) {
    return {
      blocked: true,
      error: staff.preferredLanguage === 'fr'
        ? "Action réservée au personnel infirmier ou à un administrateur. Votre rôle actif actuel ne permet pas d'enregistrer le triage. Changez de rôle si vous y êtes autorisé, ou contactez l'administrateur de la clinique."
        : 'Restricted action: only a Nurse or Administrator can submit triage. Your current active role does not have this permission. Switch roles if authorized, or contact your clinic administrator.',
    }
  }
  const supabase = await createClient()
  const operation = text(operationId)

  if (!operation) return { error: 'Sync operation ID is missing.', blocked: true }
  if (!text(payload.clinic_id) || payload.clinic_id !== staff.clinicId) {
    return { error: 'This triage record belongs to another clinic.', blocked: true }
  }
  if (!text(payload.visit_id)) return { error: 'Visit is required.', blocked: true }
  if (!['routine', 'urgent', 'critical'].includes(payload.triage_priority)) {
    return { error: 'Invalid triage priority.', blocked: true }
  }

  const { data, error } = await supabase.rpc('save_triage_idempotent', {
    p_operation_id: operation,
    p_clinic_id: staff.clinicId,
    p_staff_id: staff.staffId,
    p_visit_id: payload.visit_id,
    p_systolic_bp: payload.systolic_bp,
    p_diastolic_bp: payload.diastolic_bp,
    p_pulse: payload.pulse,
    p_temperature: payload.temperature,
    p_spo2: payload.spo2,
    p_respiratory_rate: payload.respiratory_rate,
    p_weight_kg: payload.weight_kg,
    p_height_cm: payload.height_cm,
    p_chief_complaint: text(payload.chief_complaint) || null,
    p_medical_history: text(payload.medical_history) || null,
    p_social_history: text(payload.social_history) || null,
    p_triage_priority: payload.triage_priority,
    p_priority_note: text(payload.priority_note) || null,
  })

  if (error) {
    if (isMissingRpcError(error.code, error.message ?? '')) {
      return {
        error: staff.preferredLanguage === 'fr'
          ? "Synchronisation du triage bloquée : la fonction requise est indisponible sur le serveur. L'enregistrement reste chiffré sur cet appareil et n'a pas été synchronisé. Contactez l'administrateur de la clinique ; réessayez après correction du serveur."
          : 'Triage sync is blocked: the required database function is unavailable on the server. The record remains encrypted on this device and has not synchronized. Contact your clinic administrator; retry only after the server is fixed.',
        blocked: true,
      }
    }

    console.error('saveTriageIdempotent failed:', {
      code: error.code,
      message: error.message,
      clinicId: staff.clinicId,
    })

    if ((error.message ?? '').includes('active role must be Nurse')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Action réservée au personnel infirmier ou à un administrateur. Votre rôle actif ne permet pas d'enregistrer le triage."
          : 'Restricted action: only a Nurse or Administrator can submit triage. Your active role does not permit this action.',
      }
    }
    if ((error.message ?? '').includes('Action restricted:')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Synchronisation bloquée : le compte du personnel ou la clinique est inactif, ou cet enregistrement appartient à une autre session/clinique."
          : 'Sync blocked: the staff account or clinic is inactive, or this record belongs to another staff session or clinic.',
      }
    }
    if ((error.message ?? '').includes('Operation ID belongs to another staff member')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Cette opération de synchronisation appartient à un autre membre du personnel. Elle est bloquée pour protéger l'identité clinique de l'auteur."
          : 'This sync operation belongs to another staff member. It is blocked to protect clinical authorship and patient-record integrity.',
      }
    }
    if ((error.message ?? '').includes('Operation ID is already used for another operation')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Cet identifiant est déjà utilisé par un autre type d'opération. La synchronisation est bloquée pour éviter un doublon."
          : 'This sync ID is already used by a different operation type. Synchronization is blocked to prevent a duplicate.',
      }
    }
    if ((error.message ?? '').includes('Operation ID payload does not match')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Cet identifiant de synchronisation est associé à des données différentes. Pour éviter un doublon clinique, l'opération est bloquée et nécessite une vérification."
          : 'This sync ID is associated with different data. To prevent a duplicate clinical record, the operation is blocked and requires review.',
      }
    }
    if (isPermanentTriageError(error.code, error.message ?? '')) {
      return {
        error: staff.preferredLanguage === 'fr'
          ? "Le triage n'a pas été synchronisé car les données ne sont plus valides ou nécessitent une vérification. Consultez les détails du triage."
          : 'Triage was not synchronized because the data is no longer valid or requires review. Review the triage details.',
        blocked: true,
      }
    }

    return { error: 'Could not save the triage record. Synchronization will retry automatically.' }
  }

  const result = data?.[0]
  if (!result?.saved) return { error: 'Invalid triage response.', blocked: true }

  return {
    saved: true,
    completed: result.completed,
    requiresReview: result.requires_review,
    flags: result.flags ?? [],
    replayed: result.idempotent_replay,
  }
}
