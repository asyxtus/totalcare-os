// lib/offline/db.ts
// IndexedDB persistence. All values are AES-256-GCM encrypted before they
// reach disk. Only the object-store primary key remains visible for lookup.
import {
  decryptOfflineRecord,
  encryptOfflineRecord,
} from '@/lib/offline/vault'

export const OFFLINE_DB_NAME = 'totalcare-offline'
export const OFFLINE_DB_VERSION = 2

export type OutboxStatus = 'pending' | 'processing' | 'failed' | 'blocked'

export interface OutboxEntry<T = unknown> {
  id: string
  operation: string
  clinicId: string
  staffId: string
  payload: T
  createdAt: string
  updatedAt: string
  attempts: number
  status: OutboxStatus
  lastError?: string
  nextAttemptAt?: string
}

export interface CachedRecord<T = unknown> {
  key: string
  clinicId: string
  staffId?: string
  entity: string
  data: T
  updatedAt: string
  expiresAt?: string
}

type StoreName = 'outbox' | 'cache'

function primaryKey(storeName: StoreName, value: unknown): string {
  const record = value as Record<string, unknown>
  const key = record?.[storeName === 'outbox' ? 'id' : 'key']
  if (typeof key !== 'string' || !key) throw new Error('Offline record is missing its primary key.')
  return key
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(new Error('IndexedDB is not available in this browser'))
  }

  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION)
    request.onerror = () => reject(request.error ?? new Error('Unable to open offline database'))
    request.onupgradeneeded = () => {
      const db = request.result
      const transaction = request.transaction
      if (!db.objectStoreNames.contains('outbox')) {
        const outbox = db.createObjectStore('outbox', { keyPath: 'id' })
        outbox.createIndex('status', 'status', { unique: false })
        outbox.createIndex('clinicId', 'clinicId', { unique: false })
        outbox.createIndex('createdAt', 'createdAt', { unique: false })
        outbox.createIndex('nextAttemptAt', 'nextAttemptAt', { unique: false })
      } else if (transaction) {
        const outbox = transaction.objectStore('outbox')
        if (!outbox.indexNames.contains('nextAttemptAt')) outbox.createIndex('nextAttemptAt', 'nextAttemptAt', { unique: false })
      }
      if (!db.objectStoreNames.contains('cache')) {
        const cache = db.createObjectStore('cache', { keyPath: 'key' })
        cache.createIndex('clinicId', 'clinicId', { unique: false })
        cache.createIndex('entity', 'entity', { unique: false })
        cache.createIndex('updatedAt', 'updatedAt', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
  })
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'))
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
  })
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

export async function putRecord<T>(storeName: StoreName, value: T): Promise<void> {
  const key = primaryKey(storeName, value)
  const encrypted = await encryptOfflineRecord(storeName, key, value)
  const db = await openDatabase()
  try {
    const transaction = db.transaction(storeName, 'readwrite')
    transaction.objectStore(storeName).put(encrypted)
    await waitForTransaction(transaction)
  } finally {
    db.close()
  }
}

export async function getRecord<T>(storeName: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDatabase()
  try {
    const raw = await requestToPromise(db.transaction(storeName, 'readonly').objectStore(storeName).get(key))
    if (raw === undefined) return undefined
    const decoded = await decryptOfflineRecord<T>(storeName, String(key), raw)
    if (decoded.foreign) return undefined
    if (decoded.legacy) await putRecord(storeName, decoded.data)
    return decoded.data
  } finally {
    db.close()
  }
}

export async function deleteRecord(storeName: StoreName, key: IDBValidKey): Promise<void> {
  const db = await openDatabase()
  try {
    const transaction = db.transaction(storeName, 'readwrite')
    transaction.objectStore(storeName).delete(key)
    await waitForTransaction(transaction)
  } finally {
    db.close()
  }
}

export async function getAllRecords<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDatabase()
  let raw: unknown[]
  try {
    raw = await requestToPromise(db.transaction(storeName, 'readonly').objectStore(storeName).getAll())
  } finally {
    db.close()
  }

  const decoded: T[] = []
  const legacy: T[] = []
  for (const item of raw) {
    const key = primaryKey(storeName, item)
    const result = await decryptOfflineRecord<T>(storeName, key, item)
    if (result.foreign) continue
    decoded.push(result.data)
    if (result.legacy) legacy.push(result.data)
  }

  // Upgrade old plaintext entries only after successful vault unlock/decryption.
  for (const item of legacy) await putRecord(storeName, item)
  return decoded
}

export async function countByIndex(storeName: StoreName, indexName: string, value: IDBValidKey): Promise<number> {
  // Encrypted records intentionally expose no clinical or workflow metadata
  // through IndexedDB indexes. Count after decryption instead.
  const records = await getAllRecords<Record<string, unknown>>(storeName)
  return records.filter((record) => record[indexName] === value).length
}

export function isOfflineStorageAvailable(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window
}

/**
 * Run after each staff member unlocks their vault. This upgrades any records
 * created by older application versions from plaintext to authenticated
 * ciphertext. Never delete legacy data if migration fails.
 */
export async function migrateLegacyOfflineRecords(): Promise<{ migrated: number }> {
  const before = await Promise.all([
    readLegacyCount('outbox'),
    readLegacyCount('cache'),
  ])
  await getAllRecords('outbox')
  await getAllRecords('cache')
  return { migrated: before[0] + before[1] }
}

async function readLegacyCount(storeName: StoreName): Promise<number> {
  const db = await openDatabase()
  try {
    const records = await requestToPromise<unknown[]>(db.transaction(storeName, 'readonly').objectStore(storeName).getAll())
    return records.filter((record) => (record as Record<string, unknown>)?.__tcEncrypted !== 1).length
  } finally {
    db.close()
  }
}
