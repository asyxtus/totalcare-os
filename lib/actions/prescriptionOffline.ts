'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export interface OfflinePrescriptionItem {
  productId: string | null
  freetextName: string | null
  dose: string
  frequency: string
  durationDays: string
  quantity: string
}

export interface OfflinePrescriptionPayload {
  clinicId: string
  staffId: string
  visitId: string
  consultationId: string
  items: OfflinePrescriptionItem[]
}

export interface OfflinePrescriptionResult {
  saved?: boolean
  prescriptionId?: string
  idempotentReplay?: boolean
  blocked?: boolean
  error?: string
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isMissingRpcError(code: string | undefined, message: string): boolean {
  return code === 'PGRST202' || code === '42883' ||
    (/schema cache/i.test(message) && /function/i.test(message))
}

function isPermanentPrescriptionError(code: string | undefined, message: string): boolean {
  if (code && /^(22|23|42501)/.test(code)) return true
  const text = message.toLowerCase()
  return [
    'operation id is required', 'operation id is already used for another operation',
    'staff authorization failed', 'action restricted:', 'operation id belongs to another staff member',
    'operation id payload does not match', 'visit is invalid or belongs to another clinic',
    'consultation is invalid or belongs to another clinic', 'consultation is assigned to another doctor',
    'invalid prescription items data', 'at least one medication is required',
    'each medication must be either a catalog product or free-text medication',
    'medication quantity must be a positive integer', 'medication duration must be a positive integer',
    'medication product is invalid or inactive', 'insufficient current stock for prescribed medication',
  ].some((fragment) => text.includes(fragment))
}

export async function createPrescriptionIdempotent(
  operationId: string,
  payload: OfflinePrescriptionPayload,
): Promise<OfflinePrescriptionResult> {
  if (!isUuid(operationId) || !isUuid(payload.clinicId) || !isUuid(payload.staffId) || !isUuid(payload.visitId) || !isUuid(payload.consultationId)) {
    return { blocked: true, error: 'Prescription identifiers are invalid and require review before synchronization.' }
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { blocked: true, error: 'At least one medication is required.' }
  }

  for (const item of payload.items) {
    if (!item || (Boolean(item.productId) === Boolean(item.freetextName?.trim()))) {
      return { blocked: true, error: 'Each medication must be either a catalog product or free-text medication.' }
    }
    if (item.productId && !isUuid(item.productId)) {
      return { blocked: true, error: 'Medication product identifier is invalid and requires review.' }
    }
    if (!/^\d+$/.test(String(item.quantity ?? '').trim()) || Number(item.quantity) <= 0) {
      return { blocked: true, error: 'Medication quantity must be a positive integer.' }
    }
    if (String(item.durationDays ?? '').trim() && (!/^\d+$/.test(String(item.durationDays).trim()) || Number(item.durationDays) <= 0)) {
      return { blocked: true, error: 'Medication duration must be a positive integer.' }
    }
  }

  const staff = await getCurrentStaff()
  if (!['doctor', 'admin'].includes(staff.role)) {
    return {
      blocked: true,
      error: staff.preferredLanguage === 'fr'
        ? "Action réservée aux médecins ou à un administrateur. Votre rôle actif actuel ne permet pas de créer une ordonnance. Changez de rôle si vous y êtes autorisé, ou contactez l'administrateur de la clinique."
        : 'Restricted action: only a Doctor or Administrator can create a prescription. Your current active role does not have this permission. Switch roles if authorized, or contact your clinic administrator.',
    }
  }
  if (staff.clinicId !== payload.clinicId || staff.staffId !== payload.staffId) {
    return { blocked: true, error: 'This offline prescription belongs to a different clinical session. Review it from the Sync Center.' }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_prescription_idempotent', {
    p_operation_id: operationId,
    p_clinic_id: payload.clinicId,
    p_staff_id: payload.staffId,
    p_visit_id: payload.visitId,
    p_consultation_id: payload.consultationId,
    p_items: payload.items,
  })

  if (error) {
    if (isMissingRpcError(error.code, error.message ?? '')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Synchronisation de l'ordonnance bloquée : la fonction requise est indisponible sur le serveur. L'ordonnance reste chiffrée sur cet appareil et n'a pas été synchronisée. Contactez l'administrateur de la clinique ; réessayez après correction du serveur."
          : 'Prescription sync is blocked: the required database function is unavailable on the server. The prescription remains encrypted on this device and has not synchronized. Contact your clinic administrator; retry only after the server is fixed.',
      }
    }

    if ((error.message ?? '').includes('active role must be Doctor')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Action réservée aux médecins ou à un administrateur. Votre rôle actif ne permet pas de créer cette ordonnance."
          : 'Restricted action: only a Doctor or Administrator can create a prescription. Your active role does not permit this action.',
      }
    }
    if ((error.message ?? '').includes('assigned doctor')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Ordonnance bloquée : seul le médecin responsable de cette consultation ou un administrateur peut prescrire."
          : 'Prescription blocked: only the doctor assigned to this consultation or an Administrator may prescribe.',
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
          ? "Cette opération de synchronisation appartient à un autre membre du personnel. Elle est bloquée pour protéger l'identité du prescripteur."
          : 'This sync operation belongs to another staff member. It is blocked to protect prescriber identity and prescription integrity.',
      }
    }
    if ((error.message ?? '').includes('Operation ID is already used for another operation')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Cet identifiant est déjà utilisé par un autre type d'opération. La synchronisation est bloquée pour éviter une ordonnance en double."
          : 'This sync ID is already used by a different operation type. Synchronization is blocked to prevent a duplicate prescription.',
      }
    }
    if ((error.message ?? '').includes('Operation ID payload does not match')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "Cet identifiant de synchronisation est associé à une ordonnance différente. Pour éviter un doublon ou une modification silencieuse, l'opération est bloquée et nécessite une vérification."
          : 'This sync ID is associated with a different prescription payload. To prevent a duplicate or silent change, the operation is blocked and requires review.',
      }
    }
    if (isPermanentPrescriptionError(error.code, error.message ?? '')) {
      return {
        blocked: true,
        error: staff.preferredLanguage === 'fr'
          ? "L'ordonnance n'a pas été synchronisée : les données du médicament, les autorisations ou le stock actuel ne sont plus valides. Vérifiez-la avant de réessayer."
          : 'The prescription was not synchronized because medication data, authorization, or current stock is no longer valid. Review it before retrying.',
      }
    }
    return { error: 'Could not save the prescription. Synchronization will retry automatically.' }
  }

  const result = data?.[0]
  if (!result?.saved || !result?.prescription_id) {
    return { blocked: true, error: 'The prescription was not saved successfully and requires review.' }
  }

  return { saved: true, prescriptionId: result.prescription_id, idempotentReplay: Boolean(result.idempotent_replay) }
}
