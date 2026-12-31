'use client'

// components/ProductForm.tsx

import { useState, useRef } from 'react'
import { createProduct } from '@/lib/actions/pharmacy'
import { useLang } from '@/lib/i18n/LangContext'

interface DrugClass { id: string; name_fr: string }

export default function ProductForm({ drugClasses }: { drugClasses: DrugClass[] }) {
  const lang = useLang()
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  // A disabled button is useful UX, but React state alone is not a sufficient
  // submission lock: two very fast clicks can both enter the action before
  // the next render. Keep a synchronous ref lock as the first line of defence.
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

    try {
      const result = await createProduct(formData)
      if (result && 'error' in result && result.error) {
        setError(result.error)
      } else {
        setSuccess(true)
        formRef.current?.reset()
        setTimeout(() => setSuccess(false), 4000)
      }
    } catch (err) {
      console.error('Product form submission failed:', err)
      setError(lang === 'fr' ? 'Impossible d’enregistrer le produit.' : 'Unable to save the product.')
    } finally {
      setSubmitting(false)
      submitLockRef.current = false
    }
  }

  return (
    <form ref={formRef} action={handleSubmit} aria-busy={submitting} style={{
      background: 'var(--color-surface)', border: '1px solid var(--color-border)',
      borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1.5rem',
    }}>
      <p style={{ fontSize: '13px', fontWeight: 500, margin: '0 0 10px' }}>{lang==='fr'?'Nouveau produit':'New product'}</p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
        <input name="name" placeholder={lang==="fr"?"Nom du produit *":"Product name *"} required style={inputStyle} />
        <input name="name_fr" placeholder={lang==="fr"?"Nom (français, si différent)":"Name (French, if different)"} style={inputStyle} />
        {/* Generic/INN name — distinct from the (possibly brand) product
            name above, e.g. "Amoxicilline" as the generic for a branded
            "Amoxil". Optional: not every product needs one. */}
        <input name="generic_name" placeholder={lang==="fr"?"Nom générique / DCI (optionnel)":"Generic / INN name (optional)"} style={inputStyle} />
        <select name="drug_class_id" style={inputStyle} defaultValue="">
          <option value="">{lang==="fr"?"Classe thérapeutique (optionnel)":"Drug class (optional)"}</option>
          {drugClasses.map((d) => <option key={d.id} value={d.id}>{d.name_fr}</option>)}
        </select>
        <input name="barcode" placeholder={lang==="fr"?"Code-barres (optionnel)":"Barcode (optional)"} style={inputStyle} />
        <input name="form" placeholder={lang==="fr"?"Forme (comprimé, sirop…)":"Form (tablet, syrup…)"} style={inputStyle} />
        <input name="strength" placeholder="Dosage (ex. 500mg)" style={inputStyle} />
        <input name="unit" placeholder={lang==="fr"?"Unité de stock (boîte, flacon…)":"Stock unit (box, bottle…)"} style={inputStyle} />
        <input name="dispensing_content_quantity" type="number" min="0.001" step="0.001" defaultValue="1" placeholder={lang==="fr"?"Contenu par unité de stock":"Content per stock unit"} style={inputStyle} />
        <input name="dispensing_content_unit" defaultValue="unit" placeholder={lang==="fr"?"Unité du contenu (comprimé, mL…)":"Content unit (tablet, mL…)"} style={inputStyle} />
        <input name="reorder_threshold" type="number" placeholder={lang==="fr"?"Seuil de réapprovisionnement":"Reorder threshold"} style={inputStyle} />
        <input name="cost_price_xaf" type="number" step="any" placeholder={lang==="fr"?"Coût de revient (FCFA)":"Purchase cost (FCFA)"} style={inputStyle} />
        <input name="sale_price_xaf" type="number" step="any" placeholder="Prix de vente (FCFA) *" required style={inputStyle} />
      </div>

      {error && <p style={{ fontSize: '12px', color: 'var(--color-critical-text)', marginBottom: '8px' }}>{error}</p>}
      {success && (
        <p style={{
          fontSize: '13px', fontWeight: 500, color: 'var(--color-success-text)',
          background: 'var(--color-success-bg)', padding: '8px 12px', borderRadius: 'var(--radius-sm)', marginBottom: '8px',
        }}>
          ✓ {lang==='fr'?'Produit ajouté au catalogue — le formulaire a été vidé, prêt pour le suivant.':'Product added to the catalog — the form has been cleared, ready for the next one.'}
        </p>
      )}

      <button type="submit" disabled={submitting} style={{
        fontSize: '13px', padding: '8px 16px', borderRadius: 'var(--radius-sm)', border: 'none',
        background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: submitting ? 'not-allowed' : 'pointer',
        opacity: submitting ? 0.7 : 1,
      }}>
        {submitting ? (lang==='fr'?'Enregistrement…':'Saving…') : (lang==='fr'?'Ajouter le produit':'Add product')}
      </button>
      <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '8px' }}>
        {lang==='fr'
          ? 'Le contenu décrit ce que contient une unité de stock : par exemple 1 flacon = 100 mL, ou 1 boîte = 10 comprimés. Les prises MAR sont comptées dans cette unité.'
          : 'Content describes one stock unit: for example 1 bottle = 100 mL, or 1 box = 10 tablets. MAR doses are counted in that content unit.'}
      </p>
      <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '8px' }}>
        {lang==='fr'
          ? 'Le coût de revient est nécessaire pour calculer la marge bénéficiaire réelle sur le tableau de bord.'
          : 'Purchase cost is needed to calculate real profit margin on the dashboard.'}
      </p>
    </form>
  )
}