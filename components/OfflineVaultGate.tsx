'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  hasOfflineVault,
  isOfflineVaultUnlocked,
  lockOfflineVault,
  resetOfflineVaultIdleTimer,
  setupOfflineVault,
  unlockOfflineVault,
} from '@/lib/offline/vault'
import { migrateLegacyOfflineRecords as migrateDatabase } from '@/lib/offline/db'

export default function OfflineVaultGate({
  clinicId,
  staffId,
  lang,
  children,
}: {
  clinicId: string
  staffId: string
  lang: 'fr' | 'en'
  children: React.ReactNode
}) {
  const [ready, setReady] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const fr = lang === 'fr'

  useEffect(() => {
    if (!isOfflineVaultUnlocked(clinicId, staffId)) lockOfflineVault()
    setConfigured(hasOfflineVault(clinicId, staffId))
    setUnlocked(isOfflineVaultUnlocked(clinicId, staffId))
    setReady(true)
  }, [clinicId, staffId])

  useEffect(() => {
    const handleLocked = () => setUnlocked(false)
    const activity = () => {
      if (isOfflineVaultUnlocked(clinicId, staffId)) resetOfflineVaultIdleTimer()
    }
    window.addEventListener('totalcare:offline-vault-locked', handleLocked)
    window.addEventListener('pointerdown', activity, { passive: true })
    window.addEventListener('keydown', activity)
    window.addEventListener('touchstart', activity, { passive: true })
    return () => {
      window.removeEventListener('totalcare:offline-vault-locked', handleLocked)
      window.removeEventListener('pointerdown', activity)
      window.removeEventListener('keydown', activity)
      window.removeEventListener('touchstart', activity)
    }
  }, [clinicId, staffId])

  const submit = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (configured) {
        await unlockOfflineVault(clinicId, staffId, passphrase)
      } else {
        if (passphrase !== confirmation) throw new Error(fr ? 'Les deux phrases secrètes ne correspondent pas.' : 'The passphrases do not match.')
        await setupOfflineVault(clinicId, staffId, passphrase)
        setConfigured(true)
      }
      await migrateDatabase()
      setUnlocked(true)
      setPassphrase('')
      setConfirmation('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (fr ? 'Impossible de déverrouiller le coffre hors ligne.' : 'Could not unlock the offline vault.'))
    } finally {
      setBusy(false)
    }
  }, [clinicId, staffId, configured, passphrase, confirmation, fr])

  if (!ready) return null

  if (unlocked && isOfflineVaultUnlocked(clinicId, staffId)) return <>{children}</>

  return (
    <div style={{ minHeight: '65vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: 440, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 14, padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden="true" style={{ fontSize: 25 }}>🔐</span>
          <div>
            <h2 style={{ margin: 0, fontSize: 19, color: 'var(--color-text-primary)' }}>{fr ? 'Coffre hors ligne sécurisé' : 'Secure offline vault'}</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--color-text-secondary)' }}>{fr ? 'Protection des données locales de ce compte et de cette clinique.' : 'Protecting local records for this staff account and clinic.'}</p>
          </div>
        </div>
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
          {configured
            ? (fr ? 'Saisissez votre phrase secrète hors ligne pour accéder aux dossiers locaux et reprendre la synchronisation.' : 'Enter your offline passphrase to access local records and resume synchronization.')
            : (fr ? 'Créez une phrase secrète distincte de votre mot de passe de connexion. Elle protège les dossiers et les opérations en attente sur cet appareil.' : 'Create a passphrase different from your sign-in password. It protects clinical records and queued operations on this device.')}
        </p>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--color-text-primary)' }}>
          {fr ? 'Phrase secrète hors ligne' : 'Offline passphrase'}
          <input type="password" autoComplete="off" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength={14} required style={{ width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
        </label>
        {!configured && <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--color-text-primary)' }}>
          {fr ? 'Confirmer la phrase secrète' : 'Confirm passphrase'}
          <input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={14} required style={{ width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }} />
        </label>}
        {!configured && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-critical-text)', lineHeight: 1.5 }}>
          {fr ? 'Important : si cette phrase secrète est perdue, les données locales non synchronisées ne pourront pas être récupérées. Ne l’enregistrez pas sur un ordinateur partagé.' : 'Important: if this passphrase is lost, unsynchronized local records cannot be recovered. Do not save it on a shared computer.'}
        </p>}
        {error && <p role="alert" style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontSize: 13 }}>{error}</p>}
        <button type="submit" disabled={busy} style={{ border: 0, borderRadius: 8, padding: 12, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 600, cursor: busy ? 'wait' : 'pointer', opacity: busy ? .7 : 1 }}>
          {busy ? (fr ? 'Protection en cours…' : 'Securing records…') : configured ? (fr ? 'Déverrouiller' : 'Unlock offline records') : (fr ? 'Créer le coffre sécurisé' : 'Create secure vault')}
        </button>
        <p style={{ margin: 0, fontSize: 11, color: 'var(--color-text-secondary)' }}>
          {fr ? 'Chiffrement AES-256-GCM dans le navigateur. Verrouillage automatique après 5 minutes d’inactivité.' : 'Browser-based AES-256-GCM encryption. Automatically locks after 5 minutes of inactivity.'}
        </p>
      </form>
    </div>
  )
}
