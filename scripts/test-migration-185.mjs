import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import pg from 'pg'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const connectionString = process.env.MIGRATION_TEST_DATABASE_URL
if (!connectionString) throw new Error('MIGRATION_TEST_DATABASE_URL is required')

const client = new pg.Client({ connectionString })
const ids = {
  clinicA: '00000000-0000-4000-8000-000000001001',
  clinicB: '00000000-0000-4000-8000-000000001002',
  nurse: '00000000-0000-4000-8000-000000001011',
  nurseUser: '00000000-0000-4000-8000-000000001101',
  nurseB: '00000000-0000-4000-8000-000000001012',
  nurseBUser: '00000000-0000-4000-8000-000000001102',
  multiUser: '00000000-0000-4000-8000-000000001105',
  multiStaffA: '00000000-0000-4000-8000-000000001015',
  multiStaffB: '00000000-0000-4000-8000-000000001016',
  auditor: '00000000-0000-4000-8000-000000001013',
  auditorUser: '00000000-0000-4000-8000-000000001103',
  inactive: '00000000-0000-4000-8000-000000001014',
  inactiveUser: '00000000-0000-4000-8000-000000001104',
  visitLab: '00000000-0000-4000-8000-000000001021',
  visitPharmacy: '00000000-0000-4000-8000-000000001022',
  visitBilling: '00000000-0000-4000-8000-000000001023',
  visitReopen: '00000000-0000-4000-8000-000000001024',
  visitCross: '00000000-0000-4000-8000-000000001025',
  visitCancelled: '00000000-0000-4000-8000-000000001026',
  orderLab: '00000000-0000-4000-8000-000000001031',
  orderReopen: '00000000-0000-4000-8000-000000001032',
  labItem: '00000000-0000-4000-8000-000000001041',
  reopenItem: '00000000-0000-4000-8000-000000001042',
  prescription: '00000000-0000-4000-8000-000000001051',
  prescriptionItem: '00000000-0000-4000-8000-000000001061',
  charge: '00000000-0000-4000-8000-000000001071',
  paidCharge: '00000000-0000-4000-8000-000000001072',
}

async function setActor(userId) {
  await client.query('RESET ROLE')
  await client.query('SET ROLE authenticated')
  await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [userId])
}
async function expectDenied(fn, label) {
  let error
  try { await fn() } catch (e) { error = e }
  assert.ok(error, label + ' should be denied')
  assert.equal(error.code, '42501', label + ' should return insufficient_privilege')
}
async function advance(visitId) {
  return client.query('SELECT public.advance_encounter_status($1) AS journey', [visitId])
}

async function main() {
  await client.connect()
  try {
    // This script runs after migration 184 tests in the disposable CI database.
    // Reset only that throwaway database's public/auth schemas for an isolated fixture.
    await client.query('DROP SCHEMA IF EXISTS auth CASCADE')
    await client.query('DROP SCHEMA IF EXISTS public CASCADE')
    await client.query('CREATE SCHEMA public')
    await client.query('GRANT ALL ON SCHEMA public TO postgres')
    const fixture = readFileSync(join(root, 'tests/migrations/185_fixture.sql'), 'utf8')
    const migration = readFileSync(join(root, 'migrations/185_harden_encounter_status_transition.sql'), 'utf8')
    await client.query(fixture)
    await client.query(migration)
    await client.query(`
      CREATE FUNCTION public.reconcile_encounter_after_lab_item_change()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
      AS $fn$
      DECLARE v_visit_id uuid;
      BEGIN
        SELECT visit_id INTO v_visit_id FROM public.lab_orders WHERE id = NEW.lab_order_id;
        IF v_visit_id IS NOT NULL THEN PERFORM public.advance_encounter_status(v_visit_id); END IF;
        RETURN NEW;
      END;
      $fn$;
      CREATE TRIGGER trg_reconcile_encounter_after_lab_item_change
      AFTER UPDATE OF status, billing_status ON public.lab_order_items
      FOR EACH ROW
      WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.billing_status IS DISTINCT FROM NEW.billing_status)
      EXECUTE FUNCTION public.reconcile_encounter_after_lab_item_change();
    `)

    await client.query(
      'INSERT INTO public.clinics (id,is_active) VALUES ($1,true),($2,true)',
      [ids.clinicA, ids.clinicB]
    )
    await client.query(
      `INSERT INTO public.staff (id,clinic_id,auth_user_id,role,active_role,is_active)
       VALUES ($1,$2,$3,'nurse','nurse',true),
              ($4,$5,$6,'nurse','nurse',true),
              ($7,$2,$8,'auditor','auditor',true),
              ($9,$2,$10,'nurse','nurse',false),
              ($11,$2,$12,'nurse','nurse',true),
              ($13,$5,$12,'nurse','nurse',true)`,
      [ids.nurse,ids.clinicA,ids.nurseUser,ids.nurseB,ids.clinicB,ids.nurseBUser,ids.auditor,ids.auditorUser,ids.inactive,ids.inactiveUser,ids.multiStaffA,ids.multiUser,ids.multiStaffB]
    )
    await client.query(
      `INSERT INTO public.visits (id,clinic_id,status) VALUES
       ($1,$2,'waiting_lab'),($3,$2,'waiting_pharmacy'),($4,$2,'billing'),
       ($5,$2,'discharged'),($6,$7,'waiting_lab'),($8,$2,'cancelled')`,
      [ids.visitLab,ids.clinicA,ids.visitPharmacy,ids.visitBilling,ids.visitReopen,ids.visitCross,ids.clinicB,ids.visitCancelled]
    )
    await client.query('INSERT INTO public.lab_orders (id,visit_id) VALUES ($1,$2),($3,$4)',[ids.orderLab,ids.visitLab,ids.orderReopen,ids.visitReopen])
    await client.query(
      `INSERT INTO public.lab_order_items (id,lab_order_id,status,billing_status)
       VALUES ($1,$2,'pending','paid'),($3,$4,'pending','paid')`,
      [ids.labItem,ids.orderLab,ids.reopenItem,ids.orderReopen]
    )
    await client.query('INSERT INTO public.prescriptions (id,visit_id,status) VALUES ($1,$2,\'pending\')',[ids.prescription,ids.visitPharmacy])
    await client.query('INSERT INTO public.prescription_items (id,prescription_id,quantity_prescribed,quantity_dispensed) VALUES ($1,$2,5,5)',[ids.prescriptionItem,ids.prescription])
    await client.query(
      'INSERT INTO public.service_charges (id,visit_id,amount_xaf,amount_paid_xaf,status) VALUES ($1,$2,500,0,\'pending\'),($3,$4,500,500,\'paid\')',
      [ids.charge,ids.visitLab,ids.paidCharge,ids.visitBilling]
    )

    const acl = await client.query(`SELECT
      has_function_privilege('anon','public.advance_encounter_status(uuid)','EXECUTE') AS anon_execute,
      has_function_privilege('authenticated','public.advance_encounter_status(uuid)','EXECUTE') AS authenticated_execute`)
    assert.deepEqual(acl.rows[0], { anon_execute:false, authenticated_execute:true })

    await client.query("SELECT set_config('request.jwt.claim.sub','',false)")
    await expectDenied(() => advance(ids.visitLab), 'missing authentication')

    await setActor(ids.nurseUser)
    await expectDenied(() => advance(ids.visitCross), 'cross-clinic visit ID')

    // The same auth user may have distinct staff memberships in multiple clinics.
    await setActor(ids.multiUser)
    const multiClinic = await advance(ids.visitCross)
    assert.equal(multiClinic.rows[0].journey.status,'discharged','actor membership is resolved for the target visit clinic, not chosen arbitrarily')

    await setActor(ids.auditorUser)
    await expectDenied(() => advance(ids.visitLab), 'auditor role')

    await setActor(ids.inactiveUser)
    await expectDenied(() => advance(ids.visitLab), 'inactive staff membership')

    await client.query('RESET ROLE')
    await client.query('UPDATE public.clinics SET is_active=false WHERE id=$1',[ids.clinicA])
    await setActor(ids.nurseUser)
    await expectDenied(() => advance(ids.visitLab), 'suspended clinic')
    await client.query('RESET ROLE')
    await client.query('UPDATE public.clinics SET is_active=true WHERE id=$1',[ids.clinicA])

    await setActor(ids.nurseUser)
    await client.query('UPDATE public.lab_order_items SET status=\'completed\' WHERE id=$1',[ids.labItem])
    const labResult = await advance(ids.visitLab)
    assert.equal(labResult.rows[0].journey.status,'billing','completed authorized lab with outstanding charge moves to billing')
    const labAudit = await client.query(
      "SELECT details FROM public.audit_log WHERE entity_id=$1 AND action='visit.encounter_status_reconciled'",
      [ids.visitLab]
    )
    assert.equal(labAudit.rowCount,1)
    assert.equal(labAudit.rows[0].details.from_status,'waiting_lab')
    assert.equal(labAudit.rows[0].details.to_status,'billing')
    assert.equal(labAudit.rows[0].details.actor_role,'nurse')

    const billingResult = await advance(ids.visitBilling)
    assert.equal(billingResult.rows[0].journey.status,'discharged','fully paid billing encounter is discharged')
    const pharmacyResult = await advance(ids.visitPharmacy)
    assert.equal(pharmacyResult.rows[0].journey.status,'discharged','fully dispensed prescription allows discharge')
    const reopenResult = await advance(ids.visitReopen)
    assert.equal(reopenResult.rows[0].journey.status,'waiting_lab','new authorized lab work reopens discharged encounter')

    const auditBefore = await client.query("SELECT count(*)::int AS n FROM public.audit_log WHERE entity_id=$1",[ids.visitCancelled])
    const cancelled = await advance(ids.visitCancelled)
    assert.equal(cancelled.rows[0].journey.status,'cancelled')
    const auditAfter = await client.query("SELECT count(*)::int AS n FROM public.audit_log WHERE entity_id=$1",[ids.visitCancelled])
    assert.equal(auditAfter.rows[0].n,auditBefore.rows[0].n,'terminal cancellation is unchanged and not audited as a transition')

    const repeat = await advance(ids.visitBilling)
    assert.equal(repeat.rows[0].journey.status,'discharged')
    const transitionCount = await client.query(
      "SELECT count(*)::int AS n FROM public.audit_log WHERE entity_id=$1 AND action='visit.encounter_status_reconciled'",
      [ids.visitBilling]
    )
    assert.equal(transitionCount.rows[0].n,1,'idempotent repeat does not create duplicate transition audit')

    console.log('✓ Migration 185 PostgreSQL 17 integration tests passed.')
    console.log('  Covered RPC ACLs, auth.uid binding, clinic isolation, staff/clinic active state, auditor restriction, derived transitions, discharge/reopen, and transition audit.')
  } finally {
    await client.end()
  }
}

main().catch(error => {
  console.error('✗ Migration 185 integration tests failed:', error)
  process.exitCode = 1
})
