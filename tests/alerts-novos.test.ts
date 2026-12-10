import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {freshDatabase,addMember,seedOperation,priceType} from './helpers';
import {emitAlert,labels} from '../lib/alerts';
import {osNumber} from '../lib/os-number';
import {DEFAULT_PROFILE_TYPES} from '../lib/alert-types';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {conditionMutate} from '../lib/condition';
import {maintenanceMutate} from '../lib/maintenance';
import {equipmentChecklistMutate} from '../lib/equipment-checklist';
import {dateOf,localDay} from '../lib/maintenance-cycle';
import type {Row} from '../lib/db';

const recipients=async(db:Awaited<ReturnType<typeof freshDatabase>>['database'],id:string)=>(await db.all<{member_id:string}>('SELECT member_id FROM alert_receipts WHERE alert_id=? ORDER BY member_id',id)).map(r=>r.member_id);

test('migração 0043: tabela de etapas vistas e listas personalizadas',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  assert.ok(await db.first("SELECT 1 AS ok FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='alert_step_late_seen'"));
  const cols=(await db.all<{column_name:string}>("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='alert_step_late_seen'")).map(c=>c.column_name).sort();
  assert.deepEqual(cols,['alert_id','created_at','os_step_id','planned_end']);
  for(const r of await db.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults'))assert.deepEqual(r.types,DEFAULT_PROFILE_TYPES[r.profile as keyof typeof DEFAULT_PROFILE_TYPES],r.profile);
  const plan=await addMember(db,'planner'),oper=await addMember(db,'operator'),maint=await addMember(db,'maintainer'),vazio=await addMember(db,'planner'),semLista=await addMember(db,'manager');
  for(const m of [plan,oper,maint])await db.run("UPDATE members SET alert_types=ARRAY['nc_critica']::text[] WHERE id=?",m.id);
  await db.run("UPDATE members SET alert_types='{}'::text[] WHERE id=?",vazio.id);
  // Roda de novo só os UPDATE da migração (padrões e listas personalizadas), como no teste da 0042.
  const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0043_novos_alertas.sql'),'utf8');
  const stmts=sql.match(/^UPDATE (?:alert_profile_defaults|members)[^;]*;/gm)||[];
  assert.ok(stmts.length>=6);
  const apply=async()=>{for(const s of stmts)await db.run(s);};
  const list=async(id:string)=>(await db.first('SELECT alert_types FROM members WHERE id=?',id))?.alert_types;
  await apply();
  assert.deepEqual(await list(plan.id),['nc_critica','equipamento_bloqueado','os_atraso','os_impacto_apontado']);
  assert.deepEqual(await list(oper.id),['nc_critica','equipamento_bloqueado','os_atraso']);
  await apply();
  assert.deepEqual(await list(plan.id),['nc_critica','equipamento_bloqueado','os_atraso','os_impacto_apontado']);
  assert.deepEqual(await list(oper.id),['nc_critica','equipamento_bloqueado','os_atraso']);
  assert.deepEqual(await list(maint.id),['nc_critica']);
  assert.deepEqual(await list(vazio.id),[]);
  assert.equal(await list(semLista.id),null);
  // Afrouxamento que fica: reaplicar a 0043 refaz o padrão da Gestão só com os tipos que ela conhece; os do Comercial (0044) saem, e é a 0044 que os põe de volta.
  for(const r of await db.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults'))assert.deepEqual(r.types,DEFAULT_PROFILE_TYPES[r.profile as keyof typeof DEFAULT_PROFILE_TYPES].filter(x=>!x.startsWith('portal_')),r.profile);
 }finally{await t.drop();}
});

test('emitAlert: skipIfGets tira quem também recebe o outro tipo',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const gestor=await addMember(db,'manager'),plan=await addMember(db,'planner');
  const emit=(extra:object,key:string)=>db.tx(tx=>emitAlert(tx,{type:'equipamento_bloqueado',dedupeKey:key,title:'EMP-03 bloqueado',...extra}));
  const a=await emit({skipIfGets:'corretiva_aberta'},'k1');
  assert.deepEqual(await recipients(db,a!),[plan.id]);
  const b=await emit({},'k2');
  assert.deepEqual(await recipients(db,b!),[gestor.id,plan.id].sort());
 }finally{await t.drop();}
});

test('labels: até o máximo "A, B e C"; acima, "A, B, C e mais k"',()=>{
 assert.equal(labels(['A']),'A');
 assert.equal(labels(['A','B','C']),'A, B e C');
 assert.equal(labels(['A','B','C','D','E']),'A, B, C e mais 2');
 assert.equal(labels(['A','B','C'],2),'A, B e mais 1');
});

// Aviso "Equipamento bloqueado": um banco só para os testes abaixo (montado na primeira vez que um deles roda).
type Ctx=Awaited<ReturnType<typeof freshDatabase>>;
type Who=Awaited<ReturnType<typeof addMember>>;
type World={ctx:Ctx;db:Ctx['database'];gestor:Who;gestor2:Who;plan:Who;oper:Who;tech:Who;typeId:string;flow:string;org:string;loc:string};
let world:Promise<World>|null=null,seq=0;
const key=()=>crypto.randomUUID();
after(async()=>{if(world)await (await world).ctx.drop();});
const W=()=>world??=(async()=>{
 const ctx=await freshDatabase(),db=ctx.database;await seedOperation(db);
 const gestor=await addMember(db,'manager',{mustChange:false}),gestor2=await addMember(db,'manager',{mustChange:false}),oper=await addMember(db,'operator'),tech=await addMember(db,'maintainer');
 let plan=await addMember(db,'planner');
 await db.run("UPDATE members SET capabilities='{planejamento}' WHERE id=?",plan.id);plan={...plan,capabilities:['planejamento']};
 // Lista personalizada que omite a corretiva aberta, mas pede o bloqueado.
 await db.run("UPDATE members SET alert_types=ARRAY['equipamento_bloqueado']::text[] WHERE id=?",gestor2.id);
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,gestor) as Promise<{id:string}>;
 const typeId=(await reg('equipment-types',{name:'Empilhadeira',macroType:'empilhadeira'})).id;
 await priceType(db,typeId,18000);
 const org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 const loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 const flow=(await flowsMutate('flows/save',{code:'ICA',name:'Içamento',steps:[{key:'ica-0001',name:'Içamento',needs:[{equipmentTypeId:typeId,quantity:1}]}]},gestor) as {id:string}).id;
 return {ctx,db,gestor,gestor2,plan,oper,tech,typeId,flow,org,loc};
})();
async function equip(w:World){
 const id='eq-nb'+(++seq),tag=`BLQ-${seq}`;
 await w.db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'Empilhadeira de teste','Empilhadeira',?,ARRAY['diesel'],1)",id,tag,w.typeId);
 return {id,tag};
}
const alertsOf=(w:World,type:string,eq:string)=>w.db.all<Row>("SELECT * FROM alerts WHERE type=? AND refs->>'equipment'=? ORDER BY created_at",type,eq);
const who=async(w:World,alertId:string)=>(await recipients(w.db,alertId));
const at=(day:number,h:number)=>new Date(Date.UTC(2034,4,day,h+3)).toISOString();
/** OS lançada (futuro) com o equipamento reservado na etapa "Içamento". */
async function launch(w:World,day:number,eq:string){
 const {id}=await planningMutate('planning/create',{activityTypeId:w.flow},w.plan) as {id:string};
 const p=(await planDetail(w.plan,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:w.org,locationId:w.loc,plannedStart:at(day,7),plannedEnd:at(day,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(day,8),plannedEnd:at(day,10),
  needs:s.needs.map((x:Row)=>({equipmentTypeId:x.equipment_type_id,functionId:x.function_id,quantity:x.quantity})),equipmentIds:[eq],operatorIds:[]}))},w.plan);
 const v=(await planDetail(w.plan,id)).plan.version;
 const r=await planningMutate('planning/launch',{id,version:v,launchKey:key()},w.plan) as {number:number};
 return r.number;
}
const corretiva=(w:World,eq:string,extra:Row={})=>maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq,origin:'operacao',failure:'Vazamento no cilindro',responsibleName:'Oficina',startedAt:new Date(Date.now()-3600000).toISOString(),stopped:true,...extra},w.tech) as Promise<Row>;

test('bloqueio manual avisa Planejamento, Operação e Gestão, e não quem bloqueou',async()=>{
 const w=await W(),e=await equip(w);
 const r=await conditionMutate('condition/open',{equipmentId:e.id,reason:'Pneu furado'},w.tech) as Row;
 const [a,...rest]=await alertsOf(w,'equipamento_bloqueado',e.id);
 assert.equal(rest.length,0);
 assert.equal(a.title,`${e.tag} bloqueado`);
 assert.ok(a.detail.includes(`Pneu furado · por ${w.tech.name}`),a.detail);
 assert.equal(a.refs.equipment,e.id);assert.equal(a.refs.impediment,r.id);
 assert.equal(a.actor_id,w.tech.id);
 const got=await who(w,a.id);
 for(const m of [w.gestor,w.gestor2,w.plan,w.oper])assert.ok(got.includes(m.id),m.profile);
 assert.ok(!got.includes(w.tech.id));
 const again=await conditionMutate('condition/open',{equipmentId:e.id,reason:'Pneu furado'},w.tech) as Row;
 assert.equal(again.repeated,true);
 assert.equal((await alertsOf(w,'equipamento_bloqueado',e.id)).length,1,'clique repetido não cria outro aviso');
});

test('bloqueio afeta OS lançada: o detalhe começa por "Afeta OS 0000NN (<etapa>)"',async()=>{
 const w=await W(),e=await equip(w);
 const n=await launch(w,3,e.id);
 await conditionMutate('condition/open',{equipmentId:e.id,reason:'Pneu furado'},w.tech);
 const [a]=await alertsOf(w,'equipamento_bloqueado',e.id);
 assert.equal(a.detail,`Afeta ${osNumber(n)} (Içamento) · Pneu furado · por ${w.tech.name}`);
});

test('bloqueio com mais de 2 OS afetadas: "e mais k"',async()=>{
 const w=await W(),e=await equip(w);
 const ns=[await launch(w,4,e.id),await launch(w,5,e.id),await launch(w,6,e.id)];
 await conditionMutate('condition/open',{equipmentId:e.id,reason:'Pneu furado'},w.tech);
 const [a]=await alertsOf(w,'equipamento_bloqueado',e.id);
 assert.equal(a.detail,`Afeta ${osNumber(ns[0])} (Içamento), ${osNumber(ns[1])} (Içamento) e mais 1 · Pneu furado · por ${w.tech.name}`);
});

test('bloqueio com motivo longo: o detalhe fica nos 240 caracteres e começa por "Afeta"',async()=>{
 const w=await W(),e=await equip(w);
 await launch(w,7,e.id);
 await conditionMutate('condition/open',{equipmentId:e.id,reason:'Falha '.repeat(80).trim()},w.tech);
 const [a]=await alertsOf(w,'equipamento_bloqueado',e.id);
 assert.equal(a.detail.length,240);assert.ok(a.detail.startsWith('Afeta OS '),a.detail);
});

test('leitura do aviso que falha não derruba o bloqueio',async()=>{
 const w=await W(),e=await equip(w);
 await w.db.run('ALTER TABLE reservations RENAME TO reservations_off');
 let r:Row;
 try{r=await conditionMutate('condition/open',{equipmentId:e.id,reason:'Pneu furado'},w.tech) as Row}
 finally{await w.db.run('ALTER TABLE reservations_off RENAME TO reservations')}
 assert.ok(r.id);
 assert.equal((await w.db.first<Row>('SELECT count(*)::int n FROM equipment_impediments WHERE id=? AND released_at IS NULL',r.id))!.n,1,'o impedimento foi gravado');
 assert.equal((await alertsOf(w,'equipamento_bloqueado',e.id)).length,0,'sem aviso');
});

test('corretiva com parada: Gestão fica só com "Corretiva aberta"',async()=>{
 const w=await W(),e=await equip(w);
 await corretiva(w,e.id);
 const [b,...rest]=await alertsOf(w,'equipamento_bloqueado',e.id),[c]=await alertsOf(w,'corretiva_aberta',e.id);
 assert.equal(rest.length,0);assert.ok(b&&c);
 assert.match(b.detail,/Em manutenção corretiva: Vazamento no cilindro · por /);
 const got=await who(w,b.id),gotC=await who(w,c.id);
 assert.ok(got.includes(w.plan.id)&&got.includes(w.oper.id));
 assert.ok(!got.includes(w.gestor.id),'o gestor já recebe a corretiva aberta');
 assert.ok(gotC.includes(w.gestor.id));
 // Sem parada não há bloqueio nem aviso dele.
 const e2=await equip(w);await corretiva(w,e2.id,{stopped:false});
 assert.equal((await alertsOf(w,'equipamento_bloqueado',e2.id)).length,0);
});

test('corretiva com parada: quem tem lista personalizada sem "Corretiva aberta" continua recebendo o bloqueado',async()=>{
 const w=await W(),e=await equip(w);
 await corretiva(w,e.id);
 const [b]=await alertsOf(w,'equipamento_bloqueado',e.id),[c]=await alertsOf(w,'corretiva_aberta',e.id);
 assert.ok((await who(w,b.id)).includes(w.gestor2.id));
 assert.ok(!(await who(w,c.id)).includes(w.gestor2.id),'a lista dele não inclui a corretiva aberta');
});

test('preventiva com parada avisa bloqueado, inclusive a Gestão',async()=>{
 const w=await W(),e=await equip(w);
 const p=await maintenanceMutate('maint/plan',{equipmentId:e.id,name:'Mensal',method:'dias',interval:30,tolerance:2,anchorDate:dateOf(localDay(Date.now())-40),tasks:['Lubrificar']},w.tech) as Row;
 await maintenanceMutate('maint/start',{operationKey:key(),planId:p.id,startedAt:new Date(Date.now()-3600000).toISOString(),responsibleName:'Oficina',stopped:true},w.tech);
 const [a,...rest]=await alertsOf(w,'equipamento_bloqueado',e.id);
 assert.equal(rest.length,0);assert.ok(a);
 assert.match(a.detail,/Em manutenção preventiva: Mensal · por /);
 const got=await who(w,a.id);
 for(const m of [w.gestor,w.plan,w.oper])assert.ok(got.includes(m.id),m.profile);
});

test('NC crítica não emite bloqueado',async()=>{
 const w=await W(),e=await equip(w);
 await registryMutate('registry/checklists',{code:'PRE-NB',title:'Pré-uso',moment:'pre_uso',links:{equipmentTypeIds:[w.typeId]},questions:[{text:'Freio de serviço',required:true,critical:true,target:'equipamento',allowNa:false,noteOn:['NC']}]},w.gestor);
 const ck=(path:string,b:Row)=>equipmentChecklistMutate('maint/checklist/'+path,b,w.oper) as Promise<Row>;
 const {id}=await ck('start',{operationKey:key(),equipmentId:e.id,hourmeter:'1.000'});
 const q=(await w.db.first<{id:string}>('SELECT q.id FROM checklist_questions q JOIN checklist_instances i ON i.version_id=q.version_id WHERE i.id=? AND q.critical=1',id))!;
 await ck('answer',{instanceId:id,questionId:q.id,answer:'NC',note:'Pedal baixo'});
 assert.equal((await alertsOf(w,'nc_critica',e.id)).length,1);
 assert.equal((await alertsOf(w,'equipamento_bloqueado',e.id)).length,0);
});
