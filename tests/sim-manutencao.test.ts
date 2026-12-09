// Simulação da Manutenção (Entrega 1): o modelo determinístico (frota, checklists com horímetro, NC, corretivas e
// preventivas) e o SQL de carga, espelho do teste e remoção. O SQL roda como dono das tabelas (sem superusuário),
// cada arquivo numa transação dada por quem roda, e passa pelas travas do banco.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {freshDatabase,addMember,ADMIN_URL} from './helpers';
import {buildSimulation,parseSkipReal,REAL_TESTE,MACROS} from '../scripts/sim/manutencao-model';
import {toSql} from '../scripts/sim/manutencao-sql';
import {maintenancePanel,maintenanceRecords,maintenanceMutate} from '../lib/maintenance';
import {equipmentChecklists,openNcGroups} from '../lib/equipment-checklist';
import {createRequirements,type Plan} from '../lib/planning';
import {hoursInJornada,DEFAULT_JORNADA} from '../lib/maintenance-jornada';
import {MACRO_TYPES} from '../lib/maintenance-macro';
import type {Member} from '../lib/permissions';
import {setTestDatabase,type Database,type Row} from '../lib/db';

const TODAY='2026-12-08',SEED=20261208,HOUR=3600000;
const sim=buildSimulation({today:TODAY,seed:SEED,real:REAL_TESTE});
const files=toSql(sim);
const START=Date.parse('2026-06-08T03:00:00Z'),TODAY_SP=Date.parse(TODAY+'T03:00:00Z');// meia-noite em São Paulo
const GUARDS=['reading_guard','instance_guard','answer_guard','impediment_guard','maintenance_guard','nc_closure_immutable'];
const SIM_TABLES=['checklist_nc_closures','maintenance_records','checklist_instances','equipment_readings','equipment_impediments','maintenance_plans','operators','members','equipment'];

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,manager:Member;
let owner:postgres.Sql,admin:postgres.Sql,role:string;
/** Segundo banco, para as recusas por horímetro e tipo dos reais e o --skip-real (sem a carga do primeiro). */
let ctx2:Awaited<ReturnType<typeof freshDatabase>>,db2:Database,owner2:postgres.Sql,manager2:Member;
let notices:string[]=[];
/** Roda um arquivo gerado como o dono das tabelas, numa transação própria (como no teste: SET LOCAL ROLE), e devolve
 * o último conjunto de resultados. */
const runOn=(conn:postgres.Sql,sql:string,setup='')=>conn.begin(async tx=>{await tx.unsafe(`SET LOCAL ROLE ${role}${setup}`);const last=(await tx.unsafe(sql) as unknown as Row[][]).at(-1);return last&&[...last];}) as Promise<Row[]|undefined>;
const run=(sql:string,setup='')=>runOn(owner,sql,setup);
const run2=(sql:string)=>runOn(owner2,sql);
/** Roda no segundo banco e desfaz: confere que o arquivo passa sem gravar nada. */
const passesWithoutWriting=async(sql:string)=>{
 const undo=new Error('desfazer');
 await assert.rejects(owner2.begin(async tx=>{await tx.unsafe(`SET LOCAL ROLE ${role}`);await tx.unsafe(sql);throw undo;}),(e:Error)=>e===undo);
};
const rejectsWith=(p:Promise<unknown>,message:string)=>assert.rejects(p,(e:Error)=>{assert.equal(e.message,message);return true;});
const count=async(q:string)=>(await db.first<{n:number}>(q))!.n;
/** Grupos de NC comum em aberto pela regra de openNcGroups: NC de checklist concluído depois do último tratamento do
 * mesmo equipamento, modelo e item. */
function openGroups(){
 const question=new Map(sim.templates.flatMap(t=>t.questions.map(q=>[q.id,{...q,templateId:t.id}] as const)));
 const instance=new Map(sim.instances.map(i=>[i.id,i]));
 const key=(tag:string,templateId:string,text:string)=>`${tag}|${templateId}|${text.trim().toLowerCase()}`;
 const lastClosure=new Map<string,number>();
 for(const c of sim.closures){const k=key(c.equipment_tag,c.template_id,c.item_text);lastClosure.set(k,Math.max(lastClosure.get(k)??-Infinity,Date.parse(c.closed_at)));}
 const open=new Set<string>();
 for(const a of sim.answers){
  const q=question.get(a.question_id)!,i=instance.get(a.instance_id)!;
  if(a.answer!=='NC'||q.critical)continue;
  const k=key(i.equipment_tag,q.templateId,q.text);
  if(Date.parse(i.completed_at)>(lastClosure.get(k)??-Infinity))open.add(k);
 }
 return open;
}

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 manager=await addMember(db,'manager',{mustChange:false});
 // Dono das tabelas sem superusuário, como o papel do app no teste.
 role='sim_dono_'+Math.random().toString(36).slice(2,8);
 admin=postgres(ADMIN_URL,{max:1,onnotice:()=>{}});
 await admin.unsafe(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER`);
 const connect=async(database:Database)=>{
  await database.run(`DO $$ DECLARE r record; BEGIN
   FOR r IN SELECT c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v') LOOP
    EXECUTE format('ALTER %s %I OWNER TO ${role}',CASE r.relkind WHEN 'r' THEN 'TABLE' ELSE 'VIEW' END,r.relname);
   END LOOP; END $$`);
  const name=(await database.first<{d:string}>('SELECT current_database() d'))!.d;
  const url=new URL(ADMIN_URL);url.pathname='/'+name;
  return postgres(url.toString(),{max:1,onnotice:n=>{notices.push(n.message);}});
 };
 owner=await connect(db);
 ctx2=await freshDatabase();db2=ctx2.database;setTestDatabase(db);
 manager2=await addMember(db2,'manager',{mustChange:false});
 owner2=await connect(db2);
});
after(async()=>{await owner.end();await owner2.end();await ctx2.drop();await ctx.drop();await admin.unsafe(`DROP ROLE IF EXISTS ${role}`);await admin.end();});

/* ───────────── modelo ───────────── */

test('modelo: horímetro nunca volta nem avança mais que o tempo decorrido',()=>{
 const byTag=new Map<string,typeof sim.readings>();
 for(const r of sim.readings)byTag.set(r.equipment_tag,[...(byTag.get(r.equipment_tag)||[]),r]);
 assert.equal(byTag.size,27);
 for(const [tag,list] of byTag){
  const sorted=[...list].sort((a,b)=>Date.parse(a.read_at)-Date.parse(b.read_at));
  assert.deepEqual(sorted.map(r=>r.id),list.map(r=>r.id),`${tag}: leituras fora de ordem cronológica`);
  for(let i=1;i<sorted.length;i++){
   const a=sorted[i-1],b=sorted[i],hours=(Date.parse(b.read_at)-Date.parse(a.read_at))/HOUR;
   assert.ok(b.value>=a.value,`${tag}: ${b.value} < ${a.value} em ${b.read_at}`);
   assert.ok(b.value-a.value<=hours+1,`${tag}: avançou ${b.value-a.value} h em ${hours} h`);
  }
 }
 const reading=new Map(sim.readings.map(r=>[r.id,r]));
 for(const i of sim.instances){
  const r=reading.get(i.reading_id)!;
  assert.equal(r.value,i.hourmeter);assert.equal(r.read_at,i.completed_at);assert.equal(r.record_id,i.id);assert.equal(r.equipment_tag,i.equipment_tag);
 }
 // Corretiva de checklist leva o horímetro do checklist; falha na operação e preventiva ficam entre as leituras vizinhas.
 const instance=new Map(sim.instances.map(i=>[i.id,i]));
 for(const m of sim.records){
  if(m.checklist_instance_id){assert.equal(m.reading,instance.get(m.checklist_instance_id)!.hourmeter,m.id);continue;}
  const list=byTag.get(m.equipment_tag)!,at=Date.parse(m.started_at);
  const prev=list.filter(r=>Date.parse(r.read_at)<=at).at(-1),next=list.find(r=>Date.parse(r.read_at)>at);
  if(prev)assert.ok(m.reading!>=prev.value,`${m.id}: horímetro abaixo da leitura anterior`);
  if(next)assert.ok(m.reading!<=next.value,`${m.id}: horímetro acima da leitura seguinte`);
 }
});

test('modelo: todo id simulado começa com sim-, toda chave com sim: e toda tag nova com SIM-',()=>{
 for(const table of ['equipment','members','operators','plans','readings','instances','impediments','records','closures'] as const)
  for(const row of sim[table] as {id:string}[])assert.match(row.id,/^sim-/,`${table}: ${row.id}`);
 for(const a of sim.answers)assert.match(a.instance_id,/^sim-/);
 for(const row of [...sim.instances,...sim.records,...sim.closures])assert.match(row.operation_key,/^sim:/,row.id);
 for(const e of sim.equipment){assert.match(e.tag,/^SIM-/);assert.match(e.description,/\(simulado\)$/);}
 for(const p of [...sim.members,...sim.operators])assert.match(p.name,/^SIM /);
 assert.ok(sim.members.length>=6&&sim.members.length<=8);
 assert.deepEqual(new Set(sim.members.map(m=>m.profile)),new Set(['operator','maintainer']));
 assert.equal(sim.operators.length,sim.members.length);
 // A configuração fica depois da remoção: não leva o prefixo.
 for(const t of sim.templates){assert.doesNotMatch(t.id,/^sim-/);assert.doesNotMatch(t.versionId,/^sim-/);for(const q of t.questions)assert.doesNotMatch(q.id,/^sim-/);}
 for(const t of sim.types)if(t.id)assert.doesNotMatch(t.id,/^sim-/);
 assert.deepEqual(sim.templates.map(t=>t.code),['PRE-EMP','PRE-GTR','PRE-GAP','PRE-PTR','PRE-PEMT','PRE-PTA']);
});

test('modelo: 4 a 6 equipamentos por tipo macro; datas entre 2026-06-08 e today',()=>{
 assert.equal(sim.fleet.length,27);
 for(const m of MACRO_TYPES){const n=sim.fleet.filter(e=>e.macro===m).length;assert.ok(n>=4&&n<=6,`${m}: ${n}`);}
 assert.deepEqual(sim.fleet.filter(e=>e.real).map(e=>e.tag).sort(),REAL_TESTE.map(r=>r.tag).sort());
 const stamps:[string,string|null][]=[
  ...sim.instances.flatMap(i=>[[i.id,i.created_at],[i.id,i.completed_at]] as [string,string][]),
  ...sim.answers.map(a=>[a.instance_id,a.answered_at] as [string,string]),
  ...sim.readings.flatMap(r=>[[r.id,r.read_at],[r.id,r.registered_at]] as [string,string][]),
  ...sim.impediments.flatMap(i=>[[i.id,i.opened_at],[i.id,i.released_at]] as [string,string|null][]),
  ...sim.records.flatMap(r=>[[r.id,r.started_at],[r.id,r.ended_at],[r.id,r.created_at],[r.id,r.closed_at],[r.id,r.downtime_start],[r.id,r.downtime_end]] as [string,string|null][]),
  ...sim.plans.map(p=>[p.id,p.created_at] as [string,string]),
  ...sim.closures.map(c=>[c.id,c.closed_at] as [string,string]),
  ...sim.members.map(m=>[m.id,m.created_at] as [string,string]),
 ];
 for(const [id,at] of stamps){
  if(at==null)continue;
  assert.match(at,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,id);
  assert.ok(Date.parse(at)>=START&&Date.parse(at)<TODAY_SP,`${id}: ${at}`);
 }
});

test('modelo: uma empilhadeira com 40 a 50 checklists e contraste de NC entre equipamentos',()=>{
 const checklists=(tag:string)=>sim.instances.filter(i=>i.equipment_tag===tag).length;
 const forklifts=sim.fleet.filter(e=>e.macro==='empilhadeira');
 assert.ok(forklifts.some(e=>checklists(e.tag)>=40&&checklists(e.tag)<=50),forklifts.map(e=>`${e.tag}:${checklists(e.tag)}`).join(' '));
 for(const e of sim.fleet){const n=checklists(e.tag);assert.ok(n>=40&&n<=150,`${e.tag}: ${n} checklists`);}
 const instanceTag=new Map(sim.instances.map(i=>[i.id,i.equipment_tag]));
 const ncRate=(tag:string)=>sim.answers.filter(a=>a.answer==='NC'&&instanceTag.get(a.instance_id)===tag).length/checklists(tag);
 for(const m of MACRO_TYPES){
  const list=sim.fleet.filter(e=>e.macro===m);
  const good=list.filter(e=>e.profile==='bom'),bad=list.filter(e=>e.profile==='problematico');
  assert.ok(good.length>=1&&bad.length>=1,`${m}: falta bom ou problemático`);
  assert.ok(Math.min(...bad.map(e=>ncRate(e.tag)))>=2*Math.max(...good.map(e=>ncRate(e.tag))),`${m}: pouco contraste de NC`);
 }
 // Itens crônicos: 2 ou 3 por equipamento, com mais NC que os outros itens.
 const position=new Map(sim.templates.flatMap(t=>t.questions.map(q=>[q.id,q.position] as const)));
 for(const e of sim.fleet){
  assert.ok(e.chronic.length>=2&&e.chronic.length<=3,e.tag);
  const ncs=sim.answers.filter(a=>a.answer==='NC'&&instanceTag.get(a.instance_id)===e.tag);
  const onChronic=ncs.filter(a=>e.chronic.includes(position.get(a.question_id)!)).length;
  if(ncs.length>=5)assert.ok(onChronic*2>=ncs.length,`${e.tag}: só ${onChronic} de ${ncs.length} NC nos crônicos`);
 }
});

test('modelo: mesma semente, mesmo resultado',()=>{
 assert.deepEqual(buildSimulation({today:TODAY,seed:SEED,real:REAL_TESTE}),sim);
 assert.notDeepEqual(buildSimulation({today:TODAY,seed:SEED+1,real:REAL_TESTE}).answers,sim.answers);
});

test('modelo: corretivas nas faixas do anexo B, 2 ou 3 abertas e lucro cessante congelado na ordem de conclusão',()=>{
 const macro=new Map(sim.fleet.map(e=>[e.tag,e.macro]));
 const correctives=sim.records.filter(r=>r.kind==='corretiva');
 const open=correctives.filter(r=>r.status==='em_andamento');
 assert.ok(open.length>=2&&open.length<=3,`${open.length} abertas`);
 for(const r of open){
  const imp=sim.impediments.find(i=>i.id===r.impediment_id)!;
  assert.equal(imp.kind,'nc_critica');assert.equal(imp.released_at,null);assert.equal(r.downtime_end,null);assert.equal(r.lost_hours,null);
  assert.ok(TODAY_SP-Date.parse(r.started_at)<=5*24*HOUR,`${r.id}: aberta há mais de 5 dias`);
 }
 assert.equal(sim.impediments.filter(i=>!i.released_at).length,open.length);
 assert.ok(correctives.some(r=>r.origin==='checklist')&&correctives.some(r=>r.origin==='operacao'));
 for(const r of correctives.filter(x=>x.status==='concluida')){
  const s=MACROS[macro.get(r.equipment_tag)!],hours=(Date.parse(r.ended_at!)-Date.parse(r.started_at))/HOUR,cost=(r.parts_cents!+r.labor_cents!)/100;
  assert.ok(hours>=s.repair[0]&&hours<=s.repair[1],`${r.id}: ${hours} h`);
  assert.ok(cost>=s.cost[0]&&cost<=s.cost[1],`${r.id}: R$ ${cost}`);
  if(r.stopped)assert.equal(r.lost_cents,Math.round(r.lost_hours!*s.hourly));
  else assert.equal(r.lost_hours,null);
 }
 // Congelando na ordem de conclusão, a soma das horas de cada equipamento é a união das paradas dentro da jornada.
 let overlapped=0;
 for(const tag of new Set(correctives.map(r=>r.equipment_tag))){
  const done=correctives.filter(r=>r.equipment_tag===tag&&r.status==='concluida'&&r.stopped);
  const spans=done.map(r=>[Date.parse(r.downtime_start!),Date.parse(r.downtime_end!)] as [number,number]).sort((a,b)=>a[0]-b[0]);
  let to=0;
  for(const [s,e] of spans){if(to&&s<to)overlapped++;to=Math.max(to,e);}
  const union=hoursInJornada(spans,0,Date.now()+366*24*HOUR,DEFAULT_JORNADA);
  const sum=done.reduce((n,r)=>n+r.lost_hours!,0);
  assert.ok(Math.abs(sum-union)<=0.01*done.length,`${tag}: soma ${sum} h, união na jornada ${union} h`);
 }
 assert.ok(overlapped>=1,'nenhuma parada sobreposta para exercitar a regra');
});

test('modelo: grupos antigos de NC são tratados (corretiva ou sem ação) e sobram de 10 a 25 em aberto',()=>{
 const open=openGroups();
 assert.ok(open.size>=10&&open.size<=25,`${open.size} grupos em aberto`);
 const kinds=new Set(sim.closures.map(c=>c.action));
 assert.deepEqual(kinds,new Set(['corretiva','sem_acao']));
 const share=sim.closures.filter(c=>c.action==='corretiva').length/sim.closures.length;
 assert.ok(share>=0.25&&share<=0.55,`${Math.round(share*100)}% viraram corretiva`);
 const question=new Map(sim.templates.flatMap(t=>t.questions.map(q=>[q.id,{...q,templateId:t.id}] as const)));
 const instance=new Map(sim.instances.map(i=>[i.id,i])),record=new Map(sim.records.map(r=>[r.id,r]));
 const maintainers=new Set(sim.members.filter(m=>m.profile==='maintainer').map(m=>m.id));
 const stopped=new Set<number>();
 for(const c of sim.closures){
  assert.ok(maintainers.has(c.closed_by),c.id);
  // NC comuns do mesmo equipamento, modelo e item que este tratamento encerra: a última vem de 12 h a 8 dias antes.
  const before=sim.closures.filter(x=>x!==c&&x.equipment_tag===c.equipment_tag&&x.template_id===c.template_id&&x.item_text===c.item_text&&x.closed_at<c.closed_at).map(x=>Date.parse(x.closed_at));
  const since=Math.max(-Infinity,...before);
  const covered=sim.answers.filter(a=>{const q=question.get(a.question_id)!,i=instance.get(a.instance_id)!;
   return a.answer==='NC'&&!q.critical&&i.equipment_tag===c.equipment_tag&&q.templateId===c.template_id&&q.text===c.item_text&&Date.parse(i.completed_at)>since&&Date.parse(i.completed_at)<=Date.parse(c.closed_at);})
   .sort((a,b)=>Date.parse(instance.get(a.instance_id)!.completed_at)-Date.parse(instance.get(b.instance_id)!.completed_at));
  assert.ok(covered.length>=1,`${c.id} não encerra nenhuma NC`);
  const last=covered.at(-1)!,gap=(Date.parse(c.closed_at)-Date.parse(instance.get(last.instance_id)!.completed_at))/HOUR;
  assert.ok(gap>=12&&gap<=8*24,`${c.id}: ${gap} h depois da última NC`);
  if(c.action==='sem_acao'){assert.ok(c.reason.trim().length>0);assert.equal(c.record_id,null);continue;}
  const r=record.get(c.record_id!)!;
  assert.equal(r.origin,'checklist');assert.equal(r.status,'concluida');
  assert.equal(r.checklist_instance_id,last.instance_id);assert.equal(r.checklist_question_id,last.question_id);
  assert.equal(r.failure,`${c.item_text}: ${last.note}`);assert.equal(r.reading,instance.get(last.instance_id)!.hourmeter);
  assert.equal(r.created_at,c.closed_at);stopped.add(r.stopped);
 }
 assert.deepEqual(stopped,new Set([0,1]),'tratamentos com corretiva parada e sem parada');
});

/* ───────────── SQL ───────────── */

test('SQL: aplica num banco novo com o espelho do teste, passa pelas travas e as consultas respondem',async()=>{
 await run(files.mirror);
 assert.equal(await count(`SELECT count(*)::int n FROM equipment WHERE tag IN (${REAL_TESTE.map(r=>`'${r.tag}'`).join(',')})`),13);
 assert.equal(await count('SELECT count(*)::int n FROM equipment_types'),6);
 for(const file of files.apply)await run(file);
 // Travas ligadas o tempo todo: a carga não desliga nada.
 assert.equal(await count(`SELECT count(*)::int n FROM pg_trigger WHERE tgname IN (${GUARDS.map(g=>`'${g}'`).join(',')}) AND tgenabled='O'`),GUARDS.length);
 assert.equal(await count("SELECT count(*)::int n FROM equipment WHERE id LIKE 'sim-%'"),sim.equipment.length);
 assert.equal(await count("SELECT count(*)::int n FROM checklist_instances WHERE id LIKE 'sim-%' AND status='concluido'"),sim.instances.length);
 assert.equal(await count("SELECT count(*)::int n FROM checklist_answers WHERE instance_id LIKE 'sim-%'"),sim.answers.length);
 assert.equal(await count("SELECT count(*)::int n FROM equipment_readings WHERE id LIKE 'sim-%'"),sim.readings.length);
 assert.equal(await count("SELECT count(*)::int n FROM maintenance_records WHERE id LIKE 'sim-%'"),sim.records.length);
 assert.equal(await count("SELECT count(*)::int n FROM equipment_impediments WHERE id LIKE 'sim-%'"),sim.impediments.length);
 // Configuração: tipo macro e valor/hora nos tipos e os 6 modelos pré-uso ligados a cada tipo do macro.
 assert.equal(await count('SELECT count(*)::int n FROM equipment_types WHERE macro_type IS NOT NULL AND hourly_cents IS NOT NULL'),8);
 assert.equal(await count("SELECT count(*)::int n FROM checklist_templates t JOIN checklist_versions v ON v.template_id=t.id AND v.version=1 WHERE t.code LIKE 'PRE-%' AND v.moment='pre_uso'"),6);
 const panel=await maintenancePanel(manager,new URL('http://x/?periodo=todos'));
 assert.equal(panel.rows.length,27);
 const statuses=new Set(panel.rows.map(r=>r.status));
 for(const s of ['em_dia','pendente','atrasada'])assert.ok(statuses.has(s as never),`painel sem ${s}: ${[...statuses]}`);
 const records=await maintenanceRecords(manager,new URL('http://x/?kind=corretiva&periodo=todos'));
 const open=records.records.filter(r=>r.status==='em_andamento');
 assert.ok(open.length>=2&&open.length<=3,`${open.length} corretivas abertas`);
 assert.ok(open.every(r=>r.stopped&&r.downtime_end==null));
 const checklists=await equipmentChecklists(manager,new URL('http://x/'));
 assert.ok(checklists.checklists.length>0);
 for(const e of sim.fleet){const eq=checklists.equipment.find(x=>x.tag===e.tag)!;assert.ok(eq.versions.length===1,`${e.tag} sem checklist pré-uso`);assert.ok(eq.horimetro);}
 assert.equal(checklists.equipment.filter(e=>e.impediments.length).length,open.length);
 const groups=await openNcGroups(manager,new URL('http://x/'));
 assert.ok(groups.groups.length>=10&&groups.groups.length<=25,`${groups.groups.length} grupos de NC em aberto`);
 assert.equal(groups.groups.length,openGroups().size);
 assert.deepEqual(await db.all("SELECT action,count(*)::int n FROM checklist_nc_closures WHERE id LIKE 'sim-%' GROUP BY action ORDER BY action"),
  ['corretiva','sem_acao'].map(action=>({action,n:sim.closures.filter(c=>c.action===action).length})));
});

test('SQL: modelos pré-uso da simulação são opcionais (mandatory=0)',async()=>{
 const rows=await db.all("SELECT v.id,v.mandatory FROM checklist_versions v JOIN checklist_templates t ON t.id=v.template_id WHERE t.code LIKE 'PRE-%'");
 assert.equal(rows.length,6);
 assert.deepEqual(rows.filter(r=>r.mandatory!==0),[]);
});

test('SQL: OS nova com equipamento real do macro não ganha checklist obrigatório',async()=>{
 const real=(await db.first<{id:string}>(`SELECT e.id FROM equipment e JOIN equipment_types t ON t.id=e.type_id WHERE e.id NOT LIKE 'sim-%' AND t.macro_type IS NOT NULL ORDER BY e.tag LIMIT 1`))!;
 const undo=new Error('desfazer');
 await assert.rejects(db.tx(async tx=>{
  const now=new Date().toISOString();
  await tx.run('SET LOCAL session_replication_role = replica');// a OS é só um suporte da exigência: sem plano nem fluxo reais
  await tx.run("INSERT INTO requester_orgs(id,name,acronym,category,color,active,created_at,updated_at) VALUES('t-org','Org teste','TST','interna','#112233',1,?,?)",now,now);
  await tx.run("INSERT INTO activity_types(id,code,name,active,current_version,created_at,created_by,updated_at) VALUES('t-act','TST','Atividade teste',1,1,?,?,?)",now,manager.id,now);
  await tx.run("INSERT INTO work_orders(id,status,current_plan_id,original_plan_id,activity_type_id,org_id,planned_start,planned_end,launched_at,launched_by,launched_by_name) VALUES('t-wo','programada','t-plan','t-plan','t-act','t-org',?,?,?,?,?)",now,now,now,manager.id,manager.name);
  const plan={id:'t-plan',activity_type_id:'t-act',steps:[{included:true,equipment_ids:[real.id]}]} as unknown as Plan;
  assert.ok(await createRequirements(tx,'t-wo',plan)>=1);
  const reqs=await tx.all("SELECT r.mandatory FROM checklist_requirements r JOIN checklist_versions v ON v.id=r.version_id JOIN checklist_templates t ON t.id=v.template_id WHERE r.work_order_id='t-wo' AND t.code LIKE 'PRE-%'");
  assert.ok(reqs.length>=1,'o equipamento real deveria receber a exigência opcional do modelo do macro');
  assert.deepEqual(reqs.filter(r=>r.mandatory!==0),[]);
  throw undo;
 }),(e:Error)=>e===undo);
});

test('SQL: corretiva aberta e impedimento aberto só em equipamento SIM-',async()=>{
 assert.equal(await count("SELECT count(*)::int n FROM equipment_impediments WHERE released_at IS NULL AND equipment_id NOT LIKE 'sim-%'"),0);
 assert.equal(await count("SELECT count(*)::int n FROM maintenance_records WHERE kind='corretiva' AND status='em_andamento' AND equipment_id NOT LIKE 'sim-%'"),0);
 const open=await count("SELECT count(*)::int n FROM maintenance_records WHERE kind='corretiva' AND status='em_andamento'");
 assert.ok(open>=2&&open<=3,`${open} corretivas abertas`);
});

test('SQL: segunda aplicação é recusada com a mensagem',async()=>{
 await rejectsWith(run(files.apply[0]),'Simulação já aplicada: rode remove.sql antes.');
 await rejectsWith(run(files.apply[1]),`Arquivo apply-02.sql já aplicado.`);
});

test('SQL: produção é recusada com a mensagem',async()=>{
 await db.run(`CREATE SCHEMA IF NOT EXISTS nautilus; GRANT USAGE ON SCHEMA nautilus TO ${role}`);
 const prod=`; SET LOCAL search_path TO nautilus, public`;
 await rejectsWith(run(files.apply[0],prod),'Simulação não pode ser aplicada na produção.');
 await rejectsWith(run(files.apply[1],prod),'Simulação não pode ser aplicada na produção.');
 await rejectsWith(run(files.remove,prod),'Simulação não pode ser removida na produção.');
 await rejectsWith(run(files.mirror,prod),'Espelho do teste não pode ser aplicado na produção.');
});

/** Linhas que não são da simulação, por tabela (o que a remoção não pode apagar). */
async function realRows(){
 const out:Row={};
 for(const t of [...SIM_TABLES,'equipment_types','checklist_templates','checklist_versions','checklist_questions','checklist_links','audits'])out[t]=await count(`SELECT count(*)::int n FROM ${t} WHERE id NOT LIKE 'sim-%'`);
 out.answers=await count("SELECT count(*)::int n FROM checklist_answers WHERE instance_id NOT LIKE 'sim-%'");
 return out;
}
async function simRows(){
 const out:Row={};
 for(const t of SIM_TABLES)out[t]=await count(`SELECT count(*)::int n FROM ${t} WHERE id LIKE 'sim-%'`);
 out.answers=await count("SELECT count(*)::int n FROM checklist_answers WHERE instance_id LIKE 'sim-%'");
 return out;
}
const config=()=>db.all("SELECT t.name,t.macro_type,t.hourly_cents FROM equipment_types t ORDER BY t.name");

test('SQL: sem dependência real, remover e reaplicar volta ao mesmo estado',async()=>{
 const before=await realRows(),types=await config();
 assert.deepEqual(await run(files.remove),[{tabela:null,id:null,equipamento:null,acao:'nenhuma dependência real'}]);
 assert.deepEqual(Object.values(await simRows()).filter(n=>n>0),[]);
 assert.deepEqual(await realRows(),before);
 assert.deepEqual(await config(),types);
 for(const file of files.apply)await run(file);
 assert.equal(await count("SELECT count(*)::int n FROM checklist_answers WHERE instance_id LIKE 'sim-%'"),sim.answers.length);
 assert.deepEqual(await realRows(),before);
});

test('SQL: remoção apaga só o simulado, mantém configuração e reais; SIM com registro real é desativado',async()=>{
 const target=sim.equipment[0];
 const real=await maintenanceMutate('maint/corrective',{operationKey:crypto.randomUUID(),equipmentId:target.id,origin:'operacao',failure:'Falha real no equipamento simulado',
  startedAt:new Date(Date.now()-2*HOUR).toISOString(),responsibleName:'Equipe real'},manager) as Row;
 const before=await realRows(),types=await config();
 notices=[];
 const dependents=await run(files.remove);
 // A lista das linhas reais volta também como resultado (o editor do Supabase não mostra NOTICE).
 assert.deepEqual(dependents,[{tabela:'maintenance_records',id:real.id,equipamento:target.tag,acao:'equipamento desativado'}]);
 // Só o SIM com registro real fica, desativado; nada real sai e a configuração continua.
 assert.deepEqual(await db.all("SELECT id,active FROM equipment WHERE id LIKE 'sim-%'"),[{id:target.id,active:0}]);
 const left=await simRows();
 assert.deepEqual(Object.entries(left).filter(([,n])=>n>0),[['equipment',1]]);
 assert.deepEqual(await realRows(),before);
 assert.deepEqual(await config(),types);
 assert.ok(await db.first('SELECT 1 FROM maintenance_records WHERE id=?',real.id));
 assert.equal(await count(`SELECT count(*)::int n FROM equipment WHERE active=1 AND tag IN (${REAL_TESTE.map(r=>`'${r.tag}'`).join(',')})`),13);
 assert.equal(await count("SELECT count(*)::int n FROM checklist_links l JOIN checklist_versions v ON v.id=l.version_id JOIN checklist_templates t ON t.id=v.template_id WHERE t.code LIKE 'PRE-%'"),8);
 assert.equal(await count(`SELECT count(*)::int n FROM pg_trigger WHERE tgname IN (${GUARDS.map(g=>`'${g}'`).join(',')}) AND tgenabled='O'`),GUARDS.length);
 assert.ok(notices.some(n=>n.includes(real.id)&&n.includes(target.tag)),notices.join('\n'));
 assert.ok(notices.some(n=>n.includes(target.tag)&&/desativado/.test(n)),notices.join('\n'));
});

test('SQL: remover duas vezes não falha',async()=>{
 const before=await realRows(),left=await simRows();
 await run(files.remove);
 await run(files.remove);
 assert.deepEqual(await realRows(),before);
 assert.deepEqual(await simRows(),left);
});

test('SQL: cada arquivo de carga tem menos de 1,5 MB',()=>{
 assert.ok(files.apply.length>=2);
 for(const [i,file] of files.apply.entries())assert.ok(Buffer.byteLength(file,'utf8')<1_500_000,`apply-${String(i+1).padStart(2,'0')}: ${Buffer.byteLength(file,'utf8')} bytes`);
});

test('SQL: arquivos sem transação própria, sem troca de papel e sem esquema fixo',()=>{
 for(const file of [...files.apply,files.remove,files.mirror]){
  const statements=file.replace(/\$\$[\s\S]*?\$\$/g,'$$$$').replace(/'(?:[^']|'')*'/g,"''");
  assert.doesNotMatch(statements,/^\s*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)\b/im);
  assert.doesNotMatch(file,/\bSET\s+(LOCAL\s+)?ROLE\b|\bCREATE\s+EXTENSION\b|\b(public|nautilus|nautilus_teste)\.\w/i);
 }
 for(const file of files.apply)assert.doesNotMatch(file,/DISABLE TRIGGER/);
 assert.match(files.remove,/DISABLE TRIGGER USER/);
});

/* ───────────── reais com horímetro ou tipo diferente, e --skip-real ───────────── */

test('modelo: --skip-real tira os reais da simulação e completa cada macro com SIM-',()=>{
 assert.deepEqual(parseSkipReal('EG-4,5-01,GR-100T',REAL_TESTE),['EG-4,5-01','GR-100T']);
 assert.deepEqual(parseSkipReal('all',REAL_TESTE),REAL_TESTE.map(r=>r.tag));
 assert.throws(()=>parseSkipReal('GR-100T,XX-9',REAL_TESTE),/XX-9/);
 const perMacro=(list:{macro:string}[])=>MACRO_TYPES.map(m=>list.filter(e=>e.macro===m).length);
 for(const skip of [['EG-4,5-01','GR-100T'],REAL_TESTE.map(r=>r.tag)]){
  const other=buildSimulation({today:TODAY,seed:SEED,real:REAL_TESTE,skip});
  assert.deepEqual(perMacro(other.fleet),perMacro(sim.fleet),'mesma frota por macro');
  assert.ok(other.fleet.every(e=>!skip.includes(e.tag)));
  for(const e of other.fleet.filter(x=>!x.real))assert.match(e.tag,/^SIM-/);
  const used=new Set([...other.readings,...other.instances,...other.plans,...other.records,...other.impediments,...other.closures].map(r=>r.equipment_tag));
  for(const tag of skip)assert.ok(!used.has(tag),`${tag} com linha simulada`);
  const n=(t:string)=>other.instances.filter(i=>i.equipment_tag===t).length;
  assert.ok(other.fleet.some(e=>e.macro==='empilhadeira'&&n(e.tag)>=40&&n(e.tag)<=50));
  // O espelho continua com os 13 reais e a configuração com os tipos deles.
  const sql=toSql(other);
  for(const r of REAL_TESTE)assert.ok(sql.mirror.includes(`'${r.tag}'`),r.tag);
  assert.deepEqual(other.types,sim.types);
 }
});

test('SQL: tipo dos reais diferente do esperado recusa a carga com a mensagem',async()=>{
 await run2(files.mirror);
 const guindaste=(await db2.first<{id:string}>("SELECT id FROM equipment_types WHERE name='Guindaste'"))!.id;
 await db2.run("UPDATE equipment SET type_id=? WHERE tag='PTA-001'",guindaste);
 await db2.run("UPDATE equipment SET type_id=NULL WHERE tag='POR-002'");
 await rejectsWith(run2(files.apply[0]),'Tipo dos equipamentos reais diferente do esperado: POR-002: sem tipo → Pórtico, PTA-001: Guindaste → PTA');
 // Quem fica de fora com --skip-real não é conferido.
 await passesWithoutWriting(toSql(buildSimulation({today:TODAY,seed:SEED,real:REAL_TESTE,skip:['PTA-001','POR-002']})).apply[0]);
 await db2.run("UPDATE equipment e SET type_id=t.id FROM equipment_types t WHERE e.tag IN ('PTA-001','POR-002') AND t.name=e.type");
});

test('SQL: real com horímetro registrado recusa a carga com a mensagem e nada é gravado',async()=>{
 // Abastecimento confirmado com horímetro num real (entra em equipment_meter).
 await db2.run("INSERT INTO fuels(id,name,unit,integral,capacity_milli,minimum_milli,stock_milli,lead_days,provisional,active) VALUES('diesel','Diesel','L',0,1000000,100000,500000,2,1,1)");
 await db2.run("UPDATE equipment SET fuel_ids=ARRAY['diesel'] WHERE tag='GR-100T'");
 await db2.run("INSERT INTO operators(id,name,badge,active) VALUES('op-real','Operador real','',1)");
 const eq=(await db2.first<{id:string}>("SELECT id FROM equipment WHERE tag='GR-100T'"))!.id;
 await db2.run("INSERT INTO supplies(id,operation_key,fuel_id,equipment_id,operator_id,quantity_milli,occurred_at,created_at,author_id,author_name,equipment_tag,equipment_name,operator_name,fuel_name,unit,hourmeter_milli,notes) VALUES('s-real','k-s-real','diesel',?,'op-real',50000,'2026-11-20T15:00:00.000Z','2026-11-20T15:00:00.000Z',?,'Gestor','GR-100T','Guindaste','Operador real','Diesel','L',4321500,'Abastecimento real')",eq,manager2.id);
 await rejectsWith(run2(files.apply[0]),'Equipamentos reais já têm horímetro registrado: GR-100T (4.321,5 h em 20/11/2026). Gere a simulação com --skip-real para deixá-los de fora.');
 assert.equal((await db2.first<{n:number}>("SELECT count(*)::int n FROM equipment WHERE id LIKE 'sim-%'"))!.n,0);
 assert.equal((await db2.first<{n:number}>("SELECT count(*)::int n FROM checklist_templates"))!.n,0);
 assert.equal((await db2.first<{n:number}>("SELECT count(*)::int n FROM equipment_types WHERE macro_type IS NOT NULL OR hourly_cents IS NOT NULL"))!.n,0);
});

test('SQL: com --skip-real a carga passa e o real fica sem nada simulado',async()=>{
 const other=buildSimulation({today:TODAY,seed:SEED,real:REAL_TESTE,skip:['GR-100T']});
 for(const file of toSql(other).apply)await run2(file);
 const eq=(await db2.first<{id:string}>("SELECT id FROM equipment WHERE tag='GR-100T'"))!.id;
 for(const t of ['equipment_readings','checklist_instances','maintenance_plans','maintenance_records','equipment_impediments','checklist_nc_closures'])
  assert.equal((await db2.first<{n:number}>(`SELECT count(*)::int n FROM ${t} WHERE equipment_id=? AND id LIKE 'sim-%'`,eq))!.n,0,t);
 assert.deepEqual(await db2.all("SELECT source,value::float8 value FROM equipment_meter WHERE equipment_id=?",eq),[{source:'abastecimento',value:4321.5}]);
 const macros=await db2.all<{macro_type:string,n:number}>("SELECT t.macro_type,count(*)::int n FROM equipment e JOIN equipment_types t ON t.id=e.type_id WHERE e.active=1 AND e.tag<>'GR-100T' GROUP BY 1");
 for(const m of macros)assert.ok(m.n>=4&&m.n<=6,`${m.macro_type}: ${m.n}`);
 assert.equal(macros.length,6);
});
