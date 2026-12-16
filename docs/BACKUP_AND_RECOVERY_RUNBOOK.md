# TotalCare OS Backup and Recovery Runbook

**Project:** TotalCareOS (`qotmftzhffapoohuvbtr`)
**Captured:** 2026-12-16
**Current plan:** Supabase Free
**Status:** No managed daily backup entitlement; no completed manual backup or restore rehearsal has yet been verified.

## 1. Verified backup position

The Supabase organization currently reports the **Free** plan. Supabase Free does not include managed daily database backups or Point-in-Time Recovery. Automatic daily backups are included on Pro and above. Leaked-password protection is also a Pro-and-above Auth feature.

Official references:
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/kb/faqs/platform/free-plan-backups
- https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore

Do not describe the project as backed up until an off-site export exists and a restore has been rehearsed.

## 2. Manual logical export (no extra Supabase project required)

Run this from a trusted workstation with the Supabase CLI v3, Docker available, and the database connection string copied from the Supabase Dashboard **Connect** panel. Do not place the password in source control, a chat message, or a shared shell history.

```bash
mkdir -p backups/$(date +%F)
export SUPABASE_DB_URL='postgresql://...'

supabase db dump --remote="$SUPABASE_DB_URL" \
  --file="backups/$(date +%F)/roles.sql" --role-only

supabase db dump --remote="$SUPABASE_DB_URL" \
  --file="backups/$(date +%F)/schema.sql"

supabase db dump --remote="$SUPABASE_DB_URL" \
  --file="backups/$(date +%F)/data.sql" --data-only --use-copy
```

The CLI's default dump excludes Supabase-managed schemas such as `auth`, `storage`, and extension schemas. It also does not include data in the default schema dump. Keep the roles, schema and data exports together as one dated set.

After export:
1. Confirm all three files exist and are non-empty.
2. Record SHA-256 checksums.
3. Encrypt the backup set before copying it off the workstation.
4. Keep at least one copy outside the clinic laptop and outside the Supabase project.
5. Keep at least two dated generations; do not overwrite the last known-good set.

Example checksum command:

```bash
sha256sum backups/$(date +%F)/*
```

## 3. Storage objects are a separate backup

Database dumps do **not** include the binary files stored through Supabase Storage. The app currently has a private `lab-attachments` bucket. Preserve:
- every object binary, using its exact bucket path;
- bucket privacy, MIME allowlist and file-size settings;
- object metadata needed to map files back to their lab attachment records.

A database restore without the corresponding Storage object archive can leave attachment rows pointing to missing files. Do not treat the database dump alone as a complete clinic backup.

## 4. Restore rehearsal without paying for another Supabase project

Use a local Supabase stack on a trusted workstation with Docker. Restore into a clean local environment, never over the live project during a rehearsal.

1. Start a clean local Supabase stack.
2. Restore the role export first, then the schema and data exports using the official Supabase CLI backup/restore procedure.
3. Reapply any project-specific Auth/Storage settings that are not in the database dump.
4. Restore the archived Storage objects into the local bucket using the same paths.
5. Verify row counts for critical tables (patients, visits, consultations, invoices, payments, prescriptions, lab orders), verify foreign keys and RLS, and open a sample lab attachment.
6. Run the clinic role-based workflow tests against the restored local environment.
7. Record the restore date, CLI version, checksums, any warnings and elapsed time.

A backup is not considered recoverable until this rehearsal succeeds. Keep the rehearsal isolated from production credentials and data where possible.

## 5. Production recovery constraints

- Supabase Free has no managed daily restore point or PITR window.
- A manual export is the recovery source. Restoring to the same production database can overwrite or conflict with current data; do not run a destructive restore command against production as an experiment.
- First restore and validate locally. For a real disaster, choose a controlled cutover plan before restoring any production data. A replacement Supabase project may incur cost; do not create one without explicit cost approval.
- Supabase daily backups, when available on paid plans, do not include Storage object binaries; those still need a separate archive.
- Custom Auth settings and API keys may require manual reconfiguration after a project restore.

## 6. Auth password protection

The live Security Advisor reports leaked-password protection disabled. The organization is on Free, and Supabase documents leaked-password protection as Pro-and-above. It cannot be enabled on the current plan.

If remaining on Free, review the available password-strength settings under **Authentication → Settings / Password Security** and set a minimum length of at least 8 characters (prefer 12 where the app's user experience permits), plus a strong character policy. This is not a substitute for HaveIBeenPwned leaked-password screening.

To enable leaked-password protection, the organization would need to move to Pro or above. Do not upgrade without reviewing the cost first.

## 7. Current verification checklist

- [ ] Dated schema export created.
- [ ] Dated data export created.
- [ ] Custom roles export created.
- [ ] Storage object binaries and bucket settings exported.
- [ ] SHA-256 checksums recorded.
- [ ] Encrypted off-site copy stored.
- [ ] Restore rehearsal completed locally.
- [ ] Critical row counts and RLS revalidated after restore.
- [ ] Lab attachment binary successfully opened after restore.
- [ ] Recovery time and recovery point documented.

**Current result:** backup availability on the Free plan is confirmed as **not managed by Supabase**. A manual export, off-site copy and successful restore rehearsal remain unconfirmed.
