'use client'

// components/SupplierInvoiceForm.tsx

import { useRef, useState } from 'react'
import { recordSupplierInvoice } from '@/lib/actions/procurement'
import { useLang } from '@/lib/i18n/LangContext'

interface Supplier { id: string; name: string }
interface PostingAccount { id: string; account_code: string; account_name: string; account_type: 'asset' | 'expense'; system_key: string | null }

export default function SupplierInvoiceForm({ suppliers, accounts }: { suppliers: Supplier[]; accounts: PostingAccount[] }) {
  const lang = useLang()
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submitLockRef = useRef(false)

  const inputStyle: React.CSSProperties = {
    padding: '8px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    fontSize: '13px', background: 'var(--color-bg)', color: 'var(--color-text-primary)', width: '100%',
  }

  async function handleSubmit(formData: FormData) {
    if (submitLockRef.current) return
    submitLockRef.current = true
    setError(null)
    setSubmitting(true)
    setSuccess(false)
    try {
      const result = await recordSupplierInvoice(formData)
      if (result && 'error' in result && result.error) setError(result.error)
      else {
        setSuccess(true)
        setTimeout(() => setSuccess(false), 2500)
      }
    } finally {
      setSubmitting(false)
      submitLockRef.current = false
    }
  }

  const inventoryAccounts = accounts.filter((a) => a.account_type === 'asset' && a.system_key === 'medical_inventory')
  const expenseAccounts = accounts.filter((a) => a.account_type === 'expense')

  return (
    <form action={handleSubmit} aria-busy={submitting} style={{
      background: 'var(--color-surface)', border: '1px solid var(--color-border)',
      borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1.5rem',
    }}>
      <p style={{ fontSize: '13px', fontWeight: 500, margin: '0 0 10px' }}>{lang==='fr'?'Nouvelle facture fournisseur':'New supplier invoice'}</p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
        <select name="supplier_id" required style={inputStyle} defaultValue="">
          <option value="" disabled>{lang==="fr"?"Fournisseur *":"Supplier *"}</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <input name="invoice_number" placeholder={lang==="fr"?"N° de facture fournisseur":"Supplier invoice no."} style={inputStyle} />
        <input name="invoice_date" type="date" style={inputStyle} />
        <input name="total_amount_xaf" type="number" min="1" step="1" placeholder={lang==="fr"?"Montant total (FCFA) *":"Total amount (FCFA) *"} required style={inputStyle} />
        <select name="debit_account_id" required defaultValue="" style={{ ...inputStyle, gridColumn: '1 / -1' }}>
          <option value="" disabled>{lang === 'fr' ? 'Compte à débiter * — choisissez le classement comptable' : 'Debit account * — choose the accounting classification'}</option>
          {inventoryAccounts.length > 0 && (
            <optgroup label={lang === 'fr' ? 'Actif — stock / inventaire' : 'Asset — inventory / stock'}>
              {inventoryAccounts.map((a) => <option key={a.id} value={a.id}>{a.account_code} · {a.account_name}</option>)}
            </optgroup>
          )}
          {expenseAccounts.length > 0 && (
            <optgroup label={lang === 'fr' ? 'Charges — dépenses' : 'Expenses'}>
              {expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.account_code} · {a.account_name}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>
        {lang === 'fr'
          ? 'Stock ou médicaments destinés à la revente : choisissez Stock médical. Loyer, électricité, transport, fournitures consommées et autres achats : choisissez la charge correspondante.'
          : 'Stock or medicines held for resale: choose Medical inventory. Rent, utilities, transport, consumed supplies and other purchases: choose the matching expense account.'}
      </p>
      {error && <p role="alert" style={{ fontSize: '12px', color: 'var(--color-critical-text)', marginBottom: '8px' }}>{error}</p>}
      {success && <p role="status" style={{ fontSize: '12px', color: 'var(--color-success-text)', marginBottom: '8px' }}>✓ {lang==='fr'?'Facture enregistrée':'Invoice recorded'}</p>}
      <button type="submit" disabled={submitting || accounts.length === 0} style={{
        fontSize: '13px', padding: '8px 16px', borderRadius: 'var(--radius-sm)', border: 'none',
        background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: submitting ? 'not-allowed' : 'pointer',
      }}>
        {submitting ? '…' : (lang==='fr'?'Enregistrer la facture':'Save invoice')}
      </button>
      {accounts.length === 0 && <p style={{ fontSize: '12px', color: 'var(--color-critical-text)' }}>{lang === 'fr' ? 'Aucun compte de stock ou de charge disponible. Contactez l’administrateur.' : 'No inventory or expense accounts are available. Contact the administrator.'}</p>}
    </form>
  )
}
