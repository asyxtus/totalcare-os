#!/usr/bin/env node
// Isolated PostgreSQL 17 integration tests for migration 184.
// This test only uses the disposable CI service database.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const { Client } = pg
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const connectionString = process.env.MIGRATION_TEST_DATABASE_URL
if (!connectionString) throw new Error('MIGRATION_TEST_DATABASE_URL is required')

const fixture = readFileSync(join(root, 'tests/migrations/184_fixture.sql'), 'utf8')
const migration = readFileSync(join(root, 'migrations/184_offline_sync_rpc_hardening.sql'), 'utf8')
const client = new Client({ connectionString })
const concurrentClient = new Client({ connectionString })

const id = {
  clinicA: '00000000-0000-4000-8000-000000000001',
  clinicB: '00000000-0000-4000-8000-000000000002',
  userNurse: '00000000-0000-4000-8000-000000000101',
  userDoctor: '00000000-0000-4000-8000-000000000102',
  userAdmin: '00000000-0000-4000-8000-000000000103',
  userDoctorB: '00000000-0000-4000-8000-000000000104',
  userNurseB: '00000000-0000-4000-8000-000000000105',
  nurse: '00000000-0000-4000-8000-000000000201',
  doctor: '00000000-0000-4000-8000-000000000202',
  admin: '00000000-0000-4000-8000-000000000203',
  doctorB: '00000000-0000-4000-8000-000000000204',
  nurseB: '00000000-0000-4000-8000-000000000205',
  visitA: '00000000-0000-4000-8000-000000000301',
  visitCritical: '00000000-0000-4000-8000-000000000302',
  visitClinicB: '00000000-0000-4000-8000-000000000303',
  visitConcurrent: '00000000-0000-4000-8000-000000000304',
  visitRole: '00000000-0000-4000-8000-000000000305',
  consultA: '00000000-0000-4000-8000-000000000401',
  consultB: '00000000-0000-4000-8000-000000000402',
  productA: '00000000-0000-4000-8000-000000000501',
  productB: '00000000-0000-4000-8000-000000000502',
  batchA: '00000000-0000-4000-8000-000000000601',
  triageOp: '00000000-0000-4000-8000-000000000701',
  criticalOp: '00000000-0000-4000-8000-000000000702',
  concurrentOp: '00000000-0000-4000-8000-000000000703',
  prescriptionOp: '00000000-0000-4000-8000-000000000704',
  adminPrescriptionOp: '00000000-0000-4000-8000-000000000705',
}

function assertOk(condition, message) {
  assert.ok(condition, message)
}

async function setUser(db, userId, role = 'authenticated') {
  await db.query('RESET ROLE')
  await db.query(`SET ROLE ${role}`)
  await db.query("SELECT pg_catalog.set_config('request.jwt.claim.sub', $1, false)", [userId])
}

async function expectPgError(db, sql, params, expectedCode, label) {
  let caught
  try {
    await db.query(sql, params)
  } catch (error) {
    caught = error
  }
  assertOk(caught, `${label}: expected SQL error ${expectedCode}`)
  assert.equal(caught.code, expectedCode, `${label}: unexpected SQLSTATE/message ${caught.message}`)
}

function triageArgs(operationId, visitId, overrides = {}) {
  return [
    operationId, id.clinicA, id.nurse, visitId,
    overrides.systolic ?? 120, 80, 75, 37, overrides.spo2 ?? 98, 18, 70, 170,
    'Headache', 'No significant history', 'No social history recorded',
    'routine', null,
  ]
}

const triageSql = `SELECT * FROM public.save_triage_idempotent(
  $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
)`

function prescriptionItems(productId = id.productA, quantity = '4') {
  return [{
    productId,
    freetextName: null,
    dose: '1 tablet',
    frequency: 'Once daily',
    durationDays: '5',
    quantity,
  }]
}

const prescriptionSql = `SELECT * FROM public.create_prescription_idempotent(
  $1,$2,$3,$4,$5,$6::jsonb
)`

function prescriptionArgs(operationId, staffId, visitId, consultationId, items) {
  return [operationId, id.clinicA, staffId, visitId, consultationId, JSON.stringify(items)]
}

async function seed(db) {
  await db.query(`
    INSERT INTO public.clinics (id, is_active) VALUES
      ('${id.clinicA}', true), ('${id.clinicB}', true);

    INSERT INTO public.staff (id, clinic_id, auth_user_id, role, active_role, is_active) VALUES
      ('${id.nurse}', '${id.clinicA}', '${id.userNurse}', 'nurse', 'nurse', true),
      ('${id.doctor}', '${id.clinicA}', '${id.userDoctor}', 'doctor', 'doctor', true),
      ('${id.admin}', '${id.clinicA}', '${id.userAdmin}', 'admin', 'admin', true),
      ('${id.doctorB}', '${id.clinicA}', '${id.userDoctorB}', 'doctor', 'doctor', true),
      ('${id.nurseB}', '${id.clinicB}', '${id.userNurseB}', 'nurse', 'nurse', true);

    INSERT INTO public.visits (id, clinic_id, status) VALUES
      ('${id.visitA}', '${id.clinicA}', 'triage'),
      ('${id.visitCritical}', '${id.clinicA}', 'triage'),
      ('${id.visitClinicB}', '${id.clinicB}', 'triage'),
      ('${id.visitConcurrent}', '${id.clinicA}', 'triage'),
      ('${id.visitRole}', '${id.clinicA}', 'triage');

    INSERT INTO public.consultations (id, clinic_id, visit_id, doctor_id) VALUES
      ('${id.consultA}', '${id.clinicA}', '${id.visitA}', '${id.doctor}'),
      ('${id.consultB}', '${id.clinicA}', '${id.visitRole}', '${id.doctorB}');

    INSERT INTO public.products (id, clinic_id, is_active) VALUES
      ('${id.productA}', '${id.clinicA}', true),
      ('${id.productB}', '${id.clinicB}', true);
    INSERT INTO public.batches (id, clinic_id, product_id, status)
      VALUES ('${id.batchA}', '${id.clinicA}', '${id.productA}', 'active');
    INSERT INTO public.stock_movements (batch_id, movement_type, quantity)
      VALUES ('${id.batchA}', 'receipt', 10);
  `)
}

async function main() {
  await client.connect()
  await concurrentClient.connect()
  try {
    await client.query(fixture)
    await client.query(migration)
    await seed(client)

    const acl = await client.query(`
      SELECT
        has_function_privilege('anon', 'public.save_triage_idempotent(uuid,uuid,uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text)', 'EXECUTE') AS anon_triage,
        has_function_privilege('authenticated', 'public.save_triage_idempotent(uuid,uuid,uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text)', 'EXECUTE') AS auth_triage,
        has_function_privilege('anon', 'public.create_prescription_idempotent(uuid,uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE') AS anon_prescription,
        has_function_privilege('authenticated', 'public.create_prescription_idempotent(uuid,uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE') AS auth_prescription
    `)
    assert.deepEqual(acl.rows[0], {
      anon_triage: false,
      auth_triage: true,
      anon_prescription: false,
      auth_prescription: true,
    })

    await setUser(client, id.userNurse, 'anon')
    await expectPgError(client, triageSql, triageArgs(id.triageOp, id.visitA), '42501', 'anon cannot execute triage RPC')
    await expectPgError(client, prescriptionSql, prescriptionArgs(id.prescriptionOp, id.nurse, id.visitA, id.consultA, prescriptionItems()), '42501', 'anon cannot execute prescription RPC')

    await setUser(client, id.userNurse)
    const triageFirst = await client.query(triageSql, triageArgs(id.triageOp, id.visitA))
    assert.equal(triageFirst.rows[0].saved, true)
    assert.equal(triageFirst.rows[0].completed, true)
    assert.equal(triageFirst.rows[0].requires_review, false)
    assert.equal(triageFirst.rows[0].idempotent_replay, false)

    const triageReplay = await client.query(triageSql, triageArgs(id.triageOp, id.visitA))
    assert.equal(triageReplay.rows[0].idempotent_replay, true)
    await expectPgError(client, triageSql, triageArgs(id.triageOp, id.visitA, { systolic: 125 }), '22023', 'triage operation ID cannot be reused with changed payload')
    await expectPgError(client, triageSql, [id.triageOp, id.clinicB, id.nurseB, id.visitClinicB, ...triageArgs(id.triageOp, id.visitA).slice(4)], '42501', 'cross-clinic staff spoof is denied')
    await expectPgError(client, triageSql, triageArgs('00000000-0000-4000-8000-000000000706', id.visitClinicB), '23514', 'cross-clinic visit is denied')

    await client.query('RESET ROLE')
    const triageCounts = await client.query(`
      SELECT
        (SELECT count(*)::int FROM public.vitals WHERE visit_id = $1) AS vitals,
        (SELECT count(*)::int FROM public.triage_assessments WHERE visit_id = $1) AS assessments,
        (SELECT status::text FROM public.visits WHERE id = $1) AS status
    `, [id.visitA])
    assert.deepEqual(triageCounts.rows[0], { vitals: 1, assessments: 1, status: 'waiting_consultation' })

    await client.query("UPDATE public.staff SET active_role = 'doctor' WHERE id = $1", [id.nurse])
    await setUser(client, id.userNurse)
    const triageReplayAfterRoleSwitch = await client.query(triageSql, triageArgs(id.triageOp, id.visitA))
    assert.equal(triageReplayAfterRoleSwitch.rows[0].idempotent_replay, true, 'same staff may replay a committed operation after switching active roles')
    await expectPgError(client, triageSql, triageArgs('00000000-0000-4000-8000-000000000707', id.visitRole), '42501', 'base nurse role cannot override selected doctor active role')
    await client.query('RESET ROLE')
    await client.query("UPDATE public.staff SET active_role = 'nurse' WHERE id = $1", [id.nurse])

    await setUser(client, id.userNurse)
    await client.query('RESET ROLE')
    await client.query('UPDATE public.clinics SET is_active = false WHERE id = $1', [id.clinicA])
    await setUser(client, id.userNurse)
    await expectPgError(client, triageSql, triageArgs('00000000-0000-4000-8000-000000000712', id.visitRole), '42501', 'suspended clinic cannot submit triage')
    await client.query('RESET ROLE')
    await client.query('UPDATE public.clinics SET is_active = true WHERE id = $1', [id.clinicA])
    await client.query('UPDATE public.staff SET is_active = false WHERE id = $1', [id.nurse])
    await setUser(client, id.userNurse)
    await expectPgError(client, triageSql, triageArgs('00000000-0000-4000-8000-000000000713', id.visitRole), '42501', 'inactive staff cannot submit triage')
    await client.query('RESET ROLE')
    await client.query('UPDATE public.staff SET is_active = true WHERE id = $1', [id.nurse])

    await setUser(client, id.userNurse)
    const critical = await client.query(triageSql, triageArgs(id.criticalOp, id.visitCritical, { spo2: 85 }))
    assert.equal(critical.rows[0].requires_review, true)
    assert.equal(critical.rows[0].completed, false)
    assert.equal(critical.rows[0].flags[0].severity, 'critical')
    await client.query('RESET ROLE')
    const criticalStatus = await client.query('SELECT status::text FROM public.visits WHERE id = $1', [id.visitCritical])
    assert.equal(criticalStatus.rows[0].status, 'triage')
    await setUser(client, id.userNurse)

    await setUser(concurrentClient, id.userNurse)
    const concurrentResults = await Promise.all([
      client.query(triageSql, triageArgs(id.concurrentOp, id.visitConcurrent)),
      concurrentClient.query(triageSql, triageArgs(id.concurrentOp, id.visitConcurrent)),
    ])
    assert.deepEqual(concurrentResults.map(x => x.rows[0].idempotent_replay).sort(), [false, true])
    await client.query('RESET ROLE')
    const concurrentCount = await client.query('SELECT count(*)::int AS count FROM public.vitals WHERE visit_id = $1', [id.visitConcurrent])
    assert.equal(concurrentCount.rows[0].count, 1)

    const stockBefore = await client.query('SELECT (SELECT count(*)::int FROM public.stock_movements WHERE batch_id = $1) AS movements, public.batch_quantity_on_hand($1) AS on_hand', [id.batchA])
    await setUser(client, id.userDoctor)
    const prescription = await client.query(prescriptionSql, prescriptionArgs(id.prescriptionOp, id.doctor, id.visitA, id.consultA, prescriptionItems()))
    assert.equal(prescription.rows[0].saved, true)
    assert.equal(prescription.rows[0].idempotent_replay, false)
    const prescriptionReplay = await client.query(prescriptionSql, prescriptionArgs(id.prescriptionOp, id.doctor, id.visitA, id.consultA, prescriptionItems()))
    assert.equal(prescriptionReplay.rows[0].idempotent_replay, true)
    await client.query('RESET ROLE')
    await client.query("UPDATE public.staff SET active_role = 'nurse' WHERE id = $1", [id.doctor])
    await setUser(client, id.userDoctor)
    const prescriptionReplayAfterRoleSwitch = await client.query(prescriptionSql, prescriptionArgs(id.prescriptionOp, id.doctor, id.visitA, id.consultA, prescriptionItems()))
    assert.equal(prescriptionReplayAfterRoleSwitch.rows[0].idempotent_replay, true, 'same doctor may replay a committed prescription after switching active roles')
    await expectPgError(client, prescriptionSql, prescriptionArgs('00000000-0000-4000-8000-000000000714', id.doctor, id.visitA, id.consultA, prescriptionItems()), '42501', 'new prescription is denied after switching away from doctor role')
    await client.query('RESET ROLE')
    await client.query("UPDATE public.staff SET active_role = 'doctor' WHERE id = $1", [id.doctor])
    await setUser(client, id.userDoctor)
    await expectPgError(client, prescriptionSql, prescriptionArgs(id.prescriptionOp, id.doctor, id.visitA, id.consultA, prescriptionItems(id.productA, '5')), '22023', 'prescription operation ID cannot be reused with changed payload')
    await expectPgError(client, prescriptionSql, prescriptionArgs('00000000-0000-4000-8000-000000000708', id.doctor, id.visitRole, id.consultB, prescriptionItems()), '42501', 'doctor cannot prescribe for another doctor consultation')
    await expectPgError(client, prescriptionSql, prescriptionArgs('00000000-0000-4000-8000-000000000709', id.doctor, id.visitA, id.consultA, [
      ...prescriptionItems(id.productA, '6'),
      ...prescriptionItems(id.productA, '6'),
    ]), '23514', 'repeated product lines must be checked as an aggregate')
    await expectPgError(client, prescriptionSql, prescriptionArgs('00000000-0000-4000-8000-000000000710', id.doctor, id.visitA, id.consultA, prescriptionItems(id.productB, '1')), '23514', 'cross-clinic product is denied')

    await client.query('RESET ROLE')
    const stockAfter = await client.query('SELECT (SELECT count(*)::int FROM public.stock_movements WHERE batch_id = $1) AS movements, public.batch_quantity_on_hand($1) AS on_hand', [id.batchA])
    assert.deepEqual(stockAfter.rows[0], stockBefore.rows[0], 'prescription creation must not create stock movements or decrement stock')
    const prescriptionCount = await client.query('SELECT count(*)::int AS count FROM public.prescriptions WHERE id = $1', [prescription.rows[0].prescription_id])
    assert.equal(prescriptionCount.rows[0].count, 1)

    await setUser(client, id.userNurse)
    await expectPgError(client, prescriptionSql, prescriptionArgs('00000000-0000-4000-8000-000000000711', id.nurse, id.visitA, id.consultA, prescriptionItems()), '42501', 'nurse cannot create prescription')
    await setUser(client, id.userAdmin)
    const adminPrescription = await client.query(prescriptionSql, prescriptionArgs(id.adminPrescriptionOp, id.admin, id.visitRole, id.consultB, [{
      productId: null,
      freetextName: 'Paracetamol',
      dose: '500 mg',
      frequency: 'As directed',
      durationDays: '3',
      quantity: '6',
    }]))
    assert.equal(adminPrescription.rows[0].saved, true)

    await client.query('RESET ROLE')
    const hashes = await client.query(`
      SELECT count(*)::int AS count
      FROM public.offline_mutation_idempotency
      WHERE operation_type IN ('triage_capture', 'prescription-order')
        AND request_hash ~ '^[0-9a-f]{64}$'
    `)
    assert.equal(hashes.rows[0].count, 5, 'successful triage/prescription operations should store SHA-256 hashes')

    console.log('✓ Migration 184 PostgreSQL 17 integration tests passed.')
    console.log('  Covered RPC ACLs, active-role checks, clinic boundaries, replay hashes, concurrent triage, critical-vital review, doctor assignment and no stock decrement.')
  } finally {
    await client.end()
    await concurrentClient.end()
  }
}

main().catch(error => {
  console.error('✗ Migration 184 integration tests failed:', error)
  process.exitCode = 1
})
