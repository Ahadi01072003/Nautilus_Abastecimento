// Notificações · ganchos da Manutenção: NC crítica, corretiva aberta e equipamento liberado, dentro das transações das ações.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,priceType} from './helpers';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {conditionMutate} from '../lib/condition';
import {orderDetail,operationMutate} from '../lib/operation';
import {maintenanceMutate} from '../lib/maintenance';
import {equipmentChecklistMutate} from '../lib/equipment-checklist';
import {listAlerts} from '../lib/alerts';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,tech2:Member,operator:Member,planner:Member;
let typeId:string,flow:string,org:string,loc:string;
const key=()=>crypto.randomUUID();
const ck=(path:string,b:Row,who:Member=operator)=>equipmentChecklistMutate('maint/checklist/'+path,b,who) as Promise<Row>;
const ops=(path:string,b:Row,who:Member=operator)=>operationMutate('ops/'+path,{operationKey:key(),...b},who) as Promise<Row>;
const QUESTIONS=[
 {text:'Freio de serviço',required:true,critical:true,target:'equipamento',allowNa:false,noteOn:['NC']},
 {text:'Pneus',required:true,critical:false,target:'equipamento',allowNa:true,noteOn:['NC']},
];
let n=0;
async function equipment(){
 const id='eq-a'+(++n);
 await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'Empilhadeira de teste','Empilhadeira',?,ARRAY['diesel'],1)",id,`ALR-${n}`,typeId);
 return id;
}
const alertsOf=(type:string,equipmentId:string)=>db.all("SELECT * FROM alerts WHERE type=? AND refs->>'equipment'=? ORDER BY created_at",type,equipmentId);
const receipts=async(alertId:string)=>(await db.all<{member_id:string}>('SELECT member_id FROM alert_receipts WHERE alert_id=?',alertId)).map(r=>r.member_id);
const imps=(equipmentId:string)=>db.all('SELECT * FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL ORDER BY opened_at,id',equipmentId);
const questions=async(instanceId:string):Promise<Record<string,string>>=>Object.fromEntries((await db.all('SELECT q.id,q.text FROM checklist_questions q JOIN checklist_instances i ON i.version_id=q.version_id WHERE i.id=? ORDER BY q.position',instanceId)).map(q=>[q.text,q.id]));
/** Checklist do equipamento com NC crítica no freio, ainda sem concluir. */
async function brakeNc(eq:string){
 const {id}=await ck('start',{operationKey:key(),equipmentId:eq,hourmeter:'1.000'});
 const qs=await questions(id);
 await ck('answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'NC',note:'Pedal baixo'});
 await ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'C'});
 return {id:id as string,qs};
}
const at=(day:number,h:number)=>new Date(Date.UTC(2032,2,day,h+3)).toISOString();
async function launch(day:number,eq:string){
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(day,7),plannedEnd:at(day,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(day,8),plannedEnd:at(day,10),
  needs:s.needs.map((x:Row)=>({equipmentTypeId:x.equipment_type_id,functionId:x.function_id,quantity:x.quantity})),equipmentIds:[eq],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 return (await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string}).workOrderId;
}

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');tech2=await addMember(db,'maintainer');
 operator=await addMember(db,'operator');
 planner=await addMember(db,'planner');
 await db.run("UPDATE members SET capabilities='{planejamento}' WHERE id=?",planner.id);
 planner={...planner,capabilities:['planejamento']} as Member;
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 typeId=(await reg('equipment-types',{name:'Empilhadeira',macroType:'empilhadeira'})).id;
 await priceType(db,typeId,18000);
 await reg('checklists',{code:'PRE-EMP',title:'Pré-uso da empilhadeira',moment:'pre_uso',links:{equipmentTypeIds:[typeId]},questions:QUESTIONS});
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 flow=(await flowsMutate('flows/save',{code:'INSP',name:'Inspeção',steps:[{key:'insp-0001',name:'Inspeção',needs:[{equipmentTypeId:typeId,quantity:1}]}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});

test('NC crítica no checklist do equipamento: um aviso, sem aviso de corretiva',async()=>{
 const eq=await equipment(),tag=(await db.first('SELECT tag FROM equipment WHERE id=?',eq))!.tag;
 const {id}=await brakeNc(eq);
 await ck('complete',{instanceId:id});
 const [a,...rest]=await alertsOf('nc_critica',eq);
 assert.equal(rest.length,0);
 assert.equal(a.title,`${tag} impedido por NC crítica`);
 assert.equal(a.detail,`“Freio de serviço” · checklist de ${operator.name}`);
 assert.equal(a.org_id,null);assert.equal(a.actor_id,operator.id);
 assert.equal(a.severity,'critico');
 assert.equal((await alertsOf('corretiva_aberta',eq)).length,0,'a corretiva da NC crítica não avisa de novo');
 const rec=(await db.first("SELECT id FROM maintenance_records WHERE equipment_id=? AND kind='corretiva'",eq))!;
 const who=await receipts(a.id);
 assert.ok(who.includes(tech.id)&&who.includes(manager.id)&&!who.includes(operator.id));
 const mine=(await listAlerts(tech)).items.find(i=>i.id===a.id)!;
 assert.equal(mine.link.view,'man-corretivas');assert.equal(mine.link.registro,rec.id,'o link do Mantenedor aponta a corretiva criada');
});

test('NC crítica repetida não avisa de novo',async()=>{
 const eq=await equipment();
 const {id,qs}=await brakeNc(eq);
 assert.equal((await alertsOf('nc_critica',eq)).length,1);
 const again=await ck('answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'NC',note:'Pedal baixo'});
 assert.match(again.message,/já está bloqueado/);
 assert.equal((await alertsOf('nc_critica',eq)).length,1);
 assert.equal((await db.first<{n:number}>("SELECT count(*) n FROM alert_receipts r JOIN alerts a ON a.id=r.alert_id WHERE a.type='nc_critica' AND a.refs->>'equipment'=? AND r.member_id=?",eq,manager.id))!.n,1);
});

test('NC crítica de checklist de OS leva a organização da OS',async()=>{
 const eq=await equipment();
 const wo=await launch(3,eq);
 const d=await orderDetail(operator,wo);
 const req=d.requirements.find((r:Row)=>r.code==='PRE-EMP'&&r.equipment_id===eq)!;
 const {id}=await ops('checklist/start',{workOrderId:wo,requirementId:req.id});
 const qs=await questions(id);
 await ops('checklist/answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'NC',note:'Pedal baixo'});
 const [a]=await alertsOf('nc_critica',eq);
 assert.ok(a);
 assert.equal(a.org_id,org);
 assert.match(a.detail,/^“Freio de serviço” · checklist de .+ · OS \d{6}$/);
 const num=(await db.first('SELECT number FROM work_orders WHERE id=?',wo))!.number;
 assert.ok(a.detail.endsWith(String(num).padStart(6,'0')));
});

test('corretiva aberta pela tela avisa a Manutenção, não quem abriu',async()=>{
 const eq=await equipment();
 const r=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq,origin:'operacao',failure:'Vazamento no cilindro',responsibleName:'Oficina',startedAt:new Date(Date.now()-3600000).toISOString(),stopped:true},tech) as Row;
 const [a,...rest]=await alertsOf('corretiva_aberta',eq);
 assert.equal(rest.length,0);
 assert.equal(a.title.startsWith('Corretiva aberta · ALR-'),true);
 assert.equal(a.detail,'Vazamento no cilindro · Falha na operação · equipamento parado');
 assert.equal(a.refs.registro,r.id);
 const who=await receipts(a.id);
 assert.ok(who.includes(tech2.id)&&who.includes(manager.id));
 // O autor que resolve ganha só o recibo já lido e já mostrado (volta como lembrete em 1 h): nada de pop-up nem item no sino.
 assert.ok(!(await listAlerts(tech)).items.some(i=>i.id===a.id),'quem abriu não vê o aviso');
 // Sem falha descrita e sem parada.
 const eq2=await equipment();
 await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq2,origin:'inspecao',responsibleName:'Oficina',startedAt:new Date(Date.now()-3600000).toISOString(),stopped:false},tech);
 assert.equal((await alertsOf('corretiva_aberta',eq2))[0].detail,'Falha não descrita · Inspeção · sem parada');
});

test('corretiva registrada já concluída não avisa',async()=>{
 const eq=await equipment();
 await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq,origin:'outro',failure:'Troca de mangueira',responsibleName:'Oficina',startedAt:new Date(Date.now()-7200000).toISOString(),endedAt:new Date(Date.now()-3600000).toISOString(),points:['Mangueira trocada']},tech);
 assert.equal(await db.first("SELECT 1 FROM maintenance_records WHERE equipment_id=? AND status='concluida'",eq)!==null,true);
 assert.equal((await alertsOf('corretiva_aberta',eq)).length,0);
});

test('liberação técnica: avisa só quando não sobra impedimento',async()=>{
 const eq=await equipment(),tag=(await db.first('SELECT tag FROM equipment WHERE id=?',eq))!.tag;
 const a=await conditionMutate('condition/open',{equipmentId:eq,reason:'Pneu furado'},manager) as {id:string};
 const b=await conditionMutate('condition/open',{equipmentId:eq,reason:'Freio com folga'},manager) as {id:string};
 await conditionMutate('condition/release',{id:a.id,reason:'Pneu trocado',evidence:'OM 1'},tech);
 assert.equal((await alertsOf('equipamento_liberado',eq)).length,0);
 const r=await conditionMutate('condition/release',{id:b.id,reason:'Freio regulado',evidence:'OM 2'},tech) as Row;
 assert.match(r.message,/liberado tecnicamente/);
 const [x,...rest]=await alertsOf('equipamento_liberado',eq);
 assert.equal(rest.length,0);
 assert.equal(x.title,`${tag} liberado`);assert.equal(x.detail,`Liberado por ${tech.name}: Freio regulado`);
 assert.equal(x.refs.impediment,b.id);assert.equal(x.severity,'ok');
 assert.ok(!(await receipts(x.id)).includes(tech.id));
});

test('liberação técnica com impedimento ainda ativo mantém a mensagem ao usuário',async()=>{
 const eq=await equipment();
 const a=await conditionMutate('condition/open',{equipmentId:eq,reason:'Motivo A'},manager) as {id:string};
 await conditionMutate('condition/open',{equipmentId:eq,reason:'Motivo B'},manager);
 const r=await conditionMutate('condition/release',{id:a.id,reason:'ok',evidence:'OM'},tech) as Row;
 assert.match(r.message,/ainda tem 1 impedimento\(s\) ativo\(s\)/);
});

test('concluir corretiva com vários impedimentos: um aviso só',async()=>{
 const eq=await equipment();
 const manual=await conditionMutate('condition/open',{equipmentId:eq,reason:'Rolamento com ruído'},manager) as {id:string};
 const c=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq,origin:'operacao',failure:'Ruído no eixo',responsibleName:'Oficina',startedAt:new Date(Date.now()-3600000).toISOString(),stopped:true},tech) as Row;
 assert.equal((await imps(eq)).length,2);
 await new Promise(r=>setTimeout(r,20));
 await maintenanceMutate('maint/finish',{id:c.id,endedAt:new Date().toISOString(),items:['Eixo revisado'],releaseImpedimentIds:[manual.id],releaseReason:'Resolvido junto'},tech);
 assert.equal((await imps(eq)).length,0);
 assert.equal((await alertsOf('equipamento_liberado',eq)).length,1);
});

// Concorrência real: liberações simultâneas do mesmo equipamento serializam (equipamento → registro → impedimento).
const ROUNDS=5;
const settle=(...p:Promise<unknown>[])=>Promise.allSettled(p);
const clean=(rs:PromiseSettledResult<unknown>[])=>rs.forEach(r=>{if(r.status==='rejected')assert.equal((r.reason as {status?:number}).status,409,String(r.reason));});
const openCorrective=(eq:string)=>maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq,origin:'operacao',failure:'Falha',responsibleName:'Oficina',startedAt:new Date(Date.now()-3600000).toISOString(),stopped:true},tech) as Promise<Row>;

test('duas liberações técnicas simultâneas dos dois únicos impedimentos: um aviso só',async()=>{
 for(let i=0;i<ROUNDS;i++){
  const eq=await equipment();
  const a=await conditionMutate('condition/open',{equipmentId:eq,reason:'Motivo A'},manager) as {id:string};
  const b=await conditionMutate('condition/open',{equipmentId:eq,reason:'Motivo B'},manager) as {id:string};
  const rs=await settle(...[a,b].map(x=>conditionMutate('condition/release',{id:x.id,reason:'ok',evidence:'OM'},tech)));
  rs.forEach(r=>assert.equal(r.status,'fulfilled',String((r as PromiseRejectedResult).reason)));
  assert.equal((await imps(eq)).length,0);
  assert.equal((await alertsOf('equipamento_liberado',eq)).length,1,`rodada ${i}`);
 }
});

test('concluir corretiva parada e liberar impedimento manual ao mesmo tempo: sem deadlock, um aviso só',async()=>{
 for(let i=0;i<ROUNDS;i++){
  const eq=await equipment();
  const manual=await conditionMutate('condition/open',{equipmentId:eq,reason:'Rolamento com ruído'},manager) as {id:string};
  const c=await openCorrective(eq);
  await new Promise(r=>setTimeout(r,20));
  const rs=await settle(
   maintenanceMutate('maint/finish',{id:c.id,endedAt:new Date().toISOString(),items:['Eixo revisado']},tech),
   conditionMutate('condition/release',{id:manual.id,reason:'ok',evidence:'OM'},tech));
  clean(rs);
  assert.equal((await imps(eq)).length,0);
  assert.equal((await alertsOf('equipamento_liberado',eq)).length,1,`rodada ${i}`);
 }
});

test('liberar o impedimento da própria corretiva e concluí-la ao mesmo tempo: sem deadlock, um aviso só',async()=>{
 for(let i=0;i<ROUNDS;i++){
  const eq=await equipment();
  const c=await openCorrective(eq);
  const imp=(await imps(eq))[0];
  await new Promise(r=>setTimeout(r,20));
  const rs=await settle(
   maintenanceMutate('maint/finish',{id:c.id,endedAt:new Date().toISOString(),items:['Eixo revisado']},tech),
   conditionMutate('condition/release',{id:imp.id,reason:'ok',evidence:'OM'},tech));
  clean(rs);
  assert.equal((await imps(eq)).length,0);
  assert.equal((await alertsOf('equipamento_liberado',eq)).length,1,`rodada ${i}`);
 }
});
