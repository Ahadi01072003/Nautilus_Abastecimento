// Manutenção · Entrega 2 (KPIs), parte de banco: jornada da frota guardada em maintenance_settings (migração 0040),
// editável pela Manutenção e usada para congelar o lucro cessante só nas horas de jornada.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,key,priceType} from './helpers';
import {registryMutate} from '../lib/registry';
import {maintenanceMutate,maintenanceRecord,maintenanceRecords,jornadaSetting} from '../lib/maintenance';
import {DEFAULT_JORNADA} from '../lib/maintenance-jornada';
import type {Member} from '../lib/permissions';
import {maintenanceKpis,maintenanceKpisEquipment,periodOf} from '../lib/maintenance-kpis';
import {saoPauloDate} from '../lib/sp-date';
import type {Database,Executor,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,operator:Member;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const setting=()=>db.first('SELECT jornada_start,jornada_end,updated_at FROM maintenance_settings WHERE id=?','frota') as Promise<Row>;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');
 operator=await addMember(db,'operator');
});
after(async()=>{await ctx.drop();});

test('jornada padrão 08:00–20:00 vem da migração',async()=>{
 const s=await setting();
 assert.equal(s.jornada_start,'08:00');assert.equal(s.jornada_end,'20:00');
 assert.deepEqual(await jornadaSetting(db),DEFAULT_JORNADA);
});

test('concluir corretiva de sexta 18h a segunda 10h congela 28 h',async()=>{
 const {id:typeId}=await registryMutate('registry/equipment-types',{name:'Empilhadeira'},manager) as Row;
 await priceType(db,typeId,18000);
 await db.run('UPDATE equipment SET type_id=? WHERE id=?',typeId,'eq1');
 // sexta 06/11 18:00 SP (21:00Z) até segunda 09/11 10:00 SP (13:00Z): 2 + 12 + 12 + 2 h dentro de 08:00–20:00
 const r=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:'eq1',origin:'outro',failure:'Vazamento',responsibleName:'Equipe da oficina',stopped:true,
  startedAt:'2026-11-06T21:00:00Z',endedAt:'2026-11-09T13:00:00Z',downtimeStart:'2026-11-06T21:00:00Z',downtimeEnd:'2026-11-09T13:00:00Z',points:['Cilindro trocado']},tech) as Row;
 const rec=await db.first('SELECT lost_hours::float8 lost_hours,lost_cents FROM maintenance_records WHERE id=?',r.id) as Row;
 assert.equal(rec.lost_hours,28);assert.equal(rec.lost_cents,504000);
});

test('maint/jornada: Manutenção altera, Operação recebe 403, updatedAt velho recebe 409, auditoria registra antes e depois',async()=>{
 const before=await setting();
 await rejects(maintenanceMutate('maint/jornada',{start:'06:00',end:'22:00',updatedAt:before.updated_at},operator),403);
 const r=await maintenanceMutate('maint/jornada',{start:'06:00',end:'24:00',updatedAt:before.updated_at},tech) as Row;
 assert.deepEqual(r.jornada,{start:'06:00',end:'24:00'});
 const after=await setting();
 assert.equal(after.jornada_start,'06:00');assert.equal(after.jornada_end,'24:00');
 assert.equal(r.updatedAt,after.updated_at);
 assert.deepEqual(await jornadaSetting(db),{start:'06:00',end:'24:00'});
 await rejects(maintenanceMutate('maint/jornada',{start:'07:00',end:'19:00',updatedAt:before.updated_at},tech),409,/alterada por outra pessoa/);
 const a=await db.first("SELECT detail FROM audits WHERE action='Manutenção: jornada da frota atualizada'") as Row;
 const d=typeof a.detail==='string'?JSON.parse(a.detail):a.detail;
 assert.deepEqual(d.before,{start:'08:00',end:'20:00'});assert.deepEqual(d.after,{start:'06:00',end:'24:00'});
 // o gestor também altera
 const m=await maintenanceMutate('maint/jornada',{start:'08:00',end:'20:00',updatedAt:after.updated_at},manager) as Row;
 assert.deepEqual(m.jornada,DEFAULT_JORNADA);
});

test('maint/jornada recusa 20:00→08:00 com 400 /Jornada inválida/',async()=>{
 const s=await setting();
 await rejects(maintenanceMutate('maint/jornada',{start:'20:00',end:'08:00',updatedAt:s.updated_at},tech),400,/Jornada inválida/);
 await rejects(maintenanceMutate('maint/jornada',{start:'8h',end:'20:00',updatedAt:s.updated_at},tech),400,/Jornada inválida/);
 assert.deepEqual(await setting(),s);
});

/* ───────────── consulta da frota (maint/kpis) ───────────── */

const NOW=Date.now(),DAY=86400000,iso=(ms:number)=>new Date(ms).toISOString();
const FIXED='from=2026-11-01&to=2026-11-14';
let typeE1:string,seq=0,planned=0;
const raw=(fn:(tx:Executor)=>Promise<unknown>)=>db.tx(async tx=>{await tx.run('SET LOCAL session_replication_role=replica');await fn(tx);});
const kpis=(m:Member,qs=FIXED,now=NOW)=>maintenanceKpis(m,new URL(`http://x/api/maint/kpis?${qs}`),now);
const cur=(r:Awaited<ReturnType<typeof maintenanceKpis>>,eq:string)=>r.equipment.find(e=>e.id===eq)!.cur;
async function newEq(typeId:string|null=typeE1){
 const id='k'+(++seq);
 await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,?,?,?,ARRAY['diesel'],1)",id,'KPI-'+seq,'Equipamento '+seq,'Empilhadeira',typeId);
 return id;
}
const reading=(eq:string,value:number,at:string,kind='horimetro')=>raw(tx=>tx.run("INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,author_id,author_name) VALUES(?,?,?,?,?,?,'manual',?,?)",key(),eq,kind,value,at,at,tech.id,tech.name));
type Rec={eq:string,kind?:'corretiva'|'preventiva',status?:'em_andamento'|'concluida'|'anulada',start:string,end?:string|null,ds?:string|null,de?:string|null,parts?:number|null,labor?:number|null,lostH?:number|null,lostC?:number|null,q?:string|null,failure?:string};
async function rec(o:Rec){
 const id=key(),kind=o.kind||'corretiva',status=o.status||(o.end?'concluida':'em_andamento'),done=status==='concluida',void_=status==='anulada';
 let planId:string|null=null;
 if(kind==='preventiva'){planId='pl'+(++planned);await db.run("INSERT INTO maintenance_plans(id,equipment_id,name,method,interval_value,anchor_date,created_at,created_by,updated_at) VALUES(?,?,?,'dias',30,'2026-01-01',?,?,?)",planId,o.eq,'Revisão geral '+planned,iso(NOW),manager.id,iso(NOW));}
 await raw(tx=>tx.run(`INSERT INTO maintenance_records(id,kind,equipment_id,plan_id,cycle,status,started_at,ended_at,responsible_name,failure,stopped,origin,downtime_start,downtime_end,parts_cents,labor_cents,lost_hours,lost_cents,checklist_question_id,
   operation_key,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name,voided_at,voided_by,voided_by_name,void_reason)
  VALUES(?,?,?,?,?,?,?,?,'Equipe',?,?,'outro',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,kind,o.eq,planId,planId?1:null,status,o.start,done?o.end??null:null,o.failure??'Vazamento',o.ds?1:0,o.ds??null,o.de??null,o.parts??null,o.labor??null,o.lostH??null,o.lostC??null,o.q??null,
  key(),o.start,tech.id,tech.name,done?o.end:null,done?tech.id:null,done?tech.name:null,void_?o.start:null,void_?manager.id:null,void_?manager.name:null,void_?'Lançada por engano':null));
 return id;
}

test('periodOf: padrão são os 30 dias até hoje (SP); fim limitado a agora; anterior do mesmo tamanho',()=>{
 const now=Date.parse('2026-11-10T15:30:00Z');// 12:30 em São Paulo
 const p=periodOf(new URL('http://x/api/maint/kpis'),now);
 assert.equal(p.to,'2026-11-10');assert.equal(p.from,'2026-10-12');assert.equal(p.days,30);
 assert.equal(p.startMs,Date.parse('2026-10-12T03:00:00Z'));assert.equal(p.endMs,now);
 // o atual vai até agora (29 dias e 12,5 h): o anterior tem o mesmo tamanho e termina onde o atual começa
 assert.equal(p.prevEndMs,p.startMs);assert.equal(p.prevEndMs-p.prevStartMs,p.endMs-p.startMs);
 assert.equal(p.prevStartMs,Date.parse('2026-09-12T14:30:00Z'));assert.equal(p.prevFrom,'2026-09-12');assert.equal(p.prevTo,'2026-10-11');assert.equal(p.limited,false);
 const q=periodOf(new URL('http://x/?from=2026-11-01&to=2026-11-14'),now);
 assert.equal(q.endMs,Date.parse('2026-11-10T15:30:00Z'));assert.equal(q.days,10);assert.equal(q.limited,true);assert.equal(q.prevFrom,'2026-10-22');assert.equal(q.prevEndMs-q.prevStartMs,q.endMs-q.startMs);
 const past=periodOf(new URL('http://x/?from=2026-11-01&to=2026-11-05'),now);
 assert.equal(past.endMs,Date.parse('2026-11-06T03:00:00Z'));assert.equal(past.prevStartMs,Date.parse('2026-10-27T03:00:00Z'));// passado: 5 dias cheios dos dois lados
 // fim no futuro: limitado a hoje (sem erro), com o aviso; o tamanho e o anterior seguem o período já limitado
 const future=periodOf(new URL('http://x/?from=2026-11-01&to=2026-11-30'),now);
 assert.equal(future.to,'2026-11-10');assert.equal(future.limited,true);assert.equal(future.days,10);assert.equal(future.endMs,now);
 assert.equal(periodOf(new URL('http://x/?to=2027-01-01'),now).from,'2026-10-12');
 assert.equal(periodOf(new URL('http://x/?from=2026-11-01&to=2026-11-10'),now).limited,false);
 for(const bad of ['from=2026-02-30&to=2026-03-05','from=abc','from=2026-11-05&to=2026-11-01','from=2025-01-01&to=2026-03-01','from=2026-12-01&to=2026-12-05'])
  assert.throws(()=>periodOf(new URL('http://x/?'+bad),now),(e:{status?:number;message:string})=>e.status===400&&/^Período inválido: /.test(e.message),bad);
 assert.doesNotThrow(()=>periodOf(new URL('http://x/?from=2025-11-10&to=2026-11-10'),now));// 366 dias
});

test('kpis: operação pela maior leitura até o fim menos a maior antes do início',async()=>{
 typeE1=(await registryMutate('registry/equipment-types',{name:'Empilhadeira KPI',macroType:'empilhadeira'},manager) as Row).id;
 await priceType(db,typeE1,18000);
 const e=await newEq();
 await reading(e,100,'2026-10-31T15:00:00Z');await reading(e,130,'2026-11-05T15:00:00Z');await reading(e,150,'2026-11-20T15:00:00Z');
 await reading(e,9999,'2026-11-05T15:00:00Z','odometro');
 const r=await kpis(tech),c=cur(r,e);
 assert.equal(c.opH,30);assert.equal(c.opNoAdvance,false);assert.equal(c.opInconsistent,false);assert.equal(c.jornadaH,168);
 assert.equal(c.lastReadingAt,'2026-11-05T15:00:00.000Z');
 const p=r.equipment.find(x=>x.id===e)!.prev;// só a leitura de 31/10 no anterior, sem leitura antes: sem avanço
 assert.equal(p.opH,0);assert.equal(p.opNoAdvance,true);
});

test('kpis: sem leitura no período: opH nulo; leitura sem avanço: opNoAdvance',async()=>{
 const none=await newEq(),before=await newEq(),flat=await newEq();
 await reading(before,50,'2026-10-20T15:00:00Z');
 await reading(flat,200,'2026-11-03T15:00:00Z');await reading(flat,200,'2026-11-04T15:00:00Z');
 const r=await kpis(manager);
 for(const e of [none,before]){assert.equal(cur(r,e).opH,null);assert.equal(cur(r,e).opNoAdvance,false);assert.equal(cur(r,e).lastReadingAt,null);}
 assert.equal(cur(r,flat).opH,0);assert.equal(cur(r,flat).opNoAdvance,true);
});

test('kpis: leitura anterior maior que todas as do período (digitação errada): opH=0 e leitura inconsistente, nunca negativo',async()=>{
 const e=await newEq();
 await reading(e,1000,'2026-10-31T15:00:00Z');await reading(e,100,'2026-11-03T15:00:00Z');await reading(e,130,'2026-11-05T15:00:00Z');
 const c=cur(await kpis(tech),e);
 assert.equal(c.opH,0);assert.equal(c.opNoAdvance,true);assert.equal(c.opInconsistent,true);
});

test('kpis: primeira leitura do período maior que a última (em ordem de tempo): leitura inconsistente, opH nunca negativo',async()=>{
 const e=await newEq();
 await reading(e,500,'2026-11-03T15:00:00Z');await reading(e,120,'2026-11-05T15:00:00Z');
 const c=cur(await kpis(tech),e);
 assert.equal(c.opH,0);assert.equal(c.opInconsistent,true);
 // leituras crescentes e normais não marcam nada
 const ok=await newEq();
 await reading(ok,100,'2026-10-31T15:00:00Z');await reading(ok,110,'2026-11-03T15:00:00Z');await reading(ok,130,'2026-11-05T15:00:00Z');
 assert.equal(cur(await kpis(tech),ok).opInconsistent,false);
});

test('kpis: horímetro maior que as horas corridas marca opInconsistent',async()=>{
 const e=await newEq();
 await reading(e,100,'2026-10-31T15:00:00Z');await reading(e,1100,'2026-11-10T15:00:00Z');
 const c=cur(await kpis(tech),e);
 assert.equal(c.opH,1000);assert.equal(c.opInconsistent,true);
});

test('kpis: falha conta pela parada que começou no período; sem parada vai para noStop; anulada fica fora',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-11-03T12:00:00Z',end:'2026-11-03T18:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T18:00:00Z',lostH:6,lostC:108000});
 await rec({eq:e,start:'2026-11-04T12:00:00Z',end:'2026-11-04T14:00:00Z'});// sem parada
 await rec({eq:e,status:'anulada',start:'2026-11-05T12:00:00Z',ds:'2026-11-05T12:00:00Z'});
 await rec({eq:e,start:'2026-10-30T12:00:00Z',end:'2026-11-02T14:00:00Z',ds:'2026-10-30T12:00:00Z',de:'2026-11-02T14:00:00Z',lostH:0,lostC:0});// falha do período anterior
 const r=await kpis(tech),c=cur(r,e),p=r.equipment.find(x=>x.id===e)!.prev;
 assert.equal(c.failures,1);assert.equal(c.noStop,1);assert.equal(p.failures,1);assert.equal(p.noStop,0);
 assert.equal(c.repairN,2);// as duas paradas terminaram em 03/11 e 02/11
});

test('kpis: parada de sexta 18h a segunda 10h: downCorrH=28, repairH=28, repairN=1',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-11-06T21:00:00Z',end:'2026-11-09T13:00:00Z',ds:'2026-11-06T21:00:00Z',de:'2026-11-09T13:00:00Z',lostH:28,lostC:504000});
 const c=cur(await kpis(tech),e);
 assert.equal(c.downCorrH,28);assert.equal(c.repairH,28);assert.equal(c.repairN,1);assert.equal(c.failures,1);assert.equal(c.lostCents,504000);
});

test('kpis: preventiva 09h–12h dentro de uma parada de corretiva não soma de novo',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-11-10T11:00:00Z',end:'2026-11-10T23:00:00Z',ds:'2026-11-10T11:00:00Z',de:'2026-11-10T23:00:00Z',lostH:12,lostC:216000});
 await rec({eq:e,kind:'preventiva',start:'2026-11-10T12:00:00Z',end:'2026-11-10T15:00:00Z'});// 09h–12h, dentro da corretiva
 await rec({eq:e,kind:'preventiva',start:'2026-11-11T11:00:00Z',end:'2026-11-11T15:00:00Z'});// 08h–12h, sozinha
 const c=cur(await kpis(tech),e);
 assert.equal(c.downCorrH,12);assert.equal(c.downPrevH,4);
});

test('kpis: parada aberta conta em openStops e fica fora do MTTR',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-11-12T11:00:00Z',ds:'2026-11-12T11:00:00Z'});// aberta até o fim do período (14/11)
 const c=cur(await kpis(tech),e);
 assert.equal(c.openStops,1);assert.equal(c.repairN,0);assert.equal(c.repairH,0);assert.equal(c.failures,1);assert.equal(c.inCourse,1);
 assert.equal(c.downCorrH,36);// 12, 13 e 14/11: 12 h de jornada em cada dia
});

test('kpis: valor em curso para no fim da parada da liberação técnica, igual em duas consultas com 1 min de intervalo',async()=>{
 const e=await newEq();
 // corretiva aberta, parada encerrada pela liberação técnica: 08h–20h de 10/11 (12 h), menos as 2 h já congeladas em outra corretiva
 await rec({eq:e,start:'2026-11-10T11:00:00Z',ds:'2026-11-10T11:00:00Z',de:'2026-11-10T23:00:00Z'});
 await rec({eq:e,start:'2026-11-10T15:00:00Z',end:'2026-11-10T17:00:00Z',ds:'2026-11-10T15:00:00Z',de:'2026-11-10T17:00:00Z',lostH:2,lostC:36000});
 const a=cur(await kpis(tech,FIXED,NOW),e),b=cur(await kpis(tech,FIXED,NOW+60000),e);
 assert.equal(a.lostCents,12*18000);// 36000 congelado + 180000 em curso = 12 h × R$ 180
 assert.equal(a.inCourse,1);assert.equal(a.openStops,0);
 assert.deepEqual(b,a);
});

test('kpis: concluída sem peças nem mão de obra conta em noCost',async()=>{
 const e=await newEq(),t=await newEq(null);
 await rec({eq:e,start:'2026-11-03T12:00:00Z',end:'2026-11-03T14:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T14:00:00Z',lostH:2,lostC:36000});
 await rec({eq:e,start:'2026-11-04T12:00:00Z',end:'2026-11-04T14:00:00Z',parts:10000,labor:0});
 await rec({eq:t,start:'2026-11-03T12:00:00Z',end:'2026-11-03T14:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T14:00:00Z',lostH:2,lostC:null,parts:500});
 const r=await kpis(tech),c=cur(r,e);
 assert.equal(c.noCost,1);assert.equal(c.partsCents,10000);assert.equal(c.laborCents,0);assert.equal(c.lostCents,36000);assert.equal(c.noHourly,false);
 const s=cur(r,t);
 assert.equal(s.noHourly,true);assert.equal(s.lostCents,0);assert.equal(s.noCost,0);
});

test('kpis: período que termina hoje não conta jornada futura',async()=>{
 const e=await newEq();
 const now=Date.parse('2026-11-10T15:30:00Z');// 12:30 SP: 6 dias cheios + 4,5 h
 const r=await kpis(tech,'from=2026-11-04&to=2026-11-10',now);
 assert.equal(cur(r,e).jornadaH,6*12+4.5);
 assert.equal(r.period.endMs,now);
 const live=await kpis(tech,`from=${saoPauloDate(new Date())}&to=${saoPauloDate(new Date())}`);
 assert.ok(cur(live,e).jornadaH<=12);
});

test('kpis: NC por texto normalizado entre versões: Pneus 2 NC em 4 checklists respondidos; NA fora; corretiva ligada soma',async()=>{
 const e=await newEq();
 const tpl=async(code:string,texts:string[])=>{
  const id=(await registryMutate('registry/checklists',{code,title:'Modelo '+code,moment:'pre_uso',generalUse:true,questions:texts.map(text=>({text,required:true,critical:false,target:'equipamento',allowNa:true}))},manager) as Row).id;
  const v=(await db.first('SELECT id FROM checklist_versions WHERE template_id=?',id))!.id as string;
  const qs=await db.all('SELECT id,text FROM checklist_questions WHERE version_id=? ORDER BY position',v);
  return {v,q:Object.fromEntries(qs.map(x=>[x.text,x.id as string]))};
 };
 const A=await tpl('KPI-A',['Pneus','Freio']),B=await tpl('KPI-B',['PNEUS']);
 let n=0;
 const done=(version:string,at:string,answers:[string,string][],status='concluido')=>raw(async tx=>{
  const id=key(),rd=key(),draft=status==='rascunho';
  await tx.run("INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,author_id,author_name) VALUES(?,?,'odometro',?,?,?,'checklist',?,?)",rd,e,++n,at,at,operator.id,operator.name);
  await tx.run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,status,created_at,created_by,created_by_name,completed_at,completed_by,completed_by_name,operation_key,reading_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
   id,version,e,10,status,at,operator.id,operator.name,draft?null:at,draft?null:operator.id,draft?null:operator.name,key(),draft?null:rd);
  for(const [q,a] of answers)await tx.run('INSERT INTO checklist_answers(instance_id,version_id,question_id,answer,answered_at,answered_by,answered_by_name) VALUES(?,?,?,?,?,?,?)',id,version,q,a,at,operator.id,operator.name);
 });
 await done(A.v,'2026-11-02T12:00:00Z',[[A.q.Pneus,'NC'],[A.q.Freio,'C']]);
 await done(A.v,'2026-11-03T12:00:00Z',[[A.q.Pneus,'C']]);
 await done(A.v,'2026-11-04T12:00:00Z',[[A.q.Pneus,'NA']]);
 await done(B.v,'2026-11-05T12:00:00Z',[[B.q.PNEUS,'NC']]);
 await done(B.v,'2026-11-06T12:00:00Z',[[B.q.PNEUS,'C']]);
 await done(A.v,'2026-10-20T12:00:00Z',[[A.q.Pneus,'NC']]);// fora do período
 await done(A.v,'2026-11-07T12:00:00Z',[[A.q.Pneus,'NC']],'rascunho');// não concluído
 // corretiva aberta pelo item, ligada à pergunta da outra versão; e outra sem ligação
 await rec({eq:e,start:'2026-11-03T12:00:00Z',end:'2026-11-03T14:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T14:00:00Z',parts:10000,labor:5000,lostH:2,lostC:36000,q:B.q.PNEUS});
 await rec({eq:e,start:'2026-11-04T12:00:00Z',end:'2026-11-04T14:00:00Z',parts:700});
 const r=await kpis(tech);
 const pneus=r.ncs.find(x=>x.equipmentId===e&&x.itemKey==='pneus')!,freio=r.ncs.find(x=>x.equipmentId===e&&x.itemKey==='freio')!;
 assert.equal(pneus.nc,2);assert.equal(pneus.answered,4);assert.equal(pneus.critical,false);
 assert.equal(pneus.correctives,1);assert.equal(pneus.valueCents,10000+5000+36000);
 assert.equal(freio.nc,0);assert.equal(freio.answered,1);assert.equal(freio.correctives,0);assert.equal(freio.valueCents,0);
 // valor por intervalo do gráfico: 14 dias, a falha de 03/11 cai no terceiro; a de 04/11 no quarto
 assert.equal(r.buckets.unit,'dia');assert.equal(r.buckets.starts.length,14);
 const v=r.valueByBucket.find(x=>x.equipmentId===e)!.cents;
 assert.equal(v[2],51000);assert.equal(v[3],700);assert.equal(v.reduce((s,x)=>s+x,0),cur(r,e).partsCents+cur(r,e).laborCents+cur(r,e).lostCents);
});

test('kpis: NC de checklist de OS com equipamento: só perguntas do equipamento; critical vem junto',async()=>{
 const e=await newEq();
 const tid=(await registryMutate('registry/checklists',{code:'KPI-OS',title:'Modelo OS',moment:'pre_uso',generalUse:true,questions:[
  {text:'Mangueiras OS',required:true,critical:true,target:'equipamento',allowNa:true},
  {text:'Área isolada OS',required:true,critical:false,target:'atividade',allowNa:true}]},manager) as Row).id;
 const v=(await db.first('SELECT id FROM checklist_versions WHERE template_id=?',tid))!.id as string;
 const qs=Object.fromEntries((await db.all('SELECT id,text FROM checklist_questions WHERE version_id=?',v)).map(x=>[x.text,x.id as string]));
 const at='2026-11-08T12:00:00Z',id=key();
 await raw(async tx=>{
  await tx.run('INSERT INTO checklist_instances(id,work_order_id,version_id,equipment_id,status,created_at,created_by,created_by_name,completed_at,completed_by,completed_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
   id,'wo-kpi-os',v,e,'concluido',at,operator.id,operator.name,at,operator.id,operator.name,key());
  for(const q of Object.values(qs))await tx.run('INSERT INTO checklist_answers(instance_id,version_id,question_id,answer,answered_at,answered_by,answered_by_name) VALUES(?,?,?,?,?,?,?)',id,v,q,'NC',at,operator.id,operator.name);
 });
 const r=await kpis(tech),mine=r.ncs.filter(x=>x.equipmentId===e);
 assert.equal(mine.length,1);
 assert.equal(mine[0].itemKey,'mangueiras os');assert.equal(mine[0].nc,1);assert.equal(mine[0].answered,1);assert.equal(mine[0].critical,true);
});

test('kpis: situação agora lista preventiva aberta há 4 dias com staleDays=4, parada aberta e impedimento',async()=>{
 const p=await newEq(),c=await newEq(),i=await newEq();
 const started=iso(NOW-4*DAY-3600000);
 await rec({eq:p,kind:'preventiva',start:started});
 await rec({eq:c,start:iso(NOW-2*3600000),ds:iso(NOW-2*3600000),failure:'Mastro travado'});
 await raw(tx=>tx.run("INSERT INTO equipment_impediments(id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name) VALUES(?,?,'manual','Sem freio','manual:1',?,?,?)",key(),i,iso(NOW-DAY),manager.id,manager.name));
 const r=await kpis(tech);
 const prev=r.now.find(x=>x.equipmentId===p)!,corr=r.now.find(x=>x.equipmentId===c)!,imp=r.now.find(x=>x.equipmentId===i)!;
 assert.equal(prev.kind,'preventiva');assert.equal(prev.staleDays,4);assert.equal(prev.since,started);
 assert.equal(corr.kind,'corretiva');assert.equal(corr.text,'Mastro travado');assert.equal(corr.staleDays,null);
 assert.equal(imp.kind,'impedimento');assert.equal(imp.text,'Sem freio');
});

test('kpis: comparable é falso quando o período anterior começa antes do primeiro registro',async()=>{
 const e=await newEq();
 await reading(e,10,'2026-09-01T15:00:00Z');
 assert.equal((await kpis(tech)).comparable,true);
 assert.equal((await kpis(tech,'from=2026-09-05&to=2026-09-10')).comparable,false);
});

test('kpis: jornada, atualização e permissão de edição vêm junto',async()=>{
 const r=await kpis(tech);
 assert.deepEqual(r.jornada,DEFAULT_JORNADA);assert.equal(r.jornadaUpdatedAt,(await setting()).updated_at);assert.equal(r.canEdit,true);
 const e=r.equipment.find(x=>x.typeName==='Empilhadeira KPI')!;
 assert.equal(e.macro,'empilhadeira');
 assert.equal(r.equipment.find(x=>x.id==='eq2')!.macro,null);// sem tipo
});

test('kpis: período inválido → 400; 400 dias → 400; Operação e Planejamento → 403; Manutenção e gestor → 200',async()=>{
 await rejects(kpis(tech,'from=2026-02-30&to=2026-03-05'),400,/^Período inválido: /);
 await rejects(kpis(tech,'from=2026-11-14&to=2026-11-01'),400,/^Período inválido: /);
 await rejects(kpis(tech,'from=2025-10-01&to=2026-11-14'),400,/366/);
 const planner=await addMember(db,'planner');
 await rejects(kpis(operator),403);await rejects(kpis(planner),403);
 assert.ok((await kpis(tech)).equipment.length>0);assert.ok((await kpis(manager)).equipment.length>0);
});

/* ───────────── página do equipamento (maint/kpis/equipment) ───────────── */

const eqKpis=(m:Member,id:string,qs=FIXED)=>maintenanceKpisEquipment(m,new URL(`http://x/api/maint/kpis/equipment?id=${id}&${qs}`),NOW);

test('horas por intervalo: leitura a cada 3 dias deixa os dias sem leitura como null',async()=>{
 const e=await newEq();
 await reading(e,100,'2026-10-31T15:00:00Z');await reading(e,110,'2026-11-03T15:00:00Z');await reading(e,125,'2026-11-06T15:00:00Z');
 await rec({eq:e,start:'2026-11-04T11:00:00Z',end:'2026-11-04T15:00:00Z',ds:'2026-11-04T11:00:00Z',de:'2026-11-04T15:00:00Z',parts:100});
 const r=await eqKpis(tech,e);
 assert.equal(r.hours.unit,'dia');assert.equal(r.hours.labels.length,14);assert.equal(r.hours.labels[0],'01/11');
 assert.deepEqual(r.hours.op,[null,null,10,null,null,15,null,null,null,null,null,null,null,null]);
 assert.equal(r.hours.down[3],4);assert.equal(r.hours.down.reduce((s,x)=>s+x,0),4);assert.equal(r.hours.down.length,14);
 assert.equal(r.cur.opH,25);assert.equal(r.cur.downCorrH,4);
 assert.deepEqual(r.equipment.lastReading,{value:125,readAt:'2026-11-06T15:00:00.000Z'});
 assert.equal(r.equipment.hourlyCents,18000);assert.equal(r.equipment.macro,'empilhadeira');assert.equal(r.equipment.typeName,'Empilhadeira KPI');
 assert.equal(r.equipment.status,'operando');assert.deepEqual(r.jornada,DEFAULT_JORNADA);
});

test('problemas ordenados por NC com falhas, horas e valor do item',async()=>{
 const e=await newEq();
 const tid=(await registryMutate('registry/checklists',{code:'KPI-EQ',title:'Modelo EQ',moment:'pre_uso',generalUse:true,questions:[
  {text:'Pneus EQ',required:true,critical:false,target:'equipamento',allowNa:true},
  {text:'Freio EQ',required:true,critical:true,target:'equipamento',allowNa:true}]},manager) as Row).id;
 const v=(await db.first('SELECT id FROM checklist_versions WHERE template_id=?',tid))!.id as string;
 const q=Object.fromEntries((await db.all('SELECT id,text FROM checklist_questions WHERE version_id=?',v)).map(x=>[x.text,x.id as string]));
 let n=0;
 const done=(at:string,answers:[string,string][])=>raw(async tx=>{
  const id=key(),rd=key();
  await tx.run("INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,author_id,author_name) VALUES(?,?,'odometro',?,?,?,'checklist',?,?)",rd,e,++n,at,at,operator.id,operator.name);
  await tx.run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,status,created_at,created_by,created_by_name,completed_at,completed_by,completed_by_name,operation_key,reading_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',id,v,e,10,'concluido',at,operator.id,operator.name,at,operator.id,operator.name,key(),rd);
  for(const [qq,a] of answers)await tx.run('INSERT INTO checklist_answers(instance_id,version_id,question_id,answer,answered_at,answered_by,answered_by_name) VALUES(?,?,?,?,?,?,?)',id,v,qq,a,at,operator.id,operator.name);
 });
 await done('2026-11-02T12:00:00Z',[[q['Pneus EQ'],'NC'],[q['Freio EQ'],'C']]);
 await done('2026-11-03T12:00:00Z',[[q['Pneus EQ'],'NC'],[q['Freio EQ'],'NC']]);
 await done('2026-11-04T12:00:00Z',[[q['Pneus EQ'],'C'],[q['Freio EQ'],'NA']]);
 await rec({eq:e,start:'2026-11-03T12:00:00Z',end:'2026-11-03T14:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T14:00:00Z',parts:10000,labor:5000,lostH:2,lostC:36000,q:q['Pneus EQ']});
 const r=await eqKpis(tech,e);
 assert.equal(r.equipment.checklists,3);
 assert.equal(r.problems.length,2);
 const [p,f]=r.problems;
 assert.deepEqual(p,{itemText:'Pneus EQ',critical:false,nc:2,answered:3,failures:1,downH:2,valueCents:51000});
 assert.deepEqual(f,{itemText:'Freio EQ',critical:true,nc:1,answered:2,failures:0,downH:0,valueCents:0});
});

test('manutenções em ordem de data com preventiva e corretiva sem parada',async()=>{
 const e=await newEq();
 const c1=await rec({eq:e,start:'2026-11-02T12:00:00Z',end:'2026-11-02T14:00:00Z',parts:700,failure:'Vazou óleo'});
 const p1=await rec({eq:e,kind:'preventiva',start:'2026-11-05T12:00:00Z',end:'2026-11-05T15:00:00Z'});
 const c2=await rec({eq:e,start:'2026-11-08T11:00:00Z',end:'2026-11-08T13:00:00Z',ds:'2026-11-08T11:00:00Z',de:'2026-11-08T13:00:00Z',parts:1000,labor:500,lostH:2,lostC:36000});
 await rec({eq:e,status:'anulada',start:'2026-11-09T12:00:00Z',end:null});
 await rec({eq:e,start:'2026-10-02T12:00:00Z',end:'2026-10-02T14:00:00Z',parts:5});// fora do período
 const r=await eqKpis(tech,e);
 assert.deepEqual(r.maintenance.map(m=>[m.id,m.kind,m.stopped,m.downH,m.valueCents,m.status]),[
  [c1,'corretiva',false,0,700,'concluida'],[p1,'preventiva',false,3,null,'concluida'],[c2,'corretiva',true,2,37500,'concluida']]);
 assert.equal(r.maintenance[0].title,'Vazou óleo');assert.equal(r.maintenance[0].at,'2026-11-02T12:00:00.000Z');
 assert.match(r.maintenance[1].title,/^Revisão geral/);
 assert.equal(r.cur.noStop,1);assert.equal(r.cur.failures,1);
});

test('custo por mês cobre os meses do período, pelo dia da falha',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-10-10T12:00:00Z',end:'2026-10-10T14:00:00Z',parts:2500});
 await rec({eq:e,start:'2026-11-10T12:00:00Z',end:'2026-11-10T14:00:00Z',parts:700,labor:300});
 const r=await eqKpis(tech,e,'from=2026-09-20&to=2026-11-14');
 assert.deepEqual(r.monthly.labels,['set','out','nov']);assert.deepEqual(r.monthly.cents,[0,2500,1000]);
 assert.equal(r.hours.unit,'semana');
});

test('próxima preventiva vem do critério com menor folga',async()=>{
 const e=await newEq();
 const plan=(id:string,name:string,daysAgo:number)=>db.run("INSERT INTO maintenance_plans(id,equipment_id,name,method,interval_value,anchor_date,created_at,created_by,updated_at) VALUES(?,?,?,'dias',30,?,?,?,?)",id,e,name,saoPauloDate(new Date(NOW-daysAgo*DAY)),iso(NOW),manager.id,iso(NOW));
 await plan('pn-a','Plano folgado',5);await plan('pn-b','Plano apertado',20);
 const r=await eqKpis(tech,e);
 assert.equal(r.nextPreventive?.name,'Plano apertado');assert.equal(r.nextPreventive?.remaining,10);assert.equal(r.nextPreventive?.unit,'dias');
 assert.ok(r.nextPreventive?.label);
 assert.equal((await eqKpis(tech,await newEq())).nextPreventive,null);
});

test('próxima preventiva: planos em unidades diferentes ordenam pela data projetada, atrasada primeiro',async()=>{
 const e=await newEq();
 // horímetro: 40 h há 3 dias, 80 h agora (≈13 h/dia); marco em 100 h → faltam 20 h, ≈2 dias de uso
 await reading(e,40,iso(NOW-3*DAY));await reading(e,80,iso(NOW-3600000));
 await db.run("INSERT INTO maintenance_plans(id,equipment_id,name,method,interval_value,anchor_reading,created_at,created_by,updated_at) VALUES('pn-h',?,'Troca de óleo (horas)','horimetro',100,0,?,?,?)",e,iso(NOW),manager.id,iso(NOW));
 // dias: vence daqui a 3 dias (30 − 27); 3 < 20, mas 3 dias vêm depois dos ≈2 dias de uso do plano em horas
 await db.run("INSERT INTO maintenance_plans(id,equipment_id,name,method,interval_value,anchor_date,created_at,created_by,updated_at) VALUES('pn-d',?,'Revisão geral (dias)','dias',30,?,?,?,?)",e,saoPauloDate(new Date(NOW-27*DAY)),iso(NOW),manager.id,iso(NOW));
 let r=await eqKpis(tech,e);
 assert.equal(r.nextPreventive?.name,'Troca de óleo (horas)');assert.equal(r.nextPreventive?.unit,'h');
 // atrasado vem antes de tudo: o plano em dias passa a vencido há 2 dias
 await db.run("UPDATE maintenance_plans SET anchor_date=? WHERE id='pn-d'",saoPauloDate(new Date(NOW-32*DAY)));
 r=await eqKpis(tech,e);
 assert.equal(r.nextPreventive?.name,'Revisão geral (dias)');assert.ok((r.nextPreventive?.remaining??0)<0);
});

test('situação do equipamento: corretiva aberta vence impedimento e preventiva',async()=>{
 const e=await newEq(),p=await newEq(),i=await newEq();
 await rec({eq:e,start:iso(NOW-2*3600000),ds:iso(NOW-2*3600000)});
 await rec({eq:e,kind:'preventiva',start:iso(NOW-3600000)});
 await raw(tx=>tx.run("INSERT INTO equipment_impediments(id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name) VALUES(?,?,'manual','Sem freio','manual:2',?,?,?)",key(),e,iso(NOW-DAY),manager.id,manager.name));
 await rec({eq:p,kind:'preventiva',start:iso(NOW-3600000)});
 await raw(tx=>tx.run("INSERT INTO equipment_impediments(id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name) VALUES(?,?,'manual','Sem freio','manual:3',?,?,?)",key(),i,iso(NOW-DAY),manager.id,manager.name));
 assert.equal((await eqKpis(tech,e)).equipment.status,'corretiva');
 assert.equal((await eqKpis(tech,i)).equipment.status,'impedido');
 assert.equal((await eqKpis(tech,p)).equipment.status,'preventiva');
});

test('id inexistente → 404',async()=>{
 await rejects(eqKpis(tech,'nao-existe'),404);
 await rejects(maintenanceKpisEquipment(tech,new URL('http://x/api/maint/kpis/equipment'),NOW),404);
 const off=await newEq();await db.run('UPDATE equipment SET active=0 WHERE id=?',off);
 await rejects(eqKpis(manager,off),404);
});

test('Operação → 403',async()=>{
 const e=await newEq();
 await rejects(eqKpis(operator,e),403);
 assert.equal((await eqKpis(manager,e)).equipment.id,e);
});

test('problemas: corretiva ligada sem parada soma valor, mas não conta como falha',async()=>{
 const e=await newEq();
 const tid=(await registryMutate('registry/checklists',{code:'KPI-NS',title:'Modelo NS',moment:'pre_uso',generalUse:true,questions:[
  {text:'Esteira NS',required:true,critical:false,target:'equipamento',allowNa:true}]},manager) as Row).id;
 const v=(await db.first('SELECT id FROM checklist_versions WHERE template_id=?',tid))!.id as string;
 const qid=(await db.first('SELECT id FROM checklist_questions WHERE version_id=?',v))!.id as string;
 await raw(async tx=>{
  const id=key(),rd=key(),at='2026-11-02T12:00:00Z';
  await tx.run("INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,author_id,author_name) VALUES(?,?,'odometro',?,?,?,'checklist',?,?)",rd,e,1,at,at,operator.id,operator.name);
  await tx.run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,status,created_at,created_by,created_by_name,completed_at,completed_by,completed_by_name,operation_key,reading_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',id,v,e,10,'concluido',at,operator.id,operator.name,at,operator.id,operator.name,key(),rd);
  await tx.run('INSERT INTO checklist_answers(instance_id,version_id,question_id,answer,answered_at,answered_by,answered_by_name) VALUES(?,?,?,?,?,?,?)',id,v,qid,'NC',at,operator.id,operator.name);
 });
 await rec({eq:e,start:'2026-11-03T12:00:00Z',end:'2026-11-03T14:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T14:00:00Z',parts:10000,lostH:2,lostC:36000,q:qid});
 await rec({eq:e,start:'2026-11-04T12:00:00Z',end:'2026-11-04T14:00:00Z',parts:700,q:qid});// sem parada: reparo, não falha
 const r=await eqKpis(tech,e);
 assert.deepEqual(r.problems,[{itemText:'Esteira NS',critical:false,nc:1,answered:1,failures:1,downH:2,valueCents:46700}]);
 assert.equal(r.cur.failures,1);assert.equal(r.cur.noStop,1);
 // a frota continua dizendo "corretivas abertas a partir do item": as duas
 const f=(await kpis(tech)).ncs.find(n=>n.equipmentId===e)!;
 assert.equal(f.correctives,2);assert.equal(f.valueCents,46700);
});

test('página × frota: cur, prev e comparable iguais aos da frota para o mesmo equipamento e período',async()=>{
 const e=await newEq();
 await reading(e,100,'2026-10-31T15:00:00Z');await reading(e,130,'2026-11-06T15:00:00Z');
 await rec({eq:e,start:'2026-11-03T12:00:00Z',end:'2026-11-03T18:00:00Z',ds:'2026-11-03T12:00:00Z',de:'2026-11-03T18:00:00Z',parts:1000,lostH:6,lostC:108000});
 await rec({eq:e,start:'2026-11-04T12:00:00Z',end:'2026-11-04T14:00:00Z',labor:300});
 await rec({eq:e,start:'2026-10-25T12:00:00Z',end:'2026-10-25T16:00:00Z',ds:'2026-10-25T12:00:00Z',de:'2026-10-25T16:00:00Z',parts:50,lostH:4,lostC:72000});
 await rec({eq:e,kind:'preventiva',start:'2026-11-09T11:00:00Z',end:'2026-11-09T15:00:00Z'});
 const f=(await kpis(tech)).equipment.find(x=>x.id===e)!,p=await eqKpis(tech,e);
 assert.deepEqual(p.cur,f.cur);assert.deepEqual(p.prev,f.prev);assert.equal(p.comparable,(await kpis(tech)).comparable);
 assert.ok(p.cur.failures>0&&p.prev.failures>0);
});

test('página: soma das horas paradas por intervalo = downCorrH + downPrevH, com preventiva sobre a parada da corretiva',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-11-10T11:00:00Z',end:'2026-11-10T15:00:00Z',ds:'2026-11-10T11:00:00Z',de:'2026-11-10T15:00:00Z',lostH:4,lostC:72000});// 08h–12h SP
 await rec({eq:e,kind:'preventiva',start:'2026-11-10T13:00:00Z',end:'2026-11-10T17:00:00Z'});// 10h–14h: 2 h sobrepostas
 await rec({eq:e,kind:'preventiva',start:'2026-11-12T11:00:00Z',end:'2026-11-12T13:00:00Z'});// 08h–10h sozinha
 const r=await eqKpis(tech,e),sum=r.hours.down.reduce((s,x)=>s+x,0);
 assert.equal(r.cur.downCorrH,4);assert.equal(r.cur.downPrevH,4);
 assert.ok(Math.abs(sum-(r.cur.downCorrH+r.cur.downPrevH))<1e-6,`${sum}`);
});

test('página: soma do custo por mês = peças + mão de obra + lucro cessante do Block',async()=>{
 const e=await newEq();
 await rec({eq:e,start:'2026-10-10T12:00:00Z',end:'2026-10-10T16:00:00Z',ds:'2026-10-10T12:00:00Z',de:'2026-10-10T16:00:00Z',parts:2500,labor:100,lostH:4,lostC:72000});
 await rec({eq:e,start:'2026-11-10T12:00:00Z',end:'2026-11-10T14:00:00Z',parts:700,labor:300});
 await rec({eq:e,start:'2026-11-11T12:00:00Z',end:'2026-11-11T14:00:00Z',ds:'2026-11-11T12:00:00Z',de:'2026-11-11T14:00:00Z',parts:50,lostH:2,lostC:36000});
 const r=await eqKpis(tech,e,'from=2026-10-01&to=2026-11-14');
 assert.equal(r.monthly.cents.reduce((s,x)=>s+x,0),r.cur.partsCents+r.cur.laborCents+r.cur.lostCents);
 assert.equal(r.monthly.cents.length,2);assert.ok(r.monthly.cents.every(c=>c>0));
});

test('manutenções: lista também o que começou antes do período e toca o período, marcado com startedBefore',async()=>{
 const e=await newEq();
 const prev=await rec({eq:e,kind:'preventiva',start:'2026-10-30T20:00:00Z',end:'2026-11-01T13:00:00Z'});// termina em 01/11 às 10h SP: 2 h dentro
 const corr=await rec({eq:e,start:'2026-10-31T20:00:00Z',end:'2026-11-02T13:00:00Z',ds:'2026-10-31T20:00:00Z',de:'2026-11-02T13:00:00Z',parts:300,lostH:14,lostC:36000});
 const inside=await rec({eq:e,start:'2026-11-05T12:00:00Z',end:'2026-11-05T14:00:00Z',parts:100});
 await rec({eq:e,start:'2026-10-20T12:00:00Z',end:'2026-10-21T14:00:00Z',ds:'2026-10-20T12:00:00Z',de:'2026-10-21T14:00:00Z',parts:9,lostH:1,lostC:1});// terminou antes
 await rec({eq:e,start:'2026-11-20T12:00:00Z',end:'2026-11-20T14:00:00Z',parts:9});// depois do período
 const r=await eqKpis(tech,e);
 assert.deepEqual(r.maintenance.map(m=>[m.id,m.kind,m.startedBefore,m.downH,m.valueCents]),[
  [prev,'preventiva',true,2,null],[corr,'corretiva',true,14,36300],[inside,'corretiva',false,0,100]]);
 // as horas dessas linhas estão no Block e no gráfico, o valor e a falha da corretiva que veio de antes não
 assert.equal(r.cur.downCorrH,14);assert.equal(r.cur.failures,0);assert.equal(r.cur.partsCents,100);
 assert.equal(r.hours.down.reduce((s,x)=>s+x,0),14);
});

test('tela Corretivas: horas da parada na jornada e lucro cessante em curso com a mesma regra dos indicadores',async()=>{
 const e=await newEq();
 // concluída: sexta 18h a segunda 10h (64 h corridas, 28 h na jornada 08h–20h), congelou as 28 h
 const done=await rec({eq:e,start:'2026-11-06T21:00:00Z',end:'2026-11-09T13:00:00Z',ds:'2026-11-06T21:00:00Z',de:'2026-11-09T13:00:00Z',lostH:28,lostC:504000});
 // concluída com parte coberta por outra corretiva: 28 h na jornada, 26 h congeladas
 const e2=await newEq();
 await rec({eq:e2,start:'2026-11-06T21:00:00Z',end:'2026-11-09T13:00:00Z',ds:'2026-11-06T21:00:00Z',de:'2026-11-09T13:00:00Z',lostH:2,lostC:36000});
 const partial=await rec({eq:e2,start:'2026-11-06T21:00:00Z',end:'2026-11-09T13:00:00Z',ds:'2026-11-06T21:00:00Z',de:'2026-11-09T13:00:00Z',lostH:26,lostC:468000});
 // aberta com a parada já encerrada na liberação técnica: o valor em curso é o das 28 h na jornada, não das 64 h corridas
 const e3=await newEq();
 const open=await rec({eq:e3,start:'2026-11-06T21:00:00Z',ds:'2026-11-06T21:00:00Z',de:'2026-11-09T13:00:00Z'});
 // aberta, em curso, sem valor/hora
 const bare=await newEq(null);
 const noHourly=await rec({eq:bare,start:'2026-11-06T21:00:00Z',ds:'2026-11-06T21:00:00Z',de:'2026-11-09T13:00:00Z'});
 const noStop=await rec({eq:e3,start:'2026-11-06T21:00:00Z',end:'2026-11-06T23:00:00Z'});
 const url=(id:string)=>new URL('http://x/?periodo=todos&equipment='+id);
 const one=async(id:string,rid:string)=>(await maintenanceRecords(tech,url(id))).records.find((r:Row)=>r.id===rid) as Row;
 const d=await one(e,done);
 assert.equal(d.downtimeHours,64);assert.equal(d.downtimeJornadaH,28);assert.equal(d.lostEstimateCents,null);
 assert.equal((await one(e2,partial)).downtimeJornadaH,28);
 const o=await one(e3,open);
 assert.equal(o.downtimeJornadaH,28);assert.equal(o.lostEstimateHours,28);assert.equal(o.lostEstimateCents,504000);
 assert.equal((await one(bare,noHourly)).lostEstimateCents,null);
 const n=await one(e3,noStop);
 assert.equal(n.downtimeJornadaH,null);assert.equal(n.lostEstimateCents,null);
 // o detalhe devolve os mesmos números e a jornada para o texto
 const full=await maintenanceRecord(tech,open);
 assert.equal(full.record.downtimeJornadaH,28);assert.equal(full.record.lostEstimateCents,504000);assert.deepEqual(full.jornada,DEFAULT_JORNADA);
 assert.equal((await maintenanceRecord(tech,done)).record.downtimeJornadaH,28);
 // e é a mesma conta do valor em curso dos indicadores
 const k=await kpis(tech,'from=2026-11-01&to=2026-11-14');
 assert.equal(cur(k,e3).lostCents,504000);
});

test('jornadaSetting recusa linha corrompida em vez de tratar como 00:00',async()=>{
 // Tira as restrições só para gravar o valor ruim e devolve tudo no finally: a ordem dos testes não importa.
 const old=await setting();
 await db.run("ALTER TABLE maintenance_settings DROP CONSTRAINT maintenance_settings_format_check, DROP CONSTRAINT maintenance_settings_order_check");
 try{
  await db.run("UPDATE maintenance_settings SET jornada_start='abc' WHERE id='frota'");
  await assert.rejects(jornadaSetting(db),/Jornada inválida/);
 }finally{
  await db.run("UPDATE maintenance_settings SET jornada_start=?,jornada_end=? WHERE id='frota'",old.jornada_start,old.jornada_end);
  await db.run(`ALTER TABLE maintenance_settings
   ADD CONSTRAINT maintenance_settings_format_check CHECK (jornada_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND jornada_end ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'),
   ADD CONSTRAINT maintenance_settings_order_check CHECK (jornada_end > jornada_start)`);
 }
 assert.deepEqual(await jornadaSetting(db),DEFAULT_JORNADA);
 await assert.rejects(db.run("UPDATE maintenance_settings SET jornada_start='abc' WHERE id='frota'"),/maintenance_settings_format_check/);
});
