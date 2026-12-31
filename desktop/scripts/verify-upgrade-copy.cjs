const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict'),{execFileSync,fork}=require('child_process');
const {Client}=require('../../4_Head_poltary_system/node_modules/pg'),jwt=require('../../4_Head_poltary_system/node_modules/jsonwebtoken'),{capture}=require('./verify-existing-database.cjs');
(async()=>{
 const root=path.resolve(__dirname,'../..'),state=JSON.parse(fs.readFileSync(path.join(root,'qa-artifacts/current-desktop-upgrade-backup.json'))),data=path.join(state.verificationDirectory,'postgres-data');
 assert(path.resolve(data).startsWith(path.join(root,'qa-artifacts')+path.sep));
 const pgctl=path.join(root,'desktop/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe'),userData=path.join(process.env.APPDATA,'4head-desktop'),password=crypto.createHash('sha256').update(userData+':4head-local-db').digest('hex');
 const client=new Client({host:'127.0.0.1',port:55768,user:'postgres',password,database:'4head_local'});let started=false,child;
 try{
 execFileSync(pgctl,['-D',data,'-l',path.join(state.verificationDirectory,'postgres.log'),'-o','-p 55768 -h 127.0.0.1','-w','start'],{stdio:'ignore',windowsHide:true});started=true;await client.connect();
 const before=JSON.parse(fs.readFileSync(path.join(state.backupDirectory,'records-before.json')));
 await client.query(fs.readFileSync(path.join(root,'qa-artifacts/desktop-1.0.31-schema-only.sql'),'utf8'));
 const secret=crypto.randomBytes(48).toString('hex');const backend=path.join(state.verificationDirectory,'backend');
 fs.cpSync(path.join(root,'desktop/runtime/backend'),backend,{recursive:true});
 child=fork(path.join(backend,'dist/src/main.js'),[],{cwd:backend,env:{...process.env,NODE_PATH:path.join(backend,'modules'),NODE_ENV:'desktop',PORT:'55769',DB_HOST:'127.0.0.1',DB_PORT:'55768',DB_USERNAME:'postgres',DB_PASSWORD:password,DB_DATABASE:'4head_local',JWT_SECRET:secret,DESKTOP_FRONTEND_DIR:path.join(root,'desktop/runtime/frontend'),DESKTOP_AUTO_MIGRATE:'false',DESKTOP_SCHEMA_UPGRADE:'false',DESKTOP_AUTO_SEED:'false',NOTIFICATION_ENABLED:'false',DISABLE_EMAIL_DELIVERY:'true',TYPEORM_LOGGING:'false',PGOPTIONS:'-c default_transaction_read_only=on',UPLOAD_DIR:path.join(state.verificationDirectory,'uploads')},stdio:['ignore','pipe','pipe','ipc']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('API startup timeout')),45000);child.stdout.on('data',d=>{fs.appendFileSync(path.join(state.verificationDirectory,'latest-backend.log'),d);if(String(d).includes('Application is running on:')){clearTimeout(timer);resolve();}});child.stderr.on('data',d=>fs.appendFileSync(path.join(state.verificationDirectory,'latest-backend.log'),d));child.once('exit',code=>{clearTimeout(timer);reject(Error('API exited '+code));});});
 const owner=(await client.query("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='owner' AND u.deleted_at IS NULL LIMIT 1")).rows[0];const token=jwt.sign({sub:owner.id},secret,{expiresIn:'5m'});
 const get=async route=>{const response=await fetch('http://127.0.0.1:55769'+route,{headers:{Accept:'application/json',Authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)});const result=await response.json();assert.equal(response.status,200,route+': '+JSON.stringify(result));return result.data;};
 const employees=await get('/employees'),parties=await get('/parties?limit=10');let accountChecks=0;
 for(const employee of employees.slice(0,5)){const account=await get('/employees/'+employee.id+'/salary-account');assert.equal(account.employeeId,employee.id);accountChecks++;}
 await get('/accounts/cash');await get('/accounts/bank');await get('/reports/day-book?from=2026-10-01&to=2026-11-04');
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL TIME ZONE 'UTC'");const after=await capture(client,before.columns);await client.query('ROLLBACK');assert.deepEqual(after,before);
 const report={passed:true,target:'Restored backup copy only',schemaAdditions:['employees.party_id (NULL)','salary_runs.party_offset_amount (0)'],allOriginalRecordsAndFieldsUnchanged:true,automaticMigrationsAndSeeds:false,employeeAccountsChecked:accountChecks,tables:Object.keys(before.tables).length,records:Object.values(before.tables).reduce((n,t)=>n+t.count,0)};
 fs.writeFileSync(path.join(root,'qa-artifacts/desktop-1.0.31-copy-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{if(child){if(child.connected)child.send({type:'shutdown'});await new Promise(resolve=>{const t=setTimeout(()=>{child.kill();resolve()},10000);child.once('exit',()=>{clearTimeout(t);resolve()})});}await client.end().catch(()=>{});if(started)execFileSync(pgctl,['-D',data,'-m','fast','-w','stop'],{stdio:'ignore',windowsHide:true});}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
