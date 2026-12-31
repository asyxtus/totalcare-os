'use client'

// components/inpatient/CareTab.tsx

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createInpatientPrescriptionAction, recordCareTaskAction } from '@/lib/actions/inpatientCare'
import { useLang } from '@/lib/i18n/LangContext'

const STR = {
  fr: {
    rxTitle: '💊 Prescrire des médicaments (ordonnance groupée)',
    searchInventory: 'Rechercher dans le stock…',
    freetextPh: 'Nom du médicament',
    fromCatalog: '← Choisir depuis le catalogue', offCatalog: 'Médicament hors catalogue →',
    dose: 'Dose', dosePh: 'ex. 500 mg', route: 'Voie', topical: 'Topique',
    frequency: 'Fréquence', freqPh: 'ex. 2 fois/jour',
    duration: 'Durée (jours)', quantity: 'Quantité de stock / boîtes *', instructions: 'Instructions',
    administrationQuantity: 'Quantité par prise', administrationUnit: 'Unité de prise', scheduledTimes: 'Heures prévues (HH:MM, séparées par des virgules)', scheduleStartDate: 'Début du traitement',
    addMedication: '+ Ajouter un médicament',
    remove: 'Retirer',
    rxSent: 'Ordonnance groupée envoyée à la pharmacie.',
    sendToPharmacy: 'Envoyer les médicaments à la pharmacie',
    orderHistory: 'Ordonnances déjà envoyées',
    noOrders: 'Aucune ordonnance envoyée pour cette admission.',
    pending: 'En attente de délivrance', partial: 'Partiellement délivré', dispensed: 'Délivré',
    tasksTitle: 'Tâches de soins',
    taskPh: 'ex. Pansement refait, patient repositionné…',
    logTask: '+ Consigner',
    noTasks: 'Aucune tâche enregistrée.',
    locale: 'fr-FR',
  },
  en: {
    rxTitle: '💊 Prescribe medications (group prescription)',
    searchInventory: 'Search inventory…',
    freetextPh: 'Medication name',
    fromCatalog: '← Choose from catalog', offCatalog: 'Off-catalog medication →',
    dose: 'Dose', dosePh: 'e.g. 500 mg', route: 'Route', topical: 'Topical',
    frequency: 'Frequency', freqPh: 'e.g. twice daily',
    duration: 'Duration (days)', quantity: 'Stock quantity / packs *', instructions: 'Instructions',
    administrationQuantity: 'Quantity per dose', administrationUnit: 'Dose unit', scheduledTimes: 'Scheduled times (HH:MM, comma-separated)', scheduleStartDate: 'Schedule start date',
    addMedication: '+ Add another medication',
    remove: 'Remove',
    rxSent: 'Grouped prescription sent to pharmacy.',
    sendToPharmacy: 'Send medications to pharmacy',
    orderHistory: 'Previously sent prescriptions',
    noOrders: 'No prescriptions have been sent for this admission.',
    pending: 'Awaiting dispensing', partial: 'Partially dispensed', dispensed: 'Dispensed',
    tasksTitle: 'Care Tasks',
    taskPh: 'e.g. Wound dressing changed, patient repositioned…',
    logTask: '+ Log Task',
    noTasks: 'No tasks recorded.',
    locale: 'en-US',
  },
} as const

interface Product {
  id: string
  name: string
  dosageForm?: string | null
  isAntibiotic?: boolean
  onHand?: number
  dispensingContentQuantity?: number
  dispensingContentUnit?: string
}
interface Task { id: string; task_description: string; completed_at: string; staff_name: string }
interface RxHistoryItem {
  id: string
  name: string
  dose: string | null
  route: string | null
  frequency: string | null
  quantity: number
  dispensed: number
}
interface RxHistory {
  id: string
  created_at: string
  items: RxHistoryItem[]
}
interface RxRow {
  mode: 'catalog' | 'freetext'
  productId: string
  freetextName: string
  dose: string
  route: string
  frequency: string
  durationDays: string
  quantity: string
  administrationQuantity: string
  administrationUnit: string
  scheduledTimes: string
  scheduleStartDate: string
  instructions: string
}
const localDate = () => {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
const emptyRow = (): RxRow => ({
  mode: 'catalog', productId: '', freetextName: '', dose: '', route: 'PO',
  frequency: '', durationDays: '', quantity: '', administrationQuantity: '1',
  administrationUnit: 'unit', scheduledTimes: '', scheduleStartDate: localDate(), instructions: '',
})

export default function CareTab({
  admissionId, products, tasks, prescriptionHistory = [],
}: {
  admissionId: string
  products: Product[]
  tasks: Task[]
  prescriptionHistory?: RxHistory[]
}) {
  const lang = useLang()
  const t = STR[lang]
  const router = useRouter()
  const [rxRows, setRxRows] = useState<RxRow[]>([emptyRow()])
  const [rxError, setRxError] = useState<string | null>(null)
  const [rxSuccess, setRxSuccess] = useState(false)
  const [rxSubmitting, setRxSubmitting] = useState(false)
  const rxSubmissionLock = useRef(false)
  const [taskError, setTaskError] = useState<string | null>(null)
  const [taskSubmitting, setTaskSubmitting] = useState(false)

  const inputStyle: React.CSSProperties = {
    padding: '8px 12px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    fontSize: '13px', background: 'var(--color-surface)', color: 'var(--color-text-primary)', width: '100%', boxSizing: 'border-box',
  }

  function updateRow(index: number, patch: Partial<RxRow>) {
    setRxRows(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row))
  }

  async function handleRxSubmit(formData: FormData) {
    if (rxSubmissionLock.current) return
    rxSubmissionLock.current = true
    setRxError(null)
    setRxSuccess(false)
    setRxSubmitting(true)
    formData.set('items_json', JSON.stringify(rxRows.map(row => ({
      product_id: row.mode === 'catalog' ? row.productId : '',
      freetext_name: row.mode === 'freetext' ? row.freetextName.trim() : '',
      dose: row.dose.trim(),
      route: row.route,
      frequency: row.frequency.trim(),
      duration_days: row.durationDays,
      instructions: row.instructions.trim(),
      quantity: row.quantity,
      administration_quantity: row.administrationQuantity,
      administration_unit: row.administrationUnit,
      scheduled_times: row.scheduledTimes.split(',').map(value => value.trim()).filter(Boolean),
      schedule_start_date: row.scheduleStartDate,
    }))))
    const result = await createInpatientPrescriptionAction(admissionId, formData)
    if (result && 'error' in result && result.error) {
      setRxError(result.error)
      setRxSubmitting(false)
      rxSubmissionLock.current = false
    } else {
      setRxSubmitting(false)
      rxSubmissionLock.current = false
      setRxSuccess(true)
      setRxRows([emptyRow()])
      router.refresh()
    }
  }

  async function handleTaskSubmit(formData: FormData) {
    setTaskError(null)
    setTaskSubmitting(true)
    const result = await recordCareTaskAction(admissionId, formData)
    if (result && 'error' in result && result.error) {
      setTaskError(result.error)
      setTaskSubmitting(false)
    } else {
      setTaskSubmitting(false)
      router.refresh()
    }
  }

  return (
    <div>
      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1.25rem' }}>
        <p style={{ fontSize: '14px', fontWeight: 600, margin: '0 0 10px' }}>{t.rxTitle}</p>
        <form id="inpatient-rx-form" action={handleRxSubmit}>
          {rxRows.map((row, index) => (
            <div key={index} style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', padding: '10px', marginBottom: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <strong style={{ fontSize: 12 }}>{lang === 'fr' ? 'Médicament' : 'Medication'} {index + 1}</strong>
                {rxRows.length > 1 && <button type="button" onClick={() => setRxRows(rows => rows.filter((_, i) => i !== index))} style={{ border: 0, background: 'none', color: 'var(--color-critical-text)', cursor: 'pointer', fontSize: 11 }}>{t.remove}</button>}
              </div>
              {row.mode === 'catalog' ? (
                <select value={row.productId} onChange={e => {
                  const selected = products.find(product => product.id === e.target.value)
                  updateRow(index, {
                    productId: e.target.value,
                    administrationUnit: selected?.dispensingContentUnit ?? 'unit',
                    administrationQuantity: '1',
                  })
                }} style={{ ...inputStyle, marginBottom: 8 }}>
                  <option value="">{t.searchInventory}</option>
                  {products.map(p => {
                    const oos = (p.onHand ?? 0) <= 0
                    const stock = oos ? (lang === 'fr' ? 'épuisé' : 'out of stock') : `${p.onHand} ${lang === 'fr' ? 'en stock' : 'in stock'}`
                    return <option key={p.id} value={p.id} disabled={oos}>{p.name}{p.dosageForm ? ` · ${p.dosageForm}` : ''}{p.isAntibiotic ? ' [Ab]' : ''} — {stock}</option>
                  })}
                </select>
              ) : (
                <input value={row.freetextName} onChange={e => updateRow(index, { freetextName: e.target.value })} placeholder={t.freetextPh} style={{ ...inputStyle, marginBottom: 8 }} />
              )}
              <button type="button" onClick={() => updateRow(index, { mode: row.mode === 'catalog' ? 'freetext' : 'catalog', productId: '', freetextName: '' })} style={{ fontSize: 11, color: 'var(--color-accent)', background: 'none', border: 0, cursor: 'pointer', marginBottom: 8 }}>
                {row.mode === 'catalog' ? t.offCatalog : t.fromCatalog}
              </button>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.dose}<input value={row.dose} onChange={e => updateRow(index, { dose: e.target.value })} placeholder={t.dosePh} style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.route}<select value={row.route} onChange={e => updateRow(index, { route: e.target.value })} style={inputStyle}><option value="PO">PO</option><option value="IV">IV</option><option value="IM">IM</option><option value="SC">SC</option><option value="Topique">{t.topical}</option></select></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.frequency}<input value={row.frequency} onChange={e => updateRow(index, { frequency: e.target.value })} placeholder={t.freqPh} style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.duration}<input value={row.durationDays} onChange={e => updateRow(index, { durationDays: e.target.value })} type="number" min="1" style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.quantity}<input value={row.quantity} onChange={e => updateRow(index, { quantity: e.target.value })} type="number" min="1" required style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.administrationQuantity}<input value={row.administrationQuantity} onChange={e => updateRow(index, { administrationQuantity: e.target.value })} type="number" min="0.001" step="0.001" required style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.administrationUnit}<input value={row.administrationUnit} onChange={e => updateRow(index, { administrationUnit: e.target.value })} placeholder="tablet, mL, mg, vial…" required style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)', gridColumn: '1 / -1' }}>{t.scheduledTimes}<input value={row.scheduledTimes} onChange={e => updateRow(index, { scheduledTimes: e.target.value })} placeholder="08:00, 14:00, 20:00 (leave blank for PRN)" style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.scheduleStartDate}<input value={row.scheduleStartDate} onChange={e => updateRow(index, { scheduleStartDate: e.target.value })} type="date" style={inputStyle} /></label>
                <label style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t.instructions}<input value={row.instructions} onChange={e => updateRow(index, { instructions: e.target.value })} style={inputStyle} /></label>
              </div>
            </div>
          ))}
          <button type="button" onClick={() => setRxRows(rows => [...rows, emptyRow()])} style={{ width: '100%', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-sm)', padding: 9, background: 'none', color: 'var(--color-accent)', cursor: 'pointer', marginBottom: 10 }}>{t.addMedication}</button>
          {rxError && <p style={{ fontSize: 12, color: 'var(--color-critical-text)' }}>{rxError}</p>}
          {rxSuccess && <p style={{ fontSize: 12, color: 'var(--color-success-text)', background: 'var(--color-success-bg)', padding: '8px 12px', borderRadius: 'var(--radius-sm)' }}>{t.rxSent}</p>}
          <button type="submit" disabled={rxSubmitting || rxRows.length === 0} style={{ width: '100%', fontSize: 14, fontWeight: 500, padding: 10, borderRadius: 'var(--radius-sm)', border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer' }}>
            {rxSubmitting ? '…' : t.sendToPharmacy}
          </button>
        </form>
      </div>

      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1.25rem' }}>
        <p style={{ fontSize: 14, fontWeight: 600, margin: '0 0 10px' }}>{t.orderHistory}</p>
        {prescriptionHistory.length === 0 ? <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{t.noOrders}</p> : prescriptionHistory.map((rx, index) => (
          <div key={rx.id} style={{ borderTop: '1px solid var(--color-border-subtle)', padding: '9px 0' }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 6 }}>{lang === 'fr' ? 'Ordonnance' : 'Prescription'} {prescriptionHistory.length - index} · {new Date(rx.created_at).toLocaleString(t.locale)}</div>
            {rx.items.map(item => {
              const status = item.dispensed <= 0 ? t.pending : item.dispensed < item.quantity ? t.partial : t.dispensed
              return <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 0', fontSize: 12 }}>
                <span>{item.name} · {item.dose ?? '—'} · {item.route ?? '—'} · {item.frequency ?? '—'}</span>
                <span style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>{item.dispensed}/{item.quantity} · {status}</span>
              </div>
            })}
          </div>
        ))}
      </div>

      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1.25rem' }}>
        <p style={{ fontSize: '14px', fontWeight: 600, margin: '0 0 10px' }}>{t.tasksTitle}</p>
        <form action={handleTaskSubmit} style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
          <input name="task_description" placeholder={t.taskPh} required style={{ ...inputStyle, flex: 1 }} />
          <button type="submit" disabled={taskSubmitting} style={{ fontSize: 13, padding: '8px 16px', borderRadius: 'var(--radius-sm)', border: 0, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', whiteSpace: 'nowrap' }}>{taskSubmitting ? '…' : t.logTask}</button>
        </form>
        {taskError && <p style={{ fontSize: 12, color: 'var(--color-critical-text)' }}>{taskError}</p>}
        {tasks.length === 0 ? <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{t.noTasks}</p> : tasks.map(task => (
          <div key={task.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--color-border-subtle)', fontSize: 13 }}>
            {task.task_description}<span style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginLeft: 8 }}>— {task.staff_name}, {new Date(task.completed_at).toLocaleString(t.locale)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
