# Database Migrations

Database changes are stored as numbered SQL files in this directory. The
custom tracking table is **`public.schema_migrations`**.

## Important: migration execution is fail-closed

The live TotalCareOS database and repository migration history are currently
out of sync. Some unrecorded migrations have already-created effects, while
other unrecorded migrations are genuinely missing. The old automatic runner
could replay historical SQL. Its blanket baseline mode could mark missing
changes as applied without installing them.

For that reason:

- `npm run migrate` no longer applies every unrecorded file.
- `npm run migrate:baseline` is disabled.
- Do not run historical migrations manually in the Supabase SQL editor.
- Do not mark a migration applied solely because its filename is missing from
  the ledger.
- Do not assume that the presence of one table or function proves that every
  statement in a migration has been applied.

See `docs/MIGRATION_HISTORY_RECONCILIATION_PHASE1.md` and
`migrations/reconciliation-manifest.json` for the current read-only audit.

## Safe commands

### Read-only ledger status

```bash
npm run migrate:status
```

This compares repository filenames with `public.schema_migrations`, lists
unrecorded files and duplicate numeric prefixes, and makes no database
changes. It does not create the tracking table.

### Validate the reviewed migration manifest

```bash
npm run migrate -- --check-manifest
```

This verifies that every audited migration file still matches the Git blob
SHA recorded during reconciliation. If a historical SQL file changes, the
check fails and the file must be reviewed again.

### Apply one reviewed migration

```bash
npm run migrate -- --apply-file 184_example.sql --confirm-apply
```

The command applies exactly one file and records it in the ledger in the same
transaction. It is allowed only when the exact file is present in the
reconciliation manifest with `execution: "approved_to_apply"`, its Git blob
SHA matches, and it is not already recorded. The manifest currently approves
**no migration for execution**. This is intentional.

Automatic apply-all execution is disabled. A migration must first be
reviewed, tested, and explicitly approved in the manifest.

## Reconciliation states

The manifest uses these evidence classifications:

- `effect_present`: the principal object/effect checked in the audit exists.
  This does not automatically prove every statement in the file was applied.
- `effect_present_superseded`: the principal object exists but a later file
  redefines it; the current implementation must be checked.
- `partial`: some principal objects exist, but semantic equivalence, grants,
  authorization or other statements remain unverified.
- `effect_missing`: the specific expected database object/effect was
  confirmed absent.
- `unresolved_data_backfill`: a one-time data migration cannot be proven
  from current schema metadata alone and requires a controlled data audit.
- `effect_present_with_clinical_review`: schema/catalogue effects exist, but
  clinical content such as reference ranges requires domain validation.

These are audit findings, not execution permissions. The separate
`execution` field must explicitly be set to `approved_to_apply` after
review before the runner will execute a file.

## Writing new migrations

1. Use a new, unique numeric version higher than the current highest version.
   Do not reuse a numeric prefix; the existing history contains duplicates.
2. Make changes idempotent where appropriate, but do not assume
   `IF NOT EXISTS` makes a migration semantically safe to replay.
3. Schema-qualify objects and pin `search_path` in any SECURITY DEFINER
   function. Derive actor identity from `auth.uid()`; do not trust caller-
   supplied staff or clinic IDs.
4. Include RLS, grants, constraints, audit behavior and negative
   cross-clinic tests as applicable.
5. Add the migration to the reconciliation manifest with its exact Git blob
   SHA and a reviewed status. Only mark it `approved_to_apply` after review.
6. Run the manifest check and CI before requesting production approval.

## Existing database and new-clinic bootstrap

The current database has a custom application ledger and no standard
`supabase_migrations.schema_migrations` table. Do not assume Supabase CLI
migration history is available.

A new clinic database needs a separately designed and tested bootstrap path.
The current `schema/schema.sql` snapshot is stale and is not an executable
bootstrap. Do not run it against a database or use it to baseline a new tenant.
A reproducible clean-database build must be proven before external clinic
onboarding.

## Schema snapshot

`schema/schema.sql` is intended as a read-only snapshot of the live database,
not as executable migration history. The checked-in snapshot is known to be
stale relative to the live database. Regenerate it only after a controlled
schema review; do not hand-edit it or execute it.
