// Manutenção · checklist do equipamento fora da OS: horímetro com mensagens claras, NC crítica que impede o
// equipamento na hora e corretiva que só abre quando o checklist é concluído. O checklist da OS continua como era.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,priceType} from './helpers';
import {mutate} from '../lib/service';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail} from '../lib/planning';
import {conditionMutate} from '../lib/condition';
import {orderDetail,operationMutate} from '../lib/operation';
import {maintenanceMutate,maintenanceRecord,preventiveRows} from '../lib/maintenance';
import {hoursValue,hourmeterProblem,equipmentChecklists,equipmentChecklist,equipmentChecklistMutate,openNcGroups} from '../lib/equipment-checklist';
import {modules,type Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,operator:Member,planner:Member,viewer:Member,external:Member;
let typeId:string,templateId:string,flow:string,org:string,loc:string;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const key=()=>crypto.randomUUID();
const ago=(h:number)=>new Date(Date.now()-h*3600000).toISOString();
const set=async(who:Member,caps:string[],profile:string,orgScope:string[]=[])=>{const m=await db.first('SELECT * FROM members WHERE id=?',who.id);await mutate('members',{id:who.id,username:m!.username,name:m!.name,role:profile,capabilities:caps,orgScope},manager);return {...who,profile,capabilities:caps} as Member;};
const ck=(path:string,b:Row,who:Member=operator)=>equipmentChecklistMutate('maint/checklist/'+path,b,who) as Promise<Row>;
const ops=(path:string,b:Row,who:Member=operator)=>operationMutate('ops/'+path,{operationKey:key(),...b},who) as Promise<Row>;
const list=(query='',who:Member=operator)=>equipmentChecklists(who,new URL('http://x/'+query));
const QUESTIONS=[
 {text:'Freio de serviço',required:true,critical:true,target:'equipamento',allowNa:false,noteOn:['NC']},
 {text:'Pneus',required:true,critical:false,target:'equipamento',allowNa:true,noteOn:['NC']},
 {text:'Extintor',required:true,critical:false,target:'equipamento',allowNa:true,noteOn:['NC']},
];
const BRAKE={'Freio de serviço':{answer:'NC',note:'Pedal sem resposta'}};
/** Data e hora curtas (dd/mm hh:mm) em São Paulo, como nas mensagens de horímetro. */
const short=(iso:string)=>{const p=Object.fromEntries(new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso)).map(x=>[x.type,x.value]));return `${p.day}/${p.month} ${p.hour}:${p.minute}`;};

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');// só Manutenção
 operator=await addMember(db,'operator');// só Operação
 planner=await set(await addMember(db,'planner'),['planejamento'],'planner');
 viewer=await set(await addMember(db,'fueler'),['acompanhamento'],'fueler');// interno: sem escopo de organização
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 external=await set(await addMember(db,'fueler'),['acompanhamento'],'fueler',[(await reg('orgs',{name:'Cliente externo',acronym:'CLX',category:'cliente',color:'#F2C94C'})).id]);
 typeId=(await reg('equipment-types',{name:'Empilhadeira',macroType:'empilhadeira'})).id;
 await priceType(db,typeId,18000);
 await db.run("UPDATE equipment SET type_id=? WHERE id IN ('eq1','eq2')",typeId);
 templateId=(await reg('checklists',{code:'PRE-EMP',title:'Pré-uso da empilhadeira',moment:'pre_uso',links:{equipmentTypeIds:[typeId]},questions:QUESTIONS})).id;
 // OS com o equipamento (checklist da OS e etapas em andamento).
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 flow=(await flowsMutate('flows/save',{code:'INSP',name:'Inspeção',steps:[{key:'insp-0001',name:'Inspeção',needs:[{equipmentTypeId:typeId,quantity:1}]}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});

let n=0;
/** Equipamento novo, do tipo ligado ao PRE-EMP: cada teste usa o seu, sem misturar leituras e impedimentos. */
async function equipment(type:string|null=typeId,tag?:string){
 const id='eq-t'+(++n);
 await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'Empilhadeira de teste','Empilhadeira',?,ARRAY['diesel'],1)",id,tag||`EMP-T${n}`,type);
 return id;
}
/** Perguntas da versão do checklist, pelo texto. */
async function questions(instanceId:string):Promise<Record<string,string>>{
 const qs=await db.all('SELECT q.id,q.text FROM checklist_questions q JOIN checklist_instances i ON i.version_id=q.version_id WHERE i.id=? ORDER BY q.position',instanceId);
 return Object.fromEntries(qs.map(q=>[q.text,q.id]));
}
/** Inicia o checklist do equipamento e responde Conforme em tudo, menos o que vier em `answers`. */
async function fill(equipmentId:string,hourmeter:unknown,answers:Record<string,{answer:string,note?:string}>={},who:Member=operator){
 const {id}=await ck('start',{operationKey:key(),equipmentId,hourmeter},who);
 const qs=await questions(id),results:Record<string,Row>={};
 for(const [text,qid] of Object.entries(qs))results[text]=await ck('answer',{instanceId:id,questionId:qid,...(answers[text]||{answer:'C'})},who);
 return {id:id as string,qs,results};
}
const correctives=(equipmentId:string)=>db.all("SELECT *,reading::float8 reading FROM maintenance_records WHERE equipment_id=? AND kind='corretiva' ORDER BY created_at,id",equipmentId);
const openImpediments=(equipmentId:string)=>db.all('SELECT * FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL ORDER BY opened_at,id',equipmentId);
const readings=(equipmentId:string)=>db.all('SELECT *,value::float8 value FROM equipment_readings WHERE equipment_id=? ORDER BY read_at',equipmentId);
const instance=(id:string)=>db.first('SELECT *,hourmeter::float8 hourmeter FROM checklist_instances WHERE id=?',id) as Promise<Row>;
const audits=(action:string,entityId:string)=>db.all('SELECT author_id,detail FROM audits WHERE action=? AND entity_id=? ORDER BY created_at',action,entityId);

const at=(day:number,h:number)=>new Date(Date.UTC(2031,2,day,h+3)).toISOString();
/** Lança uma OS de inspeção com o equipamento. */
async function launch(day:number,eq:string){
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(day,7),plannedEnd:at(day,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:at(day,8),plannedEnd:at(day,10),
  needs:s.needs.map((x:Row)=>({equipmentTypeId:x.equipment_type_id,functionId:x.function_id,quantity:x.quantity})),equipmentIds:[eq],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 return (await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string}).workOrderId;
}
/** Inicia na OS o checklist PRE-EMP previsto para o equipamento. */
async function osChecklist(wo:string,eq:string){
 const d=await orderDetail(operator,wo);
 const req=d.requirements.find((r:Row)=>r.code==='PRE-EMP'&&r.equipment_id===eq)!;
 const {id}=await ops('checklist/start',{workOrderId:wo,requirementId:req.id});
 return {id:id as string,qs:await questions(id)};
}

test('checklist sem OS: inicia com horímetro, responde e conclui; a leitura de origem checklist move a preventiva por horas',async()=>{
 const plan=await maintenanceMutate('maint/plan',{equipmentId:'eq1',name:'Preventiva 250 h',method:'horimetro',interval:250,tolerance:25,anchorReading:1000,tasks:['Trocar óleo'],cycleMode:'fixo'},tech) as Row;
 const row=async()=>(await preventiveRows()).find(r=>r.planId===plan.id)!;
 assert.equal((await row()).current,null);
 // A lista traz o equipamento com o checklist pré-uso aplicável (pelo tipo) e ainda sem horímetro.
 const before=await list();
 const eq=before.equipment.find((e:Row)=>e.id==='eq1')!;
 assert.deepEqual({...eq,versions:eq.versions.map((v:Row)=>[v.templateId,v.title])},{id:'eq1',tag:'EMP-01',description:'Empilhadeira',typeName:'Empilhadeira',macro:'empilhadeira',macroLabel:'Empilhadeiras',horimetro:null,impediments:[],
  versions:[[templateId,'Pré-uso da empilhadeira']]});
 assert.equal(before.canFill,true);
 const {id}=await ck('start',{operationKey:key(),equipmentId:'eq1',hourmeter:'1.250'});
 const qs=await questions(id);
 assert.equal((await instance(id)).hourmeter,1250);
 // As mesmas validações do checklist da OS.
 await rejects(ck('answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'NA'}),400,/^Esta pergunta não aceita N\/A\.$/);
 await rejects(ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'X'}),400,/^Responda C, NC ou N\/A\.$/);
 await rejects(ck('answer',{instanceId:id,questionId:'outra',answer:'C'}),400,/^Pergunta não pertence a este checklist\.$/);
 assert.equal((await ck('answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'C'})).message,'Resposta salva.');
 await rejects(ck('complete',{instanceId:id}),409,/^Pendências: 2\. sem resposta; 3\. sem resposta\.$/);
 await ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'NC'});
 await ck('answer',{instanceId:id,questionId:qs['Extintor'],answer:'NA'});
 await rejects(ck('complete',{instanceId:id}),409,/^Pendências: 2\. observação obrigatória para NC\.$/);
 await ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'NC',note:'Desgaste no limite'});
 const draft=await equipmentChecklist(operator,id);
 assert.deepEqual([draft.instance.status,draft.answers.length,draft.questions.map((q:Row)=>q.text),draft.correctives],['rascunho',3,['Freio de serviço','Pneus','Extintor'],[]]);
 const done=await ck('complete',{instanceId:id});
 assert.equal(done.message,'Checklist concluído com 1 NC.');
 // Conclui com a leitura de horímetro de origem "checklist", feita agora por quem concluiu.
 const inst=await instance(id);
 assert.deepEqual([inst.status,inst.hourmeter,inst.work_order_id,inst.completed_by],['concluido',1250,null,operator.id]);
 const [reading]=await readings('eq1');
 assert.deepEqual([reading.id,reading.kind,reading.value,reading.source,reading.record_id,reading.author_id],[inst.reading_id,'horimetro',1250,'checklist',id,operator.id]);
 assert.ok(Math.abs(Date.parse(reading.read_at)-Date.now())<60000,'leitura feita agora');
 // A preventiva por horas anda sozinha com essa leitura.
 assert.equal((await row()).current,1250);
 assert.equal((await correctives('eq1')).length,0,'NC comum não abre corretiva');
 const [log]=await audits('Manutenção: checklist do equipamento concluído','eq1');
 assert.equal(log.author_id,operator.id);
 assert.deepEqual(JSON.parse(log.detail),{tag:'EMP-01',instance:id,nc:1,critical:0,hourmeter:1250});
 const after=await list('?equipment=eq1');
 assert.deepEqual(after.equipment.find((e:Row)=>e.id==='eq1')!.horimetro,{value:1250,read_at:reading.read_at});
 assert.deepEqual(after.checklists.map((c:Row)=>[c.id,c.status,c.tag,c.title,c.hourmeter,c.nc,c.criticalNc,c.correctives]),[[id,'concluido','EMP-01','Pré-uso da empilhadeira',1250,1,0,0]]);
 // Contagem C/NC/NA da lista e "meu checklist" (quem iniciou), para a tela.
 assert.deepEqual(after.checklists.map((c:Row)=>[c.c,c.nc,c.na,c.mine]),[[1,1,1,true]]);
 assert.deepEqual((await list('?equipment=eq1',manager)).checklists.map((c:Row)=>c.mine),[false]);
});

test('horímetro menor que a última leitura é recusado com a mensagem clara',async()=>{
 const eq=await equipment(),readAt=ago(2);
 await maintenanceMutate('maint/reading',{equipmentId:eq,kind:'horimetro',value:1245,readAt},tech);
 const lower=/^Horímetro 1\.230 h é menor que a última leitura \(1\.245 h em \d{2}\/\d{2} \d{2}:\d{2}\)\.$/;
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,hourmeter:'1.230'}),409,lower);
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,hourmeter:1230}),409,new RegExp(`\\(1\\.245 h em ${short(readAt)}\\)\\.$`));
 assert.equal((await db.first('SELECT count(*)::int n FROM checklist_instances WHERE equipment_id=?',eq))!.n,0,'nada é iniciado');
 // Na conclusão, o horímetro final (informado ou o do início) passa pela mesma conferência: nada conclui nem é lido.
 const {id}=await fill(eq,1246);
 await rejects(ck('complete',{instanceId:id,hourmeter:'1230'}),409,lower);
 assert.equal((await instance(id)).status,'rascunho');
 assert.equal((await readings(eq)).length,1);
 // As outras duas mensagens: maior que uma leitura registrada depois e avanço maior que o tempo decorrido.
 const other=await equipment(),first=ago(10),later=ago(2);
 await maintenanceMutate('maint/reading',{equipmentId:other,kind:'horimetro',value:1000,readAt:first},tech);
 await maintenanceMutate('maint/reading',{equipmentId:other,kind:'horimetro',value:1005,readAt:later},tech);
 assert.equal(await hourmeterProblem(db,other,1010,ago(5)),`Horímetro 1.010 h é maior que uma leitura registrada depois (1.005 h em ${short(later)}).`);
 assert.equal(await hourmeterProblem(db,other,1004,ago(5)),null);
 assert.equal(await hourmeterProblem(db,other,999.5,ago(5)),`Horímetro 999,5 h é menor que a última leitura (1.000 h em ${short(first)}).`);
 assert.equal(await hourmeterProblem(db,other,1020,new Date().toISOString()),`Horímetro 1.020 h avança mais horas do que se passaram desde a última leitura (1.005 h em ${short(later)}).`);
 assert.equal(await hourmeterProblem(db,other,1007.5,new Date().toISOString()),null);
 await rejects(ck('start',{operationKey:key(),equipmentId:other,hourmeter:'1.020'}),409,/^Horímetro 1\.020 h avança mais horas do que se passaram desde a última leitura \(1\.005 h em \d{2}\/\d{2} \d{2}:\d{2}\)\.$/);
});

test('horímetro "1.234,5", "1234,5" e "1234.5" valem 1234,5',async()=>{
 for(const v of ['1.234,5','1234,5','1234.5',1234.5,' 1.234,5 '])assert.equal(hoursValue(v,'Horímetro'),1234.5,String(v));
 assert.equal(hoursValue('1.234','Horímetro'),1234);
 assert.equal(hoursValue('12.345.678','Horímetro'),12345678);
 assert.equal(hoursValue('0','Horímetro'),0);
 assert.equal(hoursValue('7.5','Horímetro'),7.5);
 for(const v of ['','  ','abc','1,2,3','1.23,5','1.234.5','-5','1234,56','1234.56',1234.56,-1,Number.NaN,Infinity,null,undefined,{},'100000000,1'])
  assert.throws(()=>hoursValue(v,'Horímetro'),{message:'Horímetro: valor inválido.',status:400},String(v));
 for(const v of ['1.234,5','1234,5','1234.5']){
  const eq=await equipment();
  const {id}=await fill(eq,v);
  assert.equal((await instance(id)).hourmeter,1234.5,v);
  await ck('complete',{instanceId:id,hourmeter:v});
  assert.deepEqual((await readings(eq)).map(r=>r.value),[1234.5],v);
 }
 await rejects(ck('start',{operationKey:key(),equipmentId:await equipment(),hourmeter:''}),400,/^Horímetro: valor inválido\.$/);
});

test('equipamento sem checklist pré-uso vinculado: mensagem clara',async()=>{
 const message=/^Este equipamento não tem checklist pré-uso vinculado\. Vincule um modelo em Cadastros gerais › Checklists\.$/;
 // Tipo novo, sem tipo macro: só um checklist de outro momento ligado a ele.
 const bare=(await registryMutate('registry/equipment-types',{name:'Manipulador telescópico'},manager) as Row).id;
 await registryMutate('registry/checklists',{code:'ATV-MT',title:'Liberação da área',moment:'pre_atividade',links:{equipmentTypeIds:[bare]},questions:[{text:'Área isolada',required:true,critical:false,target:'atividade',allowNa:true,noteOn:[]}]},manager);
 const eq=await equipment(bare,'MT-01'),untyped=await equipment(null,'SEM-TIPO');
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,hourmeter:10}),409,message);
 await rejects(ck('start',{operationKey:key(),equipmentId:untyped,hourmeter:10}),409,message);
 const l=await list();
 const rows=Object.fromEntries(l.equipment.map((e:Row)=>[e.id,e]));
 assert.deepEqual([rows[eq].versions,rows[eq].typeName,rows[eq].macro,rows[eq].macroLabel],[[],'Manipulador telescópico',null,'Sem tipo macro']);
 assert.deepEqual([rows[untyped].versions,rows[untyped].typeName,rows[untyped].macro],[[],null,null]);
 assert.equal((await db.first('SELECT count(*)::int n FROM checklist_instances WHERE equipment_id IN (?,?)',eq,untyped))!.n,0);
});

test('mais de um checklist pré-uso: escolhe qual preencher; equipamento inativo é recusado; reenvio não duplica',async()=>{
 const eq=await equipment();
 const extra=(await registryMutate('registry/checklists',{code:'PRE-EXTRA',title:'Pré-uso complementar',moment:'pre_uso',links:{equipmentIds:[eq]},
  questions:[{text:'Buzina',required:true,critical:false,target:'equipamento',allowNa:false,noteOn:['NC']}]},manager) as Row).id;
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,hourmeter:5}),400,/^Escolha qual checklist preencher\.$/);
 const versions=(await list()).equipment.find((e:Row)=>e.id===eq)!.versions as Row[];
 assert.deepEqual(versions.map(v=>v.templateId).sort(),[templateId,extra].sort());
 const chosen=versions.find(v=>v.templateId===extra)!;
 const body={operationKey:key(),equipmentId:eq,versionId:chosen.versionId,hourmeter:5};
 const {id}=await ck('start',body);
 assert.equal((await instance(id)).version_id,chosen.versionId);
 assert.deepEqual(await ck('start',body),{id,repeated:true});
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,versionId:'outra',hourmeter:5}),400,/^Este checklist não se aplica a este equipamento\.$/);
 await rejects(ck('start',{operationKey:key(),equipmentId:'nao-existe',hourmeter:5}),404);
 const inactive=await equipment();
 await db.run('UPDATE equipment SET active=0 WHERE id=?',inactive);
 await rejects(ck('start',{operationKey:key(),equipmentId:inactive,hourmeter:5}),400,/^Equipamento inativo\.$/);
 assert.equal((await list()).equipment.some((e:Row)=>e.id===inactive),false,'a lista traz só os ativos');
});

test('NC crítica impede na hora; a corretiva só abre ao concluir com horímetro válido',async()=>{
 const eq=await equipment(),tag=(await db.first('SELECT tag FROM equipment WHERE id=?',eq))!.tag;
 const {id,qs,results}=await fill(eq,500,BRAKE);
 const brake=qs['Freio de serviço'];
 assert.equal(results['Freio de serviço'].message,`Equipamento ${tag} bloqueado em todo o sistema por NC crítica. A liberação é feita pela liberação técnica. A corretiva abre quando o checklist for concluído.`);
 let imps=await openImpediments(eq);
 assert.equal(imps.length,1);
 assert.deepEqual([imps[0].kind,imps[0].reason,imps[0].source_ref,imps[0].opened_by],['nc_critica','NC crítica: “Freio de serviço” (checklist do equipamento)',`checklist:${id}:${brake}`,operator.id]);
 const [log]=await audits('Condição técnica: NC crítica',eq);
 assert.deepEqual(JSON.parse(log.detail),{tag,question:'Freio de serviço',impediment:imps[0].id,checklist:id});
 assert.equal((await correctives(eq)).length,0,'depois da resposta: impedimento aberto e nenhuma corretiva');
 // Responder de novo a mesma NC não abre outro impedimento.
 assert.equal((await ck('answer',{instanceId:id,questionId:brake,...BRAKE['Freio de serviço']})).message,`Equipamento ${tag} já está bloqueado por esta NC crítica.`);
 assert.equal((await openImpediments(eq)).length,1);
 // Horímetro inválido na conclusão: recusado, sem corretiva nem leitura.
 await maintenanceMutate('maint/reading',{equipmentId:eq,kind:'horimetro',value:520,readAt:ago(1)},tech);
 await rejects(ck('complete',{instanceId:id}),409,/^Horímetro 500 h é menor que a última leitura \(520 h em \d{2}\/\d{2} \d{2}:\d{2}\)\.$/);
 assert.equal((await correctives(eq)).length,0);
 assert.equal((await instance(id)).status,'rascunho');
 const done=await ck('complete',{instanceId:id,hourmeter:'520,5'});
 assert.equal(done.message,'Checklist concluído com 1 NC. 1 corretiva(s) aberta(s).');
 const list=await correctives(eq);
 assert.equal(list.length,1);
 // A parada começa quando o equipamento foi impedido (a NC foi salva de novo depois, sem mudar isso).
 const [c]=list;
 assert.deepEqual([c.origin,c.stopped,c.status,c.impediment_id,c.checklist_instance_id,c.checklist_question_id,c.failure,c.reading,c.reading_kind,c.downtime_start,c.downtime_end,c.started_at,c.operation_key,c.created_by],
  ['checklist',1,'em_andamento',imps[0].id,id,brake,'Freio de serviço: Pedal sem resposta',520.5,'horimetro',imps[0].opened_at,null,imps[0].opened_at,`nccor:${id}:${brake}`,operator.id]);
 imps=await openImpediments(eq);
 assert.deepEqual(imps.map(i=>i.kind),['nc_critica'],'a corretiva adota o impedimento da NC (nenhum outro)');
 assert.equal((await instance(id)).hourmeter,520.5,'o horímetro final fica na instância');
 const [opened]=await audits('Manutenção: corretiva aberta por NC crítica',c.id);
 assert.equal(opened.author_id,operator.id);
 assert.deepEqual(JSON.parse((await audits('Manutenção: checklist do equipamento concluído',eq))[0].detail),{tag,instance:id,nc:1,critical:1,hourmeter:520.5});
 const detail=await equipmentChecklist(operator,id);
 assert.deepEqual(detail.correctives.map((x:Row)=>[x.id,x.status,x.checklist_question_id]),[[c.id,'em_andamento',brake]]);
});

test('concluir a corretiva da NC crítica sem leitura mantém o horímetro da falha; com leitura nova, troca',async()=>{
 const finish=async(id:string,extra:Row={})=>{await new Promise(r=>setTimeout(r,20));return maintenanceMutate('maint/finish',{id,endedAt:new Date().toISOString(),items:['Regulagem do freio'],...extra},tech);};
 const eq=await equipment(),{id}=await fill(eq,1250,BRAKE);
 await ck('complete',{instanceId:id});
 const [c]=await correctives(eq);
 assert.deepEqual([c.reading,c.reading_kind],[1250,'horimetro']);
 await finish(c.id);
 const [done]=await correctives(eq);
 assert.deepEqual([done.status,done.reading,done.reading_kind],['concluida',1250,'horimetro'],'sem leitura na conclusão, fica o horímetro da falha');
 assert.equal((await readings(eq)).length,1,'nenhuma leitura nova além da do checklist');
 // O registro sabe que a leitura é o horímetro da falha (a tela rotula "Horímetro da falha", não "Leitura no fim").
 assert.equal(((await maintenanceRecord(tech,c.id)).record as Row).reading_at_end,false);
 // Com leitura na conclusão, a leitura nova vale (e entra nas leituras do equipamento).
 const other=await equipment(),second=await fill(other,1300,BRAKE);
 await ck('complete',{instanceId:second.id});
 const [d]=await correctives(other);
 await finish(d.id,{reading:'50',readingKind:'odometro'});
 const [after]=await correctives(other);
 assert.deepEqual([after.reading,after.reading_kind],[50,'odometro']);
 assert.deepEqual((await readings(other)).map(r=>[r.kind,r.value,r.source]),[['horimetro',1300,'checklist'],['odometro',50,'manutencao']]);
 assert.equal(((await maintenanceRecord(tech,d.id)).record as Row).reading_at_end,true,'leitura dada na conclusão');
});

test('a parada da corretiva começa quando o equipamento foi impedido, não na última vez que a NC foi salva',async()=>{
 const eq=await equipment();
 const {id,qs}=await fill(eq,110,BRAKE);
 const brake=qs['Freio de serviço'],[imp]=await openImpediments(eq);
 // Um momento depois, a mesma NC é salva de novo (observação corrigida): a resposta muda de hora, o impedimento não.
 await new Promise(r=>setTimeout(r,25));
 await ck('answer',{instanceId:id,questionId:brake,answer:'NC',note:'Pedal sem resposta, sem pressão'});
 const answer=await db.first('SELECT answered_at FROM checklist_answers WHERE instance_id=? AND question_id=?',id,brake);
 assert.ok(Date.parse(answer!.answered_at)>Date.parse(imp.opened_at),'a resposta foi salva de novo depois do impedimento');
 assert.equal((await openImpediments(eq)).length,1);
 await ck('complete',{instanceId:id});
 const [c]=await correctives(eq);
 assert.deepEqual([c.downtime_start,c.started_at,c.impediment_id,c.downtime_end,c.failure],[imp.opened_at,imp.opened_at,imp.id,null,'Freio de serviço: Pedal sem resposta, sem pressão']);
 // Sem impedimento da resposta (NC crítica gravada sem passar pela resposta), a parada começa na hora da resposta.
 const other=await equipment(),draft=await fill(other,120),otherBrake=draft.qs['Freio de serviço'];
 await db.run("UPDATE checklist_answers SET answer='NC',note='Gravada direto' WHERE instance_id=? AND question_id=?",draft.id,otherBrake);
 const saved=await db.first('SELECT answered_at FROM checklist_answers WHERE instance_id=? AND question_id=?',draft.id,otherBrake);
 await ck('complete',{instanceId:draft.id});
 const [d]=await correctives(other);
 assert.deepEqual([d.downtime_start,d.impediment_id,d.downtime_end],[saved!.answered_at,null,null]);
 assert.equal((await openImpediments(other)).length,0);
});

test('rascunho abandonado com NC crítica: impedimento fica, nenhuma corretiva',async()=>{
 const eq=await equipment();
 const {id}=await fill(eq,100,BRAKE);
 const imps=await openImpediments(eq);
 assert.equal(imps.length,1);
 assert.equal((await correctives(eq)).length,0);
 assert.equal((await instance(id)).status,'rascunho');
 assert.equal((await readings(eq)).length,0);
 const l=await list(`?equipment=${eq}`,tech);
 assert.deepEqual(l.checklists.map((c:Row)=>[c.id,c.status,c.nc,c.criticalNc,c.correctives]),[[id,'rascunho',1,1,0]]);
 assert.deepEqual(l.equipment.find((e:Row)=>e.id===eq)!.impediments,[{id:imps[0].id,reason:'NC crítica: “Freio de serviço” (checklist do equipamento)'}]);
});

test('NC crítica repetida em outro checklist abre outra corretiva',async()=>{
 const eq=await equipment();
 const a=await fill(eq,300,BRAKE);
 await ck('complete',{instanceId:a.id});
 // O equipamento impedido ainda pode ser checado; a mesma NC crítica é uma falha nova.
 const b=await fill(eq,300.5,BRAKE);
 assert.match(b.results['Freio de serviço'].message,/bloqueado em todo o sistema/);
 await ck('complete',{instanceId:b.id});
 const list=await correctives(eq),imps=await openImpediments(eq);
 assert.deepEqual(list.map(c=>c.checklist_instance_id),[a.id,b.id]);
 assert.equal(imps.length,2);
 assert.deepEqual(list.map(c=>c.impediment_id).sort(),imps.map(i=>i.id).sort());
});

test('duas NC críticas no mesmo checklist abrem duas corretivas',async()=>{
 const publish=async(qs:Row[])=>{
  const t=await db.first('SELECT current_version FROM checklist_templates WHERE id=?',templateId);
  await registryMutate('registry/checklists',{id:templateId,expectedVersion:t!.current_version,title:'Pré-uso da empilhadeira',moment:'pre_uso',links:{equipmentTypeIds:[typeId]},questions:qs},manager);
 };
 await publish([...QUESTIONS,{text:'Freio de estacionamento',required:true,critical:true,target:'equipamento',allowNa:false,noteOn:['NC']}]);
 try{
  const eq=await equipment();
  const {id,qs}=await fill(eq,40,{...BRAKE,'Freio de estacionamento':{answer:'NC',note:'Não segura na rampa'}});
  assert.equal((await openImpediments(eq)).length,2);
  const done=await ck('complete',{instanceId:id});
  assert.equal(done.message,'Checklist concluído com 2 NC. 2 corretiva(s) aberta(s).');
  const list=await correctives(eq);
  const byQuestion:Record<string,Row>=Object.fromEntries(list.map(c=>[c.checklist_question_id,c]));
  assert.deepEqual(Object.keys(byQuestion).sort(),[qs['Freio de serviço'],qs['Freio de estacionamento']].sort());
  assert.equal(byQuestion[qs['Freio de estacionamento']].failure,'Freio de estacionamento: Não segura na rampa');
  for(const [q,c] of Object.entries(byQuestion)){
   const imp=await db.first('SELECT id FROM equipment_impediments WHERE source_ref=?',`checklist:${id}:${q}`);
   assert.equal(c.impediment_id,imp!.id);
  }
 }finally{await publish(QUESTIONS);}// só neste teste: o modelo volta às 3 perguntas
});

test('concluir duas vezes não duplica leitura nem corretiva',async()=>{
 const eq=await equipment();
 const {id,qs}=await fill(eq,800,BRAKE);
 // Toque duplo: as duas conclusões chegam ao mesmo tempo; depois, mais uma.
 const both=await Promise.all([ck('complete',{instanceId:id}),ck('complete',{instanceId:id})]);
 assert.deepEqual(both.map(r=>!!r.repeated).sort(),[false,true]);
 assert.deepEqual(await ck('complete',{instanceId:id}),{ok:true,repeated:true});
 assert.equal((await readings(eq)).length,1);
 assert.equal((await correctives(eq)).length,1);
 assert.equal((await audits('Manutenção: checklist do equipamento concluído',eq)).length,1);
 await rejects(ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'NC',note:'x'}),409,/^Checklist concluído: as respostas não podem mais ser alteradas\.$/);
});

test('liberação técnica antes de concluir: a corretiva nasce com a parada encerrada na liberação',async()=>{
 const eq=await equipment();
 const {id,qs}=await fill(eq,60,BRAKE);
 const [imp]=await openImpediments(eq);
 // A NC salva de novo antes da liberação não muda o início da parada.
 await new Promise(r=>setTimeout(r,25));
 await ck('answer',{instanceId:id,questionId:qs['Freio de serviço'],...BRAKE['Freio de serviço']});
 await conditionMutate('condition/release',{id:imp.id,reason:'Freio regulado',evidence:'Teste de frenagem'},tech);
 const released=(await db.first('SELECT released_at FROM equipment_impediments WHERE id=?',imp.id))!.released_at;
 await ck('complete',{instanceId:id});
 const [c]=await correctives(eq);
 assert.deepEqual([c.impediment_id,c.downtime_start,c.downtime_end,c.status,c.stopped,c.origin],[null,imp.opened_at,released,'em_andamento',1,'checklist']);
 assert.equal((await openImpediments(eq)).length,0,'a corretiva não impede de novo o equipamento já liberado');
});

test('concluir a corretiva libera o impedimento da NC crítica',async()=>{
 const eq=await equipment();
 const {id}=await fill(eq,70,BRAKE);
 await ck('complete',{instanceId:id});
 const [c]=await correctives(eq),[imp]=await openImpediments(eq);
 assert.equal(c.impediment_id,imp.id);
 const endedAt=new Date().toISOString();
 await maintenanceMutate('maint/finish',{id:c.id,endedAt,items:['Freio regulado']},tech);
 assert.equal((await openImpediments(eq)).length,0);
 const r=await db.first('SELECT status,downtime_end FROM maintenance_records WHERE id=?',c.id);
 const i=await db.first('SELECT released_at,release_reason FROM equipment_impediments WHERE id=?',imp.id);
 assert.deepEqual([r!.status,r!.downtime_end],['concluida',endedAt],'a parada termina na conclusão');
 assert.deepEqual([!!i!.released_at,i!.release_reason],[true,'Fim da manutenção corretiva']);
 assert.deepEqual((await equipmentChecklist(tech,id)).correctives.map((x:Row)=>[x.id,x.status]),[[c.id,'concluida']]);
});

test('"Meus últimos checklists" (mine=1): só os de quem consulta, os 10 mais recentes',async()=>{
 const me=await addMember(db,'operator'),eq=await equipment(),ids:string[]=[];
 for(let i=0;i<11;i++)ids.push((await ck('start',{operationKey:key(),equipmentId:eq,hourmeter:10},me)).id as string);
 const other=(await ck('start',{operationKey:key(),equipmentId:eq,hourmeter:10},operator)).id as string;
 const mine=await list('?mine=1',me);
 // Os 10 mais recentes: o 1º iniciado (o 11º mais recente) fica de fora.
 assert.deepEqual(mine.checklists.map((c:Row)=>c.id).sort(),ids.slice(1).sort());
 assert.equal(mine.checklists.some((c:Row)=>c.id===ids[0]),false);
 assert.ok(mine.checklists.every((c:Row)=>c.mine===true));
 assert.ok(mine.equipment.some((e:Row)=>e.id===eq),'os equipamentos para preencher continuam vindo');
 // Combina com os outros filtros; o checklist de outra pessoa não aparece.
 assert.equal((await list(`?mine=1&equipment=${eq}&periodo=7`,me)).checklists.length,10);
 assert.equal((await list('?mine=1',me)).checklists.some((c:Row)=>c.id===other),false);
 assert.deepEqual((await list(`?mine=1&equipment=${eq}`,operator)).checklists.map((c:Row)=>c.id),[other]);
 // Sem mine=1, a lista é de todos (até 300).
 assert.equal((await list(`?equipment=${eq}`,me)).checklists.length,12);
});

test('operador conclui checklist com NC crítica',async()=>{
 const eq=await equipment();
 const {id}=await fill(eq,90,BRAKE,operator);
 assert.equal((await ck('complete',{instanceId:id},operator)).message,'Checklist concluído com 1 NC. 1 corretiva(s) aberta(s).');
 const [c]=await correctives(eq);
 assert.equal(c.created_by,operator.id);
 for(const [action,entity] of [['Condição técnica: NC crítica',eq],['Manutenção: corretiva aberta por NC crítica',c.id],['Manutenção: checklist do equipamento concluído',eq]])
  assert.deepEqual((await audits(action,entity)).map(x=>x.author_id),[operator.id],action);
 // O operador consulta a lista com os filtros e o checklist.
 const l=await list('?nc=1&periodo=7&macro=empilhadeira',operator);
 assert.equal(l.canFill,true);
 assert.ok(l.checklists.some((x:Row)=>x.id===id));
 assert.equal((await list('?macro=pta',operator)).checklists.some((x:Row)=>x.id===id),false);
 assert.equal((await equipmentChecklist(operator,id)).instance.id,id);
 // Quem não tem Operação nem Manutenção não consulta.
 await rejects(list('',planner),403);
 await rejects(equipmentChecklist(planner,id),403);
});

test('acompanhamento interno só consulta; acompanhamento com escopo de organização recebe 403',async()=>{
 const eq=await equipment();
 const {id,qs}=await fill(eq,95,{},operator);
 // Interno (sem escopo): consulta a lista, com os filtros, e o detalhe, mas não preenche.
 const l=await list('?periodo=7&macro=empilhadeira',viewer);
 assert.equal(l.canFill,false);
 assert.ok(l.checklists.some((x:Row)=>x.id===id));
 const d=await equipmentChecklist(viewer,id);
 assert.equal(d.instance.id,id);assert.equal(d.canFill,false);
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,hourmeter:96},viewer),403);
 await rejects(ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'C'},viewer),403);
 await rejects(ck('complete',{instanceId:id},viewer),403);
 // As NCs abertas continuam só da Manutenção.
 await rejects(ncs('',viewer),403);
 // Externo (com escopo): sem acesso, nem à lista nem ao detalhe.
 await rejects(list('',external),403);
 await rejects(equipmentChecklist(external,id),403);
 await rejects(ck('start',{operationKey:key(),equipmentId:eq,hourmeter:96},external),403);
});

test('modules: acompanhamento interno ganha man-checklists; externo e sem escopo conhecido não',()=>{
 const base={id:'x',name:'x',profile:'fueler' as const,capabilities:['acompanhamento']};
 assert.ok(modules({...base,org_scope:[]}).includes('man-checklists'));
 assert.ok(!modules({...base,org_scope:[]}).includes('man-ncs'),'só a tela de checklists, não as demais da Manutenção');
 assert.ok(!modules({...base,org_scope:['org-1']}).includes('man-checklists'));
 assert.ok(!modules(base).includes('man-checklists'),'escopo desconhecido não libera');
 assert.ok(!modules({...base,capabilities:['operacao'],org_scope:[]}).includes('man-checklists'),'Operação sozinha não ganha a tela');
 assert.equal(modules({...base,capabilities:['acompanhamento','manutencao'],org_scope:[]}).filter(m=>m==='man-checklists').length,1);
});

test('checklist da OS continua igual',async()=>{
 const eq=await equipment(),tag=(await db.first('SELECT tag FROM equipment WHERE id=?',eq))!.tag;
 const wo=await launch(3,eq);
 const {id,qs}=await osChecklist(wo,eq);
 const r=await ops('checklist/answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'NC',note:'Pedal baixo'});
 assert.equal(r.message,`Equipamento ${tag} bloqueado em todo o sistema por NC crítica. A liberação é feita pela liberação técnica.`);
 const [imp]=await openImpediments(eq);
 assert.match(imp.reason,/^NC crítica: “Freio de serviço” \(OS 000\d{3}\)$/);
 assert.ok(await db.first("SELECT 1 FROM execution_events WHERE work_order_id=? AND kind='nc_critica' AND operation_key=?",wo,`nc:checklist:${id}:${qs['Freio de serviço']}`));
 const detail=JSON.parse((await audits('Condição técnica: NC crítica',eq))[0].detail);
 assert.deepEqual(Object.keys(detail),['tag','question','workOrder','impediment']);
 assert.equal((await ops('checklist/answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'NC',note:'Pedal baixo'})).message,`Equipamento ${tag} já está bloqueado por esta NC crítica.`);
 for(const q of ['Pneus','Extintor'])await ops('checklist/answer',{instanceId:id,questionId:qs[q],answer:'C'});
 assert.equal((await ops('checklist/complete',{instanceId:id})).message,'Checklist concluído com 1 NC.');
 assert.equal((await correctives(eq)).length,0,'o checklist da OS não abre corretiva');
 assert.equal((await readings(eq)).length,0);
});

test('checklist do equipamento não é preenchido pelos caminhos da OS (409)',async()=>{
 const eq=await equipment();
 const {id,qs}=await fill(eq,15);
 const message=/^Este é um checklist do equipamento: preencha em Manutenção › Checklists\.$/;
 await rejects(ops('checklist/answer',{instanceId:id,questionId:qs['Pneus'],answer:'NC',note:'x'}),409,message);
 await rejects(ops('checklist/complete',{instanceId:id}),409,message);
 assert.equal((await instance(id)).status,'rascunho');
 assert.equal((await db.first('SELECT answer FROM checklist_answers WHERE instance_id=? AND question_id=?',id,qs['Pneus']))!.answer,'C');
});

test('checklist da OS não é preenchido pelos caminhos do equipamento (409)',async()=>{
 const eq=await equipment();
 const wo=await launch(5,eq);
 const {id,qs}=await osChecklist(wo,eq);
 const message=/^Este checklist é de uma OS: preencha em Operação › Apontamentos\.$/;
 await rejects(ck('answer',{instanceId:id,questionId:qs['Pneus'],answer:'C'}),409,message);
 await rejects(ck('complete',{instanceId:id}),409,message);
 await rejects(equipmentChecklist(operator,id),404);
 assert.equal((await db.first('SELECT count(*)::int n FROM checklist_answers WHERE instance_id=?',id))!.n,0);
 assert.equal((await instance(id)).status,'rascunho');
});

test('NC crítica do checklist do equipamento, preenchido pela Manutenção, interrompe a etapa em andamento da OS',async()=>{
 const eq=await equipment();
 const wo=await launch(7,eq);
 const s=(await orderDetail(operator,wo)).steps[0];
 await ops('start',{stepId:s.id});
 const {id,results}=await fill(eq,25,BRAKE,tech);
 assert.match(results['Freio de serviço'].message,/bloqueado em todo o sistema por NC crítica\. 1 etapa\(s\) em andamento foram interrompidas\./);
 const step=await db.first('SELECT status FROM os_steps WHERE id=?',s.id);
 assert.equal(step!.status,'bloqueada');
 const [imp]=await openImpediments(eq);
 const occ=await db.first('SELECT kind,blocking,description FROM occurrences WHERE os_step_id=? AND impediment_id=?',s.id,imp.id);
 assert.deepEqual({...occ},{kind:'bloqueio',blocking:1,description:`Equipamento ${(await db.first('SELECT tag FROM equipment WHERE id=?',eq))!.tag} bloqueado por NC crítica: “Freio de serviço”.`});
 assert.ok(await db.first("SELECT 1 FROM execution_events WHERE os_step_id=? AND kind='interrupcao_tecnica'",s.id));
 assert.equal(await db.first("SELECT 1 FROM execution_events WHERE work_order_id=? AND kind='nc_critica'",wo),null,'sem o evento da OS de origem');
 assert.deepEqual((await audits('Condição técnica: NC crítica',eq)).map(x=>x.author_id),[tech.id]);
 await ck('complete',{instanceId:id},tech);
 assert.equal((await correctives(eq)).length,1);
});

// Não conformidades em aberto: NC comum agrupada por equipamento + item, tratada pela Manutenção.
const ncs=(query='',who:Member=tech)=>openNcGroups(who,new URL('http://x/'+query)) as Promise<{groups:Row[],canAct:boolean}>;
const nc=(path:string,b:Row,who:Member=tech)=>equipmentChecklistMutate('maint/nc/'+path,{operationKey:key(),...b},who) as Promise<Row>;
/** Checklist concluído com o item "Pneus" não conforme (horímetro fixo: a leitura repetida vale). */
async function tyres(eq:string,note:string,hourmeter:unknown=100){
 const r=await fill(eq,hourmeter,{Pneus:{answer:'NC',note}});
 await ck('complete',{instanceId:r.id});
 return r.id;
}
const NC_HANDLED='Estas não conformidades já foram tratadas. Atualize a tela.';

test('NC comuns agrupadas por equipamento + item, com quantidade, primeira e última data',async()=>{
 const eq=await equipment(),other=await equipment();
 const a=await tyres(eq,'Desgaste leve'),b=await tyres(eq,'Desgaste médio'),c=await tyres(eq,'Careca');
 await tyres(other,'Furado');
 const {groups,canAct}=await ncs(`?equipment=${eq}`);
 assert.equal(canAct,true);
 assert.equal(groups.length,1);
 const g=groups[0];
 const answers=await db.all("SELECT answered_at FROM checklist_answers WHERE instance_id IN (?,?,?) AND answer='NC' ORDER BY answered_at::timestamptz",a,b,c);
 assert.deepEqual({equipmentId:g.equipmentId,tag:g.tag,macro:g.macro,templateId:g.templateId,itemKey:g.itemKey,itemText:g.itemText,count:g.count,lastNote:g.lastNote,lastHourmeter:g.lastHourmeter,lastInstanceId:g.lastInstanceId,firstAt:g.firstAt,lastAt:g.lastAt},
  {equipmentId:eq,tag:(await db.first('SELECT tag FROM equipment WHERE id=?',eq))!.tag,macro:'empilhadeira',templateId,itemKey:'pneus',itemText:'Pneus',count:3,lastNote:'Careca',lastHourmeter:100,lastInstanceId:c,firstAt:answers[0].answered_at,lastAt:answers[2].answered_at});
 assert.ok(g.questionId);
 const all=await ncs();
 assert.ok(all.groups.some(x=>x.equipmentId===other)&&all.groups.some(x=>x.equipmentId===eq));
 assert.deepEqual(all.groups.map(x=>x.lastAt),[...all.groups.map(x=>x.lastAt)].sort().reverse(),'lastAt decrescente');
 assert.equal((await ncs('?macro=pta')).groups.length,0);
 assert.ok((await ncs('?macro=empilhadeira')).groups.some(x=>x.equipmentId===eq));
});

test('Abrir corretiva encerra o grupo inteiro; uma nova NC depois abre grupo novo',async()=>{
 const eq=await equipment();
 await tyres(eq,'Desgaste leve');const last=await tyres(eq,'Careca');
 const k=key();
 const r=await nc('corrective',{operationKey:k,equipmentId:eq,templateId,itemKey:'pneus',stopped:true});
 assert.ok(r.id);
 const [rec]=await correctives(eq);
 assert.deepEqual([rec.id,rec.origin,rec.failure,rec.reading,rec.checklist_instance_id,rec.stopped,rec.created_by],[r.id,'checklist','Pneus: Careca',100,last,1,tech.id]);
 assert.equal(rec.checklist_question_id,(await questions(last))['Pneus']);
 assert.equal((await openImpediments(eq)).length,1,'parou o equipamento');
 const closure=await db.first('SELECT * FROM checklist_nc_closures WHERE operation_key=?',k);
 assert.deepEqual([closure!.action,closure!.record_id,closure!.item_key,closure!.closed_by],['corretiva',r.id,'pneus',tech.id]);
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
 assert.equal((await audits('Manutenção: não conformidades viraram corretiva',eq)).length,1);
 // A corretiva da NC comum audita a própria ação (não a da NC crítica).
 assert.deepEqual((await audits('Manutenção: corretiva aberta por não conformidade',r.id)).map(x=>x.author_id),[tech.id]);
 assert.equal((await audits('Manutenção: corretiva aberta por NC crítica',r.id)).length,0);
 // Repetir o mesmo envio não duplica.
 const again=await nc('corrective',{operationKey:k,equipmentId:eq,templateId,itemKey:'pneus',stopped:true});
 assert.deepEqual([again.repeated,again.id],[true,r.id]);
 assert.equal((await correctives(eq)).length,1);
 // Nova NC depois: grupo novo com 1.
 await tyres(eq,'Voltou a gastar');
 const {groups}=await ncs(`?equipment=${eq}`);
 assert.deepEqual([groups.length,groups[0].count,groups[0].lastNote],[1,1,'Voltou a gastar']);
});

test('corretiva de NC comum sem parada por padrão e com início informado; início futuro é recusado',async()=>{
 const eq=await equipment();
 await tyres(eq,'Gasto');
 await rejects(nc('corrective',{equipmentId:eq,templateId,itemKey:'pneus',startedAt:new Date(Date.now()+3*3600000).toISOString()}),400,/Início: não pode estar no futuro\./);
 const r=await nc('corrective',{equipmentId:eq,templateId,itemKey:'  Pneus ',startedAt:ago(2)});
 const [rec]=await correctives(eq);
 assert.deepEqual([rec.id,rec.failure,rec.stopped,rec.started_at],[r.id,'Pneus: Gasto',0,rec.started_at]);
 assert.ok(Math.abs(Date.parse(rec.started_at)-Date.parse(ago(2)))<5000);
 assert.equal((await openImpediments(eq)).length,0);
});

test('Sem ação exige motivo e encerra o grupo',async()=>{
 const eq=await equipment();
 await tyres(eq,'Desgaste leve');await tyres(eq,'Desgaste médio');
 await rejects(nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus'}),400,/Motivo/);
 await rejects(nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'   '}),400,/Motivo/);
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,1);
 const k=key();
 await nc('dismiss',{operationKey:k,equipmentId:eq,templateId,itemKey:'pneus',reason:'Pneu dentro do limite'});
 const closure=await db.first('SELECT * FROM checklist_nc_closures WHERE operation_key=?',k);
 assert.deepEqual([closure!.action,closure!.reason,closure!.record_id],['sem_acao','Pneu dentro do limite',null]);
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
 assert.equal((await correctives(eq)).length,0);
 assert.equal((await audits('Manutenção: não conformidades sem ação',eq)).length,1);
 assert.equal((await nc('dismiss',{operationKey:k,equipmentId:eq,templateId,itemKey:'pneus',reason:'x'})).repeated,true);
});

test('NC de checklist de OS não entra na lista',async()=>{
 const eq=await equipment();
 const wo=await launch(5,eq);
 const {id,qs}=await osChecklist(wo,eq);
 await ops('checklist/answer',{instanceId:id,questionId:qs['Pneus'],answer:'NC',note:'Careca'});
 await ops('checklist/answer',{instanceId:id,questionId:qs['Freio de serviço'],answer:'C'});
 await ops('checklist/answer',{instanceId:id,questionId:qs['Extintor'],answer:'C'});
 await ops('checklist/complete',{instanceId:id});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
});

test('NC crítica não entra na lista (já virou corretiva)',async()=>{
 const eq=await equipment();
 const r=await fill(eq,100,BRAKE);
 await ck('complete',{instanceId:r.id});
 assert.equal((await correctives(eq)).length,1);
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
});

test('rascunho não entra na lista até o checklist ser concluído',async()=>{
 const eq=await equipment();
 const r=await fill(eq,100,{Pneus:{answer:'NC',note:'Careca'}});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
 await ck('complete',{instanceId:r.id});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,1);
});

test('grupo já tratado: a segunda ação é recusada com 409',async()=>{
 const eq=await equipment();
 await tyres(eq,'Careca');
 await nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'Ok'});
 await rejects(nc('corrective',{equipmentId:eq,templateId,itemKey:'pneus'}),409,new RegExp('^'+NC_HANDLED+'$'));
 await rejects(nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'De novo'}),409,new RegExp('^'+NC_HANDLED+'$'));
 assert.equal((await correctives(eq)).length,0);
 // Duas ações ao mesmo tempo: só uma passa.
 await tyres(eq,'Careca de novo');
 const res=await Promise.allSettled([nc('corrective',{equipmentId:eq,templateId,itemKey:'pneus'}),nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'Ok'})]);
 assert.deepEqual(res.map(x=>x.status).sort(),['fulfilled','rejected']);
 assert.equal(((res.find(x=>x.status==='rejected') as PromiseRejectedResult).reason as {status:number}).status,409);
});

test('operador não trata não conformidade (403)',async()=>{
 const eq=await equipment();
 await tyres(eq,'Careca');
 await rejects(ncs('',operator),403);
 await rejects(ncs('',viewer),403);
 await rejects(nc('corrective',{equipmentId:eq,templateId,itemKey:'pneus'},operator),403);
 await rejects(nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'Ok'},operator),403);
 assert.equal((await ncs(`?equipment=${eq}`,manager)).groups.length,1);
 await nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'Gestor'},manager);
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
});

test('rascunho respondido antes do tratamento e concluído depois reaparece como grupo novo',async()=>{
 const eq=await equipment();
 const draft=await fill(eq,100,{Pneus:{answer:'NC',note:'No rascunho'}});
 await tyres(eq,'Concluído antes');
 await nc('dismiss',{equipmentId:eq,templateId,itemKey:'pneus',reason:'Tratado'});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
 await ck('complete',{instanceId:draft.id});
 const {groups}=await ncs(`?equipment=${eq}`);
 assert.deepEqual([groups.length,groups[0].count,groups[0].lastNote],[1,1,'No rascunho']);
 await nc('corrective',{equipmentId:eq,templateId,itemKey:'pneus'});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
});

test('item com maiúscula acentuada: abrir corretiva do grupo não dá 409',async()=>{
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 const ty=(await reg('equipment-types',{name:'Redutor',macroType:'pta'})).id;
 await priceType(db,ty,5000);
 const tpl=(await reg('checklists',{code:'PRE-OLEO',title:'Pré-uso com óleo',moment:'pre_uso',links:{equipmentTypeIds:[ty]},
  questions:[{text:'ÓLEO do redutor',required:true,critical:false,target:'equipamento',allowNa:true,noteOn:['NC']}]})).id;
 const eq=await equipment(ty);
 const run=async(note:string)=>{const r=await fill(eq,100,{'ÓLEO do redutor':{answer:'NC',note}});await ck('complete',{instanceId:r.id});};
 await run('Vazando');
 const {groups}=await ncs(`?equipment=${eq}`);
 assert.equal(groups.length,1);
 await nc('corrective',{equipmentId:eq,templateId:tpl,itemKey:groups[0].itemKey});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
 await run('De novo');
 await nc('dismiss',{equipmentId:eq,templateId:tpl,itemKey:' ÓLEO DO REDUTOR ',reason:'Ok'});
 assert.equal((await ncs(`?equipment=${eq}`)).groups.length,0);
 assert.deepEqual((await db.all('SELECT DISTINCT item_key FROM checklist_nc_closures WHERE equipment_id=?',eq)).map(x=>x.item_key),[groups[0].itemKey]);
});
