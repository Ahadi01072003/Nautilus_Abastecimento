// Notificações · ganchos da OS (lançada, cancelada, impacto que pausa) e do Abastecimento (solicitação, agendamento, estoque mínimo).
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {mutate} from '../lib/service';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {cancelOrder} from '../lib/cancel';
import {operationMutate} from '../lib/operation';
import {listAlerts} from '../lib/alerts';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,planner:Member,operator:Member,operatorB:Member,fueler:Member,requester:Member,scheduler:Member;
let flow:string,org:string,orgOther:string,loc:string,catImpact:string;
const key=()=>crypto.randomUUID();
const at=(day:number,h:number)=>new Date(Date.UTC(2033,1,day,h+3)).toISOString();
const ops=(path:string,b:Row,who:Member=operator)=>operationMutate('ops/'+path,{operationKey:key(),...b},who) as Promise<Row>;
const alertsOf=(type:string)=>db.all<Row>('SELECT * FROM alerts WHERE type=? ORDER BY created_at',type);
const receipts=async(alertId:string)=>(await db.all<{member_id:string}>('SELECT member_id FROM alert_receipts WHERE alert_id=?',alertId)).map(r=>r.member_id);
const withCaps=async(who:Member,caps:string[],profile:string)=>{await db.run('UPDATE members SET capabilities=?::text[] WHERE id=?',caps,who.id);return {...who,profile,capabilities:caps} as Member;};
const ddmm=(d:number)=>`${String(d).padStart(2,'0')}/02`;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 planner=await withCaps(await addMember(db,'planner'),['planejamento'],'planner');
 operator=await addMember(db,'operator');
 operatorB=await addMember(db,'operator');
 fueler=await addMember(db,'fueler');
 requester=await withCaps(await addMember(db,'operator'),['operacao','abastecimento'],'operator');
 scheduler=await withCaps(await addMember(db,'planner'),['planejamento','abastecimento'],'planner');
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 orgOther=(await reg('orgs',{name:'Outro cliente',acronym:'OUT',category:'cliente',color:'#7A2B5F'})).id;
 await db.run("UPDATE members SET org_scope=ARRAY[?]::text[] WHERE id=?",orgOther,operatorB.id);
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 catImpact=(await reg('categories',{kind:'impacto',name:'Atraso de material'})).id;
 flow=(await flowsMutate('flows/save',{code:'MOV',name:'Movimentação',steps:[{key:'prep-0001',name:'Preparação'}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});

let day=1;
// `hourStart`: início com hora (como grava o Comercial); sem ele, o planejamento por dia.
async function launch(launchKey=key(),hourStart?:string){
 const d=day++;
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(d,7),plannedEnd:at(d,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(d,8),plannedEnd:at(d,10),needs:[],equipmentIds:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 if(hourStart){// Como o Comercial: plano e etapas com hora (o planejamento por dia grava 00h).
 await db.run('UPDATE plans SET planned_start=?,planned_end=? WHERE id=?',hourStart,at(d,18),id);
 await db.run('UPDATE plan_steps SET planned_start=?,planned_end=? WHERE plan_id=? AND included=1',hourStart,at(d,18),id);}
 const r=await planningMutate('planning/launch',{id,version:v,launchKey},planner) as {workOrderId:string;number:number};
 return {...r,plan:id,start:at(d,7)};
}

test('OS lançada avisa o Operador da organização e não o Planejador que lançou',async()=>{
 const {workOrderId,number}=await launch();
 const [a,...rest]=await db.all<Row>("SELECT * FROM alerts WHERE type='os_lancada' AND refs->>'os'=?",workOrderId);
 assert.equal(rest.length,0);
 assert.equal(a.dedupe_key,'os_lancada:'+workOrderId);
 assert.equal(a.title,`OS ${String(number).padStart(6,'0')} lançada`);
 assert.equal(a.detail,`Movimentação · OPS · início ${ddmm(1)}`);
 assert.equal(a.org_id,org);assert.equal(a.actor_id,planner.id);
 const who=await receipts(a.id);
 assert.ok(who.includes(operator.id),'Operador sem escopo recebe');
 assert.ok(!who.includes(operatorB.id),'Operador com escopo de outra organização não recebe');
 assert.ok(!who.includes(planner.id),'quem lançou não recebe');
 const mine=(await listAlerts(operator)).items.find(i=>i.id===a.id)!;
 assert.deepEqual(mine.link,{view:'op-os',os:workOrderId});
 assert.ok(!(await listAlerts(operatorB)).items.some(i=>i.id===a.id));
});

test('OS com início por hora mostra dd/mm HH:mm',async()=>{
 const d=day;
 const {workOrderId}=await launch(key(),at(d,8));
 const [a]=await db.all<Row>("SELECT * FROM alerts WHERE type='os_lancada' AND refs->>'os'=?",workOrderId);
 assert.equal(a.detail,`Movimentação · OPS · início ${ddmm(d)} 08:00`);
});

test('lançar de novo (mesma chave de lançamento) não duplica',async()=>{
 const first=await launch(),before=(await alertsOf('os_lancada')).length;
 const again=await planningMutate('planning/launch',{id:first.plan,version:0,launchKey:first.workOrderId},planner) as Row;
 assert.equal(again.repeated,true);
 assert.equal((await alertsOf('os_lancada')).length,before);
 assert.equal((await db.all("SELECT 1 FROM alerts WHERE dedupe_key=?",'os_lancada:'+first.workOrderId)).length,1);
});

test('OS cancelada avisa Operador e Gestão, não quem cancelou',async()=>{
 const {workOrderId,number}=await launch();
 const w=(await db.first<Row>('SELECT version FROM work_orders WHERE id=?',workOrderId))!;
 await cancelOrder({workOrderId,version:w.version,reason:'Cliente adiou'},planner);
 const [a]=await db.all<Row>("SELECT * FROM alerts WHERE type='os_cancelada' AND refs->>'os'=?",workOrderId);
 assert.equal(a.title,`OS ${String(number).padStart(6,'0')} cancelada`);
 assert.equal(a.detail,'Movimentação · OPS · motivo: Cliente adiou');
 assert.equal(a.org_id,org);
 const who=await receipts(a.id);
 assert.ok(who.includes(operator.id)&&who.includes(manager.id));
 assert.ok(!who.includes(planner.id)&&!who.includes(operatorB.id));
 assert.deepEqual(JSON.parse(JSON.stringify(a.refs)),{os:workOrderId});
});

test('impacto que pausa a OS avisa a Gestão e o Planejador; impacto sem pausa não avisa',async()=>{
 const {workOrderId,number}=await launch();
 const prep=(await db.first<Row>("SELECT id FROM os_steps WHERE work_order_id=?",workOrderId))!;
 await ops('start',{stepId:prep.id});
 const before=(await alertsOf('os_impacto')).length;
 await ops('note',{stepId:prep.id,kind:'impacto',categoryId:catImpact,description:'Só um atraso'});
 assert.equal((await alertsOf('os_impacto')).length,before,'impacto sem pausa não avisa');
 const r=await ops('note',{stepId:prep.id,kind:'impacto',pausesOs:true,categoryId:catImpact,description:'Material não chegou'});
 const [a,...rest]=await db.all<Row>("SELECT * FROM alerts WHERE type='os_impacto' AND refs->>'os'=?",workOrderId);
 assert.equal(rest.length,0);
 assert.equal(a.dedupe_key,'os_impacto:'+r.id);
 assert.equal(a.title,`OS ${String(number).padStart(6,'0')} pausada por impacto`);
 assert.equal(a.detail,'Movimentação · OPS · Atraso de material: Material não chegou');
 assert.equal(a.refs.occurrence,r.id);assert.equal(a.refs.os,workOrderId);
 assert.equal(a.org_id,org);assert.equal(a.actor_id,operator.id);
 const who=await receipts(a.id);
 assert.ok(who.includes(manager.id)&&who.includes(planner.id));
 assert.ok(!who.includes(operator.id)&&!who.includes(operatorB.id));
});

test('abastecimento: solicitação avisa quem agenda; agendamento avisa o Abastecedor; estoque mínimo avisa só a Gestão',async()=>{
 await mutate('stock',{operationKey:key(),fuelId:'diesel',quantity:500,reason:'Carga inicial'},manager);
 const id=(await mutate('appointments',{operationKey:key(),equipmentId:'eq1',fuelId:'diesel',hourmeter:102.5},requester) as {id:string}).id;
 const [req]=await alertsOf('abast_solicitacao');
 assert.equal(req.dedupe_key,'abast_solicitacao:'+id);
 assert.equal(req.title,'Nova solicitação de abastecimento');
 assert.equal(req.detail,`EMP-01 · Diesel · por ${requester.name}`);
 assert.equal(req.refs.appointment,id);
 let who=await receipts(req.id);
 assert.ok(who.includes(manager.id)&&who.includes(scheduler.id));
 assert.ok(!who.includes(requester.id)&&!who.includes(fueler.id));

 const when=new Date(Date.now()+7200000).toISOString();
 await mutate('appointments/schedule',{id,version:0,scheduledAt:when},scheduler);
 const [ag]=await alertsOf('abast_agendado');
 assert.equal(ag.dedupe_key,`abast_agendado:${id}:1`);
 assert.equal(ag.title,'Abastecimento agendado');
 assert.match(ag.detail,/^EMP-01 · Diesel · \d\d\/\d\d \d\d:\d\d$/);
 assert.equal(ag.refs.appointment,id);
 who=await receipts(ag.id);
 assert.ok(who.includes(fueler.id)&&!who.includes(scheduler.id)&&!who.includes(requester.id));

 // O abastecimento leva o saldo (500 L) abaixo do mínimo (100 L): abre a reposição e avisa só a Gestão.
 await mutate('supplies',{operationKey:key(),appointmentId:id,equipmentId:'eq1',fuelId:'diesel',operatorId:'op1',quantity:450,occurredAt:new Date().toISOString(),hourmeter:103,hourmeterEnd:104},fueler);
 const [min,...rest]=await alertsOf('estoque_minimo');
 assert.equal(rest.length,0);
 const rq=(await db.first<Row>("SELECT id FROM requests WHERE fuel_id='diesel'"))!;
 assert.equal(min.dedupe_key,'estoque_minimo:'+rq.id);
 assert.equal(min.title,'Diesel no estoque mínimo');
 assert.equal(min.detail,'Saldo 50 L · mínimo 100 L');
 assert.equal(min.refs.request,rq.id);
 who=await receipts(min.id);
 assert.deepEqual(who,[manager.id]);
});

test('erro no aviso não derruba a ação: o cancelamento passa, sem aviso',async()=>{
 const {workOrderId}=await launch();
 const w=(await db.first<Row>('SELECT version FROM work_orders WHERE id=?',workOrderId))!;
 await db.run('ALTER TABLE alert_receipts RENAME TO alert_receipts_off');
 const log=console.error,logged:string[]=[];console.error=(...a:unknown[])=>{logged.push(a.join(' '))};
 try{await cancelOrder({workOrderId,version:w.version,reason:'Sem aviso'},planner)}
 finally{console.error=log;await db.run('ALTER TABLE alert_receipts_off RENAME TO alert_receipts')}
 assert.equal((await db.first<Row>('SELECT status FROM work_orders WHERE id=?',workOrderId))!.status,'cancelada');
 assert.equal((await db.all("SELECT 1 FROM alerts WHERE dedupe_key=?",'os_cancelada:'+workOrderId)).length,0,'o aviso parcial foi desfeito');
 assert.ok(logged.some(l=>l.includes('[alertas]')&&l.includes('os_cancelada')),'o erro foi registrado no log');
});
