import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import StockTransferWorkspace from '@/components/StockTransferWorkspace'
import StockReplenishmentWorkspace from '@/components/StockReplenishmentWorkspace'

export default async function WardStockPage() {
  const staff = await getCurrentStaff()
  const supabase = await createClient()

  const { data: locations, error: locationsError } = await supabase
    .from('stock_locations')
    .select('id, code, name, location_type, ward_id, allow_nurse_issue')
    .eq('clinic_id', staff.clinicId)
    .eq('is_active', true)
    .order('name')

  const central = (locations ?? []).find(location => location.code === 'CENTRAL_PHARMACY')
  const emergencyLocations = (locations ?? []).filter(location => location.location_type === 'emergency')
  const emergencyLocationIds = emergencyLocations.map(location => location.id)
  const visibleLocations = (locations ?? []).filter(location => location.code === 'CENTRAL_PHARMACY' || location.location_type === 'emergency')
  const [{ data: centralBatches, error: batchesError }, { data: stockRows, error: stockError }, { data: transferRows, error: transfersError }] = await Promise.all([
    central
      ? supabase.rpc('get_stock_location_batches', { p_clinic_id: staff.clinicId, p_location_id: central.id })
      : Promise.resolve({ data: [], error: null }),
    supabase.rpc('get_stock_location_inventory', { p_clinic_id: staff.clinicId, p_product_ids: null }),
    supabase.from('stock_transfers')
      .select('id, quantity, batch_id, from_location_id, to_location_id, dispatched_at, notes')
      .eq('clinic_id', staff.clinicId)
      .eq('status', 'in_transit')
      .order('dispatched_at', { ascending: true }),
  ])

  const [{ data: requestRows, error: requestsError }, { data: productRows, error: productsError }] = await Promise.all([
    supabase.from('stock_replenishment_requests')
      .select('id, product_id, location_id, requested_quantity, dispatched_quantity, received_quantity, urgency, reason, status, requested_at')
      .eq('clinic_id', staff.clinicId)
      .in('status', ['open','in_transit','partially_fulfilled'])
      .in('location_id', emergencyLocationIds)
      .order('requested_at', { ascending: false }),
    supabase.from('products').select('id, name, unit').eq('clinic_id', staff.clinicId).eq('is_active', true).order('name'),
  ])

  const batchIds = [...new Set((transferRows ?? []).map(row => row.batch_id))]
  const { data: transferBatches } = batchIds.length
    ? await supabase.from('batches').select('id, batch_number, products(name)').in('id', batchIds)
    : { data: [] }
  const batchById = new Map((transferBatches ?? []).map((batch: any) => [batch.id, batch]))
  const locationById = new Map((locations ?? []).map(location => [location.id, location]))
  const productById = new Map((productRows ?? []).map(product => [product.id, product]))
  const requests = (requestRows ?? []).map(row => ({
    id: row.id,
    product_id: row.product_id,
    product_name: productById.get(row.product_id)?.name ?? 'Medication',
    location_id: row.location_id,
    location_name: locationById.get(row.location_id)?.name ?? '—',
    requested_quantity: row.requested_quantity,
    dispatched_quantity: row.dispatched_quantity,
    received_quantity: row.received_quantity,
    urgency: row.urgency,
    reason: row.reason,
    status: row.status,
    requested_at: row.requested_at,
  }))

  const transfers = (transferRows ?? []).filter(row => {
    const from = locationById.get(row.from_location_id)
    const to = locationById.get(row.to_location_id)
    return from?.code === 'CENTRAL_PHARMACY' && to?.location_type === 'emergency'
  }).map(row => {
    const batch: any = batchById.get(row.batch_id)
    const from: any = locationById.get(row.from_location_id)
    const to: any = locationById.get(row.to_location_id)
    return {
      id: row.id,
      quantity: row.quantity,
      batch_number: batch?.batch_number ?? '—',
      product_name: batch?.products?.name ?? 'Medication',
      from_name: from?.name ?? '—',
      to_name: to?.name ?? '—',
      dispatched_at: row.dispatched_at,
      notes: row.notes,
    }
  })

  const rpcErrors = [
    locationsError?.message,
    batchesError?.message,
    stockError?.message,
    transfersError?.message,
    requestsError?.message,
    productsError?.message,
  ].filter(Boolean)

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <Link href={staff.role === "nurse" ? "/nursing" : "/pharmacy"} style={{ color: 'var(--color-text-secondary)', textDecoration: 'none', fontSize: '13px' }}>← {staff.role === 'nurse' ? (staff.preferredLanguage === 'fr' ? 'Soins infirmiers' : 'Nursing') : (staff.preferredLanguage === 'fr' ? 'Pharmacie' : 'Pharmacy')}</Link>
      </div>
      <h1 style={{ fontSize: '18px', fontWeight: 600, margin: '0 0 4px' }}>{staff.preferredLanguage === 'fr' ? 'Stock d’urgence' : 'Emergency stock'}</h1>
      <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: '0 0 16px' }}>
        {staff.preferredLanguage === 'fr'
          ? 'Transférez les lots de la pharmacie centrale vers le stock d’urgence. Chaque réception est confirmée et tracée.'
          : 'Transfer batches from the central pharmacy to emergency stock. Every receipt is confirmed and audited.'}
      </p>
      {rpcErrors.length > 0 && (
        <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontSize: '12px', marginBottom: '12px' }}>
          {rpcErrors.join(' · ')}
        </div>
      )}
      <StockTransferWorkspace
        locations={visibleLocations.map(location => ({
          id: location.id,
          name: location.name,
          location_type: location.location_type,
          allow_nurse_issue: location.allow_nurse_issue,
        }))}
        centralBatches={(centralBatches ?? []) as any}
        transfers={transfers}
        stockRows={(stockRows ?? []).filter((row: any) => visibleLocations.some(location => location.id === row.location_id)) as any}
        canDispatch={['admin','pharmacist'].includes(staff.role)}
        canReceive={['admin','pharmacist','nurse'].includes(staff.role)}
      />
      <StockReplenishmentWorkspace
        locations={emergencyLocations.filter(location => staff.role !== 'nurse' || location.allow_nurse_issue).map(location => ({
          id: location.id, name: location.name, location_type: location.location_type, allow_nurse_issue: location.allow_nurse_issue,
        }))}
        products={(productRows ?? []).map(product => ({ id: product.id, name: product.name, unit: product.unit ?? 'unit' }))}
        batches={(centralBatches ?? []) as any}
        requests={requests}
        canRequest={['admin','pharmacist','nurse','doctor'].includes(staff.role)}
        canDispatch={['admin','pharmacist'].includes(staff.role)}
      />
    </div>
  )
}
