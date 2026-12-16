# TotalCare OS backup and recovery procedure (Free-plan fallback)

**Applies to:** shared Supabase project `qotmftzhffapoohuvbtr`  
**Last verified:** 2026-12-16  
**Plan:** Supabase Free

## Current backup position

The owning Supabase organization is on the Free plan. Supabase's current documentation says daily downloadable database backups are provided for Pro, Team, and Enterprise projects. Free projects should export their data with the Supabase CLI and keep off-site backups. PITR is a paid add-on for Pro, Team, and Enterprise and is not available on this project while it remains on Free.

Therefore, do not assume this project has a managed restore point. No managed backup or successful restore was verified on 2026-12-16.

Official documentation:
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/docs/reference/cli/supabase-db-dump
- https://supabase.com/docs/guides/storage/management/download-objects
- https://supabase.com/docs/guides/storage/s3/authentication

## What must be backed up

1. Application database schema and data.
2. Storage object bytes, especially the private `lab-attachments` bucket.
3. Database roles and grants (the CLI provides a separate role-only dump).
4. Auth configuration, SMTP settings, redirect URLs, and provider configuration as a separate secure configuration record. The CLI's filtered dump excludes Supabase-managed schemas such as `auth` and `storage`; do not assume it is a complete export of Auth users or Storage metadata.
5. Repository source, migration files, reconciliation manifest, and deployment configuration (never secrets).

The database backup does not contain the actual Storage object bytes. A database-only export is incomplete for this clinic application.

## Manual database export (Windows PowerShell)

Use a dedicated local backup directory outside the Git repository, or add it to `.gitignore`. Do not commit database dumps.

1. Install Docker Desktop and the Supabase CLI (or use `npx supabase`).
2. In Supabase Dashboard, open **Connect** and copy the database connection string. Keep the password private.
3. In PowerShell, set the connection string only for the current shell:

```powershell
$env:SUPABASE_DB_URL = "postgresql://postgres:<DB_PASSWORD>@db.qotmftzhffapoohuvbtr.supabase.co:5432/postgres?sslmode=require"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dir = Join-Path "$HOME\TotalCareBackups" $stamp
New-Item -ItemType Directory -Force -Path $dir | Out-Null

npx supabase db dump --db-url $env:SUPABASE_DB_URL --role-only -f "$dir\roles.sql"
npx supabase db dump --db-url $env:SUPABASE_DB_URL -f "$dir\schema.sql"
npx supabase db dump --db-url $env:SUPABASE_DB_URL --data-only --use-copy -f "$dir\data.sql"

if ($LASTEXITCODE -ne 0) { throw "Database export failed; do not treat this backup as valid." }
Get-ChildItem $dir | Select-Object Name,Length,LastWriteTime
Get-FileHash "$dir\roles.sql","$dir\schema.sql","$dir\data.sql" -Algorithm SHA256
```

Replace `<DB_PASSWORD>` locally; never send it in chat or store it in the repository. Use a current Supabase CLI version. The CLI runs `pg_dump` in a container and requires Docker. Its default filtering excludes Supabase-managed schemas (including Auth and Storage), so this export is not a complete platform clone.

## Back up Storage object bytes

Use Supabase Storage's S3-compatible interface. This is a separate credential set and is highly privileged: S3 access keys bypass Storage RLS and must be used only on a trusted server/local machine. Do not use the Supabase service-role key for this purpose.

1. In Dashboard, open **Storage → Configuration → S3**.
2. Enable the S3 protocol if needed and generate an access-key/secret-key pair. Store them in a password manager; they are shown once.
3. Configure an AWS CLI profile locally:

```powershell
aws configure --profile supabase-totalcare
```

Enter the generated S3 access key and secret key when prompted. Then download the private lab attachment bucket:

```powershell
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dir = Join-Path "$HOME\TotalCareBackups" "$stamp\storage\lab-attachments"
New-Item -ItemType Directory -Force -Path $dir | Out-Null

aws s3 sync s3://lab-attachments "$dir" `
  --profile supabase-totalcare `
  --endpoint-url "https://qotmftzhffapoohuvbtr.supabase.co/storage/v1/s3" `
  --region "eu-west-1"

if ($LASTEXITCODE -ne 0) { throw "Storage export failed; do not treat this backup as valid." }
aws s3 ls s3://lab-attachments --recursive --summarize `
  --profile supabase-totalcare `
  --endpoint-url "https://qotmftzhffapoohuvbtr.supabase.co/storage/v1/s3" `
  --region "eu-west-1"
```

The S3 credentials grant broad access across buckets. Keep them off shared computers and revoke/rotate them if exposed.

## Off-site retention

- Encrypt the backup directory before uploading it to a separate cloud drive or external disk. Use a password manager to store the encryption password.
- Keep at least 3 dated copies (for example, latest, previous week, previous month).
- Keep one copy physically or logically separate from the clinic laptop.
- Do not keep the only backup in the same Supabase project or in the same Git repository.
- Run this export before every schema migration and at least weekly while the clinic is using the system.
- A successful command is not proof of recoverability. Verify file sizes, SHA-256 hashes, and perform a restore rehearsal.

## Recovery rehearsal and restoration caution

The safest first rehearsal is into a disposable local PostgreSQL/Supabase environment, not the shared production database. Confirm that:
- The schema and data dumps complete without errors.
- Critical tables have expected row counts.
- The `lab-attachments` bucket contains the expected number of objects and the downloaded files open.
- RLS policies, functions, triggers, and grants are present after restore.
- Authentication users and Auth configuration have a documented recovery path.

Do **not** restore into the shared project using a broad `psql` command. A full restore can overwrite live patient, billing, and clinical data and cause downtime. If a real incident occurs, first preserve the current state, identify the target recovery point, and plan the restoration with a separate environment or a qualified database operator.

## Known recovery gap

The Free plan does not provide the managed daily downloadable backups or PITR described for paid plans. The filtered CLI dump excludes managed Auth/Storage schemas; S3 export covers Storage file bytes but not all project settings. Until a complete restore rehearsal is successful, TotalCare OS should be treated as having **manual exports but no verified end-to-end disaster recovery**.
