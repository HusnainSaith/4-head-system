const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('../../4_Head_poltary_system/node_modules/pg');
const jwt = require('../../4_Head_poltary_system/node_modules/jsonwebtoken');
const { capture } = require('./verify-existing-database.cjs');

const root = path.resolve(__dirname, '../..');
const userData = path.join(process.env.APPDATA, '4head-desktop');
const migrationsToAllow = new Set([
  'AddDepartmentNetProfitPartyType1791600000000',
  'CreateDepartmentNetProfitAccounts1791700000000',
]);
const quote = (identifier) => `"${identifier.replaceAll('"', '""')}"`;
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');

function fingerprint(records) {
  const canonical = records
    .map((record) => {
      const value = typeof record === 'string' ? JSON.parse(record) : record;
      return JSON.stringify(Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])));
    })
    .sort();
  return {
    count: canonical.length,
    sha256: hash(canonical.join('\n')),
  };
}

async function filteredFingerprint(client, table, columns, where) {
  const result = await client.query(
    `SELECT row_to_json(t)::text AS record FROM (
       SELECT ${columns.map(quote).join(', ')} FROM public.${quote(table)} ${where}
     ) t`,
  );
  return fingerprint(result.rows.map((row) => row.record));
}

function treeHashes(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return treeHashes(fullPath).map((file) => ({ ...file, path: path.join(entry.name, file.path) }));
    return [{ path: entry.name, sha256: hash(fs.readFileSync(fullPath)) }];
  }).sort((left, right) => left.path.localeCompare(right.path));
}

async function waitForApiPort() {
  const logPath = path.join(userData, '4head-desktop.log');
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (fs.existsSync(logPath)) {
      const log = fs.readFileSync(logPath, 'utf8');
      const current = log.slice(log.lastIndexOf('[startup] Electron is ready'));
      const match = [...current.matchAll(/Application is running on: http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/g)].at(-1);
      if (match) return Number(match[1]);
      if (current.includes('[startup:fatal]')) throw new Error(current.slice(-3000));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Installed desktop API did not become ready');
}

async function main() {
  const backupState = JSON.parse(
    fs.readFileSync(path.join(root, 'qa-artifacts/current-desktop-upgrade-backup.json'), 'utf8'),
  );
  const baseline = JSON.parse(
    fs.readFileSync(path.join(backupState.backupDirectory, 'records-before.json'), 'utf8'),
  );
  const installedRoot = path.join(process.env.LOCALAPPDATA, 'Programs/4Head Poultry ERP');
  const resources = path.join(installedRoot, 'resources');
  const version = JSON.parse(fs.readFileSync(path.join(resources, 'app/package.json'), 'utf8')).version;
  assert.equal(version, '1.0.37');
  assert.deepEqual(
    treeHashes(path.join(resources, 'backend/dist')),
    treeHashes(path.join(root, '4_Head_poltary_system/dist')),
    'Installed backend files differ from the local build',
  );
  assert.deepEqual(
    treeHashes(path.join(resources, 'frontend')),
    treeHashes(path.join(root, '4Head_frontend/dist')),
    'Installed frontend files differ from the local build',
  );
  assert.equal(
    hash(fs.readFileSync(path.join(resources, 'app/main.cjs'))),
    hash(fs.readFileSync(path.join(root, 'desktop/main.cjs'))),
  );

  const portFile = path.join(userData, 'postgres-data/postmaster.pid');
  const port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[3]);
  const password = crypto.createHash('sha256').update(`${userData}:4head-local-db`).digest('hex');
  const client = new Client({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: '4head_local',
    options: '-c default_transaction_read_only=on',
  });
  let databaseSummary;
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const after = await capture(client, baseline.columns);
    for (const [table, beforeFingerprint] of Object.entries(baseline.tables)) {
      if (['parties', 'party_departments', 'migrations'].includes(table)) continue;
      assert.deepEqual(after.tables[table], beforeFingerprint, `Existing records changed in ${table}`);
    }

    assert.deepEqual(
      await filteredFingerprint(client, 'parties', baseline.columns.parties, "WHERE party_type::text <> 'department_net_profit'"),
      baseline.tables.parties,
      'A pre-existing party row changed',
    );
    assert.deepEqual(
      await filteredFingerprint(
        client,
        'party_departments',
        baseline.columns.party_departments,
        "WHERE party_id NOT IN (SELECT id FROM parties WHERE party_type::text='department_net_profit')",
      ),
      baseline.tables.party_departments,
      'A pre-existing party department link changed',
    );
    assert.deepEqual(
      await filteredFingerprint(
        client,
        'migrations',
        baseline.columns.migrations,
        `WHERE name NOT IN (${[...migrationsToAllow].map((name) => `'${name}'`).join(',')})`,
      ),
      baseline.tables.migrations,
      'Pre-existing migration history changed',
    );

    const departments = (await client.query('SELECT id::text AS id, name FROM departments ORDER BY id')).rows;
    const accounts = (await client.query(`
      SELECT p.id::text AS id, p.name, p.linked_department_id::text AS "departmentId",
             p.primary_department_id::text AS "primaryDepartmentId", p.opening_balance::text AS "openingBalance"
        FROM parties p
       WHERE p.party_type::text='department_net_profit' AND p.deleted_at IS NULL
       ORDER BY p.linked_department_id
    `)).rows;
    assert.equal(accounts.length, departments.length);
    assert.deepEqual(accounts.map((account) => account.departmentId), departments.map((department) => department.id));
    for (const account of accounts) {
      const department = departments.find((item) => item.id === account.departmentId);
      assert.equal(account.name, `${department.name} Net Profit`);
      assert.equal(account.primaryDepartmentId, department.id);
      assert.equal(Number(account.openingBalance), 0);
    }
    const links = (await client.query(`
      SELECT pd.party_id::text AS "partyId", pd.department_id::text AS "departmentId"
        FROM party_departments pd
        JOIN parties p ON p.id=pd.party_id
       WHERE p.party_type::text='department_net_profit' AND p.deleted_at IS NULL
       ORDER BY pd.department_id
    `)).rows;
    assert.equal(links.length, departments.length);
    assert.deepEqual(links.map((link) => link.departmentId), departments.map((department) => department.id));
    const enumValue = await client.query(
      "SELECT EXISTS (SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid WHERE t.typname='parties_party_type_enum' AND e.enumlabel='department_net_profit') AS present",
    );
    const index = await client.query(
      "SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='parties_department_net_profit_unique') AS present",
    );
    assert.equal(enumValue.rows[0].present, true);
    assert.equal(index.rows[0].present, true);
    const applied = (await client.query(
      'SELECT timestamp::text AS timestamp, name FROM migrations WHERE name = ANY($1::text[]) ORDER BY timestamp',
      [[...migrationsToAllow]],
    )).rows;
    assert.equal(applied.length, 2);
    databaseSummary = {
      originalTablesChecked: Object.keys(baseline.tables).length,
      originalRecordsPreserved: baseline.records ?? Object.values(baseline.tables).reduce((sum, item) => sum + item.count, 0),
      addedDepartmentNetProfitAccounts: accounts.length,
      addedDepartmentLinks: links.length,
      addedMigrationHistoryRows: applied.length,
      preExistingRecordsChanged: false,
    };
    await client.query('ROLLBACK');

    const owner = (await client.query(
      "SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='owner' AND u.deleted_at IS NULL LIMIT 1",
    )).rows[0];
    assert(owner, 'Owner user is unavailable for read-only endpoint verification');
    const token = jwt.sign(
      { sub: owner.id },
      crypto.createHash('sha512').update(`${password}:4head-jwt`).digest('hex'),
      { expiresIn: '10m' },
    );
    const apiPort = await waitForApiPort();
    const get = async (route) => {
      const response = await fetch(`http://127.0.0.1:${apiPort}${route}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      });
      const body = await response.json();
      assert.equal(response.status, 200, `${route}: ${JSON.stringify(body)}`);
      return body.data;
    };
    const reportRoutes = {
      Brokerage: ['/brokerage/reports/profit-loss', (data) => data.netProfit],
      'Fresh Chicken Shop': ['/shop/reports/profit-loss', (data) => data.netProfit],
      Supply: ['/supply/reports/profit-loss', (data) => data.externalOnly.netProfit],
      Wastage: ['/wastage/reports/profit-loss', (data) => data.netProfit],
    };
    const reportResults = [];
    for (const account of accounts) {
      const statement = await get(`/parties/${account.id}/statement`);
      const department = departments.find((item) => item.id === account.departmentId);
      const [route, valueFromReport] = reportRoutes[department.name];
      const report = await get(route);
      const reportBalance = valueFromReport(report);
      assert.equal(Number(reportBalance).toFixed(2), Number(statement.closingBalance).toFixed(2));
      reportResults.push({ department: department.name, balance: statement.closingBalance, reportMatchesStatement: true });
    }

    const output = {
      version,
      passed: true,
      checkedAt: new Date().toISOString(),
      backupDirectory: backupState.backupDirectory,
      database: databaseSummary,
      reports: reportResults,
      installedBackendAndFrontendMatchLocalBuild: true,
    };
    fs.writeFileSync(path.join(root, 'qa-artifacts/desktop-1.0.37-installed-verification.json'), JSON.stringify(output, null, 2));
    console.log(JSON.stringify(output, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
