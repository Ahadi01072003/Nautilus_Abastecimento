// Manutenção · Entrega 1 (base): migração 0039 (checklist sem OS, corretiva com origem, parada e custos,
// tratamento de não conformidade e auditoria) e tipo macro com valor/hora no tipo de equipamento.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import postgres from 'postgres';
import {freshDatabase,addMember,seedOperation,ADMIN_URL,key} from './helpers';
import {registryMutate} from '../lib/registry';
import {maintenanceMutate,maintenanceRecords} from '../lib/maintenance';
import {MACRO_TYPES,MACRO_LABEL,ORIGIN_LABEL,macroOf,fmtHours} from '../lib/maintenance-macro';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,operator:Member,templateId:string,versionId:string;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const ago=(h:number)=>new Date(Date.now()-h*3600000).toISOString();
const type=(id:string)=>db.first('SELECT * FROM equipment_types WHERE id=?',id) as Promise<Row>;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');// só Manutenção: sem o acesso a Cadastros gerais
 operator=await addMember(db,'operator');
 templateId=(await registryMutate('registry/checklists',{code:'PRE-EMP',title:'Pré-uso da empilhadeira',moment:'pre_uso',generalUse:true,
  questions:[{text:'Freio de serviço',required:true,critical:true,target:'equipamento',allowNa:false,noteOn:['NC']}]},manager) as Row).id;
 versionId=(await db.first('SELECT id FROM checklist_versions WHERE template_id=?',templateId))!.id;
});
after(async()=>{await ctx.drop();});

/** Checklist do equipamento (sem OS) em rascunho, inserido direto no banco. */
const instance=(id:string,equipmentId:string|null,hourmeter:number|null)=>db.run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,created_at,created_by,created_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?)',
 id,versionId,equipmentId,hourmeter,new Date().toISOString(),operator.id,operator.name,key());
/** Corretiva inserida direto no banco (concluída quando há fim). */
const corrective=(id:string,o:{endedAt?:string,origin?:string,instanceId?:string|null,downtimeStart?:string|null,downtimeEnd?:string|null}={})=>{
 const t=new Date().toISOString(),done=!!o.endedAt;
 return db.run(`INSERT INTO maintenance_records(id,kind,equipment_id,status,started_at,ended_at,responsible_name,failure,stopped,origin,checklist_instance_id,downtime_start,downtime_end,operation_key,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name)
  VALUES(?,'corretiva','eq1',?,?,?,'Equipe da oficina','Vazamento no cilindro',1,?,?,?,?,?,?,?,?,?,?,?)`,
  id,done?'concluida':'em_andamento',ago(5),o.endedAt??null,o.origin??'outro',o.instanceId??null,o.downtimeStart===undefined?ago(5):o.downtimeStart,o.downtimeEnd??null,key(),t,tech.id,tech.name,done?t:null,done?tech.id:null,done?tech.name:null);
};

test('macroOf aceita os 6 tipos, vazio vira null e valor desconhecido é recusado',()=>{
 assert.deepEqual([...MACRO_TYPES],['empilhadeira','guindaste_trelicado','guindaste_apoio','ponte_rolante','pemt','pta']);
 assert.deepEqual(MACRO_LABEL,{empilhadeira:'Empilhadeiras',guindaste_trelicado:'Guindastes treliçados',guindaste_apoio:'Guindastes de apoio',ponte_rolante:'Ponte rolante',pemt:'PEMT',pta:'PTA'});
 assert.deepEqual(ORIGIN_LABEL,{checklist:'Checklist',operacao:'Falha na operação',inspecao:'Inspeção',outro:'Outro'});
 for(const v of MACRO_TYPES)assert.equal(macroOf(v),v);
 for(const v of ['',null,undefined])assert.equal(macroOf(v),null);
 for(const v of ['guindaste','Empilhadeiras','PTA',3,{}])assert.throws(()=>macroOf(v),{message:'Tipo macro inválido.',status:400});
});

test('fmtHours: 1230 → "1.230" e 1230.5 → "1.230,5"',()=>{
 assert.equal(fmtHours(1230),'1.230');
 assert.equal(fmtHours(1230.5),'1.230,5');
 assert.equal(fmtHours(0),'0');
 assert.equal(fmtHours(1234567.8),'1.234.567,8');
});

test('tipo de equipamento guarda tipo macro e valor/hora (R$ 1.500,00 → 150000 centavos)',async()=>{
 const {id}=await registryMutate('registry/equipment-types',{name:'Guindaste',macroType:'guindaste_trelicado',hourlyValue:'1.500,00'},manager) as Row;
 let t=await type(id);
 assert.equal(t.macro_type,'guindaste_trelicado');assert.equal(t.hourly_cents,150000);
 const log=await db.first("SELECT detail FROM audits WHERE entity_id=? AND action='Cadastros gerais: tipo de equipamento cadastrado'",id);
 const after=JSON.parse(log!.detail).after;
 assert.deepEqual([after.macroType,after.hourlyCents],['guindaste_trelicado',150000]);
 // Salvar sem os dois campos mantém o que havia; vazio limpa.
 await registryMutate('registry/equipment-types',{id,updatedAt:t.updated_at,name:'Guindaste',description:'Treliçado sobre esteiras'},manager);
 t=await type(id);
 assert.deepEqual([t.macro_type,t.hourly_cents,t.description],['guindaste_trelicado',150000,'Treliçado sobre esteiras']);
 await registryMutate('registry/equipment-types',{id,updatedAt:t.updated_at,name:'Guindaste',macroType:'',hourlyValue:''},manager);
 t=await type(id);
 assert.deepEqual([t.macro_type,t.hourly_cents],[null,null]);
 const edit=JSON.parse((await db.first("SELECT detail FROM audits WHERE entity_id=? AND action='Cadastros gerais: tipo de equipamento atualizado' ORDER BY created_at DESC LIMIT 1",id))!.detail);
 assert.deepEqual([edit.before.macro_type,edit.after.macroType,edit.after.hourlyCents],['guindaste_trelicado',null,null]);
 // Tipo macro fora da lista e valor/hora inválido são recusados com mensagem clara.
 await rejects(registryMutate('registry/equipment-types',{name:'Plataforma',macroType:'plataforma'},manager),400,/^Tipo macro inválido\.$/);
 await rejects(registryMutate('registry/equipment-types',{name:'Plataforma',hourlyValue:'abc'},manager),400,/^Valor\/hora: informe o valor em reais\.$/);
 await rejects(registryMutate('registry/equipment-types',{name:'Plataforma',hourlyValue:'1.000.000,01'},manager),400,/^Valor\/hora: até R\$ 1\.000\.000,00\.$/);
 assert.equal(await db.first("SELECT 1 FROM equipment_types WHERE name='Plataforma'"),null);
});

test('Manutenção edita tipo macro e valor/hora sem acesso a Cadastros; operador não (403)',async()=>{
 const {id}=await registryMutate('registry/equipment-types',{name:'PTA',description:'Plataforma de trabalho aéreo'},manager) as Row;
 await rejects(registryMutate('registry/equipment-types',{id,name:'PTA'},tech),403);// o manutentor não tem Cadastros gerais
 const old=await type(id);
 const r=await maintenanceMutate('maint/equipment-type',{id,macroType:'pta',hourlyValue:'250,00',updatedAt:old.updated_at},tech) as Row;
 assert.equal(r.message,'Tipo de equipamento atualizado.');
 let t=await type(id);
 assert.deepEqual([t.macro_type,t.hourly_cents,t.name,t.description,t.active],['pta',25000,'PTA','Plataforma de trabalho aéreo',1],'muda só o tipo macro e o valor/hora');
 const log=await db.first("SELECT author_id,detail FROM audits WHERE entity_id=? AND action='Manutenção: tipo de equipamento atualizado'",id);
 assert.equal(log!.author_id,tech.id);
 const d=JSON.parse(log!.detail);
 assert.deepEqual([d.before,d.after],[{macroType:null,hourlyCents:null},{macroType:'pta',hourlyCents:25000}]);
 // Campo ausente fica como está; vazio limpa o valor/hora. A lista das corretivas devolve os dois campos do tipo.
 await maintenanceMutate('maint/equipment-type',{id,hourlyValue:''},tech);
 const listed=(await maintenanceRecords(tech,new URL('http://x/?kind=corretiva'))).types.find((x:Row)=>x.id===id)!;
 assert.deepEqual([listed.macro_type,listed.hourly_cents],['pta',null]);
 // Cadastro alterado por outra pessoa, tipo inexistente e tipo macro inválido.
 await rejects(maintenanceMutate('maint/equipment-type',{id,macroType:'pemt',updatedAt:old.updated_at},tech),409,/alterado por outra pessoa/);
 await rejects(maintenanceMutate('maint/equipment-type',{id:'nao-existe',macroType:'pemt'},tech),404);
 await rejects(maintenanceMutate('maint/equipment-type',{id,macroType:'plataforma'},tech),400,/^Tipo macro inválido\.$/);
 // O gestor também edita; o operador não.
 await maintenanceMutate('maint/equipment-type',{id,hourlyValue:'300'},manager);
 await rejects(maintenanceMutate('maint/equipment-type',{id,macroType:'pemt',hourlyValue:'1,00'},operator),403);
 t=await type(id);
 assert.deepEqual([t.macro_type,t.hourly_cents],['pta',30000]);
});

test('banco: checklist sem OS exige equipamento e horímetro',async()=>{
 await assert.rejects(instance('ci-sem-horimetro','eq1',null),/instance_scope/);
 await assert.rejects(instance('ci-sem-equipamento',null,1200),/instance_scope/);
 await instance('ci-escopo','eq1',1200);
 const r=await db.first("SELECT work_order_id,equipment_id,hourmeter::float8 hourmeter,status FROM checklist_instances WHERE id='ci-escopo'");
 assert.deepEqual({...r},{work_order_id:null,equipment_id:'eq1',hourmeter:1200,status:'rascunho'});
});

test('banco: checklist sem OS só conclui com leitura',async()=>{
 const t=new Date().toISOString();
 await instance('ci-leitura','eq2',350);
 await assert.rejects(db.run("UPDATE checklist_instances SET status='concluido',completed_at=?,completed_by=?,completed_by_name=? WHERE id='ci-leitura'",t,operator.id,operator.name),/instance_reading/);
 // A leitura de origem "checklist" é aceita e o checklist conclui com ela; concluído não muda mais.
 await db.run("INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,record_id,author_id,author_name) VALUES('rd-ci','eq2','horimetro',350,?,?,'checklist','ci-leitura',?,?)",t,t,operator.id,operator.name);
 await db.run("UPDATE checklist_instances SET status='concluido',completed_at=?,completed_by=?,completed_by_name=?,reading_id='rd-ci' WHERE id='ci-leitura'",t,operator.id,operator.name);
 await assert.rejects(db.run("UPDATE checklist_instances SET hourmeter=351 WHERE id='ci-leitura'"),/Checklist concluído não pode ser alterado/);
 await assert.rejects(db.run("INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,author_id,author_name) VALUES('rd-x','eq2','horimetro',351,?,?,'planilha',?,?)",t,t,operator.id,operator.name),/equipment_readings_source_check/);
});

test('banco: corretiva concluída aceita só mudança de custos',async()=>{
 await corrective('mr-custos',{endedAt:ago(1),downtimeEnd:ago(1)});
 await db.run("UPDATE maintenance_records SET parts_cents=120000 WHERE id='mr-custos'");
 await db.run("UPDATE maintenance_records SET parts_cents=125000,labor_cents=30000 WHERE id='mr-custos'");
 assert.deepEqual({...await db.first("SELECT parts_cents,labor_cents FROM maintenance_records WHERE id='mr-custos'")},{parts_cents:125000,labor_cents:30000});
 await assert.rejects(db.run("UPDATE maintenance_records SET notes='x' WHERE id='mr-custos'"),/concluído não pode ser alterado/);
 await assert.rejects(db.run("UPDATE maintenance_records SET parts_cents=1,lost_cents=0 WHERE id='mr-custos'"),/concluído não pode ser alterado/);
 await assert.rejects(db.run("UPDATE maintenance_records SET downtime_end=? WHERE id='mr-custos'",ago(2)),/concluído não pode ser alterado/);
 await assert.rejects(db.run("UPDATE maintenance_records SET labor_cents=-1 WHERE id='mr-custos'"),/labor_cents/);
 // A anulação pelo gestor continua como antes; anulado não muda mais, nem os custos.
 await db.run("UPDATE maintenance_records SET status='anulada',voided_at=?,voided_by=?,voided_by_name=?,void_reason='Lançada em duplicidade' WHERE id='mr-custos'",new Date().toISOString(),manager.id,manager.name);
 await assert.rejects(db.run("UPDATE maintenance_records SET parts_cents=1 WHERE id='mr-custos'"),/não pode ser alterado/);
});

test('banco: origem, checklist e início da parada não mudam; regras de origem e de parada',async()=>{
 await corrective('mr-aberta',{origin:'operacao'});
 for(const set of ["origin='inspecao'","checklist_question_id='q1'","downtime_start='"+ago(6)+"'"])
  await assert.rejects(db.run(`UPDATE maintenance_records SET ${set} WHERE id='mr-aberta'`),/Registro de manutenção não pode ser alterado/,set);
 await db.run("UPDATE maintenance_records SET downtime_end=? WHERE id='mr-aberta'",ago(1));// a parada termina com a corretiva ainda aberta
 // Origem "checklist" se e somente se ligada ao checklist; fim da parada só depois do início.
 await instance('ci-origem','eq1',1300);
 await assert.rejects(corrective('mr-x1',{origin:'checklist'}),/record_origin/);
 await assert.rejects(corrective('mr-x2',{origin:'operacao',instanceId:'ci-origem'}),/record_origin/);
 await assert.rejects(corrective('mr-x3',{origin:'qualquer'}),/maintenance_records_origin_check/);
 await assert.rejects(corrective('mr-x4',{downtimeStart:ago(3),downtimeEnd:ago(3)}),/record_downtime/);
 await assert.rejects(corrective('mr-x5',{downtimeStart:null,downtimeEnd:ago(3)}),/record_downtime/);
 await corrective('mr-checklist',{origin:'checklist',instanceId:'ci-origem'});
 assert.equal((await db.first("SELECT origin FROM maintenance_records WHERE id='mr-checklist'"))!.origin,'checklist');
});

test('banco: tratamento de não conformidade não muda nem é apagado',async()=>{
 const t=new Date().toISOString();
 const close=(id:string,action:string,reason:string,recordId:string|null)=>db.run("INSERT INTO checklist_nc_closures(id,equipment_id,template_id,item_key,action,reason,record_id,closed_at,closed_by,closed_by_name,operation_key) VALUES(?,'eq1',?,'pneus',?,?,?,?,?,?,?)",
  id,templateId,action,reason,recordId,t,tech.id,tech.name,key());
 await corrective('mr-nc');
 await assert.rejects(close('nc-x1','sem_acao','   ',null),/closure_reason/);
 await assert.rejects(close('nc-x2','corretiva','',null),/closure_record/);
 await assert.rejects(close('nc-x3','sem_acao','Desgaste no limite','mr-nc'),/closure_record/);
 await assert.rejects(close('nc-x4','adiar','Depois',null),/checklist_nc_closures_action_check/);
 await close('nc-sem-acao','sem_acao','Desgaste dentro do limite do fabricante',null);
 await close('nc-corretiva','corretiva','','mr-nc');
 await assert.rejects(db.run("UPDATE checklist_nc_closures SET reason='Outro motivo' WHERE id='nc-sem-acao'"),/Tratamento de não conformidade não pode ser alterado/);
 await assert.rejects(db.run("DELETE FROM checklist_nc_closures WHERE id='nc-corretiva'"),/Tratamento de não conformidade não pode ser alterado/);
 assert.equal((await db.first('SELECT count(*)::int n FROM checklist_nc_closures'))!.n,2);
});

test('auditoria: operador grava "Manutenção: checklist do equipamento concluído"; manutentor grava "Condição técnica: NC crítica"',async()=>{
 const log=(who:Member,action:string)=>db.run('INSERT INTO audits(id,action,entity_id,author_id,author_name,created_at,detail) VALUES(?,?,?,?,?,?,?)',crypto.randomUUID(),action,'eq1',who.id,who.name,new Date().toISOString(),'{}');
 await log(operator,'Manutenção: checklist do equipamento concluído');
 await log(operator,'Manutenção: corretiva aberta por NC crítica');
 await log(tech,'Condição técnica: NC crítica');
 // As permissões novas são só essas: o operador continua sem as demais ações da Manutenção.
 await assert.rejects(log(operator,'Manutenção: corretiva iniciada'),/Auditoria sem autorização/);
 // A corretiva da NC comum é só da Manutenção (o operador chega só na da NC crítica).
 await assert.rejects(log(operator,'Manutenção: corretiva aberta por não conformidade'),/Auditoria sem autorização/);
 await log(tech,'Manutenção: corretiva aberta por não conformidade');
 await assert.rejects(log(operator,'Manutenção: tipo de equipamento atualizado'),/Auditoria sem autorização/);
});

test('migração 0039: corretiva parada já registrada ganha início e fim da parada (conclusão ou liberação, o que veio primeiro); a trava volta a valer',async()=>{
 const name='nautilus_m39_'+Math.random().toString(36).slice(2,8),admin=postgres(ADMIN_URL,{max:1,onnotice:()=>{}});
 await admin.unsafe(`CREATE DATABASE ${name}`);
 const url=new URL(ADMIN_URL);url.pathname='/'+name;const sql=postgres(url.toString(),{max:1,onnotice:()=>{}});
 try{
  const dir=join(import.meta.dirname,'..','db','migrations'),files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
  for(const f of files.filter(f=>f<'0039'))await sql.unsafe(readFileSync(join(dir,f),'utf8'));
  const t=new Date().toISOString(),h=(n:number)=>new Date(Date.now()-n*3600000).toISOString();
  const start=h(10),end=h(4),releasedAfterEnd=h(2),releasedBeforeEnd=h(7),releasedOpen=h(3),soon=new Date(Date.now()+3*60000).toISOString();
  await sql`INSERT INTO members(id,username,email,name,profile,active,created_at,password_hash,must_change_password,password_changed_at,capabilities) VALUES('m1','gestor','gestor@example.com','Gestor','manager',1,${t},'x',0,${t},'{}')`;
  await sql`INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES('e1','EMP-01','Empilhadeira','Empilhadeira','{}',1)`;
  await sql`INSERT INTO maintenance_plans(id,equipment_id,name,method,interval_value,anchor_reading,tasks,created_at,created_by,updated_at) VALUES('p1','e1','Preventiva 250 h','horimetro',250,0,'["Óleo"]',${t},'m1',${t})`;
  // Impedimento da parada: aberto (releasedAt nulo) ou já liberado.
  const imp=(id:string,releasedAt:string|null)=>sql`INSERT INTO equipment_impediments(id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name,released_at,released_by,released_by_name,release_reason)
   VALUES(${id},'e1','manutencao','Em manutenção corretiva',${id},${h(10)},'m1','Gestor',${releasedAt},${releasedAt?'m1':null},${releasedAt?'Gestor':null},${releasedAt?'Liberação técnica':null})`;
  const rec=(id:string,kind:string,stopped:number,endedAt:string|null,impedimentId:string|null=null,startedAt=start)=>sql`INSERT INTO maintenance_records(id,kind,equipment_id,plan_id,cycle,status,started_at,ended_at,responsible_name,stopped,impediment_id,operation_key,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name)
   VALUES(${id},${kind},'e1',${kind==='preventiva'?'p1':null},${kind==='preventiva'?1:null},${endedAt?'concluida':'em_andamento'},${startedAt},${endedAt},'Equipe',${stopped},${impedimentId},${'k-'+id},${t},'m1','Gestor',${endedAt?t:null},${endedAt?'m1':null},${endedAt?'Gestor':null})`;
  await imp('i-depois',releasedAfterEnd);await rec('c-parada-concluida','corretiva',1,end,'i-depois');// a conclusão libera depois do fim informado
  await imp('i-antes',releasedBeforeEnd);await rec('c-liberada-antes-de-concluir','corretiva',1,end,'i-antes');// liberação técnica avulsa antes do fim
  await rec('c-parada-aberta','corretiva',1,null);
  await imp('i-aberto',null);await rec('c-aberta-impedida','corretiva',1,null,'i-aberto');
  await imp('i-liberado',releasedOpen);await rec('c-aberta-liberada','corretiva',1,null,'i-liberado');
  // Início informado alguns minutos à frente e liberação antes dele: a parada não termina antes de começar.
  await imp('i-antes-do-inicio',t);await rec('c-liberada-antes-do-inicio','corretiva',1,null,'i-antes-do-inicio',soon);
  await rec('c-sem-parada','corretiva',0,end);
  await imp('i-preventiva',h(9));await rec('p-parada','preventiva',1,end,'i-preventiva');
  await sql.unsafe(readFileSync(join(dir,files.find(f=>f.startsWith('0039'))!),'utf8'));
  const rows=Object.fromEntries((await sql`SELECT id,origin,downtime_start,downtime_end FROM maintenance_records`).map(r=>[r.id,[r.origin,r.downtime_start,r.downtime_end]]));
  assert.deepEqual(rows,{
   'c-parada-concluida':['outro',start,end],
   'c-liberada-antes-de-concluir':['outro',start,releasedBeforeEnd],
   'c-parada-aberta':['outro',start,null],
   'c-aberta-impedida':['outro',start,null],
   'c-aberta-liberada':['outro',start,releasedOpen],
   'c-liberada-antes-do-inicio':['outro',soon,null],
   'c-sem-parada':['outro',null,null],
   'p-parada':['outro',null,null],
  });
  await assert.rejects(sql`UPDATE maintenance_records SET notes='x' WHERE id='c-parada-concluida'`,/concluído não pode ser alterado/);
  assert.equal((await sql`SELECT tgenabled FROM pg_trigger WHERE tgname='maintenance_guard'`)[0].tgenabled,'O');
 }finally{await sql.end();await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);await admin.end();}
});
