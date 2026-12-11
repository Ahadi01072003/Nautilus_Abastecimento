// Financeiro · as OS que nasceram de pedido do portal (berth_bookings.os_number = work_orders.number) são
// cobradas pelo Comercial: o motor de diárias e o previsto as ignoram, sem mexer nas OS comuns. Valores fictícios.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,seedBooking} from './helpers';
import {mutate} from '../lib/service';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {exportPreview} from '../lib/exports';
import {centralState} from '../lib/central';
import {financeMutate,orderUses,financePanel,dailyRows,forecastRows} from '../lib/finance';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,planner:Member,fin:Member;
let org:string,loc:string;
const H=3600_000;
const key=()=>crypto.randomUUID();
const at=(h:number)=>new Date(Date.now()+h*H).toISOString();
const set=async(who:Member,caps:string[],profile:string)=>{const m=await db.first('SELECT * FROM members WHERE id=?',who.id);await mutate('members',{id:who.id,username:m!.username,name:m!.name,role:profile,capabilities:caps},manager);return {...who,profile,capabilities:caps} as Member;};
const fm=(path:string,b:Row,who:Member=fin)=>financeMutate('finance/'+path,b,who) as Promise<Row>;
const day=(h:number)=>at(h).slice(0,10);
const panel=(eq:string)=>financePanel(fin,new URL(`http://x/?from=${day(-96)}&to=${day(48)}&org=${org}`)).then(p=>({row:p.rows.find(r=>r.equipmentId===eq),det:p.detail[`${eq}|${org}`]}));

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 planner=await set(await addMember(db,'planner'),['planejamento'],'planner');
 fin=await set(await addMember(db,'planner'),['financeiro'],'planner');
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 org=(await reg('orgs',{name:'Cliente Teste',acronym:'CTE',category:'cliente',color:'#2B5F7A'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base de testes'})).id;
 const type=(await reg('equipment-types',{name:'Plataforma'})).id;
 await db.run("UPDATE equipment SET type_id=? WHERE id IN ('eq1','eq2')",type);
 for(const eq of ['eq1','eq2'])await financeMutate('finance/rates',{equipmentId:eq,orgId:org,hourly:500,hoursPerDay:8,validFrom:'2020-01-01'},manager);
 await flowsMutate('flows/save',{code:'ICA',name:'Içamento',steps:[{key:'a-0001',name:'Preparação',needs:[{equipmentTypeId:type,quantity:1}]}]},manager);
});
after(async()=>{await ctx.drop();});

/** OS livre com o equipamento reservado no período; `portal` liga um pedido do portal ao número dela. */
async function launch(start:number,end:number,eq:string,portal=false){
 const {id}=await planningMutate('planning/create-free',{},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,title:'Içamento',orgId:org,locationId:loc,plannedStart:at(start),plannedEnd:at(end),description:'',
  steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:null,plannedEnd:null,
   needs:s.needs.map((n:Row)=>({equipmentTypeId:n.equipment_type_id,functionId:n.function_id,materialId:n.material_id,quantity:n.quantity,amount:n.amount,unit:n.unit})),equipmentIds:[eq],operatorIds:[],equipmentHours:{[eq]:3}}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 const wo=(await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string}).workOrderId;
 const number=Number((await db.first('SELECT number FROM work_orders WHERE id=?',wo))!.number);
 if(portal){const b=await seedBooking(db,{startsAt:'2030-03-01T10:00:00Z',endsAt:'2030-03-01T12:00:00Z'});await db.run('UPDATE berth_bookings SET os_number=? WHERE id=?',number,b.id);}
 return {wo,number};
}
/** Uso gravado direto no banco: simula dado legado numa OS do portal (o servidor agora recusa o registro). */
const legado=(wo:string,eq:string,from:number,to:number|null)=>db.run("INSERT INTO equipment_uses(id,work_order_id,equipment_id,org_id,started_at,ended_at,end_source,started_by,started_by_name,review,operation_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
 crypto.randomUUID(),wo,eq,org,at(from),to==null?null:at(to),to==null?null:'registrado',fin.id,'Teste',to==null?'normal':'a_conferir',key(),at(0));
const usar=(wo:string,eq:string,from:number,to:number)=>fm('uses/start',{operationKey:key(),workOrderId:wo,equipmentId:eq,startedAt:at(from),endedAt:at(to),confirm:true});

test('OS do portal com uso de equipamento e tarifa: sem diária no painel, nas diárias e no previsto',async()=>{
 const p=await launch(-31,-27,'eq2',true);
 await legado(p.wo,'eq2',-30,-28);
 const {row,det}=await panel('eq2');
 assert.ok(row,'o par equipamento e cliente continua no painel');
 assert.equal(row!.dailies,0);assert.equal(row!.confirmedCents+row!.pendingCents,0);
 assert.equal(row!.requests,0);assert.equal(row!.plannedDailies,0);assert.equal(row!.plannedCents,0);
 assert.equal(det.dailies.length,0);assert.equal(det.pending.length,0);assert.equal(det.forecast.length,0);
 const tag=(await db.first("SELECT tag FROM equipment WHERE id='eq2'"))!.tag;
 assert.equal((await dailyRows({start:null,end:null,org},null)).filter(r=>r.tag===tag).length,0);
 assert.equal((await forecastRows({start:null,end:null,org},null)).filter(r=>r.tag===tag&&r.order_org!==undefined&&r.number===p.number).length,0);
});

test('OS comum do mesmo cliente e equipamento continua com diária e não junta com o uso da OS do portal',async()=>{
 const p=await launch(-31,-28,'eq1',true),n=await launch(-27,-23,'eq1');
 await legado(p.wo,'eq1',-30,-29);await usar(n.wo,'eq1',-26,-25);
 const view=await orderUses(fin,n.wo);
 assert.equal(view.dailies.length,1,'a diária da OS comum não foi atendida pela OS do portal');
 assert.equal(view.dailies[0].openerNumber,n.number);assert.equal(view.dailies[0].valueCents,500*8*100);
 const {row,det}=await panel('eq1');
 assert.equal(row!.dailies,1);assert.deepEqual(det.dailies[0].orderNumbers,[n.number]);
 assert.deepEqual(det.forecast.map(o=>o.number),[n.number],'o previsto só traz a OS comum');
 assert.equal(row!.requests,1);assert.ok(row!.plannedDailies>=1);
 const d=await dailyRows({start:null,end:null,org},null),tag=(await db.first("SELECT tag FROM equipment WHERE id='eq1'"))!.tag;
 assert.deepEqual(d.filter(r=>r.tag===tag).map(r=>r.opener),[n.number]);
 assert.ok((await forecastRows({start:null,end:null,org},null)).every(r=>r.number!==p.number));
 // Exportação de usos: só o uso da OS comum (o da OS do portal fica de fora).
 const ex=await exportPreview(fin,new URL(`http://x/export?sets=recobraveis_usos&format=csv&org=${org}`));
 assert.equal(ex.counts.recobraveis_usos,1);
});

test('orderUses da OS do portal traz portal:true',async()=>{
 const p=await launch(-31,-29,'eq2',true);
 const v=await orderUses(fin,p.wo);
 assert.equal(v.portal,true);assert.equal(v.eligible,false);assert.deepEqual(v.dailies,[]);
 const comum=await launch(-20,-18,'eq2');
 assert.equal((await orderUses(fin,comum.wo)).portal,false);
});

test('registrar uso numa OS do portal: 409 com o texto exato e nada gravado',async()=>{
 const p=await launch(-31,-29,'eq2',true);
 await assert.rejects(()=>usar(p.wo,'eq2',-30,-29.5),(e:Row)=>e.status===409&&e.message==='OS do portal: cobrança pelo Comercial.');
 assert.equal(Number((await db.first('SELECT count(*)::int n FROM equipment_uses WHERE work_order_id=?',p.wo))!.n),0);
 assert.equal((await orderUses(fin,p.wo)).can.register,false);
});

test('painel central: uso de OS do portal não gera aviso de uso aberto nem a conferir; o de OS comum gera',async()=>{
 const p=await launch(-300,-290,'eq2',true),n=await launch(-280,-270,'eq1');
 const alerts=async()=>(await centralState(manager)).alerts as Row[];
 const count=async()=>{const a=(await alerts()).find(x=>x.id==='uses:review');return a?Number(String(a.title).match(/^(\d+)/)![1]):0;};
 const base=await count();
 await legado(p.wo,'eq2',-10,null);   // aberto há dias, em OS do portal
 await legado(p.wo,'eq2',-299,-298.5);  // a conferir, em OS do portal
 const before=await alerts();
 const popen=await db.first('SELECT id FROM equipment_uses WHERE work_order_id=? AND ended_at IS NULL',p.wo);
 assert.ok(popen&&!before.some(x=>x.id==='use:'+popen.id),'sem aviso de uso aberto da OS do portal');
 assert.equal(await count(),base,'sem usos a conferir da OS do portal');
 await legado(n.wo,'eq1',-10,null);
 await legado(n.wo,'eq1',-279,-278.5);
 const open=await db.first('SELECT id FROM equipment_uses WHERE work_order_id=? AND ended_at IS NULL',n.wo);
 const after=await alerts();
 assert.ok(after.some(x=>x.id==='use:'+open!.id),'uso aberto de OS comum continua avisando');
 assert.equal(await count(),base+1,'uso a conferir de OS comum continua contando');
});
