'use client'

// Offline vault key derivation policy. Keep this aligned with the security review.
const PBKDF2_ITERATIONS = 600_000
const META_PREFIX = 'tc-offline-vault:v1:'
const VERIFIER = 'TotalCare OS offline vault verification v1'
let activeKey: CryptoKey | null = null
let activeScope: string | null = null
let idleTimer: number | null = null
const vaultChannel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('totalcare-offline-vault')
  : null

vaultChannel?.addEventListener('message', (event) => {
  if (event.data?.type !== 'lock') return
  activeKey = null
  activeScope = null
  if (idleTimer !== null && typeof window !== 'undefined') window.clearTimeout(idleTimer)
  idleTimer = null
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('totalcare:offline-vault-locked'))
})

export class OfflineVaultLockedError extends Error {
  constructor() {
    super('Offline vault is locked. Unlock it to access locally stored clinical information.')
    this.name = 'OfflineVaultLockedError'
  }
}

function scopeKey(clinicId: string, staffId: string) {
  return META_PREFIX + clinicId + ':' + staffId
}

function toBase64(bytes: Uint8Array) {
  let binary = ''
  bytes.forEach((byte) => { binary += String.fromCharCode(byte) })
  return btoa(binary)
}

function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

function requireCrypto() {
  if (!globalThis.crypto?.subtle || !globalThis.isSecureContext) {
    throw new Error('Secure offline storage requires HTTPS and browser Web Crypto support.')
  }
}

async function deriveKey(passphrase: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt.slice().buffer as ArrayBuffer, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

type VaultMetadata = Record<string, unknown> & { version: number }

function readMetadata(scope: string): VaultMetadata | null {
  const raw = localStorage.getItem(scope)
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    if (value.version === 1 && value.salt && value.verifierIv && value.verifier) return value as VaultMetadata
    if (value.version === 2 && value.passphraseSalt && value.passphraseIv && value.passphraseWrappedKey && value.recoverySalt && value.recoveryIv && value.recoveryWrappedKey) return value as VaultMetadata
    return null
  } catch {
    return null
  }
}

export function hasOfflineVault(clinicId: string, staffId: string): boolean {
  return Boolean(readMetadata(scopeKey(clinicId, staffId)))
}

export function getActiveOfflineVaultIdentity(): { clinicId: string; staffId: string } | null {
  if (!activeKey || !activeScope) return null
  const [clinicId, staffId] = activeScope.slice(META_PREFIX.length).split(':')
  return clinicId && staffId ? { clinicId, staffId } : null
}

export function isOfflineVaultUnlocked(clinicId?: string, staffId?: string): boolean {
  if (!activeKey || !activeScope) return false
  return !clinicId || !staffId || activeScope === scopeKey(clinicId, staffId)
}

function recoveryCodeFromBytes(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
  return hex.match(/.{1,8}/g)?.join('-') ?? hex
}

function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-f0-9]/gi, '').toUpperCase()
}

async function wrapDataKey(rawKey: Uint8Array, wrappingKey: CryptoKey, scope: string, purpose: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(scope + ':key-wrap:' + purpose) },
    wrappingKey,
    rawKey.slice().buffer as ArrayBuffer,
  )
  return { iv: toBase64(iv), wrapped: toBase64(new Uint8Array(wrapped)) }
}

async function unwrapDataKey(wrapped: string, iv: string, wrappingKey: CryptoKey, scope: string, purpose: string) {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv), additionalData: new TextEncoder().encode(scope + ':key-wrap:' + purpose) },
    wrappingKey,
    fromBase64(wrapped),
  )
}

async function activateDataKey(rawKey: ArrayBuffer, scope: string): Promise<void> {
  activeKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt'])
  activeScope = scope
  resetOfflineVaultIdleTimer()
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('totalcare:offline-vault-unlocked'))
}

export async function setupOfflineVault(clinicId: string, staffId: string, passphrase: string): Promise<string> {
  requireCrypto()
  if (passphrase.length < 14 || !/[A-Za-z]/.test(passphrase) || !/[0-9]/.test(passphrase)) {
    throw new Error('Use at least 14 characters, including letters and numbers.')
  }
  const scope = scopeKey(clinicId, staffId)
  if (localStorage.getItem(scope)) {
    throw new Error('Offline vault metadata already exists or is damaged. Do not reset it: existing encrypted records may depend on it. Contact your administrator for recovery.')
  }

  // A random data-encryption key is wrapped independently by the staff passphrase
  // and a high-entropy recovery code. Neither secret is stored in browser storage.
  const rawDataKey = crypto.getRandomValues(new Uint8Array(32))
  const passphraseSalt = crypto.getRandomValues(new Uint8Array(16))
  const passphraseKey = await deriveKey(passphrase, passphraseSalt)
  const passphraseWrap = await wrapDataKey(rawDataKey, passphraseKey, scope, 'passphrase')

  const recoveryCode = recoveryCodeFromBytes(crypto.getRandomValues(new Uint8Array(24)))
  const recoverySalt = crypto.getRandomValues(new Uint8Array(16))
  const recoveryKey = await deriveKey(recoveryCode, recoverySalt)
  const recoveryWrap = await wrapDataKey(rawDataKey, recoveryKey, scope, 'recovery')

  localStorage.setItem(scope, JSON.stringify({
    version: 2,
    iterations: PBKDF2_ITERATIONS,
    passphraseSalt: toBase64(passphraseSalt),
    passphraseIv: passphraseWrap.iv,
    passphraseWrappedKey: passphraseWrap.wrapped,
    recoverySalt: toBase64(recoverySalt),
    recoveryIv: recoveryWrap.iv,
    recoveryWrappedKey: recoveryWrap.wrapped,
  }))
  await activateDataKey(rawDataKey.slice().buffer as ArrayBuffer, scope)
  return recoveryCode
}

export async function unlockOfflineVault(clinicId: string, staffId: string, passphrase: string): Promise<void> {
  requireCrypto()
  const scope = scopeKey(clinicId, staffId)
  const metadata = readMetadata(scope)
  if (!metadata) throw new Error('No offline vault is configured for this staff account.')

  // Backward compatibility for v1 vaults created by earlier preview builds.
  if (metadata.version === 1) {
    const key = await deriveKey(passphrase, fromBase64(String(metadata.salt)))
    try {
      const plaintext = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(String(metadata.verifierIv)) },
        key,
        fromBase64(String(metadata.verifier)),
      )
      if (new TextDecoder().decode(plaintext) !== VERIFIER) throw new Error('Invalid passphrase.')
      activeKey = key
      activeScope = scope
      resetOfflineVaultIdleTimer()
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('totalcare:offline-vault-unlocked'))
      return
    } catch {
      throw new Error('Incorrect offline passphrase.')
    }
  }

  try {
    const key = await deriveKey(passphrase, fromBase64(String(metadata.passphraseSalt)))
    const rawDataKey = await unwrapDataKey(String(metadata.passphraseWrappedKey), String(metadata.passphraseIv), key, scope, 'passphrase')
    await activateDataKey(rawDataKey, scope)
  } catch {
    throw new Error('Incorrect offline passphrase.')
  }
}

export async function unlockOfflineVaultWithRecoveryCode(clinicId: string, staffId: string, recoveryCode: string): Promise<void> {
  requireCrypto()
  const scope = scopeKey(clinicId, staffId)
  const metadata = readMetadata(scope)
  if (!metadata || metadata.version !== 2) throw new Error('Recovery codes are available only for vaults created with recovery support. Contact your administrator.')
  const normalized = normalizeRecoveryCode(recoveryCode)
  if (!/^[A-F0-9]{48}$/.test(normalized)) throw new Error('Recovery code format is invalid.')
  try {
    const key = await deriveKey(normalized, fromBase64(String(metadata.recoverySalt)))
    const rawDataKey = await unwrapDataKey(String(metadata.recoveryWrappedKey), String(metadata.recoveryIv), key, scope, 'recovery')
    await activateDataKey(rawDataKey, scope)
  } catch {
    throw new Error('Incorrect recovery code.')
  }
}

export async function resetOfflineVaultCredentials(clinicId: string, staffId: string, newPassphrase: string): Promise<string> {
  requireCrypto()
  if (newPassphrase.length < 14 || !/[A-Za-z]/.test(newPassphrase) || !/[0-9]/.test(newPassphrase)) {
    throw new Error('Use at least 14 characters, including letters and numbers.')
  }
  if (!isOfflineVaultUnlocked(clinicId, staffId) || !activeKey) throw new OfflineVaultLockedError()
  const scope = scopeKey(clinicId, staffId)
  const metadata = readMetadata(scope)
  if (!metadata || metadata.version !== 2) throw new Error('This vault does not support credential recovery.')

  const rawDataKey = await crypto.subtle.exportKey('raw', activeKey)
  const passphraseSalt = crypto.getRandomValues(new Uint8Array(16))
  const passphraseKey = await deriveKey(newPassphrase, passphraseSalt)
  const passphraseWrap = await wrapDataKey(new Uint8Array(rawDataKey), passphraseKey, scope, 'passphrase')
  const recoveryCode = recoveryCodeFromBytes(crypto.getRandomValues(new Uint8Array(24)))
  const recoverySalt = crypto.getRandomValues(new Uint8Array(16))
  const recoveryKey = await deriveKey(recoveryCode, recoverySalt)
  const recoveryWrap = await wrapDataKey(new Uint8Array(rawDataKey), recoveryKey, scope, 'recovery')

  localStorage.setItem(scope, JSON.stringify({
    version: 2,
    iterations: PBKDF2_ITERATIONS,
    passphraseSalt: toBase64(passphraseSalt),
    passphraseIv: passphraseWrap.iv,
    passphraseWrappedKey: passphraseWrap.wrapped,
    recoverySalt: toBase64(recoverySalt),
    recoveryIv: recoveryWrap.iv,
    recoveryWrappedKey: recoveryWrap.wrapped,
  }))
  return recoveryCode
}

export function lockOfflineVault(): void {
  const wasUnlocked = Boolean(activeKey)
  activeKey = null
  activeScope = null
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('totalcare:offline-vault-locked'))
  if (wasUnlocked) vaultChannel?.postMessage({ type: 'lock' })
  if (idleTimer !== null && typeof window !== 'undefined') window.clearTimeout(idleTimer)
  idleTimer = null
}

export function resetOfflineVaultIdleTimer(timeoutMs = 5 * 60 * 1000): void {
  if (typeof window === 'undefined' || !activeKey) return
  if (idleTimer !== null) window.clearTimeout(idleTimer)
  idleTimer = window.setTimeout(() => lockOfflineVault(), timeoutMs)
}

export async function encryptOfflineRecord(store: string, primaryKey: string, value: unknown): Promise<Record<string, unknown>> {
  if (!activeKey) throw new OfflineVaultLockedError()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = new TextEncoder().encode(store + ':' + primaryKey)
  const plaintext = new TextEncoder().encode(JSON.stringify(value))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, activeKey, plaintext)
  return {
    [store === 'outbox' ? 'id' : 'key']: primaryKey,
    ownerScope: activeScope,
    __tcEncrypted: 1,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  }
}

export async function decryptOfflineRecord<T>(store: string, primaryKey: string, value: unknown): Promise<{ data: T; legacy: boolean; foreign?: boolean }> {
  if (!activeKey) throw new OfflineVaultLockedError()
  const record = value as Record<string, unknown>
  if (!record || record.__tcEncrypted !== 1) {
    const legacy = value as Record<string, unknown>
    const nested = legacy?.data && typeof legacy.data === 'object' ? legacy.data as Record<string, unknown> : null
    const ownerStaffId = typeof legacy?.staffId === 'string' ? legacy.staffId : nested?.staffId
    const ownerClinicId = typeof legacy?.clinicId === 'string' && legacy.clinicId !== 'global' ? legacy.clinicId : nested?.clinicId
    const expected = activeScope!.slice(META_PREFIX.length)
    // Never adopt ambiguous legacy data on a shared Windows/browser profile.
    // Each legacy record must explicitly identify the same clinic AND staff member.
    if (typeof ownerStaffId !== 'string' || typeof ownerClinicId !== 'string' || `${ownerClinicId}:${ownerStaffId}` !== expected) {
      return { data: undefined as T, legacy: false, foreign: true }
    }
    return { data: value as T, legacy: true }
  }
  if (record.ownerScope !== activeScope) return { data: undefined as T, legacy: false, foreign: true }
  try {
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64(String(record.iv)),
        additionalData: new TextEncoder().encode(store + ':' + primaryKey),
      },
      activeKey,
      fromBase64(String(record.ciphertext)),
    )
    return { data: JSON.parse(new TextDecoder().decode(plaintext)) as T, legacy: false }
  } catch {
    throw new Error('Offline record could not be decrypted. It may be damaged or belong to another vault.')
  }
}
