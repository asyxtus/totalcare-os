'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  hasOfflineVault,
  isOfflineVaultUnlocked,
  lockOfflineVault,
  resetOfflineVaultCredentials,
  resetOfflineVaultIdleTimer,
  setupOfflineVault,
  unlockOfflineVault,
  unlockOfflineVaultWithRecoveryCode,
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
  const [mode, setMode] = useState<'passphrase' | 'recovery'>('passphrase')
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [recoveryInput, setRecoveryInput] = useState('')
  const [recoveryReset, setRecoveryReset] = useState(false)
  const [recoveryCode, setRecoveryCode] = useState('')
  const [recoverySaved, setRecoverySaved] = useState(false)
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

  const finishUnlock = useCallback(async () => {
    await migrateDatabase()
    setUnlocked(true)
    setPassphrase('')
    setConfirmation('')
    setRecoveryInput('')
    setRecoveryReset(false)
    setMode('passphrase')
  }, [])

  const submit = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (!configured) {
        if (passphrase !== confirmation) throw new Error(fr ? 'Les deux phrases secrètes ne correspondent pas.' : 'The passphrases do not match.')
        const code = await setupOfflineVault(clinicId, staffId, passphrase)
        setConfigured(true)
        setRecoveryCode(code)
        setRecoverySaved(false)
        setPassphrase('')
        setConfirmation('')
      } else if (mode === 'recovery') {
        await unlockOfflineVaultWithRecoveryCode(clinicId, staffId, recoveryInput)
        setRecoveryReset(true)
        setPassphrase('')
        setConfirmation('')
      } else {
        await unlockOfflineVault(clinicId, staffId, passphrase)
        await finishUnlock()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (fr ? 'Impossible de déverrouiller le coffre hors ligne.' : 'Could not unlock the offline vault.'))
    } finally {
      setBusy(false)
    }
  }, [clinicId, staffId, configured, mode, passphrase, confirmation, recoveryInput, fr, finishUnlock])

  const resetCredentials = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (passphrase !== confirmation) {
      setError(fr ? 'Les deux phrases secrètes ne correspondent pas.' : 'The passphrases do not match.')
      return
    }
    setBusy(true)
    try {
      const code = await resetOfflineVaultCredentials(clinicId, staffId, passphrase)
      setRecoveryCode(code)
      setRecoverySaved(false)
      setRecoveryReset(false)
      setPassphrase('')
      setConfirmation('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (fr ? 'Impossible de réinitialiser les accès.' : 'Could not reset vault credentials.'))
    } finally {
      setBusy(false)
    }
  }, [clinicId, staffId, passphrase, confirmation, fr])

  const acknowledgeRecovery = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      await finishUnlock()
      setRecoveryCode('')
      setRecoverySaved(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (fr ? 'La migration locale a échoué.' : 'Local migration failed.'))
    } finally {
      setBusy(false)
    }
  }, [finishUnlock, fr])

  const copyRecoveryCode = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCode)
    } catch {
      setError(fr ? 'Copie impossible. Sélectionnez et copiez le code manuellement.' : 'Copy failed. Select and copy the code manually.')
    }
  }

  if (!ready) return null
  if (unlocked && isOfflineVaultUnlocked(clinicId, staffId)) return <>{children}</>

  const fieldStyle: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }
  const labelStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--color-text-primary)' }

  return (
    <div style={{ minHeight: '65vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ width: '100%', maxWidth: 460, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 14, padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden="true" style={{ fontSize: 25 }}>🔐</span>
          <div>
            <h2 style={{ margin: 0, fontSize: 19, color: 'var(--color-text-primary)' }}>{fr ? 'Coffre hors ligne sécurisé' : 'Secure offline vault'}</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--color-text-secondary)' }}>{fr ? 'Coffre personnel lié à votre compte et à cette clinique.' : 'A personal vault linked to your staff account and this clinic.'}</p>
          </div>
        </div>

        {recoveryCode ? (
          <>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-primary)' }}>
              {fr ? 'Enregistrez ce code de récupération maintenant. Il ne sera plus affiché après avoir continué.' : 'Save this recovery code now. It will not be shown again after you continue.'}
            </p>
            <div style={{ padding: 14, borderRadius: 8, background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontFamily: 'monospace', fontSize: 16, fontWeight: 700, letterSpacing: 1, textAlign: 'center', overflowWrap: 'anywhere', userSelect: 'all' }}>{recoveryCode}</div>
            <button type="button" onClick={copyRecoveryCode} style={{ ...fieldStyle, cursor: 'pointer', fontWeight: 600 }}>{fr ? 'Copier le code' : 'Copy recovery code'}</button>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 13, color: 'var(--color-text-primary)' }}>
              <input type="checkbox" checked={recoverySaved} onChange={(event) => setRecoverySaved(event.target.checked)} />
              {fr ? 'J’ai enregistré ce code dans un endroit sûr, séparé de cet ordinateur.' : 'I have saved this code somewhere safe, separate from this computer.'}
            </label>
            <button type="button" disabled={!recoverySaved || busy} onClick={acknowledgeRecovery} style={{ ...fieldStyle, border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 600, cursor: recoverySaved && !busy ? 'pointer' : 'not-allowed' }}>
              {busy ? (fr ? 'Préparation…' : 'Preparing…') : (fr ? 'Continuer vers TotalCare OS' : 'Continue to TotalCare OS')}
            </button>
          </>
        ) : recoveryReset ? (
          <form onSubmit={resetCredentials} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>{fr ? 'Accès restauré. Créez une nouvelle phrase secrète et un nouveau code de récupération.' : 'Access restored. Create a new passphrase and a new recovery code.'}</p>
            <label style={labelStyle}>{fr ? 'Nouvelle phrase secrète (14 caractères minimum)' : 'New passphrase (at least 14 characters)'}
              <input type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength={14} required style={fieldStyle} />
            </label>
            <label style={labelStyle}>{fr ? 'Confirmer la phrase secrète' : 'Confirm passphrase'}
              <input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={14} required style={fieldStyle} />
            </label>
            <button type="submit" disabled={busy} style={{ ...fieldStyle, border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 600 }}>{busy ? '…' : (fr ? 'Réinitialiser les accès' : 'Reset vault credentials')}</button>
          </form>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
              {configured
                ? (fr ? 'Saisissez votre phrase secrète hors ligne. Chaque membre du personnel doit utiliser son propre compte et sa propre phrase secrète.' : 'Enter your offline passphrase. Every staff member must use their own account and their own passphrase.')
                : (fr ? 'Créez une phrase secrète distincte de votre mot de passe de connexion. Elle protège les dossiers et les opérations en attente sur cet appareil.' : 'Create a passphrase different from your sign-in password. It protects records and pending operations on this device.')}
            </p>
            <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {configured && mode === 'recovery' ? (
                <label style={labelStyle}>{fr ? 'Code de récupération' : 'Recovery code'}
                  <input type="text" autoComplete="off" value={recoveryInput} onChange={(event) => setRecoveryInput(event.target.value)} required style={fieldStyle} />
                </label>
              ) : (
                <>
                  <label style={labelStyle}>{fr ? 'Phrase secrète hors ligne' : 'Offline passphrase'}
                    <input type="password" autoComplete="off" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength={14} required style={fieldStyle} />
                  </label>
                  {!configured && <label style={labelStyle}>{fr ? 'Confirmer la phrase secrète' : 'Confirm passphrase'}
                    <input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={14} required style={fieldStyle} />
                  </label>}
                </>
              )}
              {!configured && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-critical-text)', lineHeight: 1.5 }}>
                {fr ? 'Le code de récupération sera affiché une seule fois. Conservez-le hors de cet ordinateur.' : 'Your recovery code will be shown once. Keep it somewhere separate from this computer.'}
              </p>}
              {error && <p role="alert" style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontSize: 13 }}>{error}</p>}
              <button type="submit" disabled={busy} style={{ ...fieldStyle, border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', fontWeight: 600, cursor: busy ? 'wait' : 'pointer' }}>
                {busy ? (fr ? 'Protection en cours…' : 'Securing records…') : mode === 'recovery' ? (fr ? 'Récupérer le coffre' : 'Recover offline vault') : configured ? (fr ? 'Déverrouiller' : 'Unlock offline records') : (fr ? 'Créer le coffre sécurisé' : 'Create secure vault')}
              </button>
            </form>
            {configured && <button type="button" onClick={() => { setMode(mode === 'passphrase' ? 'recovery' : 'passphrase'); setError(''); setRecoveryInput('') }} style={{ border: 0, background: 'transparent', color: 'var(--color-accent)', textDecoration: 'underline', cursor: 'pointer', padding: 4, alignSelf: 'flex-start', fontSize: 12 }}>
              {mode === 'passphrase' ? (fr ? 'Utiliser un code de récupération' : 'Use a recovery code') : (fr ? 'Retour à la phrase secrète' : 'Back to passphrase')}
            </button>}
          </>
        )}
        {error && !recoveryCode && <p role="alert" style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontSize: 13 }}>{error}</p>}
        <p style={{ margin: 0, fontSize: 11, color: 'var(--color-text-secondary)' }}>
          {fr ? 'AES-256-GCM. Verrouillage automatique après 5 minutes d’inactivité. Ne partagez jamais votre phrase secrète ni votre code de récupération.' : 'AES-256-GCM. Automatically locks after 5 minutes of inactivity. Never share your passphrase or recovery code.'}
        </p>
      </div>
    </div>
  )
}
