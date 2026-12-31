const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
const {Client}=require('../../4_Head_poltary_system/node_modules/pg'),jwt=require('../../4_Head_poltary_system/node_modules/jsonwebtoken'),{capture}=require('./verify-existing-database.cjs');
(async()=>{
 const root=path.resolve(__dirname,'../..'),state=JSON.parse(fs.readFileSync(path.join(root,'qa-artifacts/current-desktop-upgrade-backup.json'))),before=JSON.parse(fs.readFileSync(path.join(state.backupDirectory,'records-before.json')));
 const ud=path.join(process.env.APPDATA,'4head-desktop'),resources=path.join(process.env.LOCALAPPDATA,'Programs/4Head Poultry ERP/resources');
 const version=JSON.parse(fs.readFileSync(path.join(resources,'app/package.json'))).version;assert.equal(version,'1.0.32');
 const port=Number(fs.readFileSync(path.join(ud,'postgres-data/postmaster.pid'),'utf8').split(/\r?\n/)[3]);
 const password=crypto.createHash('sha256').update(ud+':4head-local-db').digest('hex');
 const client=new Client({host:'127.0.0.1',port,user:'postgres',password,database:'4head_local',options:'-c default_transaction_read_only=on'});
 try{
 await client.connect();
 const unchanged=async()=>{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL TIME ZONE 'UTC'");const after=await capture(client,before.columns);await client.query('ROLLBACK');assert.deepEqual(after,before);};
 await unchanged();
 let apiPort; const deadline=Date.now()+120000;
 while(Date.now()<deadline){
   const log=fs.readFileSync(path.join(ud,'4head-desktop.log'),'utf8');
   const current=log.slice(log.lastIndexOf('[startup] Electron is ready'));
   const match=[...current.matchAll(/Application is running on: http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/g)].at(-1);
   if(match){apiPort=match[1];break;}
   if(current.includes('[startup:fatal]')) throw Error(current.slice(-3000));
   await new Promise(resolve=>setTimeout(resolve,500));
 }
 assert(apiPort,'Installed API startup timed out');
 const owner=(await client.query("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='owner' AND u.deleted_at IS NULL LIMIT 1")).rows[0];
 const token=jwt.sign({sub:owner.id},crypto.createHash('sha512').update(password+':4head-jwt').digest('hex'),{expiresIn:'10m'});
 const get=async route=>{const response=await fetch('http://127.0.0.1:'+apiPort+route,{headers:{Accept:'application/json',Authorization:'Bearer '+token},signal:AbortSignal.timeout(30000)});const data=await response.json();assert.equal(response.status,200,route+': '+JSON.stringify(data));return data.data;};
 const employees=await get('/employees');for(const employee of employees){const account=await get('/employees/'+employee.id+'/salary-account');assert.equal(account.employeeId,employee.id);}
 const parties=await get('/parties?limit=5');for(const party of parties.items??[]){await get('/parties/'+party.id+'/statement');}
 await get('/accounts/cash');await get('/accounts/bank');await get('/reports/day-book?from=2026-10-01&to=2026-11-04');
 const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 for(const file of ['modules/employees/employees.service.js','modules/employees/employee-account-ledger.js','modules/employees/salary-bonus-balance.js','modules/parties/parties.service.js','modules/reports/reports.service.js'])assert.equal(hash(path.join(resources,'backend/dist/src',file)),hash(path.join(root,'4_Head_poltary_system/dist/src',file)));
 assert.equal(hash(path.join(resources,'app/main.cjs')),hash(path.join(root,'desktop/main.cjs')));
 await unchanged();
 const report={version,passed:true,checkedAt:new Date().toISOString(),databasePath:path.join(ud,'postgres-data'),tables:Object.keys(before.tables).length,records:Object.values(before.tables).reduce((n,t)=>n+t.count,0),allOriginalRecordValuesUnchanged:true,migrationHistoryUnchanged:true,employeesChecked:employees.length,latestInstalledCodeMatches:true,backupDirectory:state.backupDirectory};
 fs.writeFileSync(path.join(root,'qa-artifacts/desktop-1.0.32-installed-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await client.end()}
})().catch(error=>{console.error(error.stack);process.exitCode=1});
