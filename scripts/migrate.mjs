#!/usr/bin/env node
// TotalCare OS migration runner — fail-closed, single-file execution only.
//
// The previous runner automatically replayed every filename absent from the
// custom ledger and offered a blanket baseline that marked files applied
// without checking the database. Both behaviours are unsafe for the current
// database. This runner deliberately requires a reviewed manifest entry and
// an explicit single-file confirmation before executing SQL.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import pg from 'pg'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = join(__dirname, '..')
const MIGRATIONS_DIR = join(ROOT_DIR, 'migrations')
const MANIFEST_PATH = join(MIGRATIONS_DIR, 'reconciliation-manifest.json')
const args = process.argv.slice(2)

function loadEnv() {
  try {
    const env = readFileSync(join(ROOT_DIR, '.env.local'), 'utf8')
    for (const line of env.split('\n')) {
      const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
      if (match && !process.env[match[1]]) {
        process.env[match[1]] = match[2].replace(/^["']|["']$/g, '')
      }
    }
  } catch {
    // Use environment variables supplied by the execution environment.
  }
}

function listMigrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d+.*\.sql$/.test(file))
    .sort((a, b) => {
      const aVersion = Number.parseInt(a.match(/^(\d+)/)[1], 10)
      const bVersion = Number.parseInt(b.match(/^(\d+)/)[1], 10)
      return aVersion - bVersion || a.localeCompare(b)
    })
}

function loadManifest() {
  if (!existsSync(MANIFEST_PATH)) {
    throw new Error('Migration reconciliation manifest is missing. Refusing to proceed.')
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
  if (!Array.isArray(manifest.files)) {
    throw new Error('Migration reconciliation manifest has an invalid files list.')
  }
  return manifest
}

function gitBlobSha(content) {
  const body = Buffer.from(content, 'utf8')
  const header = Buffer.from(`blob ${body.length}\0`, 'utf8')
  return createHash('sha1').update(header).update(body).digest('hex')
}

function validateManifest() {
  const manifest = loadManifest()
  const files = listMigrationFiles()
  const seen = new Set()
  const errors = []

  for (const entry of manifest.files) {
    if (!entry.filename || seen.has(entry.filename)) {
      errors.push(`Duplicate or invalid manifest entry: ${entry.filename ?? '(empty)'}`)
      continue
    }
    seen.add(entry.filename)

    const path = join(MIGRATIONS_DIR, entry.filename)
    if (!existsSync(path)) {
      errors.push(`Manifest file is missing from repository: ${entry.filename}`)
      continue
    }
    if (!entry.git_blob_sha) {
      errors.push(`Manifest has no Git blob SHA: ${entry.filename}`)
      continue
    }

    const actual = gitBlobSha(readFileSync(path, 'utf8'))
    if (actual !== entry.git_blob_sha) {
      errors.push(`Migration changed since audit; refresh/review manifest: ${entry.filename}`)
    }
  }

  if (manifest.files.length !== manifest.unrecorded_files) {
    errors.push('Manifest entry count does not match unrecorded_files.')
  }
  if (manifest.repository_migration_files !== files.length) {
    errors.push(`Repository migration count changed (manifest ${manifest.repository_migration_files}, actual ${files.length}); reconcile before proceeding.`)
  }

  if (errors.length) {
    console.error('\n✗ Migration manifest validation failed:')
    for (const error of errors) console.error(`  - ${error}`)
    process.exitCode = 1
    return false
  }

  console.log(`✓ Migration manifest valid: ${manifest.files.length} audited files; Git blob hashes match.`)
  return true
}

function printUsage() {
  console.log(`
TotalCare OS database migration commands

  npm run migrate:status
      Read-only ledger/repository comparison. Does not create tables.

  npm run migrate -- --check-manifest
      Verify every audited migration file against its reviewed Git blob SHA.

  npm run migrate -- --apply-file <exact-filename> --confirm-apply
      Apply exactly one migration, only when the reconciliation manifest
      explicitly marks it execution="approved_to_apply" and its hash matches.

  npm run migrate:baseline
      Disabled. Blanket baselining is not supported.

Automatic "apply all pending" execution is disabled.
`)
}

async function main() {
  loadEnv()

  if (args.includes('--baseline')) {
    throw new Error('Baseline is disabled. It can silently mark missing database changes as applied.')
  }

  if (args.includes('--check-manifest')) {
    validateManifest()
    return
  }

  const isStatus = args.includes('--status')
  const applyIndex = args.indexOf('--apply-file')
  const applyFile = applyIndex >= 0 ? args[applyIndex + 1] : null
  const confirmApply = args.includes('--confirm-apply')

  if (isStatus && applyIndex >= 0) throw new Error('Choose either --status or --apply-file, not both.')
  if (applyIndex >= 0 && (!applyFile || applyFile.startsWith('--'))) {
    throw new Error('--apply-file requires one exact migration filename.')
  }
  if (applyIndex < 0 && !isStatus) {
    printUsage()
    throw new Error('Automatic migration execution is disabled. Select one reviewed migration file.')
  }
  if (applyIndex >= 0 && !confirmApply) {
    throw new Error('Applying SQL requires the explicit --confirm-apply flag.')
  }

  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. Add it to .env.local or the execution environment.')
  }

  const client = new pg.Client({ connectionString: databaseUrl })
  await client.connect()

  try {
    const { rows: tableRows } = await client.query(
      "select to_regclass('public.schema_migrations') as ledger_table"
    )
    if (!tableRows[0]?.ledger_table) {
      throw new Error('public.schema_migrations does not exist. No automatic bootstrap or baseline is performed.')
    }

    const { rows: columns } = await client.query(`
      select column_name
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'schema_migrations'
    `)
    if (!columns.some((column) => column.column_name === 'filename')) {
      throw new Error('public.schema_migrations is missing its filename column.')
    }

    const { rows: appliedRows } = await client.query(
      'select filename from public.schema_migrations order by filename'
    )
    const applied = new Set(appliedRows.map((row) => row.filename))
    const files = listMigrationFiles()
    const pending = files.filter((file) => !applied.has(file))
    const manifest = loadManifest()
    const manifestByName = new Map(manifest.files.map((entry) => [entry.filename, entry]))

    if (isStatus) {
      const duplicateVersions = new Map()
      for (const file of files) {
        const version = file.match(/^(\d+)/)[1]
        duplicateVersions.set(version, [...(duplicateVersions.get(version) ?? []), file])
      }
      const duplicates = [...duplicateVersions.entries()].filter(([, names]) => names.length > 1)

      console.log(`\nLedger table: public.schema_migrations`)
      console.log(`Applied filenames: ${applied.size}`)
      console.log(`Unrecorded repository files: ${pending.length}`)
      console.log(`Duplicate numeric prefixes: ${duplicates.length}`)

      if (pending.length) {
        console.log('\nUnrecorded files (classification is not permission to execute):')
        for (const file of pending) {
          const entry = manifestByName.get(file)
          console.log(`  - ${file} — ${entry?.status ?? 'unresolved / not in manifest'}`)
        }
      }
      if (duplicates.length) {
        console.log('\nDuplicate numeric prefixes:')
        for (const [version, names] of duplicates) console.log(`  - ${version}: ${names.join(', ')}`)
      }

      const ledgerOnly = [...applied].filter((file) => !files.includes(file))
      if (ledgerOnly.length) {
        console.log('\nLedger filenames absent from repository:')
        for (const file of ledgerOnly) console.log(`  - ${file}`)
      }
      console.log('\nNo database changes were made.\n')
      return
    }

    if (!files.includes(applyFile)) {
      throw new Error(`Migration file not found: ${applyFile}`)
    }
    if (applied.has(applyFile)) {
      throw new Error(`Migration is already recorded as applied: ${applyFile}`)
    }

    const entry = manifestByName.get(applyFile)
    if (!entry || entry.execution !== 'approved_to_apply') {
      throw new Error(`Migration is not approved for execution in the reconciliation manifest: ${applyFile}`)
    }

    if (!validateManifest()) {
      throw new Error('Manifest validation failed. No SQL was executed.')
    }

    const sql = readFileSync(join(MIGRATIONS_DIR, applyFile), 'utf8')

    await client.query('begin')
    try {
      await client.query("select pg_advisory_xact_lock(hashtext('totalcare-os-migrations'))")
      await client.query("set local lock_timeout = '5s'")
      await client.query("set local statement_timeout = '5min'")
      await client.query(sql)
      await client.query(
        'insert into public.schema_migrations (filename) values ($1)',
        [applyFile]
      )
      await client.query('commit')
      console.log(`✓ Applied and recorded exactly one migration: ${applyFile}`)
    } catch (error) {
      await client.query('rollback')
      throw error
    }
  } finally {
    await client.end()
  }
}

main().catch((error) => {
  console.error('\n✗ Migration runner stopped safely:', error.message, '\n')
  process.exit(1)
})
