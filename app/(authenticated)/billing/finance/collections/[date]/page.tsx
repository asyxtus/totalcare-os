import Link from 'next/link'
import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import PaymentTransactionList from '@/components/PaymentTransactionList'

export default async function DailyCollectionsPage({ params }: { params: { date: string } }) {
  const staff = await getCurrentStaff()
  const { date } = params
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) notFound()

  const [year, month, day] = date.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) notFound()

  // The business day is Africa/Douala (UTC+1), including at midnight boundaries.
  const start = new Date(Date.UTC(year, month - 1, day) - 60 * 60 * 1000)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  const supabase = await createClient()

  const [paymentsResult, posResult] = await Promise.all([
    supabase.from('payments')
      .select('id,total_amount_xaf,status,created_at,received_by,cashier_shift_id,payer_type,insurer_id,reversed_reason,reversed_at,patients(full_name,patient_code),payment_splits(method,amount_xaf,provider_transaction_ref),payment_allocations(amount_xaf,payer_type,service_charges(description,service_date,patients(full_name,patient_code)))')
      .eq('clinic_id', staff.clinicId)
      .eq('status', 'completed')
      .gte('created_at', start.toISOString())
      .lt('created_at', end.toISOString())
      .order('created_at', { ascending: true }),
    supabase.from('pos_sales')
      .select('id,patient_id,sold_by,payment_method,total_amount_xaf,status,created_at,patients(full_name,patient_code)')
      .eq('clinic_id', staff.clinicId)
      .eq('status', 'completed')
      .gte('created_at', start.toISOString())
      .lt('created_at', end.toISOString())
      .order('created_at', { ascending: true }),
  ])

  if (paymentsResult.error || posResult.error) {
    throw new Error(paymentsResult.error?.message ?? posResult.error?.message ?? 'Unable to load daily collections.')
  }

  const payments = paymentsResult.data ?? []
  const posSales = posResult.data ?? []
  const staffIds = [...new Set([
    ...payments.map((p: any) => p.received_by),
    ...posSales.map((p: any) => p.sold_by),
  ].filter(Boolean))]
  const insurerIds = [...new Set(payments.map((p: any) => p.insurer_id).filter(Boolean))]

  const [staffResult, insurerResult] = await Promise.all([
    staffIds.length
      ? supabase.from('staff').select('id,full_name').eq('clinic_id', staff.clinicId).in('id', staffIds)
      : Promise.resolve({ data: [] as any[] }),
    insurerIds.length
      ? supabase.from('insurers').select('id,name').eq('clinic_id', staff.clinicId).in('id', insurerIds)
      : Promise.resolve({ data: [] as any[] }),
  ])

  const staffNameById = new Map((staffResult.data ?? []).map((person: any) => [person.id, person.full_name]))
  const insurerNameById = new Map((insurerResult.data ?? []).map((insurer: any) => [insurer.id, insurer.name]))
  const paymentTransactions = payments.map((payment: any) => ({
    ...payment,
    received_by_name: staffNameById.get(payment.received_by) ?? null,
    insurer_name: insurerNameById.get(payment.insurer_id) ?? null,
  }))

  const paymentCollections = payments.reduce((sum: number, payment: any) => {
    const splits = payment.payment_splits ?? []
    return sum + (splits.length
      ? splits.filter((split: any) => split.method !== 'deposit').reduce((n: number, split: any) => n + Number(split.amount_xaf), 0)
      : Number(payment.total_amount_xaf))
  }, 0)
  const posCollections = posSales.reduce((sum: number, sale: any) => sum + Number(sale.total_amount_xaf), 0)
  const totalCollections = paymentCollections + posCollections
  const locale = staff.preferredLanguage === 'fr' ? 'fr-FR' : 'en-US'
  const fr = staff.preferredLanguage === 'fr'

  return (
    <main style={{ maxWidth: '1100px', margin: '0 auto' }}>
      <Link href="/billing" style={{ display: 'inline-block', marginBottom: '12px', color: 'var(--color-accent)', fontSize: '12px', textDecoration: 'none' }}>
        ← {fr ? 'Retour à la facturation' : 'Back to Billing'}
      </Link>
      <h1 style={{ margin: '0 0 5px', fontSize: '20px', fontWeight: 650 }}>
        {fr ? 'Détail des encaissements' : 'Daily collection details'}
      </h1>
      <p style={{ margin: '0 0 16px', color: 'var(--color-text-secondary)', fontSize: '12px' }}>
        {new Date(date + 'T12:00:00').toLocaleDateString(locale, { dateStyle: 'full' })} · {fr ? 'Journée comptable Africa/Douala' : 'Africa/Douala business day'}
      </p>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '10px', marginBottom: '20px' }}>
        <div style={{ padding: '14px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
          <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Total des encaissements' : 'Total collections'}</p>
          <p style={{ margin: '5px 0 0', fontSize: '20px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{totalCollections.toLocaleString(locale)} FCFA</p>
        </div>
        <div style={{ padding: '14px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
          <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Paiements patients / assureurs' : 'Patient / insurer payments'}</p>
          <p style={{ margin: '5px 0 0', fontSize: '20px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{paymentCollections.toLocaleString(locale)} FCFA</p>
        </div>
        <div style={{ padding: '14px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
          <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Ventes comptoir / POS' : 'POS sales'}</p>
          <p style={{ margin: '5px 0 0', fontSize: '20px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{posCollections.toLocaleString(locale)} FCFA</p>
        </div>
      </section>

      <section style={{ marginBottom: '20px' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: '14px' }}>{fr ? 'Transactions de paiement' : 'Payment transactions'}</h2>
        <p style={{ margin: '0 0 9px', fontSize: '11px', color: 'var(--color-text-secondary)' }}>
          {fr ? 'Les utilisations d’acomptes déjà reçus restent visibles dans la liste, mais ne sont pas recomptées comme de nouveaux encaissements.' : 'Applications of previously received patient deposits remain visible below but are excluded from new collections.'}
        </p>
        <PaymentTransactionList payments={paymentTransactions as any[]} lang={staff.preferredLanguage} />
      </section>

      <section>
        <h2 style={{ margin: '0 0 8px', fontSize: '14px' }}>{fr ? 'Ventes POS' : 'POS sales'}</h2>
        {posSales.length === 0 ? (
          <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{fr ? 'Aucune vente POS.' : 'No POS sales.'}</p>
        ) : (
          <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden', background: 'var(--color-surface)' }}>
            {posSales.map((sale: any, index: number) => (
              <div key={sale.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(150px,1.5fr) minmax(100px,1fr) minmax(100px,1fr)', gap: '10px', padding: '10px 12px', borderBottom: index < posSales.length - 1 ? '1px solid var(--color-border-subtle)' : 'none', alignItems: 'center' }}>
                <div>
                  <strong style={{ fontSize: '12px' }}>{sale.patients?.full_name ?? (fr ? 'Vente sans patient lié' : 'Unlinked sale')}</strong>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)' }}>{sale.patients?.patient_code ?? sale.id.slice(0,8).toUpperCase()}</span>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Vendu par' : 'Sold by'}: {staffNameById.get(sale.sold_by) ?? '—'}</span>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {String(sale.payment_method).replaceAll('_',' ')}
                  <span style={{ display: 'block', marginTop: 2 }}>{new Date(sale.created_at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <strong style={{ textAlign: 'right', fontSize: '12px', fontFamily: 'var(--font-mono)' }}>{Number(sale.total_amount_xaf).toLocaleString(locale)} FCFA</strong>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
