// Notificações · "Impacto apontado na OS": todo apontamento de impacto da Operação avisa; no que pausa a OS, quem já recebe "OS pausada por impacto" fica só com ele.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {realizeActivity} from '../lib/realized';
import {operationMutate} from '../lib/operation';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,planner:Member,operator:Member,operatorC:Member;
let flow:string,org:string,loc:string,catImpact:string,catOcc:string,catBlock:string;
const key=()=>crypto.randomUUID();
const at=(day:number,h:number)=>new Date(Date.UTC(2033,2,day,h+3)).toISOString();
const ops=(path:string,b:Row,who:Member=operator)=>operationMutate('ops/'+path,{operationKey:key(),...b},who) as Promise<Row>;
const receipts=async(alertId:string)=>(await db.all<{member_id:string}>('SELECT member_id FROM alert_receipts WHERE alert_id=?',alertId)).map(r=>r.member_id);
const apontados=(wo:string)=>db.all<Row>("SELECT * FROM alerts WHERE type='os_impacto_apontado' AND refs->>'os'=? ORDER BY created_at",wo);

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 const pl=await addMember(db,'planner');await db.run("UPDATE members SET capabilities=ARRAY['planejamento']::text[] WHERE id=?",pl.id);
 planner={...pl,profile:'planner',capabilities:['planejamento']} as Member;
 operator=await addMember(db,'operator');
 operatorC=await addMember(db,'operator');
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 catImpact=(await reg('categories',{kind:'impacto',name:'Atraso de material'})).id;
 catOcc=(await reg('categories',{kind:'ocorrencia',name:'Vento forte'})).id;
 catBlock=(await reg('categories',{kind:'bloqueio',name:'Falta de acesso'})).id;
 flow=(await flowsMutate('flows/save',{code:'MOV',name:'Movimentação',steps:[{key:'prep-0001',name:'Preparação'}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});

let day=1;
/** OS lançada com a etapa já iniciada (o impacto que pausa precisa de etapa em execução). */
async function started(){
 const d=day++;
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(d,7),plannedEnd:at(d,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(d,8),plannedEnd:at(d,10),needs:[],equipmentIds:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 const r=await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string;number:number};
 const prep=(await db.first<Row>('SELECT id FROM os_steps WHERE work_order_id=?',r.workOrderId))!;
 await ops('start',{stepId:prep.id});
 return {...r,step:prep.id as string};
}

test('impacto sem pausa avisa Planejamento e Gestão, com "em aberto" quando não tem fim',async()=>{
 const {workOrderId,number,step}=await started();
 const r=await ops('note',{stepId:step,kind:'impacto',categoryId:catImpact,description:'Material não chegou'});
 const [a,...rest]=await apontados(workOrderId);
 assert.equal(rest.length,0);
 assert.equal(a.dedupe_key,'os_impacto_apontado:'+r.id);
 assert.equal(a.title,`Impacto apontado na OS ${String(number).padStart(6,'0')}`);
 assert.equal(a.detail,'Movimentação · OPS · em aberto · Atraso de material: Material não chegou');
 assert.equal(a.refs.occurrence,r.id);assert.equal(a.org_id,org);assert.equal(a.actor_id,operator.id);assert.equal(a.severity,'atencao');
 const who=await receipts(a.id);
 assert.ok(who.includes(manager.id)&&who.includes(planner.id));
 assert.ok(!who.includes(operator.id),'quem apontou não recebe');
 assert.ok(!who.includes(operatorC.id),'Operação não recebe por padrão');
});

test('impacto com fim informado não diz "em aberto"; sem categoria, sem o rótulo de categoria',async()=>{
 const {workOrderId,step}=await started();
 const ended=new Date(Date.now()-60000).toISOString(),began=new Date(Date.now()-3600000).toISOString();
 await ops('note',{stepId:step,kind:'impacto',categoryId:catImpact,description:'Chuva',occurredAt:began,impactEnd:ended});
 await ops('note',{stepId:step,kind:'impacto',description:'Equipe reduzida'});
 const [a,b]=await apontados(workOrderId);
 assert.equal(a.detail,'Movimentação · OPS · Atraso de material: Chuva');
 assert.equal(b.detail,'Movimentação · OPS · em aberto · Equipe reduzida');
});

test('impacto que pausa: quem tem os dois tipos recebe só "OS pausada por impacto"; quem marcou só o apontado recebe o apontado',async()=>{
 await db.run("UPDATE members SET alert_types=ARRAY['os_impacto_apontado']::text[] WHERE id=?",operatorC.id);
 const {workOrderId,step}=await started();
 const r=await ops('note',{stepId:step,kind:'impacto',pausesOs:true,categoryId:catImpact,description:'Material não chegou'});
 const [pausa]=await db.all<Row>("SELECT * FROM alerts WHERE type='os_impacto' AND refs->>'os'=?",workOrderId);
 const [a,...rest]=await apontados(workOrderId);
 assert.equal(rest.length,0);
 assert.equal(a.dedupe_key,'os_impacto_apontado:'+r.id);
 assert.equal(a.detail,'Movimentação · OPS · pausou a OS · Atraso de material: Material não chegou');
 const doPausa=await receipts(pausa.id),doApontado=await receipts(a.id);
 assert.ok(doPausa.includes(manager.id)&&doPausa.includes(planner.id),'Gestão e Planejamento recebem o crítico');
 assert.ok(!doApontado.includes(manager.id)&&!doApontado.includes(planner.id),'e ficam sem o apontado');
 assert.deepEqual(doApontado,[operatorC.id],'quem só marcou o apontado recebe');
 assert.ok(!doPausa.includes(operatorC.id));
 await db.run('UPDATE members SET alert_types=NULL WHERE id=?',operatorC.id);
});

test('ocorrência e bloqueio de etapa não avisam impacto apontado',async()=>{
 const {workOrderId,step}=await started();
 await ops('note',{stepId:step,kind:'ocorrencia',categoryId:catOcc,description:'Ventania'});
 await ops('block',{stepId:step,categoryId:catBlock,description:'Portaria fechada'});
 assert.equal((await apontados(workOrderId)).length,0);
});

test('atividade realizada (passado) não avisa impacto apontado',async()=>{
 const ago=(h:number)=>new Date(Date.now()-h*3600000).toISOString();
 const {id}=await planningMutate('planning/create-free',{mode:'realizada'},operator) as {id:string};
 const p=(await planDetail(operator,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,title:'Socorro',orgId:org,locationId:loc,plannedStart:ago(5),plannedEnd:ago(2),description:'',
  notes:[{kind:'impacto',categoryId:catImpact,description:'Material atrasou',at:ago(4)},{kind:'impacto',categoryId:catImpact,description:'Chuva',at:ago(4),until:ago(3)}],
  steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,needs:[],equipmentIds:[],operatorIds:[]}))},operator);
 const q=(await planDetail(operator,id)).plan;
 const r=await realizeActivity({id,version:q.version,launchKey:key()},operator) as Row;
 assert.equal((await db.all<Row>("SELECT 1 FROM occurrences WHERE work_order_id=? AND kind='impacto'",r.workOrderId)).length,2,'os impactos foram gravados');
 assert.equal((await apontados(r.workOrderId)).length,0);
 assert.equal((await db.all<Row>("SELECT 1 FROM alerts WHERE type='os_impacto_apontado' AND refs->>'os'=?",r.workOrderId)).length,0);
});
