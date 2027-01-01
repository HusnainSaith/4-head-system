# Desktop application update plan

## Goal

Package the latest local backend and frontend into the Windows desktop app so
the desktop includes the department Net Profit account and statement/report
updates. Preserve the installed desktop database and uploads. Prove that every
pre-existing database record is unchanged before considering the update done.

## What I found

- `desktop/package.json` currently identifies the desktop package as version
  `1.0.36`.
- `desktop/scripts/prepare.cjs --preserve-database` rebuilds the backend and
  frontend from the workspace while retaining the desktop runtime database
  snapshot and uploads. `npm run dist:update` uses this mode.
- The desktop startup disables automatic migrations, schema upgrades, and
  seeding for an existing database. It reuses the existing PostgreSQL data
  directory and takes an app-start backup, but the dedicated offline backup
  script is stronger for a controlled update.
- The local Net Profit feature has migrations that add an enum value, create an
  index, and insert one system Net Profit party per department (plus
  `party_departments` links). Those inserts would change database records.
- The desktop verifier `verify-installed-upgrade.cjs` is pinned to version
  `1.0.32`; it needs to be updated before it can verify a newer package.

## Plan

1. **Preflight, read-only**
   - Confirm the installed app version, stopped/running state, PostgreSQL data
     directory, upload directory, and currently installed feature/schema state.
   - Compare the desktop DB schema with the latest backend’s Net Profit
     requirements. Do not run migrations, seeds, or SQL writes during preflight.
   - If the required Net Profit account rows already exist, continue with the
     zero-row-change path. If they do not exist, stop before building or
     installing and resolve the decision below.

2. **Create and validate a recoverable backup**
   - Close the desktop app and confirm its embedded PostgreSQL process has
     stopped.
   - Run `desktop/scripts/backup-installed-database.cjs` to make an offline
     database and uploads backup, verify the copied files, restore a separate
     verification copy, and capture per-table record fingerprints.
   - Preserve the backup and its manifest. Do not overwrite an existing backup.

3. **Build the new desktop package**
   - Update the desktop package version to the next patch version and refresh
     the version-specific verification script.
   - Build with `npm run dist:update`, which packages current local backend and
     frontend files while retaining the prepared runtime database snapshot and
     uploads.
   - Run the desktop packaging/startup tests and verify that existing-database
     startup disables migration, schema upgrade, and seed flags.

4. **Capture the before-install baseline**
   - With the installed app closed, take a consistent read-only snapshot of all
     public tables and their original columns using the database verification
     helper.
   - Save table counts and sorted record hashes beside the backup manifest.
   - Confirm the installed package files and baseline both match the expected
     version before running the installer.

5. **Install and verify**
   - Install the new app version over the existing installation. Do not run
     migration or seed commands manually.
   - Open the desktop app and verify startup, login, the Net Profit account
     statement, settlement behavior, and department report amounts using
     read-only UI/API checks.
   - Compare every original table and column against the pre-install
     fingerprints, and compare migration history. Require exact matches before
     declaring success.
   - If any original record, field value, or migration-history row differs,
     stop testing, close the app, preserve the evidence, and restore the
     verified pre-install backup before continuing.

## Database-change decision required

The requested absolute guarantee that no database record changes conflicts
with the current Net Profit migration if the installed desktop DB lacks those
accounts: migration `1791700000000` creates department account party rows and
department links. The update cannot both add those rows and keep an exact
before/after match for every table.

Recommended default: **strict zero-row-change**. If preflight finds the
department Net Profit accounts are missing, do not install the feature yet;
report the exact missing schema/rows and ask whether adding only the required
system-managed account rows is acceptable. No existing row would be edited or
deleted, but table contents would gain those new rows. Continue only after that
scope is explicitly approved. If all required records already exist, proceed
with the zero-row-change installation and exact verification.

## Completion criteria

- New desktop package starts and contains the latest local backend/frontend
  features.
- A verified offline pre-install database backup and uploads backup exist.
- Existing records and migration history match the pre-install baseline
  exactly, or installation is stopped before any database writes if the
  Net Profit account prerequisites are missing.
- Department Net Profit statement and report values agree after installation.

## Execution record

- Installed desktop version `1.0.37`.
- Created and restored a verified offline backup of version `1.0.36` at
  `database-backups/desktop-1.0.36-before-update-2026-12-31T11-31-42-073Z`.
- Applied only migrations `1791600000000` and `1791700000000`; added four
  department Net Profit parties and four department links. No unrelated
  migrations or seeds ran.
- Verified all 99,258 pre-existing records across 84 tables are unchanged and
  confirmed each department report balance matches its account statement.
- Full result: `qa-artifacts/desktop-1.0.37-installed-verification.json`.
