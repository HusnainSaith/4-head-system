// Never mutate or start the installed database. Verify a separate offline copy.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const assert = require('assert/strict');
const { execFileSync } = require('child_process');
const { Client } = require('../../4_Head_poltary_system/node_modules/pg');
const { capture } = require('./verify-existing-database.cjs');
const root = path.resolve(__dirname, '../..');
const userData = path.join(process.env.APPDATA, '4head-desktop');
const original = path.join(userData, 'postgres-data');
const folder = path.join(root, 'qa-artifacts/investor-statement-1.0.33-verification');
const fileHash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inventory(directory, base = directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    const file = path.join(directory, item.name);
    return item.isDirectory() ? inventory(file, base) : [{ path: path.relative(base, file), bytes: fs.statSync(file).size, sha256: fileHash(file) }];
  });
}
async function main() {
  assert(!fs.existsSync(path.join(original, 'postmaster.pid')), 'Close ERP before offline verification');
  if (process.argv.includes('--after')) {
    const before = JSON.parse(fs.readFileSync(path.join(folder, 'database-files-before.json')));
    assert.deepEqual(inventory(original), before, 'Installed database files changed');
    const records = JSON.parse(fs.readFileSync(path.join(folder, 'record-verification.json')));
    const installed = path.join(process.env.LOCALAPPDATA, 'Programs/4Head Poultry ERP/resources');
    assert.equal(JSON.parse(fs.readFileSync(path.join(installed, 'app/package.json'))).version, '1.0.33');
    const expected = path.join(root, 'desktop/release/win-unpacked/resources');
    for (const subdir of ['backend/dist', 'frontend', 'app']) {
      const manifest = inventory(path.join(expected, subdir));
      for (const file of manifest) assert.equal(fileHash(path.join(installed, subdir, file.path)), file.sha256, `Installed code mismatch: ${subdir}/${file.path}`);
    }
    const report = { version: '1.0.33', ...records, databaseFilesByteIdentical: true, installedCodeMatchesPackage: true, desktopMutationTestsRun: false };
    fs.writeFileSync(path.join(folder, 'final-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    return;
  }
  assert(!fs.existsSync(folder) || process.argv.includes('--resume'), 'Preserve existing verification artifacts');
  fs.mkdirSync(folder, { recursive: true });
  if (!process.argv.includes('--resume')) fs.writeFileSync(path.join(folder, 'database-files-before.json'), JSON.stringify(inventory(original)));
  const clone = path.join(folder, 'postgres-data');
  if (!process.argv.includes('--resume')) fs.cpSync(original, clone, { recursive: true });
  const pgctl = path.join(root, 'desktop/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
  let started = false, client;
  try {
    execFileSync(pgctl, ['-D', clone, '-l', path.join(folder, 'postgres.log'), '-o', '-p 55633 -h 127.0.0.1', '-w', 'start'], { windowsHide: true, stdio: 'ignore' });
    started = true;
    client = new Client({ host: '127.0.0.1', port: 55633, user: 'postgres', database: '4head_local', password: crypto.createHash('sha256').update(userData + ':4head-local-db').digest('hex'), options: '-c default_transaction_read_only=on' });
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const baseline = JSON.parse(fs.readFileSync(path.join(root, 'qa-artifacts/investor-edit-delete-before.json')));
    const actual = await capture(client, baseline.columns);
    const changedTables = Object.keys(baseline.tables).filter(t => JSON.stringify(actual.tables[t]) !== JSON.stringify(baseline.tables[t]));
    assert(changedTables.every(t => t === 'refresh_tokens'), 'Business records changed since initial baseline');
    let authenticationChange = null;
    if (changedTables.includes('refresh_tokens')) {
      const records = (await client.query('SELECT row_to_json(t)::text AS record FROM refresh_tokens t ORDER BY created_at DESC')).rows.map(({ record }) => {
        const value = JSON.parse(record);
        return JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])));
      });
      const hash = value => crypto.createHash('sha256').update(value).digest('hex');
      const onlyLatestAdded = actual.tables.refresh_tokens.count === baseline.tables.refresh_tokens.count + 1 && hash(records.slice(1).sort().join('\n')) === baseline.tables.refresh_tokens.sha256;
      authenticationChange = { beforeCount: baseline.tables.refresh_tokens.count, afterCount: actual.tables.refresh_tokens.count, onlyLatestAdded };
    }
    await client.query('ROLLBACK');
    const result = { tables: Object.keys(actual.tables).length, records: Object.values(actual.tables).reduce((sum, t) => sum + t.count, 0), changedTablesSinceTaskStart: changedTables, businessRecordsUnchanged: true, authenticationChange, verificationTarget: 'Isolated offline copy; installed database never started' };
    fs.writeFileSync(path.join(folder, 'record-verification.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally {
    if (client) await client.end();
    if (started) execFileSync(pgctl, ['-D', clone, '-m', 'fast', '-w', 'stop'], { windowsHide: true, stdio: 'ignore' });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
