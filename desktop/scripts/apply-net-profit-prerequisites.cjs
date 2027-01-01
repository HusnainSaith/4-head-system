const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('../../4_Head_poltary_system/node_modules/pg');
const { capture } = require('./verify-existing-database.cjs');

const root = path.resolve(__dirname, '../..');
const userData = path.join(process.env.APPDATA, '4head-desktop');
const backupStatePath = path.join(root, 'qa-artifacts/current-desktop-upgrade-backup.json');
const migrations = [
  { timestamp: '1791600000000', name: 'AddDepartmentNetProfitPartyType1791600000000' },
  { timestamp: '1791700000000', name: 'CreateDepartmentNetProfitAccounts1791700000000' },
];

function createClient(port, readOnly = false) {
  const password = crypto
    .createHash('sha256')
    .update(`${userData}:4head-local-db`)
    .digest('hex');
  return new Client({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: '4head_local',
    ...(readOnly ? { options: '-c default_transaction_read_only=on' } : {}),
  });
}

async function main() {
  assert(fs.existsSync(backupStatePath), 'Verified pre-update backup manifest is missing');
  const backupState = JSON.parse(fs.readFileSync(backupStatePath, 'utf8'));
  assert.equal(backupState.installedVersion, '1.0.36');
  assert.equal(backupState.allFilesMatchOriginal, true);
  assert.equal(backupState.restoredDatabaseReadable, true);
  const verifyCopy = process.argv.includes('--verify-copy');
  const databaseDir = verifyCopy
    ? path.join(backupState.verificationDirectory, 'net-profit-migration-test', 'postgres-data')
    : path.join(userData, 'postgres-data');
  if (verifyCopy && !fs.existsSync(databaseDir)) {
    fs.mkdirSync(path.dirname(databaseDir), { recursive: true });
    fs.cpSync(path.join(backupState.backupDirectory, 'postgres-data'), databaseDir, { recursive: true });
  }
  const baseline = JSON.parse(
    fs.readFileSync(path.join(backupState.backupDirectory, 'records-before.json'), 'utf8'),
  );
  assert.equal(fs.existsSync(path.join(databaseDir, 'PG_VERSION')), true);
  assert.equal(fs.existsSync(path.join(databaseDir, 'postmaster.pid')), false, 'Close the desktop app first');

  const pgCtl = path.join(
    root,
    'desktop/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe',
  );
  assert(fs.existsSync(pgCtl), 'Embedded PostgreSQL control binary is missing');
  const logPath = path.join(root, 'qa-artifacts/net-profit-upgrade-postgres.log');
  const port = 55769;
  execFileSync(pgCtl, ['-D', databaseDir, '-l', logPath, '-o', `-p ${port} -h 127.0.0.1`, '-w', 'start'], {
    windowsHide: true,
    stdio: 'ignore',
  });

  const client = createClient(port);
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const before = await capture(client, baseline.columns);
    await client.query('ROLLBACK');
    assert.deepEqual(before, baseline, 'Installed database changed after the verified backup');

    const enumRows = (
      await client.query(
        "SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid WHERE t.typname='parties_party_type_enum'",
      )
    ).rows;
    const departments = (
      await client.query('SELECT id::text AS id, name FROM departments ORDER BY id')
    ).rows;
    const existingAccounts = (
      await client.query(
        "SELECT id::text AS id, linked_department_id::text AS \"departmentId\" FROM parties WHERE party_type::text='department_net_profit' AND deleted_at IS NULL",
      )
    ).rows;
    const history = (
      await client.query('SELECT timestamp::text AS timestamp, name FROM migrations')
    ).rows;
    assert.equal(enumRows.some((row) => row.enumlabel === 'department_net_profit'), false);
    assert.equal(existingAccounts.length, 0);
    assert.equal(departments.length, 4, 'Expected the four configured departments');
    for (const migration of migrations) {
      assert.equal(history.some((row) => row.name === migration.name), false);
    }

    // Commit the new enum value separately: PostgreSQL disallows using a fresh
    // enum label inside the same transaction that creates it.
    await client.query(
      `ALTER TYPE public.parties_party_type_enum
       ADD VALUE 'department_net_profit'`,
    );

    await client.query('BEGIN');
    try {
      await client.query(`
        CREATE UNIQUE INDEX parties_department_net_profit_unique
          ON parties(linked_department_id)
          WHERE linked_department_id IS NOT NULL
            AND party_type = 'department_net_profit'
            AND deleted_at IS NULL
      `);
      await client.query(`
        INSERT INTO parties (
          id, party_type, name, linked_department_id, primary_department_id,
          opening_balance, notes
        )
        SELECT gen_random_uuid(), 'department_net_profit',
               LEFT(d.name || ' Net Profit', 150), d.id, d.id,
               0, 'System-managed net profit settlement account for department ' || d.id::text
          FROM departments d
      `);
      await client.query(`
        INSERT INTO party_departments (party_id, department_id)
        SELECT p.id, p.linked_department_id
          FROM parties p
         WHERE p.party_type = 'department_net_profit'
           AND p.linked_department_id IS NOT NULL
           AND p.deleted_at IS NULL
      `);
      for (const migration of migrations) {
        await client.query(
          'INSERT INTO migrations (timestamp, name) VALUES ($1, $2)',
          [migration.timestamp, migration.name],
        );
      }
      const accounts = await client.query(`
        SELECT id::text AS id, linked_department_id::text AS "departmentId"
          FROM parties
         WHERE party_type = 'department_net_profit' AND deleted_at IS NULL
         ORDER BY linked_department_id
      `);
      const links = await client.query(`
        SELECT pd.party_id::text AS "partyId", pd.department_id::text AS "departmentId"
          FROM party_departments pd
          JOIN parties p ON p.id = pd.party_id
         WHERE p.party_type = 'department_net_profit'
           AND p.deleted_at IS NULL
         ORDER BY pd.department_id
      `);
      assert.equal(accounts.rows.length, departments.length);
      assert.equal(links.rows.length, departments.length);
      assert.deepEqual(
        accounts.rows.map((row) => row.departmentId),
        departments.map((row) => row.id).sort(),
      );
      assert.deepEqual(
        links.rows.map((row) => row.departmentId),
        departments.map((row) => row.id).sort(),
      );
      await client.query('COMMIT');
      const report = {
        appliedAt: new Date().toISOString(),
        backupDirectory: backupState.backupDirectory,
        target: verifyCopy ? 'isolated-backup-copy' : 'installed-desktop-database',
        existingRecordsChanged: false,
        newDepartmentNetProfitAccounts: accounts.rows.length,
        newPartyDepartmentLinks: links.rows.length,
        appliedMigrations: migrations,
        unrelatedPendingMigrationsRun: false,
      };
      fs.writeFileSync(
        path.join(root, 'qa-artifacts/net-profit-desktop-prerequisites.json'),
        JSON.stringify(report, null, 2),
      );
      console.log(JSON.stringify(report, null, 2));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
  } finally {
    await client.end().catch(() => {});
    execFileSync(pgCtl, ['-D', databaseDir, '-m', 'fast', '-w', 'stop'], {
      windowsHide: true,
      stdio: 'ignore',
    });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
