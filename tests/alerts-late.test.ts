// Notificações · etapa ou OS em atraso: checagem curta (passou do fim planejado sem concluir), um aviso por etapa e fim, estreia sem rajada, trava e intervalo.
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {revisionMutate} from '../lib/revision';
import {runLateCheck,lateCheckIfDue,resetLateBrake} from '../lib/alert-jobs';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,planner:Member,operator:Member;
let flow:string,org:string,loc:string;
const key=()=>crypto.randomUUID();
const at=(day:number,h:number,m=0)=>new Date(Date.UTC(2033,1,day,h+3,m)).toISOString();
const plus=(t:string|Date,ms:number)=>new Date(+new Date(t)+ms);
const MIN=60000,H=3600000;
const withCaps=async(who:Member,caps:string[],profile:string)=>{await db.run('UPDATE members SET capabilities=?::text[] WHERE id=?',caps,who.id);return {...who,profile,capabilities:caps} as Member;};
const lates=(os:string)=>db.all<Row>("SELECT * FROM alerts WHERE type='os_atraso' AND refs->>'os'=? ORDER BY created_at",os);
const seen=(os:string)=>db.all<Row>('SELECT l.* FROM alert_step_late_seen l JOIN os_steps s ON s.id=l.os_step_id WHERE s.work_order_id=?',os);
const receipts=async(alertId:string)=>(await db.all<{member_id:string}>('SELECT member_id FROM alert_receipts WHERE alert_id=?',alertId)).map(r=>r.member_id);

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 planner=await withCaps(await addMember(db,'planner'),['planejamento'],'planner');
 operator=await addMember(db,'operator');
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 flow=(await flowsMutate('flows/save',{code:'MOV',name:'Movimentação',steps:[{key:'prep-0001',name:'Preparação'}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});
beforeEach(async()=>{resetLateBrake();await db.run('DELETE FROM alert_step_late_seen');await db.run('DELETE FROM alerts');});

let day=1;
/** OS lançada num dia próprio; com `hourEnd` a etapa termina às `hourEnd` h (como o Comercial grava), sem ele o planejamento é por dia (fim 00h do dia seguinte). */
async function launch(hourEnd?:number,sameDay?:number,endMin=0){
 const d=sameDay??day++;
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(d,7),plannedEnd:at(d,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(d,8),plannedEnd:at(d,10),needs:[],equipmentIds:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 if(hourEnd!=null)await db.run('UPDATE plan_steps SET planned_start=?,planned_end=? WHERE plan_id=? AND included=1',at(d,6),at(d,hourEnd,endMin),id);
 const r=await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string;number:number};
 const step=(await db.first<{id:string;planned_end:string}>('SELECT s.id,ps.planned_end FROM os_steps s JOIN plan_steps ps ON ps.id=s.plan_step_id WHERE s.work_order_id=?',r.workOrderId))!;
 return {...r,plan:id,d,stepId:step.id,end:step.planned_end};
}
async function launchFree(){
 const d=day++;
 const {id}=await planningMutate('planning/create-free',{},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,title:'Remoção de sucata',orgId:org,locationId:loc,plannedStart:at(d,8),plannedEnd:at(d,17),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:null,plannedEnd:null,needs:[],equipmentIds:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 const r=await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string;number:number};
 const step=(await db.first<{id:string;planned_end:string}>('SELECT s.id,ps.planned_end FROM os_steps s JOIN plan_steps ps ON ps.id=s.plan_step_id WHERE s.work_order_id=?',r.workOrderId))!;
 return {...r,d,stepId:step.id,end:step.planned_end};
}
const num=(n:number)=>'OS '+String(n).padStart(6,'0');

test('etapa vencida avisa uma vez',async()=>{
 const o=await launch(18);
 const r=await runLateCheck(plus(o.end,MIN));
 assert.equal(r.ran,true);assert.ok(r.alerted>=1);
 const [a,...rest]=await lates(o.workOrderId);
 assert.equal(rest.length,0);
 assert.equal(a.title,`Etapa “Preparação” da ${num(o.number)} em atraso`);
 assert.equal(a.detail,`Movimentação · OPS · previsto até ${String(o.d).padStart(2,'0')}/02 18:00 · não iniciada`);
 assert.equal(a.dedupe_key,`os_atraso:${o.stepId}:${o.end}`);
 assert.equal(a.actor_id,null);assert.equal(a.org_id,org);
 const who=await receipts(a.id);
 for(const m of [planner,operator,manager])assert.ok(who.includes(m.id),'recebe: '+m.profile);
 assert.deepEqual((await seen(o.workOrderId)).map(s=>s.alert_id),[a.id]);
 await runLateCheck(plus(o.end,2*MIN));
 assert.equal((await lates(o.workOrderId)).length,1,'segunda chamada não cria outro');
});

test('no fim exato não é atraso',async()=>{
 const o=await launch(18);
 await runLateCheck(new Date(o.end));
 assert.equal((await lates(o.workOrderId)).length,0);
 assert.equal((await seen(o.workOrderId)).length,0);
});

test('OS livre (etapa única) avisa como OS',async()=>{
 const o=await launchFree();
 await runLateCheck(plus(o.end,MIN));
 const [a]=await lates(o.workOrderId);
 assert.equal(a.title,`${num(o.number)} em atraso`);
 assert.match(a.detail,/^Remoção de sucata · OPS · previsto até /);
 assert.match(a.detail,/ · não iniciada$/);
});

test('plano por dia mostra só o dia',async()=>{
 const o=await launch();
 await runLateCheck(plus(o.end,MIN));
 const [a]=await lates(o.workOrderId);
 assert.equal(a.detail,`Movimentação · OPS · previsto até ${String(o.d).padStart(2,'0')}/02 · não iniciada`);
});

test('a situação aparece no detalhe: em execução, pausada e bloqueada',async()=>{
 const want:[string,string][]=[['em_execucao','em execução'],['pausada','pausada'],['bloqueada','bloqueada']];
 for(const [status,text] of want){
  const o=await launch(18);
  await db.run('UPDATE os_steps SET status=? WHERE id=?',status,o.stepId);
  await runLateCheck(plus(o.end,MIN));
  assert.match((await lates(o.workOrderId))[0].detail,new RegExp(' · '+text+'$'),status);
 }
});

test('concluída, dispensada, cancelada, OS cancelada ou realizada não avisam',async()=>{
 const cases:[string,(o:{stepId:string;workOrderId:string})=>Promise<unknown>][]=[
  ['concluida',o=>db.run("UPDATE os_steps SET status='concluida' WHERE id=?",o.stepId)],
  ['dispensada',o=>db.run("UPDATE os_steps SET status='dispensada' WHERE id=?",o.stepId)],
  ['OS cancelada',o=>db.run("UPDATE work_orders SET status='cancelada' WHERE id=?",o.workOrderId)],
  ['OS concluída',o=>db.run("UPDATE work_orders SET status='concluida' WHERE id=?",o.workOrderId)],
  ['OS realizada',o=>db.run("UPDATE work_orders SET origin='realizada' WHERE id=?",o.workOrderId)],
 ];
 for(const [name,fn] of cases){
  const o=await launch(18);await fn(o);
  await runLateCheck(plus(o.end,MIN));
  assert.equal((await lates(o.workOrderId)).length,0,name);
  assert.equal((await seen(o.workOrderId)).length,0,name+': nem marca como visto');
 }
});

test('estreia: atraso com mais de 24 h não avisa e fica visto',async()=>{
 const o=await launch(18);
 const now=plus(o.end,25*H);
 await runLateCheck(now);
 assert.equal((await lates(o.workOrderId)).length,0);
 const s=await seen(o.workOrderId);
 assert.equal(s.length,1);assert.equal(s[0].alert_id,null);assert.equal(s[0].planned_end,o.end);
 await runLateCheck(plus(now,MIN));
 assert.equal((await lates(o.workOrderId)).length,0,'nova chamada também não avisa');
});

test('OS revista com novo fim vencido avisa de novo; sem mudança, nada',async()=>{
 const o=await launch(18);
 await runLateCheck(plus(o.end,MIN));
 assert.equal((await lates(o.workOrderId)).length,1);
 // Revisão de verdade: a etapa da OS passa para a do plano novo, com outro fim (planejamento por dia).
 const {id}=await revisionMutate('planning/revision/start',{workOrderId:o.workOrderId},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(o.d,7),plannedEnd:at(o.d+2,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(o.d,8),plannedEnd:at(o.d+2,10),needs:[],equipmentIds:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 await revisionMutate('planning/revision/launch',{id,version:v,launchKey:key(),reason:'Novo prazo'},planner);
 const novo=(await db.first<{planned_end:string}>('SELECT ps.planned_end FROM os_steps s JOIN plan_steps ps ON ps.id=s.plan_step_id WHERE s.id=?',o.stepId))!.planned_end;
 assert.notEqual(novo,o.end);
 await runLateCheck(plus(o.end,H));
 assert.equal((await lates(o.workOrderId)).length,1,'novo fim ainda não venceu');
 await runLateCheck(plus(novo,MIN));
 const a=await lates(o.workOrderId);
 assert.equal(a.length,2);assert.equal(a[1].dedupe_key,`os_atraso:${o.stepId}:${novo}`);
 await runLateCheck(plus(novo,2*MIN));
 assert.equal((await lates(o.workOrderId)).length,2,'sem mudança, nunca repete');
});

test('chave já existente em alertas grava visto com aquele aviso',async()=>{
 const o=await launch(18);
 await runLateCheck(plus(o.end,MIN));
 const [a]=await lates(o.workOrderId);
 await db.run('DELETE FROM alert_step_late_seen WHERE os_step_id=?',o.stepId);
 await runLateCheck(plus(o.end,2*MIN));
 assert.equal((await lates(o.workOrderId)).length,1);
 assert.deepEqual((await seen(o.workOrderId)).map(s=>s.alert_id),[a.id]);
});

test('checagem concorrente avisa uma vez',async()=>{
 const o=await launch(18);
 const t=plus(o.end,MIN);
 const rs=await Promise.all([runLateCheck(t),runLateCheck(t)]);
 assert.ok(rs.some(r=>r.ran));
 assert.equal((await lates(o.workOrderId)).length,1);
 assert.equal((await seen(o.workOrderId)).length,1);
});

test('lateCheckIfDue respeita o intervalo de 5 min',async()=>{
 const a=await launch(18),b=await launch(18,a.d,2);
 await lateCheckIfDue(plus(a.end,MIN));
 assert.equal((await lates(a.workOrderId)).length,1);
 await lateCheckIfDue(plus(a.end,3*MIN));
 assert.equal((await lates(b.workOrderId)).length,0,'2 min depois: ainda dentro dos 5 min, embora b já tenha vencido');
 await lateCheckIfDue(plus(a.end,7*MIN));
 assert.equal((await lates(b.workOrderId)).length,1,'6 min depois: roda de novo');
});

test('lateCheckIfDue: falha vai para o log, não derruba e o freio de 10 min vale',async()=>{
 const o=await launch(18);
 const orig=console.error;let logged='';console.error=(...a:unknown[])=>{logged+=a.join(' ');};
 await db.run('ALTER TABLE alert_step_late_seen RENAME TO alert_step_late_seen_x');
 try{
  const t=plus(o.end,MIN);
  await lateCheckIfDue(t);
  assert.match(logged,/\[alertas\] checagem de atraso falhou:/);
 }finally{await db.run('ALTER TABLE alert_step_late_seen_x RENAME TO alert_step_late_seen');console.error=orig;}
 await lateCheckIfDue(plus(o.end,6*MIN));
 assert.equal((await lates(o.workOrderId)).length,0,'dentro do freio de 10 min');
 await lateCheckIfDue(plus(o.end,12*MIN));
 assert.equal((await lates(o.workOrderId)).length,1,'depois do freio');
});
