#!/usr/bin/env node
// Static safety assertions for migration 184. This is not a PostgreSQL parser
// or a substitute for isolated database regression tests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sql = readFileSync(join(root, 'migrations/184_offline_sync_rpc_hardening.sql'), 'utf8')
const triageAction = readFileSync(join(root, 'lib/actions/triageOffline.ts'), 'utf8')
const prescriptionAction = readFileSync(join(root, 'lib/actions/prescriptionOffline.ts'), 'utf8')

function functionBody(name) {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.notEqual(start, -1, `Missing function: ${name}`)
  const end = sql.indexOf('$function$;', start)
  assert.notEqual(end, -1, `Unterminated function: ${name}`)
  return sql.slice(start, end + '$function$;'.length)
}

const triage = functionBody('save_triage_idempotent')
const prescription = functionBody('create_prescription_idempotent')

assert.equal((sql.match(/CREATE OR REPLACE FUNCTION public\./g) ?? []).length, 2, 'Migration must define exactly the two offline RPCs')
assert.match(sql, /ADD COLUMN IF NOT EXISTS request_hash text/i)
assert.match(sql, /request_hash_sha256_check/i)
assert.match(sql, /NOTIFY pgrst, 'reload schema'/i)

for (const [name, body] of [['triage', triage], ['prescription', prescription]]) {
  assert.match(body, /SECURITY DEFINER/i, `${name}: expected explicit privileged workflow function`)
  assert.match(body, /SET search_path = pg_catalog, public, pg_temp/i, `${name}: search_path must be pinned with pg_temp last`)
  assert.match(body, /auth\.uid\(\)/i, `${name}: must bind to authenticated user`)
  assert.match(body, /COALESCE\(s\.active_role, s\.role\)/i, `${name}: must authorize selected active role`)
  assert.match(body, /JOIN public\.clinics/i, `${name}: must verify clinic state`)
  assert.match(body, /c\.is_active = true/i, `${name}: must reject suspended clinics`)
  assert.match(body, /pg_advisory_xact_lock/i, `${name}: must serialize first submissions`)
  assert.match(body, /pg_catalog\.sha256/i, `${name}: must hash request payload`)
  assert.match(body, /v_saved\.request_hash/i, `${name}: must compare payload hash on replay`)
  assert.match(body, /FOR SHARE OF s, c/i, `${name}: must lock staff and clinic authorization state`)
}

assert.match(triage, /'nurse'::public\.staff_role/i)
assert.match(triage, /'admin'::public\.staff_role/i)
assert.match(triage, /public\.complete_triage/i)
assert.match(triage, /v_has_critical/i)

assert.match(prescription, /'doctor'::public\.staff_role/i)
assert.match(prescription, /'admin'::public\.staff_role/i)
assert.match(prescription, /doctor_id IS DISTINCT FROM p_staff_id/i)
assert.ok(triage.indexOf('active role must be Nurse') > triage.indexOf('IF FOUND THEN'), 'triage role check must follow idempotent replay handling')
assert.ok(prescription.indexOf('active role must be Doctor') > prescription.indexOf('IF FOUND THEN'), 'prescription role check must follow idempotent replay handling')
assert.match(prescription, /SUM\(pg_catalog\.btrim\(x\.item->>'quantity'\)::bigint\)/i)
assert.match(prescription, /public\.batch_quantity_on_hand/i)
assert.doesNotMatch(prescription, /INSERT\s+INTO\s+public\.stock_movements/i, 'Prescription creation must not write stock movements')
assert.doesNotMatch(prescription, /UPDATE\s+public\.batches/i, 'Prescription creation must not decrement batches')

assert.match(sql, /REVOKE ALL ON FUNCTION public\.save_triage_idempotent[\s\S]*?FROM PUBLIC, anon/i)
assert.match(sql, /REVOKE ALL ON FUNCTION public\.create_prescription_idempotent[\s\S]*?FROM PUBLIC, anon/i)
assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.save_triage_idempotent[\s\S]*?TO authenticated/i)
assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.create_prescription_idempotent[\s\S]*?TO authenticated/i)

assert.match(triageAction, /Restricted action: only a Nurse or Administrator/i)
assert.match(prescriptionAction, /Restricted action: only a Doctor or Administrator/i)
assert.match(triageAction, /belongs to another staff member/i)
assert.match(prescriptionAction, /belongs to another staff member/i)

console.log('✓ Migration 184 static safety assertions passed.')
console.log('  PostgreSQL syntax and behavior still require isolated database regression tests.')
