'use client'

import { deleteRecord, getAllRecords, getRecord, putRecord, type CachedRecord } from '@/lib/offline/db'
import { getActiveOfflineVaultIdentity } from '@/lib/offline/vault'

const CACHE_TTL_MS = 24 * 60 * 60 * 1000

function scopedKey(key: string): string {
  const identity = getActiveOfflineVaultIdentity()
  if (!identity) throw new Error('Unlock the offline vault before accessing cached clinical information.')
  return `${identity.clinicId}:${identity.staffId}:${key}`
}

function scopedKey(key: string): string {
  const identity = getActiveOfflineVaultIdentity()
  if (!identity) throw new Error('Unlock the offline vault before accessing cached clinical information.')
  return `${identity.clinicId}:${identity.staffId}:${key}`
}

export async function setOfflineCache<T>(key: string, data: T, ttlMs = CACHE_TTL_MS): Promise<void> {
  const identity = getActiveOfflineVaultIdentity()
  if (!identity) throw new Error('Unlock the offline vault before caching clinical information.')
  const now = Date.now()
  const dataClinicId = (data as { clinicId?: unknown } | null)?.clinicId
  if (typeof dataClinicId === 'string' && dataClinicId !== identity.clinicId) {
    throw new Error('Cannot cache clinical information from another clinic.')
  }
  const dataStaffId = (data as { staffId?: unknown } | null)?.staffId
  if (typeof dataStaffId === 'string' && dataStaffId !== identity.staffId) {
    throw new Error('Cannot cache clinical information owned by another staff account.')
  }
  const entry: CachedRecord<T> = {
    key: scopedKey(key),
    clinicId: identity.clinicId,
    staffId: identity.staffId,
    entity: 'clinical-context',
    data,
    updatedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  }
  await putRecord('cache', entry)
}

export async function getOfflineCache<T>(key: string): Promise<T | null> {
  const entry = await getRecord<CachedRecord<T>>('cache', scopedKey(key))
  if (!entry) return null
  if (entry.expiresAt && Date.parse(entry.expiresAt) <= Date.now()) {
    await deleteRecord('cache', entry.key)
    return null
  }
  return entry.data
}

export async function removeOfflineCache(key: string): Promise<void> {
  await deleteRecord('cache', scopedKey(key))
}

export async function clearOfflineCache(): Promise<void> {
  const entries = await getAllRecords<CachedRecord>('cache')
  await Promise.all(entries.map((entry) => deleteRecord('cache', entry.key)))
}
