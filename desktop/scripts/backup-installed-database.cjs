const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Client } = require('../../4_Head_poltary_system/node_modules/pg');
const { capture } = require('./verify-existing-database.cjs');

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inventory(directory, base = directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? inventory(file, base) : [{ path: path.relative(base, file), bytes: fs.statSync(file).size, sha256: hash(file) }];
  });
}
async function main() {
  const userData = path.join(process.env.APPDATA, '4head-desktop');
  const source = path.join(userData, 'postgres-data');
  if (fs.existsSync(path.join(source, 'postmaster.pid'))) throw new Error('Close the desktop app and wait for PostgreSQL to stop before creating an offline backup');
  const installed = path.join(process.env.LOCALAPPDATA, 'Programs/4Head Poultry ERP');
  const version = JSON.parse(fs.readFileSync(path.join(installed, 'resources/app/package.json'))).version;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const directory = path.resolve(__dirname, '../../database-backups', 'desktop-' + version + '-before-update-' + stamp);
  const verification = path.resolve(__dirname, '../../qa-artifacts', 'desktop-backup-restore-' + stamp);
  fs.mkdirSync(directory, { recursive: true });
  fs.cpSync(source, path.join(directory, 'postgres-data'), { recursive: true, dereference: true });
  if (fs.existsSync(path.join(userData, 'uploads'))) fs.cpSync(path.join(userData, 'uploads'), path.join(directory, 'uploads'), { recursive: true });
  const files = inventory(path.join(directory, 'postgres-data'));
  for (const file of files) if (hash(path.join(source, file.path)) !== file.sha256) throw new Error('Offline backup does not match original: ' + file.path);
  fs.writeFileSync(path.join(directory, 'file-checksums.json'), JSON.stringify(files, null, 2));
  fs.cpSync(path.join(directory, 'postgres-data'), path.join(verification, 'postgres-data'), { recursive: true });
  const pgctl = path.resolve(__dirname, '../node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
  const password = crypto.createHash('sha256').update(userData + ':4head-local-db').digest('hex');
  const client = new Client({ host: '127.0.0.1', port: 55768, user: 'postgres', password, database: '4head_local', options: '-c default_transaction_read_only=on' });
  let started = false;
  try {
    execFileSync(pgctl, ['-D', path.join(verification, 'postgres-data'), '-l', path.join(verification, 'postgres.log'), '-o', '-p 55768 -h 127.0.0.1', '-w', 'start'], { windowsHide: true, stdio: 'ignore' });
    started = true;
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const baseline = await capture(client);
    await client.query('ROLLBACK');
    fs.writeFileSync(path.join(directory, 'records-before.json'), JSON.stringify(baseline, null, 2));
    const manifest = { backupDirectory: directory, verificationDirectory: verification, createdAt: new Date().toISOString(), installedVersion: version, database: '4head_local', tables: Object.keys(baseline.tables).length, records: Object.values(baseline.tables).reduce((sum, table) => sum + table.count, 0), files: files.length, allFilesMatchOriginal: true, restoredDatabaseReadable: true };
    fs.writeFileSync(path.join(directory, 'backup-manifest.json'), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.resolve(__dirname, '../../qa-artifacts/current-desktop-upgrade-backup.json'), JSON.stringify(manifest, null, 2));
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    await client.end().catch(() => {});
    if (started) execFileSync(pgctl, ['-D', path.join(verification, 'postgres-data'), '-m', 'fast', '-w', 'stop'], { windowsHide: true, stdio: 'ignore' });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
