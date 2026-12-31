const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
const {Client}=require('../../4_Head_poltary_system/node_modules/pg');
const jwt=require('../../4_Head_poltary_system/node_modules/jsonwebtoken');
(async()=>{
 const dir=path.join(process.env.APPDATA,'4head-desktop'),password=crypto.createHash('sha256').update(`${dir}:4head-local-db`).digest('hex');
 const port=Number(fs.readFileSync(path.join(dir,'postgres-data/postmaster.pid'),'utf8').split(/\r?\n/)[3]);
 const c=new Client({host:'127.0.0.1',port,user:'postgres',password,database:'4head_local',options:'-c default_transaction_read_only=on'});
 try{
 await c.connect();const {rows:[owner]}=await c.query("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='owner' AND u.deleted_at IS NULL LIMIT 1");
 const token=jwt.sign({sub:owner.id},crypto.createHash('sha512').update(`${password}:4head-jwt`).digest('hex'),{expiresIn:'5m'});
 const log=fs.readFileSync(path.join(dir,'4head-desktop.log'),'utf8'),apiPort=[...log.matchAll(/Application is running on: http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/g)].at(-1)[1];
 const get=async route=>{const res=await fetch(`http://127.0.0.1:${apiPort}${route}`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},signal:AbortSignal.timeout(15000)});assert.equal(res.status,200);return (await res.json()).data;};

 const checks=[];const departments=await get('/departments');
 for(const [from,to,departmentId] of [['2026-09-01','2026-09-30',departments.find(d=>d.type==='SUPPLY').id],['2026-10-01','2026-10-18',null]]){
 const started=performance.now(),report=await get('/reports/day-book?from='+from+'&to='+to+(departmentId?'&departmentId='+departmentId:''));assert(!report.transactions);assert(!report.activity);assert.equal(new Set(report.parties.map(p=>p.partyId)).size,report.partyCount);
 for(const party of report.parties){const {rows:[expected]}=await c.query("SELECT COALESCE(SUM(CASE WHEN entry_date BETWEEN $1 AND $2 AND source_type<>'opening_balance' AND entry_type='debit' THEN amount ELSE 0 END),0)::text debit,COALESCE(SUM(CASE WHEN entry_date BETWEEN $1 AND $2 AND source_type<>'opening_balance' AND entry_type='credit' THEN amount ELSE 0 END),0)::text credit,COALESCE(SUM(CASE WHEN entry_type='credit' THEN amount ELSE -amount END),0)::text current FROM ledger_entries WHERE party_id=$4 AND ($3::uuid IS NULL OR department_id=$3)",[from,to,departmentId,party.partyId]);assert.equal(Number(party.periodDebit),Number(expected.debit));assert.equal(Number(party.periodCredit),Number(expected.credit));assert.equal(Number(party.currentBalance),Number(expected.current));assert.equal(BigInt(Math.round(Number(party.periodNet)*100)),BigInt(Math.round(Number(expected.credit)*100))-BigInt(Math.round(Number(expected.debit)*100)));}
 const sum=field=>report.parties.reduce((n,p)=>n+Number(p[field]),0);for(const [key,field]of [['sales','sales'],['purchases','purchases'],['paymentsReceived','paymentsReceived'],['paymentsPaid','paymentsPaid'],['periodPayable','periodPayable'],['periodReceivable','periodReceivable'],['currentPayable','overallPayable'],['currentReceivable','overallReceivable']])assert(Math.abs(Number(report.summary[key])-sum(field))<0.01);
 checks.push({from,to,parties:report.partyCount,milliseconds:Math.round(performance.now()-started)});
 }
 const result={version:require('../package.json').version,checks,passed:true};fs.writeFileSync(path.resolve(__dirname,'../../qa-artifacts/installed-day-book-summary-1.0.27.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 }finally{await c.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
