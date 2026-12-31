const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict'),{execFileSync,fork}=require('child_process');
const {Client}=require('../../4_Head_poltary_system/node_modules/pg');
const jwt=require('../../4_Head_poltary_system/node_modules/jsonwebtoken');
const root=path.resolve(__dirname,'../..'),userData=path.join(process.env.APPDATA,'4head-desktop');
const sandbox=path.join(root,'qa-artifacts','day-book-1.0.27-clone'),data=path.join(sandbox,'postgres-data');
const pgctl=path.join(root,'desktop/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
const password=crypto.createHash('sha256').update(`${userData}:4head-local-db`).digest('hex');
let child,started=false,client;const checks=[],timings=[];
(async()=>{
 if(fs.existsSync(sandbox)&&!process.argv.includes('--reuse-clone'))throw Error('Refusing to overwrite isolated test database');
 if(!fs.existsSync(sandbox)){fs.mkdirSync(sandbox,{recursive:true});fs.cpSync(path.join(userData,'database-backups/manual-before-app-1.0.27/postgres-data'),data,{recursive:true});}
 assert(!fs.existsSync(path.join(data,'postmaster.pid')),'Clone must be from a stopped database');
 execFileSync(pgctl,['-D',data,'-l',path.join(sandbox,'postgres.log'),'-o','-p 55623 -h 127.0.0.1','-w','start'],{stdio:'ignore',windowsHide:true});started=true;
 client=new Client({host:'127.0.0.1',port:55623,user:'postgres',password,database:'4head_local'});await client.connect();
 const {rows:[owner]}=await client.query("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='owner' AND u.deleted_at IS NULL LIMIT 1");
 const secret=crypto.randomBytes(48).toString('hex'),token=jwt.sign({sub:owner.id},secret,{expiresIn:'10m'});
 child=fork(path.join(root,'4_Head_poltary_system/dist/src/main.js'),[],{cwd:path.join(root,'4_Head_poltary_system'),env:{...process.env,DB_HOST:'127.0.0.1',DB_PORT:'55623',DB_USERNAME:'postgres',DB_PASSWORD:password,DB_DATABASE:'4head_local',DB_NAME:'4head_local',JWT_SECRET:secret,PORT:'55624',PGOPTIONS:'-c default_transaction_read_only=on',NODE_ENV:'test',DESKTOP_AUTO_MIGRATE:'false',DESKTOP_SCHEMA_UPGRADE:'false',DESKTOP_AUTO_SEED:'false',NOTIFICATION_ENABLED:'false',DISABLE_EMAIL_DELIVERY:'true',TYPEORM_LOGGING:'false'},stdio:['ignore','pipe','pipe','ipc']});
 await new Promise((resolve,reject)=>{let ready=false;const timer=setTimeout(()=>reject(Error('Isolated backend startup timed out')),45000);child.stdout.on('data',d=>{fs.appendFileSync(path.join(sandbox,'backend.log'),d);if(!ready&&String(d).includes('Application is running on:')){ready=true;clearTimeout(timer);resolve();}});child.stderr.on('data',d=>fs.appendFileSync(path.join(sandbox,'backend.log'),d));child.once('exit',code=>{if(!ready){clearTimeout(timer);reject(Error(`Isolated backend exited: ${code}`));}});});
 console.log('Isolated database clone ready; desktop and local databases are not test targets');
 const request=async(method,route,body,status=200)=>{const startedAt=performance.now();const response=await fetch(`http://127.0.0.1:55624${route}`,{method,headers:{Authorization:`Bearer ${token}`,Accept:'application/json','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const result=await response.json();timings.push({route,milliseconds:Math.round(performance.now()-startedAt)});assert.equal(response.status,status,`${method} ${route}: ${JSON.stringify(result)}`);return result.data;};
 const balance=async(party,dept)=>Number((await client.query("SELECT COALESCE(SUM(CASE WHEN entry_type='credit' THEN amount ELSE -amount END),0) value FROM ledger_entries WHERE party_id=$1 AND department_id=$2",[party,dept])).rows[0].value);

 const {capture}=require('./verify-existing-database.cjs');await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL TIME ZONE 'UTC'");const before=await capture(client);await client.query('ROLLBACK');

 const checks=[];
 const departments=await request('GET','/departments');
 const sources=[['brokerage_sales','sale','sale_date','party_id',"status::text='active'",'amount_received'],['brokerage_purchases','purchase','purchase_date','party_id',"status::text='active'",'amount_paid'],['supply_sales','sale','sale_date','party_id',"status='posted'",'amount_received'],['supply_purchases','purchase','purchase_date','party_id',"status='posted'",'amount_paid'],['wastage_sales','sale','sale_date','party_id','TRUE','amount_received'],['wastage_purchases','purchase','purchase_date','party_id','TRUE','amount_paid'],['shop_sales','sale','sale_date','customer_party_id','TRUE','amount_received'],['shop_purchases','purchase','purchase_date','party_id',"status='posted'",'amount_paid']];
 for(const [from,to,dept] of [['2026-09-01','2026-09-30',departments.find(d=>d.type==='SUPPLY').id],['2026-10-01','2026-10-18',null],['2026-10-12','2026-10-12',departments.find(d=>d.type==='BROKERAGE').id]]){
  const report=await request('GET','/reports/day-book?from='+from+'&to='+to+(dept?'&departmentId='+dept:''));assert(!('transactions' in report));assert(!('activity' in report));
  const expected=new Map();for(const [table,kind,date,party,condition,settled] of sources){const {rows}=await client.query('SELECT '+party+' AS id,SUM(total_amount)::text total,SUM(quantity_kg)::text weight,SUM('+settled+')::text settled FROM '+table+' WHERE deleted_at IS NULL AND '+condition+' AND '+date+' BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR department_id=$3::uuid) AND '+party+' IS NOT NULL GROUP BY '+party,[from,to,dept]);for(const row of rows){const p=expected.get(row.id)||{sales:0,purchases:0,saleWeightKg:0,purchaseWeightKg:0,received:0,paid:0};p[kind==='sale'?'sales':'purchases']+=Number(row.total);p[kind==='sale'?'saleWeightKg':'purchaseWeightKg']+=Number(row.weight);p[kind==='sale'?'received':'paid']+=Number(row.settled);expected.set(row.id,p);}}
  assert.equal(report.partyCount,expected.size);assert.equal(new Set(report.parties.map(p=>p.partyId)).size,expected.size);
  let periodPayable=0,periodReceivable=0,currentPayable=0,currentReceivable=0;
  for(const party of report.parties){const p=expected.get(party.partyId);assert(p);for(const field of ['sales','purchases','saleWeightKg','purchaseWeightKg'])assert(Math.abs(Number(party[field])-p[field])<0.0001);
   const {rows:[balance]}=await client.query("SELECT COALESCE(SUM(CASE WHEN entry_date BETWEEN $1 AND $2 AND source_type<>'opening_balance' AND entry_type='debit' THEN amount ELSE 0 END),0)::text debit,COALESCE(SUM(CASE WHEN entry_date BETWEEN $1 AND $2 AND source_type<>'opening_balance' AND entry_type='credit' THEN amount ELSE 0 END),0)::text credit,COALESCE(SUM(CASE WHEN entry_type='credit' THEN amount ELSE -amount END),0)::text current FROM ledger_entries WHERE party_id=$4 AND ($3::uuid IS NULL OR department_id=$3)",[from,to,dept,party.partyId]);
   const {rows:payments}=await client.query("SELECT SUM(CASE WHEN entry_type='credit' THEN amount ELSE -amount END)::text net FROM ledger_entries WHERE party_id=$4 AND ($3::uuid IS NULL OR department_id=$3) AND entry_date BETWEEN $1 AND $2 AND source_type='payment' GROUP BY source_id",[from,to,dept,party.partyId]);for(const payment of payments){const amount=Number(payment.net);if(amount>0)p.received+=amount;else p.paid-=amount;}
   const net=Number(balance.credit)-Number(balance.debit);for(const [actual,value]of [[party.periodDebit,Number(balance.debit)],[party.periodCredit,Number(balance.credit)],[party.periodNet,net],[party.currentBalance,Number(balance.current)],[party.paymentsReceived,p.received],[party.paymentsPaid,p.paid]])assert(Math.abs(Number(actual)-value)<0.01);
   periodPayable+=Math.max(net,0);periodReceivable+=Math.max(-net,0);currentPayable+=Math.max(Number(balance.current),0);currentReceivable+=Math.max(-Number(balance.current),0);
  }
  for(const [key,value]of Object.entries({periodPayable,periodReceivable,currentPayable,currentReceivable}))assert(Math.abs(Number(report.summary[key])-value)<0.01);
  const abad=report.parties.find(p=>p.partyName==='Abad Fareed');if(abad&&from==='2026-09-01'){assert.equal(Number(abad.paymentsReceived),273458);assert.equal(Number(abad.periodReceivable),0);assert.equal(Number(abad.periodPayable),116925);checks.push({check:'Abad Fareed opening excluded from period movement',party:abad});}
  checks.push({from,to,departmentId:dept,parties:report.partyCount,passed:true});
 }
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL TIME ZONE 'UTC'");const after=await capture(client);await client.query('ROLLBACK');assert.deepEqual(after,before);
 const report={version:'1.0.27',checks,timings,readOnlyRecordsUnchanged:true,passed:true};fs.writeFileSync(path.join(root,'qa-artifacts/day-book-1.0.27-integration.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{
 if(child){if(child.connected)child.send({type:'shutdown'});await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},10000);child.once('exit',()=>{clearTimeout(timer);resolve();});});}
 if(client)await client.end();if(started)execFileSync(pgctl,['-D',data,'-m','fast','-w','stop'],{stdio:'ignore',windowsHide:true});
});



