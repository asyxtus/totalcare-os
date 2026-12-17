import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

const STATUS: Record<string, { en: string; fr: string; bg: string; color: string }> = {
  draft: { en: 'Draft', fr: 'Brouillon', bg: 'var(--color-bg)', color: 'var(--color-text-secondary)' },
  submitted: { en: 'Submitted', fr: 'Soumise', bg: 'var(--color-warning-bg)', color: 'var(--color-warning-text)' },
  under_review: { en: 'Under review', fr: 'En révision', bg: 'var(--color-warning-bg)', color: 'var(--color-warning-text)' },
  approved: { en: 'Approved', fr: 'Approuvée', bg: 'var(--color-success-bg)', color: 'var(--color-success-text)' },
  partially_approved: { en: 'Partially approved', fr: 'Partiellement approuvée', bg: 'var(--color-warning-bg)', color: 'var(--color-warning-text)' },
  denied: { en: 'Denied', fr: 'Refusée', bg: 'var(--color-critical-bg)', color: 'var(--color-critical-text)' },
  paid: { en: 'Paid', fr: 'Payée', bg: 'var(--color-success-bg)', color: 'var(--color-success-text)' },
}

export default async function InsuranceClaimDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk', 'receptionist'].includes(staff.role)) redirect('/dashboard')
  const lang = staff.preferredLanguage
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const supabase = await createClient()
  const money = (value: number) => `${Number(value || 0).toLocaleString(locale)} FCFA`
  const date = (value: string | null) => value ? new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '—'

  const { data: claim } = await supabase
    .from('insurance_claims')
    .select('id, clinic_id, claim_number, status, total_claimed_xaf, total_approved_xaf, submitted_at, submitted_by, created_by, created_at, notes, insurers(name, payer_type, coverage_percentage)')
    .eq('id', id)
    .eq('clinic_id', staff.clinicId)
    .maybeSingle()
  if (!claim) notFound()

  const { data: items, error: itemsError } = await supabase
    .from('insurance_claim_items')
    .select('id, amount_xaf, service_charges(id, description, category, amount_xaf, insurer_portion_xaf, patient_portion_xaf, service_date, visit_id, patients(id, full_name, patient_code, phone))')
    .eq('claim_id', claim.id)
    .order('id')

  const charges = (items ?? []).map((item: any) => ({
    ...item,
    charge: Array.isArray(item.service_charges) ? item.service_charges[0] : item.service_charges,
  })).filter((item: any) => item.charge)
  const chargeIds = charges.map((item: any) => item.charge.id)
  const { data: allocations, error: allocationsError } = chargeIds.length
    ? await supabase.from('payment_allocations')
        .select('id, service_charge_id, amount_xaf, payer_type, payments(id, total_amount_xaf, status, created_at, payment_splits(method, provider_transaction_ref))')
        .eq('payer_type', 'insurer')
        .in('service_charge_id', chargeIds)
    : { data: [], error: null }

  const received = (allocations ?? []).reduce((sum: number, allocation: any) => {
    const payment = Array.isArray(allocation.payments) ? allocation.payments[0] : allocation.payments
    return sum + (payment?.status === 'completed' ? Number(allocation.amount_xaf) : 0)
  }, 0)
  const approved = Number(claim.total_approved_xaf ?? 0)
  const due = Math.max(0, (claim.total_approved_xaf == null ? Number(claim.total_claimed_xaf) : approved) - received)
  const patients = new Map<string, any>()
  for (const item of charges) {
    const patient = Array.isArray(item.charge.patients) ? item.charge.patients[0] : item.charge.patients
    if (patient) patients.set(patient.id, patient)
  }
  const status = STATUS[claim.status] ?? STATUS.draft

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto' }}>
      <div style={{ marginBottom: 16 }}>
        <Link href="/billing" style={{ color: 'var(--color-accent)', fontSize: 12, textDecoration: 'none' }}>← {lang === 'fr' ? 'Retour à la facturation' : 'Back to Billing'}</Link>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 18 }}>
        <div>
          <p style={{ color: 'var(--color-text-secondary)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.06em', margin: '0 0 4px' }}>{lang === 'fr' ? 'Dossier de réclamation' : 'Insurance claim record'}</p>
          <h1 style={{ fontSize: 22, margin: 0 }}>{claim.claim_number}</h1>
          <p style={{ color: 'var(--color-text-secondary)', fontSize: 13, margin: '5px 0 0' }}>{(claim as any).insurers?.name ?? '—'} · {date(claim.created_at)}</p>
        </div>
        <span style={{ padding: '5px 12px', borderRadius: 999, background: status.bg, color: status.color, fontSize: 12, fontWeight: 600 }}>{status[lang]}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10, marginBottom: 20 }}>
        {[
          [lang === 'fr' ? 'Patients' : 'Patients', String(patients.size)],
          [lang === 'fr' ? 'Montant réclamé' : 'Claimed', money(Number(claim.total_claimed_xaf))],
          [lang === 'fr' ? 'Montant approuvé' : 'Approved', claim.total_approved_xaf == null ? '—' : money(approved)],
          [lang === 'fr' ? 'Effectivement reçu' : 'Actually received', money(received)],
          [lang === 'fr' ? 'Solde à recevoir' : 'Outstanding', money(due)],
        ].map(([label, value]) => (
          <div key={label} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 13 }}>
            <p style={{ color: 'var(--color-text-secondary)', fontSize: 11, margin: '0 0 6px' }}>{label}</p>
            <p style={{ fontSize: 17, fontWeight: 650, margin: 0, fontFamily: label === 'Patients' ? 'inherit' : 'var(--font-mono)' }}>{value}</p>
          </div>
        ))}
      </div>

      <section style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, margin: '0 0 12px' }}>{lang === 'fr' ? 'Patients et prestations inclus' : 'Patients and included services'}</h2>
        {charges.length === 0 ? <p style={{ color: 'var(--color-text-secondary)', fontSize: 13 }}>{lang === 'fr' ? 'Aucune prestation trouvée.' : 'No claim items found.'}</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)', borderBottom: '1px solid var(--color-border)' }}>
                {[lang === 'fr' ? 'Patient' : 'Patient', lang === 'fr' ? 'Date du service' : 'Service date', lang === 'fr' ? 'Prestation' : 'Service', lang === 'fr' ? 'Réf. visite' : 'Visit ref.', lang === 'fr' ? 'Montant total' : 'Total charge', lang === 'fr' ? 'Part réclamée' : 'Claimed portion'].map(x => <th key={x} style={{ padding: '9px 7px' }}>{x}</th>)}
              </tr></thead>
              <tbody>{charges.map((item: any) => {
                const sc = item.charge
                const patient = Array.isArray(sc.patients) ? sc.patients[0] : sc.patients
                return <tr key={item.id} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                  <td style={{ padding: '10px 7px' }}>
                    <strong>{patient?.full_name ?? '—'}</strong>
                    <span style={{ display: 'block', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)', fontSize: 10 }}>{patient?.patient_code ?? ''}</span>
                    {patient?.phone && <span style={{ display: 'block', color: 'var(--color-text-secondary)', fontSize: 10 }}>{patient.phone}</span>}
                  </td>
                  <td style={{ padding: '10px 7px', whiteSpace: 'nowrap' }}>{sc.service_date ? new Date(sc.service_date).toLocaleDateString(locale) : '—'}</td>
                  <td style={{ padding: '10px 7px' }}>{sc.description}<span style={{ display: 'block', color: 'var(--color-text-secondary)', fontSize: 10 }}>{sc.category}</span></td>
                  <td style={{ padding: '10px 7px', fontFamily: 'var(--font-mono)', fontSize: 10 }}>{sc.visit_id ? sc.visit_id.slice(0, 8).toUpperCase() : '—'}</td>
                  <td style={{ padding: '10px 7px', textAlign: 'right', whiteSpace: 'nowrap' }}>{money(Number(sc.amount_xaf))}</td>
                  <td style={{ padding: '10px 7px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600 }}>{money(Number(item.amount_xaf))}</td>
                </tr>
              })}</tbody>
            </table>
          </div>
        )}
        {itemsError && <p style={{ color: 'var(--color-critical-text)', fontSize: 12 }}>{lang === 'fr' ? 'Erreur de chargement des prestations' : 'Could not load claim items'}: {itemsError.message}</p>}
      </section>

      <section style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, margin: '0 0 12px' }}>{lang === 'fr' ? 'Historique des paiements de l’assureur' : 'Insurer payment history'}</h2>
        {(allocations ?? []).length === 0 ? <p style={{ color: 'var(--color-text-secondary)', fontSize: 13 }}>{lang === 'fr' ? 'Aucun paiement enregistré pour ces prestations.' : 'No payments recorded against these services yet.'}</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)', borderBottom: '1px solid var(--color-border)' }}>
                {[lang === 'fr' ? 'Date reçue' : 'Received date', lang === 'fr' ? 'Patient' : 'Patient', lang === 'fr' ? 'Montant affecté' : 'Allocated amount', lang === 'fr' ? 'Canal' : 'Channel', lang === 'fr' ? 'Référence transaction' : 'Transaction reference', lang === 'fr' ? 'État' : 'Status'].map(x => <th key={x} style={{ padding: '9px 7px' }}>{x}</th>)}
              </tr></thead>
              <tbody>{(allocations ?? []).map((allocation: any) => {
                const payment = Array.isArray(allocation.payments) ? allocation.payments[0] : allocation.payments
                const split = Array.isArray(payment?.payment_splits) ? payment.payment_splits[0] : payment?.payment_splits
                const charge = charges.find((item: any) => item.charge.id === allocation.service_charge_id)?.charge
                const patient = Array.isArray(charge?.patients) ? charge.patients[0] : charge?.patients
                return <tr key={allocation.id} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                  <td style={{ padding: '9px 7px', whiteSpace: 'nowrap' }}>{date(payment?.created_at ?? null)}</td>
                  <td style={{ padding: '9px 7px' }}>{patient?.full_name ?? '—'} <span style={{ color: 'var(--color-text-secondary)', fontSize: 10 }}>{patient?.patient_code ?? ''}</span></td>
                  <td style={{ padding: '9px 7px', textAlign: 'right', whiteSpace: 'nowrap' }}>{money(Number(allocation.amount_xaf))}</td>
                  <td style={{ padding: '9px 7px' }}>{split?.method ?? '—'}</td>
                  <td style={{ padding: '9px 7px', fontFamily: 'var(--font-mono)' }}>{split?.provider_transaction_ref ?? '—'}</td>
                  <td style={{ padding: '9px 7px' }}><span style={{ color: payment?.status === 'completed' ? 'var(--color-success-text)' : 'var(--color-warning-text)' }}>{payment?.status ?? '—'}</span></td>
                </tr>
              })}</tbody>
            </table>
          </div>
        )}
        {allocationsError && <p style={{ color: 'var(--color-critical-text)', fontSize: 12 }}>{lang === 'fr' ? 'Erreur de chargement des paiements' : 'Could not load payment history'}: {allocationsError.message}</p>}
      </section>

      <section style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 16 }}>
        <h2 style={{ fontSize: 15, margin: '0 0 10px' }}>{lang === 'fr' ? 'Suivi administratif' : 'Submission tracking'}</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, fontSize: 12 }}>
          <div><span style={{ color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Créée le' : 'Created'}:</span> {date(claim.created_at)}</div>
          <div><span style={{ color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Soumise le' : 'Submitted'}:</span> {date(claim.submitted_at)}</div>
          <div><span style={{ color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Type d’assureur' : 'Insurer type'}:</span> {(claim as any).insurers?.payer_type ?? '—'}</div>
        </div>
        {claim.notes && <p style={{ margin: '12px 0 0', padding: 10, borderRadius: 6, background: 'var(--color-bg)', fontSize: 12, whiteSpace: 'pre-wrap' }}>{claim.notes}</p>}
        <div style={{ marginTop: 14 }}>
          <Link href={`/print/claim/${claim.id}`} target="_blank" style={{ color: 'var(--color-accent)', fontSize: 12, textDecoration: 'none' }}>🖨 {lang === 'fr' ? 'Imprimer la réclamation' : 'Print claim statement'}</Link>
        </div>
      </section>
    </div>
  )
}
