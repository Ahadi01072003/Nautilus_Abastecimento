// Notificações · lembrete de hora em hora até a causa ser resolvida, só para quem resolve (desenho 7.9).
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {mutate} from '../lib/service';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {operationMutate} from '../lib/operation';
import {maintenanceMutate} from '../lib/maintenance';
import {conditionMutate} from '../lib/condition';
import {emitAlert,pollAlerts,listAlerts,discountMore} from '../lib/alerts';
import {dueReminders,openCauses,checkOpenCauses,runDailySweep} from '../lib/alert-jobs';
import {dateOf,localDay} from '../lib/maintenance-cycle';
import type {AlertType,AlertRefs} from '../lib/alert-types';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,tech2:Member,operator:Member,operator2:Member,planner:Member,requester:Member,scheduler:Member;
let flow:string,org:string,loc:string,catImpact:string;
const key=()=>crypto.randomUUID();
const H=3600000;
const ago=(h:number)=>new Date(Date.now()-h*H).toISOString();
const later=(from:Date,min:number)=>new Date(from.getTime()+min*60000);
const withCaps=async(who:Member,caps:string[],profile:string)=>{await db.run('UPDATE members SET capabilities=?::text[] WHERE id=?',caps,who.id);return {...who,profile,capabilities:caps} as Member;};
const ops=(path:string,b:Row,who:Member=operator)=>operationMutate('ops/'+path,{operationKey:key(),...b},who) as Promise<Row>;
const emit=(type:AlertType,refs:AlertRefs,extra:Partial<Parameters<typeof emitAlert>[1]>={})=>db.tx(tx=>emitAlert(tx,{type,dedupeKey:type+':'+key(),title:'Aviso '+type,refs,...extra}))as Promise<string>;
const alertRow=(id:string)=>db.first<Row>('SELECT * FROM alerts WHERE id=?',id);
const receipt=(id:string,who:Member)=>db.first<Row>('SELECT * FROM alert_receipts WHERE alert_id=? AND member_id=?',id,who.id);
const open=async(type:AlertType,id:string,refs:AlertRefs)=>(await openCauses(db,[{id,type,refs}])).has(id);
let n=0;
async function equipment(){
 const id='rm-eq'+(++n);
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES(?,?,'Equipamento de teste','Empilhadeira',ARRAY['diesel'],1)",id,`RM-${n}`);
 return id;
}
/** Corretiva aberta pela tela (quem abre é o `tech`); devolve o registro e o aviso. */
async function corrective(stopped=false){
 const eq=await equipment();
 const r=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq,origin:'operacao',failure:'Falha de teste',responsibleName:'Oficina',startedAt:ago(2),stopped},tech) as Row;
 const a=(await db.first<Row>("SELECT * FROM alerts WHERE type='corretiva_aberta' AND refs->>'registro'=?",r.id))!;
 return {eq,rec:r.id as string,alert:a};
}
const finishCorrective=(id:string)=>maintenanceMutate('maint/finish',{id,endedAt:new Date().toISOString(),items:['Feito']},tech);
/** Impedimento manual aberto (não gera aviso) para servir de causa da NC crítica. */
async function impediment(){
 const eq=await equipment();
 const imp=await conditionMutate('condition/open',{equipmentId:eq,reason:'Freio'},manager) as {id:string};
 return {eq,imp:imp.id};
}
let day=1;
const at=(d:number,h:number)=>new Date(Date.UTC(2034,1,d,h+3)).toISOString();
async function launch(){
 const d=day++;
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(d,7),plannedEnd:at(d,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(d,8),plannedEnd:at(d,10),needs:[],equipmentIds:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 return (await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string}).workOrderId;
}
/** Zera o saldo do diesel abaixo do mínimo: abre a reposição (e o aviso de estoque mínimo, com o gestor como autor). */
async function lowStock(){
 const f=(await db.first<Row>("SELECT version FROM fuels WHERE id='diesel'"))!;
 await mutate('stock',{operationKey:key(),fuelId:'diesel',kind:'adjustment',balance:50,version:f.version,reason:'Conferência'},manager);
 const rq=(await db.first<Row>("SELECT id FROM requests WHERE fuel_id='diesel' AND status IN ('open','purchasing','partial')"))!.id as string;
 const a=(await db.first<Row>("SELECT * FROM alerts WHERE type='estoque_minimo' AND refs->>'request'=?",rq))!;
 return {rq,alert:a};
}
const receive=(rq:string,quantity:number)=>mutate('stock',{operationKey:key(),fuelId:'diesel',quantity,requestId:rq,reason:'Chegou'},manager);
/** Equipamento com um critério por dias vencido há 40 dias (atrasada). */
async function overdue(tag:string){
 const id='rm-pv'+(++n);
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES(?,?,'Equipamento de teste','Empilhadeira',ARRAY['diesel'],1)",id,tag);
 const r=await maintenanceMutate('maint/plan',{equipmentId:id,name:'Mensal',method:'dias',interval:30,tolerance:2,anchorDate:dateOf(localDay(Date.now())-40),tasks:['Lubrificar']},tech) as Row;
 return {eq:id,plan:r.id as string};
}
const doPreventive=async(planId:string)=>{
 const s=await maintenanceMutate('maint/start',{operationKey:key(),planId,startedAt:ago(3),responsibleName:'Oficina'},tech) as Row;
 await maintenanceMutate('maint/finish',{id:s.id,endedAt:ago(1),items:[{done:true}]},tech);
};

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');tech2=await addMember(db,'maintainer');
 operator=await addMember(db,'operator');operator2=await addMember(db,'operator');
 planner=await withCaps(await addMember(db,'planner'),['planejamento'],'planner');
 requester=await withCaps(await addMember(db,'operator'),['operacao','abastecimento'],'operator');
 scheduler=await withCaps(await addMember(db,'planner'),['planejamento','abastecimento'],'planner');
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 catImpact=(await reg('categories',{kind:'impacto',name:'Atraso de material'})).id;
 flow=(await flowsMutate('flows/save',{code:'MOV',name:'Movimentação',steps:[{key:'prep-0001',name:'Preparação'}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});
// Cada teste começa sem avisos de outro (os recibos vão junto, por cascata).
beforeEach(async()=>{await db.run('DELETE FROM alerts');await db.run('DELETE FROM alert_preventive_seen');await db.run('DELETE FROM alert_sweeps');});

test('lembrete: corretiva aberta volta ao Mantenedor depois de 1 h, não antes, e com reminder:true',async()=>{
 const {alert}=await corrective();
 // Mantenedor que não abriu: o pop-up da consulta marca a hora em que foi mostrado.
 const first=await pollAlerts(tech2,'');
 assert.ok(first.items.some(i=>i.id===alert.id));
 const t0=new Date();
 assert.deepEqual(await dueReminders(tech2,later(t0,30)),[],'antes de 1 h não volta');
 const r=await dueReminders(tech2,later(t0,61));
 assert.deepEqual(r.map(i=>i.id),[alert.id]);
 assert.equal(r[0].reminder,true);
 assert.equal(r[0].link.view,'man-corretivas');
 assert.deepEqual(await dueReminders(tech2,later(t0,62)),[],'recém-mostrado: espera mais 1 h');
 assert.equal((await dueReminders(tech2,later(t0,125))).length,1,'e volta de novo na hora seguinte');
 // Quem abriu a corretiva não vê o aviso na hora, mas é lembrado depois de 1 h (decisão 7.9).
 assert.ok(!(await pollAlerts(tech,'')).items.some(i=>i.id===alert.id),'o autor não recebe o pop-up');
 assert.deepEqual(await dueReminders(tech,later(t0,30)),[]);
 const mine=await dueReminders(tech,later(t0,61));
 assert.deepEqual(mine.map(i=>i.id),[alert.id]);assert.equal(mine[0].reminder,true);
 assert.equal((await receipt(alert.id,tech))!.hidden,false,'o primeiro lembrete torna o recibo do autor visível');
 assert.ok((await listAlerts(tech)).items.some(i=>i.id===alert.id),'e o aviso passa a constar no sino');
});

test('poll: o "e mais k" não conta avisos que voltam como lembrete na mesma resposta',async()=>{
 await corrective();
 const first=await pollAlerts(tech2,null);
 const ids:string[]=[];
 for(let i=0;i<12;i++)ids.push((await corrective()).alert.id);
 const feed=await pollAlerts(tech2,first.cursor);
 assert.equal(feed.items.length,10);assert.equal(feed.more,2);
 const remind=await dueReminders(tech2,new Date());
 assert.equal(remind.filter(i=>!i.reminder).length,3,'os 2 cortados e o anterior ao cursor (nunca mostrado) voltam como lembrete');
 const out=discountMore(feed,remind,first.cursor);
 const shown=new Set([...out.items.map(i=>i.id),...remind.map(i=>i.id)]);
 assert.equal(out.more,undefined,'os 2 cortados já viraram cartão: nada a mais');
 assert.equal(shown.size-1+(out.more??0),12,'ninguém contado duas vezes (descontado o aviso anterior ao cursor)');
 assert.ok(ids.every(id=>shown.has(id)));
 assert.equal(shown.size,13);
 // Sem lembrete na resposta, o `more` fica como está.
 assert.equal(discountMore(feed,[],first.cursor).more,2);
});

test('lembrete: só quem resolve — o Operador vê a NC crítica uma vez e não é lembrado; o Mantenedor é lembrado',async()=>{
 const {eq,imp}=await impediment();
 const id=await emit('nc_critica',{equipment:eq,impediment:imp},{actorId:operator.id});
 assert.equal(await receipt(id,operator),null,'o autor Operador não resolve: sem recibo');
 const shown=await pollAlerts(operator2,'');
 assert.ok(shown.items.some(i=>i.id===id),'o Operador vê uma vez');
 await pollAlerts(tech,'');await pollAlerts(planner,'');await pollAlerts(manager,'');
 const t=later(new Date(),90);
 assert.deepEqual(await dueReminders(operator2,t),[],'Operador não é lembrado');
 assert.deepEqual(await dueReminders(planner,t),[],'Planejamento resolve impacto, não NC crítica');
 assert.deepEqual((await dueReminders(tech,t)).map(i=>i.id),[id]);
 assert.deepEqual((await dueReminders(manager,t)).map(i=>i.id),[id],'a Gestão passa por todos');
});

test('lembrete: concluir a corretiva para o lembrete e grava resolved_at',async()=>{
 const {rec,alert:a}=await corrective(true);
 await pollAlerts(tech2,'');
 const t=later(new Date(),61);
 await finishCorrective(rec);
 assert.deepEqual(await dueReminders(tech2,t),[]);
 assert.ok((await alertRow(a.id))!.resolved_at,'resolved_at gravado');
 assert.deepEqual(await dueReminders(tech2,later(t,120)),[],'e não volta mais');
});

test('causa: impacto finalizado, solicitação agendada, reposição recebida e impedimento liberado encerram cada um o seu tipo',async()=>{
 // Impacto que pausa a OS.
 const wo=await launch();
 const step=(await db.first<Row>('SELECT id FROM os_steps WHERE work_order_id=?',wo))!;
 await ops('start',{stepId:step.id});
 const imp=await ops('note',{stepId:step.id,kind:'impacto',pausesOs:true,categoryId:catImpact,description:'Material não chegou'});
 const impAlert=(await db.first<Row>("SELECT id FROM alerts WHERE type='os_impacto' AND refs->>'occurrence'=?",imp.id))!.id as string;
 assert.equal(await open('os_impacto',impAlert,{occurrence:imp.id}),true);
 await ops('impact/finish',{id:imp.id,resolution:'Material chegou'});
 assert.equal(await open('os_impacto',impAlert,{occurrence:imp.id}),false,'impacto finalizado');
 // Solicitação de abastecimento.
 await mutate('stock',{operationKey:key(),fuelId:'diesel',quantity:500,reason:'Carga'},manager);
 const ap=(await mutate('appointments',{operationKey:key(),equipmentId:'eq1',fuelId:'diesel',hourmeter:102.5},requester) as {id:string}).id;
 const apAlert=(await db.first<Row>("SELECT id FROM alerts WHERE type='abast_solicitacao' AND refs->>'appointment'=?",ap))!.id as string;
 assert.equal(await open('abast_solicitacao',apAlert,{appointment:ap}),true);
 await mutate('appointments/schedule',{id:ap,version:0,scheduledAt:new Date(Date.now()+2*H).toISOString()},scheduler);
 assert.equal(await open('abast_solicitacao',apAlert,{appointment:ap}),false,'solicitação agendada');
 // Reposição de estoque (aberta, depois recebida por inteiro).
 const {rq,alert:rqAlert}=await lowStock();
 assert.equal(await open('estoque_minimo',rqAlert.id,{request:rq}),true);
 await mutate('requests/status',{id:rq,status:'purchasing'},manager);
 assert.equal(await open('estoque_minimo',rqAlert.id,{request:rq}),true,'em compra ainda é causa aberta');
 const rest=(await db.first<Row>('SELECT requested_milli-received_milli left FROM requests WHERE id=?',rq))!.left as number;
 await receive(rq,rest/1000);
 assert.equal((await db.first<Row>('SELECT status FROM requests WHERE id=?',rq))!.status,'received');
 assert.equal(await open('estoque_minimo',rqAlert.id,{request:rq}),false,'reposição recebida');
 // Impedimento liberado.
 const {eq,imp:impId}=await impediment();
 const ncAlert=await emit('nc_critica',{equipment:eq,impediment:impId});
 assert.equal(await open('nc_critica',ncAlert,{equipment:eq,impediment:impId}),true);
 await conditionMutate('condition/release',{id:impId,reason:'Freio regulado',evidence:'OM 1'},tech);
 assert.equal(await open('nc_critica',ncAlert,{equipment:eq,impediment:impId}),false,'impedimento liberado');
 // Sem referência ou sem linha: resolvida.
 assert.equal(await open('corretiva_aberta','x',{}),false);
 assert.equal(await open('corretiva_aberta','x',{registro:'inexistente'}),false);
});

test('causa: preventiva feita encerra o aviso das atrasadas só quando todas as do aviso saem de atrasada',async()=>{
 const a=await overdue('PV-A'),b=await overdue('PV-B');
 assert.deepEqual(await runDailySweep(new Date()),{ran:true,overdue:2});
 const al=(await db.first<Row>("SELECT id FROM alerts WHERE type='preventiva_atrasada' ORDER BY created_at DESC LIMIT 1"))!.id as string;
 assert.equal(await open('preventiva_atrasada',al,{}),true);
 await doPreventive(a.plan);
 assert.equal(await open('preventiva_atrasada',al,{}),true,'ainda sobra uma atrasada');
 await doPreventive(b.plan);
 assert.equal(await open('preventiva_atrasada',al,{}),false,'todas saíram de atrasada');
});

test('lembrete: duas consultas simultâneas da mesma pessoa entregam o lembrete uma vez',async()=>{
 const {alert:a}=await corrective();
 await pollAlerts(tech2,'');
 const t=later(new Date(),61);
 const [x,y]=await Promise.all([dueReminders(tech2,t),dueReminders(tech2,t)]);
 assert.equal(x.length+y.length,1);
 assert.deepEqual([...x,...y].map(i=>i.id),[a.id]);
});

test('lembrete: o gestor que causou o estoque mínimo não recebe na hora e é lembrado depois de 1 h',async()=>{
 const {rq,alert:a}=await lowStock();
 assert.equal(a.actor_id,manager.id);
 assert.ok(!(await pollAlerts(manager,'')).items.some(i=>i.id===a.id),'não recebe na hora');
 const t0=new Date();
 assert.deepEqual(await dueReminders(manager,later(t0,30)),[]);
 const r=await dueReminders(manager,later(t0,61));
 assert.ok(r.some(i=>i.id===a.id&&i.reminder===true));
 await mutate('requests/status',{id:rq,status:'cancelled',reason:'Teste'},manager);
 assert.ok(!(await dueReminders(manager,later(t0,200))).some(i=>i.id===a.id),'reposição cancelada: para');
});

test('lembrete: OS lançada e equipamento liberado nunca voltam',async()=>{
 await pollAlerts(operator,'');await pollAlerts(tech,'');
 const wo=await launch();
 const lan=(await db.first<Row>("SELECT id FROM alerts WHERE type='os_lancada' AND refs->>'os'=?",wo))!.id as string;
 const {eq,imp}=await impediment();
 const lib=await emit('equipamento_liberado',{equipment:eq,impediment:imp});
 await pollAlerts(operator,'');await pollAlerts(tech,'');await pollAlerts(manager,'');
 const t=later(new Date(),24*60);
 for(const who of [operator,tech,manager,planner]){
  const ids=(await dueReminders(who,t)).map(i=>i.id);
  assert.ok(!ids.includes(lan)&&!ids.includes(lib),'sem repetição');
 }
});

test('rotina: confere as causas e a limpeza de 90 dias poupa aviso com causa aberta',async()=>{
 const {rec,alert:a}=await corrective();
 await finishCorrective(rec);
 assert.equal((await alertRow(a.id))!.resolved_at,null,'ninguém consultou: ainda sem resolved_at');
 const old=new Date(Date.now()-91*86400000).toISOString();
 const {eq,imp}=await impediment();
 const keep=await emit('nc_critica',{equipment:eq,impediment:imp},{at:old});
 const {eq:eq2,imp:imp2}=await impediment();
 const gone=await emit('nc_critica',{equipment:eq2,impediment:imp2},{at:old});
 await conditionMutate('condition/release',{id:imp2,reason:'ok',evidence:'OM'},tech);
 const oldOs=await emit('os_cancelada',{},{at:old});
 assert.deepEqual(await runDailySweep(new Date()),{ran:true,overdue:0});
 assert.ok((await alertRow(a.id))!.resolved_at,'a rotina marcou a corretiva concluída');
 assert.ok(await alertRow(keep),'causa aberta: poupado');
 assert.equal(await alertRow(gone),null,'causa resolvida: limpo');
 assert.equal(await alertRow(oldOs),null,'não repete: limpo');
 const again=await checkOpenCauses();
 assert.equal(again,0,'nada novo a resolver');
});

test('causa: equipamento desativado encerra NC crítica, corretiva e solicitação',async()=>{
 // Desativa por UPDATE direto: o cadastro recusa inativar equipamento com abastecimento solicitado.
 const off=(eq:string)=>db.run('UPDATE equipment SET active=0 WHERE id=?',eq);
 const {eq,imp}=await impediment();
 const nc=await emit('nc_critica',{equipment:eq,impediment:imp});
 const c=await corrective();
 await mutate('stock',{operationKey:key(),fuelId:'diesel',quantity:500,reason:'Carga'},manager);
 const ap=(await mutate('appointments',{operationKey:key(),equipmentId:'eq1',fuelId:'diesel',hourmeter:102.5},requester) as {id:string}).id;
 const apAlert=(await db.first<Row>("SELECT id FROM alerts WHERE type='abast_solicitacao' AND refs->>'appointment'=?",ap))!.id as string;
 await db.run("UPDATE alert_receipts SET shown_at=?,read_at=? WHERE alert_id IN (?,?,?)",ago(2),ago(2),nc,c.alert.id,apAlert);
 assert.equal(await open('nc_critica',nc,{equipment:eq,impediment:imp}),true);
 assert.equal(await open('corretiva_aberta',c.alert.id,{registro:c.rec}),true);
 assert.equal(await open('abast_solicitacao',apAlert,{appointment:ap}),true);
 await off(eq);await off(c.eq);await off('eq1');
 assert.equal(await open('nc_critica',nc,{equipment:eq,impediment:imp}),false);
 assert.equal(await open('corretiva_aberta',c.alert.id,{registro:c.rec}),false);
 assert.equal(await open('abast_solicitacao',apAlert,{appointment:ap}),false);
 for(const who of [tech,manager,scheduler])assert.deepEqual((await dueReminders(who,new Date())).filter(i=>[nc,c.alert.id,apAlert].includes(i.id)),[]);
 for(const id of [nc,c.alert.id,apAlert])assert.ok((await alertRow(id))!.resolved_at,'resolved_at gravado');
 await db.run('UPDATE equipment SET active=1 WHERE id=?','eq1');
});

test('causa: combustível desativado encerra o estoque mínimo',async()=>{
 const {rq,alert}=await lowStock();
 assert.equal(await open('estoque_minimo',alert.id,{request:rq}),true);
 await db.run("UPDATE fuels SET active=0 WHERE id='diesel'");
 try{assert.equal(await open('estoque_minimo',alert.id,{request:rq}),false,'combustível inativo não repete')}
 finally{await db.run("UPDATE fuels SET active=1 WHERE id='diesel'")}
 assert.equal(await open('estoque_minimo',alert.id,{request:rq}),true,'reativado, volta a valer');
});

test('lembrete: aviso de OS de outra organização não lembra quem tem escopo diferente',async()=>{
 // Impacto que pausa uma OS da organização OPS: o Planejador com escopo só em outra organização não é lembrado; o sem escopo e a Gestão são.
 const other=(await registryMutate('registry/orgs',{name:'Outro cliente',acronym:'OUT',category:'cliente',color:'#7A2B5F'},manager) as {id:string}).id;
 const scoped=await withCaps(await addMember(db,'planner'),['planejamento'],'planner');
 await db.run('UPDATE members SET org_scope=ARRAY[?]::text[] WHERE id=?',other,scoped.id);
 const wo=await launch();
 const step=(await db.first<Row>('SELECT id FROM os_steps WHERE work_order_id=?',wo))!;
 await ops('start',{stepId:step.id});
 const imp=await ops('note',{stepId:step.id,kind:'impacto',pausesOs:true,categoryId:catImpact,description:'Material não chegou'});
 const a=(await db.first<Row>("SELECT id FROM alerts WHERE type='os_impacto' AND refs->>'occurrence'=?",imp.id))!.id as string;
 assert.ok(await receipt(a,planner),'sem escopo: recebeu');assert.equal(await receipt(a,scoped),null,'escopo de outra organização: sem recibo');
 // Mesmo com um recibo antigo (escopo trocado depois do aviso), o lembrete confere o escopo atual.
 await db.run('INSERT INTO alert_receipts(alert_id,member_id,created_at) SELECT id,?,created_at FROM alerts WHERE id=?',scoped.id,a);
 const t=later(new Date(),90);
 assert.deepEqual(await dueReminders(scoped,t),[],'escopo de outra organização: nenhum lembrete');
 assert.deepEqual((await dueReminders(planner,t)).map(i=>i.id),[a],'sem escopo: lembrado');
});

test('lembrete: acesso revogado depois do aviso encerra os lembretes',async()=>{
 const t=await addMember(db,'maintainer');
 const {alert}=await corrective();
 await pollAlerts(t,'');
 const t0=new Date();
 assert.equal((await dueReminders(t,later(t0,61))).length,1,'com acesso, lembra');
 await db.run("UPDATE members SET profile='almoxarife',capabilities='{}' WHERE id=?",t.id);
 assert.deepEqual(await dueReminders(t,later(t0,125)),[],'acesso revogado: nenhum lembrete');
 assert.ok(await alertRow(alert.id),'o aviso segue existindo para os demais');
});
