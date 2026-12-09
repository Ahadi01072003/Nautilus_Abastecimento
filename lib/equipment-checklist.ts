// Manutenção: checklist do equipamento, fora da OS. A pessoa escolhe o equipamento, informa o horímetro e responde o
// checklist pré-uso ligado ao equipamento ou ao tipo dele. A NC crítica de equipamento impede na hora, como na OS; a
// corretiva só abre quando o checklist é concluído com horímetro válido, que vira leitura do equipamento (origem
// "checklist"). Quem tem Operação ou Manutenção (e o gestor) consulta e preenche. Acompanhamento interno (sem escopo
// de organização) só consulta. Acompanhamento com escopo (cliente externo) não vê: o checklist do equipamento é dado
// da frota, sem escopo de organização.
import {db,type Executor,type Row} from './db';
import {AppError,required} from './domain';
import {type Member,isManager,requireAny} from './permissions';
import {audit} from './registry';
import {criticalNcImpediment,criticalNcMessage,saveChecklistAnswer,requireNoPendencies} from './operation';
import {openCorrective,insertReading,when} from './maintenance';
import {MACRO_TYPES,MACRO_LABEL,fmtHours,type MacroType} from './maintenance-macro';

const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const idOf=(value:unknown,label:string)=>required(value,label,100);
const FILL=['operacao','manutencao'] as const;
type Actor=Member&{capabilities:string[]};
const canFill=(a:Actor)=>isManager(a)||FILL.some(c=>a.capabilities.includes(c));
/** Consulta: quem preenche, mais o Acompanhamento interno (escopo de organizações vazio). Com escopo, 403. */
async function requireView(member:Member){
 const a=await requireAny(member,[...FILL,'acompanhamento']) as Actor&{org_scope:string[]};
 if(!canFill(a)&&a.org_scope.length)throw new AppError('Seu acesso não permite esta ação.',403,'FORBIDDEN');
 return a as Actor;
}
const MAX_HOURS=100000000;
const NO_PRE_USE='Este equipamento não tem checklist pré-uso vinculado. Vincule um modelo em Cadastros gerais › Checklists.';

/** Horas digitadas: "1.234,5", "1234,5", "1234.5" ou número, com até 1 casa decimal. Com vírgula, o ponto separa o
 * milhar; sem vírgula, ponto seguido de 3 dígitos também é milhar ("1.234" = 1234) e o de 1 dígito é decimal. */
export function hoursValue(value:unknown,label:string):number{
 const invalid=()=>new AppError(`${label}: valor inválido.`);
 let n:number;
 if(typeof value==='number')n=value;
 else if(typeof value==='string'){
  const s=value.trim();
  if(/^\d{1,3}(\.\d{3})*(,\d)?$/.test(s)||/^\d+(,\d)?$/.test(s))n=Number(s.replace(/\./g,'').replace(',','.'));
  else if(/^\d+(\.\d)?$/.test(s))n=Number(s);
  else throw invalid();
 }else throw invalid();
 if(!Number.isFinite(n)||n<0||n>MAX_HOURS||Math.abs(n*10-Math.round(n*10))>1e-6)throw invalid();
 return Math.round(n*10)/10;
}

const SHORT=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
/** Data e hora curtas (dd/mm hh:mm) no horário de São Paulo. */
function shortWhen(iso:string){
 const p=Object.fromEntries(SHORT.formatToParts(new Date(iso)).map(x=>[x.type,x.value]));
 return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

/** As regras da trava das leituras do banco (reading_guard), conferidas antes para explicar o motivo: o horímetro
 * não fica abaixo da última leitura, não passa de uma leitura registrada depois e não anda mais que o relógio. */
export async function hourmeterProblem(ex:Executor,equipmentId:string,value:number,atIso:string):Promise<string|null>{
 const prev=await ex.first("SELECT value::float8 value,read_at FROM equipment_meter WHERE equipment_id=? AND kind='horimetro' AND read_at::timestamptz <= ?::timestamptz ORDER BY read_at::timestamptz DESC,value DESC LIMIT 1",equipmentId,atIso);
 const next=await ex.first("SELECT value::float8 value,read_at FROM equipment_meter WHERE equipment_id=? AND kind='horimetro' AND read_at::timestamptz > ?::timestamptz ORDER BY read_at::timestamptz ASC,value ASC LIMIT 1",equipmentId,atIso);
 const v=fmtHours(value),last=prev?`${fmtHours(prev.value)} h em ${shortWhen(prev.read_at)}`:'';
 if(prev&&value<prev.value)return `Horímetro ${v} h é menor que a última leitura (${last}).`;
 if(next&&value>next.value)return `Horímetro ${v} h é maior que uma leitura registrada depois (${fmtHours(next.value)} h em ${shortWhen(next.read_at)}).`;
 if(prev&&value-prev.value>(Date.parse(atIso)-Date.parse(prev.read_at))/3600000+1)return `Horímetro ${v} h avança mais horas do que se passaram desde a última leitura (${last}).`;
 return null;
}

/** Versões vigentes dos modelos ativos de momento pré-uso ligadas ao equipamento ou ao tipo dele (uso geral não conta). */
function preUseVersions(ex:Executor,equipmentId:string|null){
 return ex.all(`SELECT DISTINCT e.id equipment_id,v.id "versionId",t.id "templateId",v.title,t.code FROM equipment e
  JOIN checklist_links l ON l.equipment_id=e.id OR l.equipment_type_id=e.type_id
  JOIN checklist_versions v ON v.id=l.version_id JOIN checklist_templates t ON t.id=v.template_id AND t.current_version=v.version
  WHERE ${equipmentId?'e.id=?':'e.active=1'} AND t.active=1 AND v.moment='pre_uso' ORDER BY t.code`,...(equipmentId?[equipmentId]:[]));
}

/** Tipo macro da lista fixa, ou null (sem tipo macro ou filtro desconhecido). */
const knownMacro=(v:unknown)=>(MACRO_TYPES as readonly string[]).includes(v as string)?v as MacroType:null;

/** Equipamentos ativos para preencher (horímetro, impedimentos e checklists aplicáveis) e os últimos checklists, com a
 * contagem C/NC/NA e `mine` (iniciado por quem consulta). Com `mine=1`, só os 10 mais recentes de quem consulta. */
export async function equipmentChecklists(member:Member,url:URL){
 const a=await requireView(member);
 const p=url.searchParams,where=['i.work_order_id IS NULL'],values:unknown[]=[];
 const equipmentId=p.get('equipment');if(equipmentId){where.push('i.equipment_id=?');values.push(equipmentId);}
 const macro=knownMacro(p.get('macro'));if(macro){where.push('ty.macro_type=?');values.push(macro);}
 const days=[7,30,90].includes(Number(p.get('periodo')))?Number(p.get('periodo')):null;
 if(days){where.push('i.created_at::timestamptz > now() - make_interval(days => ?)');values.push(days);}
 if(p.get('nc')==='1')where.push("EXISTS (SELECT 1 FROM checklist_answers x WHERE x.instance_id=i.id AND x.answer='NC')");
 // mine=1: "Meus últimos checklists", só os 10 mais recentes iniciados por quem consulta (lista leve para o celular).
 const mine=p.get('mine')==='1';if(mine){where.push('i.created_by=?');values.push(a.id);}
 const [equipment,meters,impediments,versions,checklists]=await Promise.all([
  db().all('SELECT e.id,e.tag,e.description,t.name type_name,t.macro_type FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id WHERE e.active=1 ORDER BY e.tag'),
  db().all("SELECT DISTINCT ON (equipment_id) equipment_id,value::float8 value,read_at FROM equipment_meter WHERE kind='horimetro' ORDER BY equipment_id,read_at::timestamptz DESC,value DESC"),
  db().all('SELECT id,equipment_id,reason FROM equipment_impediments WHERE released_at IS NULL ORDER BY opened_at::timestamptz,id'),
  preUseVersions(db(),null),
  db().all(`SELECT i.id,i.equipment_id "equipmentId",e.tag,ty.name "typeName",ty.macro_type macro,v.template_id "templateId",tp.code,v.title,v.version,i.status,i.hourmeter::float8 hourmeter,
    i.created_at "createdAt",i.created_by_name "createdBy",i.completed_at "completedAt",i.completed_by_name "completedBy",i.created_by=? mine,
    (SELECT count(*)::int FROM checklist_answers x WHERE x.instance_id=i.id AND x.answer='C') c,
    (SELECT count(*)::int FROM checklist_answers x WHERE x.instance_id=i.id AND x.answer='NC') nc,
    (SELECT count(*)::int FROM checklist_answers x WHERE x.instance_id=i.id AND x.answer='NA') na,
    (SELECT count(*)::int FROM checklist_answers x JOIN checklist_questions q ON q.id=x.question_id WHERE x.instance_id=i.id AND x.answer='NC' AND q.critical=1) "criticalNc",
    (SELECT count(*)::int FROM maintenance_records r WHERE r.checklist_instance_id=i.id) correctives
   FROM checklist_instances i JOIN equipment e ON e.id=i.equipment_id LEFT JOIN equipment_types ty ON ty.id=e.type_id
   JOIN checklist_versions v ON v.id=i.version_id JOIN checklist_templates tp ON tp.id=v.template_id
   WHERE ${where.join(' AND ')} ORDER BY i.created_at::timestamptz DESC,i.id LIMIT ${mine?10:300}`,a.id,...values),
 ]);
 return {
  equipment:equipment.map(e=>{
   const m=meters.find(x=>x.equipment_id===e.id),macroType=knownMacro(e.macro_type);
   return {id:e.id as string,tag:e.tag as string,description:e.description as string,typeName:e.type_name as string|null,macro:macroType,macroLabel:macroType?MACRO_LABEL[macroType]:'Sem tipo macro',
    horimetro:m?{value:m.value as number,read_at:m.read_at as string}:null,
    impediments:impediments.filter(x=>x.equipment_id===e.id).map(x=>({id:x.id as string,reason:x.reason as string})),
    versions:versions.filter(x=>x.equipment_id===e.id).map(x=>({versionId:x.versionId as string,templateId:x.templateId as string,title:x.title as string}))};
  }),
  checklists,period:days,canFill:canFill(a),generatedAt:now(),
 };
}

/** Um checklist do equipamento: instância, perguntas, respostas, corretivas abertas por ele e impedimentos atuais. */
export async function equipmentChecklist(member:Member,instanceId:string){
 const a=await requireView(member);
 const inst=await db().first(`SELECT i.id,i.equipment_id,i.version_id,i.status,i.hourmeter::float8 hourmeter,i.reading_id,i.created_at,i.created_by_name,i.completed_at,i.completed_by_name,
   e.tag,e.description equipment_description,ty.name type_name,ty.macro_type,v.template_id,v.title,v.version,tp.code
  FROM checklist_instances i JOIN equipment e ON e.id=i.equipment_id LEFT JOIN equipment_types ty ON ty.id=e.type_id
  JOIN checklist_versions v ON v.id=i.version_id JOIN checklist_templates tp ON tp.id=v.template_id
  WHERE i.id=? AND i.work_order_id IS NULL`,idOf(instanceId,'Checklist'));
 if(!inst)throw new AppError('Checklist não encontrado.',404);
 const [questions,answers,correctives,impediments]=await Promise.all([
  db().all('SELECT * FROM checklist_questions WHERE version_id=? ORDER BY position',inst.version_id),
  db().all('SELECT * FROM checklist_answers WHERE instance_id=?',inst.id),
  db().all(`SELECT id,status,failure,started_at,ended_at,checklist_question_id,impediment_id,downtime_start,downtime_end,reading::float8 reading
   FROM maintenance_records WHERE checklist_instance_id=? ORDER BY created_at,id`,inst.id),
  db().all('SELECT id,kind,reason,opened_at FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL ORDER BY opened_at::timestamptz,id',inst.equipment_id),
 ]);
 return {instance:inst,questions,answers,correctives,impediments,canFill:canFill(a),serverNow:now()};
}

/** Instância travada para responder ou concluir: só o checklist do equipamento (o da OS fica na Operação). */
async function lockInstance(tx:Executor,value:unknown){
 const inst=await tx.first('SELECT * FROM checklist_instances WHERE id=? FOR UPDATE',idOf(value,'Checklist'));
 if(!inst)throw new AppError('Checklist não encontrado.',404);
 if(inst.work_order_id)throw new AppError('Este checklist é de uma OS: preencha em Operação › Apontamentos.',409);
 return inst;
}

async function start(a:Actor,b:Row){
 const key=required(b.operationKey,'Identificador da operação',100);
 const again=await db().first('SELECT id FROM checklist_instances WHERE operation_key=?',key);if(again)return {id:again.id as string,repeated:true};
 const e=await db().first('SELECT id,active FROM equipment WHERE id=?',idOf(b.equipmentId,'Equipamento'));
 if(!e)throw new AppError('Equipamento não encontrado.',404);
 if(!e.active)throw new AppError('Equipamento inativo.');
 const versions=await preUseVersions(db(),e.id);
 if(!versions.length)throw new AppError(NO_PRE_USE,409);
 let v=versions[0];
 if(b.versionId!=null&&b.versionId!==''){
  const chosen=versions.find(x=>x.versionId===b.versionId);
  if(!chosen)throw new AppError('Este checklist não se aplica a este equipamento.');
  v=chosen;
 }else if(versions.length>1)throw new AppError('Escolha qual checklist preencher.');
 const hourmeter=hoursValue(b.hourmeter,'Horímetro');
 const problem=await hourmeterProblem(db(),e.id,hourmeter,now());
 if(problem)throw new AppError(problem,409);
 const iid=id();
 try{
  await db().run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,created_at,created_by,created_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?)',iid,v.versionId,e.id,hourmeter,now(),a.id,a.name,key);
 }catch(err){
  // Toque duplo: o mesmo envio chegou duas vezes ao mesmo tempo.
  const same=await db().first('SELECT id FROM checklist_instances WHERE operation_key=?',key);
  if(same)return {id:same.id as string,repeated:true};
  throw err;
 }
 return {id:iid};
}

async function answer(a:Actor,b:Row){
 return db().tx(async tx=>{
  const inst=await lockInstance(tx,b.instanceId);
  if(inst.status==='concluido')throw new AppError('Checklist concluído: as respostas não podem mais ser alteradas.',409);
  const questions=await tx.all('SELECT * FROM checklist_questions WHERE version_id=? ORDER BY position',inst.version_id);
  const q=await saveChecklistAnswer(tx,a,inst,questions,b,now());
  if(b.answer!=='NC'||!q.critical||q.target!=='equipamento')return {ok:true,message:'Resposta salva.'};
  // NC crítica de equipamento: impede na hora; a corretiva abre na conclusão. Crítica da atividade só fica salva.
  const e=(await tx.first('SELECT id,tag FROM equipment WHERE id=?',inst.equipment_id))!;
  const r=await criticalNcImpediment(tx,a,{id:e.id,tag:e.tag},{id:q.id,text:q.text},inst.id,null);
  return {ok:true,message:criticalNcMessage(e.tag,r)+(r.repeated?'':' A corretiva abre quando o checklist for concluído.')};
 });
}

async function complete(a:Actor,b:Row){
 const informed=b.hourmeter==null||b.hourmeter===''?null:hoursValue(b.hourmeter,'Horímetro');
 return db().tx(async tx=>{
  const inst=await lockInstance(tx,b.instanceId);
  // Toque duplo: a segunda conclusão espera a trava e encontra o checklist já concluído.
  if(inst.status==='concluido')return {ok:true,repeated:true};
  const questions=await tx.all('SELECT * FROM checklist_questions WHERE version_id=? ORDER BY position',inst.version_id);
  const answers=await tx.all('SELECT * FROM checklist_answers WHERE instance_id=?',inst.id);
  requireNoPendencies(questions,answers);
  // A leitura trava o equipamento: a conferência do horímetro enxerga as mesmas leituras que a trava do banco.
  const e=(await tx.first('SELECT id,tag FROM equipment WHERE id=? FOR UPDATE',inst.equipment_id))!;
  const hourmeter=informed??Number(inst.hourmeter),t=now();
  const problem=await hourmeterProblem(tx,e.id,hourmeter,t);
  if(problem)throw new AppError(problem,409);
  const title=(await tx.first('SELECT title FROM checklist_versions WHERE id=?',inst.version_id))!.title as string;
  const readingId=await insertReading(tx,a,e.id,'horimetro',hourmeter,t,'checklist',inst.id,`Checklist: ${title}`.slice(0,300));
  await tx.run("UPDATE checklist_instances SET status='concluido',completed_at=?,completed_by=?,completed_by_name=?,hourmeter=?,reading_id=? WHERE id=?",t,a.id,a.name,hourmeter,readingId,inst.id);
  // Uma corretiva por NC crítica de equipamento, parada desde que a resposta impediu o equipamento (salvar a NC de
  // novo não muda o início; sem impedimento, vale a hora da resposta). Adota o impedimento aberto pela resposta; se a
  // liberação técnica veio antes, a parada já nasce encerrada nela.
  const nc=answers.filter(x=>x.answer==='NC');
  const critical=nc.map(x=>({x,q:questions.find(q=>q.id===x.question_id)!})).filter(({q})=>q.critical&&q.target==='equipamento');
  let opened=0;
  for(const {x,q} of critical){
   const operationKey=`nccor:${inst.id}:${q.id}`;
   // openCorrective não repete pela chave: confere antes (a trava do checklist já barra a conclusão repetida).
   if(await tx.first('SELECT 1 FROM maintenance_records WHERE operation_key=?',operationKey))continue;
   const imp=await tx.first('SELECT id,opened_at,released_at FROM equipment_impediments WHERE source_ref=? ORDER BY released_at IS NULL DESC,opened_at::timestamptz DESC LIMIT 1 FOR UPDATE',`checklist:${inst.id}:${q.id}`);
   const open=!!imp&&!imp.released_at;
   await openCorrective(tx,a,{equipmentId:e.id,origin:'checklist',failure:(x.note?`${q.text}: ${x.note}`:q.text).slice(0,1000),reading:hourmeter,stopped:true,
    downtimeStart:imp?.opened_at??x.answered_at,downtimeEnd:open?null:imp?.released_at??null,impedimentId:open?imp.id:null,checklistInstanceId:inst.id,checklistQuestionId:q.id,operationKey,trigger:'nc_critica'});
   opened++;
  }
  await audit(tx,a,'Manutenção: checklist do equipamento concluído',e.id,{tag:e.tag,instance:inst.id,nc:nc.length,critical:critical.length,hourmeter});
  return {ok:true,message:`Checklist concluído${nc.length?` com ${nc.length} NC`:''}.${opened?` ${opened} corretiva(s) aberta(s).`:''}`};
 });
}

const NC_HANDLED='Estas não conformidades já foram tratadas. Atualize a tela.';
/** NC comuns (não críticas) de checklists concluídos do equipamento, ainda sem tratamento: checklists concluídos depois do último
 * fechamento do mesmo (equipamento, modelo, item). Da mais recente para a mais antiga. */
function openNcRows(ex:Executor,filter:{equipmentId?:string|null,macro?:string|null,templateId?:string,itemKey?:string}){
 const where=['a.answer=\'NC\'','q.critical=0'],values:unknown[]=[];
 if(filter.equipmentId){where.push('i.equipment_id=?');values.push(filter.equipmentId);}
 if(filter.macro){where.push('ty.macro_type=?');values.push(filter.macro);}
 if(filter.templateId){where.push('v.template_id=?');values.push(filter.templateId);}
 if(filter.itemKey){where.push('lower(btrim(q.text))=lower(btrim(?))');values.push(filter.itemKey);}
 return ex.all(`SELECT i.equipment_id "equipmentId",e.tag,ty.macro_type macro,v.template_id "templateId",lower(btrim(q.text)) "itemKey",q.text "itemText",q.id "questionId",
   a.answered_at "answeredAt",a.note,i.hourmeter::float8 hourmeter,i.id "instanceId"
  FROM checklist_answers a JOIN checklist_instances i ON i.id=a.instance_id AND i.work_order_id IS NULL AND i.status='concluido'
  JOIN checklist_questions q ON q.id=a.question_id JOIN checklist_versions v ON v.id=i.version_id
  JOIN equipment e ON e.id=i.equipment_id LEFT JOIN equipment_types ty ON ty.id=e.type_id
  WHERE ${where.join(' AND ')} AND i.completed_at::timestamptz > COALESCE((SELECT max(c.closed_at::timestamptz) FROM checklist_nc_closures c
   WHERE c.equipment_id=i.equipment_id AND c.template_id=v.template_id AND c.item_key=lower(btrim(q.text))),'-infinity'::timestamptz)
  ORDER BY a.answered_at::timestamptz DESC,i.id,q.id`,...values);
}

/** Não conformidades em aberto, agrupadas por equipamento + modelo + item (texto da pergunta). */
export async function openNcGroups(member:Member,url:URL){
 await requireAny(member,['manutencao']);
 const p=url.searchParams;
 const rows=await openNcRows(db(),{equipmentId:p.get('equipment'),macro:knownMacro(p.get('macro'))});
 const groups=new Map<string,Row>();
 for(const r of rows){// da mais recente para a mais antiga: a primeira linha é a última resposta
  const k=`${r.equipmentId}\u0000${r.templateId}\u0000${r.itemKey}`,g=groups.get(k);
  if(!g){
   const m=knownMacro(r.macro);
   groups.set(k,{equipmentId:r.equipmentId,tag:r.tag,macro:m,templateId:r.templateId,itemKey:r.itemKey,itemText:r.itemText,questionId:r.questionId,count:1,
    firstAt:r.answeredAt,lastAt:r.answeredAt,lastNote:r.note||'',lastHourmeter:r.hourmeter,lastInstanceId:r.instanceId});
  }else{g.count++;g.firstAt=r.answeredAt;}
 }
 return {groups:[...groups.values()],canAct:true};
}

/** Trata o grupo inteiro: trava o equipamento, confere que ainda está em aberto e grava o fechamento (com a corretiva,
 * quando for o caso). Duas ações ao mesmo tempo no mesmo equipamento esperam a trava; a segunda não acha mais o grupo. */
async function treatNc(a:Actor,b:Row,action:'corretiva'|'sem_acao'){
 const key=required(b.operationKey,'Identificador da operação',100);
 const equipmentId=idOf(b.equipmentId,'Equipamento'),templateId=idOf(b.templateId,'Modelo');
 const itemKey=required(b.itemKey,'Item',500);
 const reason=action==='sem_acao'?required(b.reason,'Motivo',500):'';
 const startedAt=action==='corretiva'&&b.startedAt!=null&&b.startedAt!==''?when(b.startedAt,'Início'):null;
 const stopped=b.stopped===true||b.stopped===1||b.stopped==='1';
 return db().tx(async tx=>{
  const e=await tx.first('SELECT id,tag FROM equipment WHERE id=? FOR UPDATE',equipmentId);
  if(!e)throw new AppError('Equipamento não encontrado.',404);
  const same=await tx.first('SELECT record_id FROM checklist_nc_closures WHERE operation_key=?',key);
  if(same)return {ok:true,repeated:true,id:same.record_id as string|null};
  const rows=await openNcRows(tx,{equipmentId,templateId,itemKey});
  if(!rows.length)throw new AppError(NC_HANDLED,409);
  const last=rows[0];
  let recordId:string|null=null;
  if(action==='corretiva'){
   const failure=(last.note?`${last.itemText}: ${last.note}`:last.itemText as string).slice(0,1000);
   recordId=await openCorrective(tx,a,{equipmentId,origin:'checklist',failure,reading:last.hourmeter,stopped,startedAt,checklistInstanceId:last.instanceId,checklistQuestionId:last.questionId,operationKey:`nccor-grupo:${key}`,trigger:'nc_comum'});
  }
  await tx.run('INSERT INTO checklist_nc_closures(id,equipment_id,template_id,item_key,action,reason,record_id,closed_at,closed_by,closed_by_name,operation_key) VALUES(?,?,?,lower(btrim(?)),?,?,?,?,?,?,?)',
   id(),equipmentId,templateId,itemKey,action,reason,recordId,now(),a.id,a.name,key);
  await audit(tx,a,action==='corretiva'?'Manutenção: não conformidades viraram corretiva':'Manutenção: não conformidades sem ação',equipmentId,
   {tag:e.tag,item:last.itemText,count:rows.length,...(action==='corretiva'?{record:recordId,stopped}:{reason})});
  return action==='corretiva'?{ok:true,id:recordId,message:'Corretiva aberta com as não conformidades do item.'}:{ok:true,message:'Não conformidades encerradas sem ação.'};
 });
}

export async function equipmentChecklistMutate(path:string,b:Row,member:Member){
 if(path==='maint/nc/corrective'||path==='maint/nc/dismiss'){
  const a=await requireAny(member,['manutencao']) as Actor;
  return treatNc(a,b,path.endsWith('corrective')?'corretiva':'sem_acao');
 }
 const a=await requireAny(member,[...FILL]) as Actor;
 if(path==='maint/checklist/start')return start(a,b);
 if(path==='maint/checklist/answer')return answer(a,b);
 if(path==='maint/checklist/complete')return complete(a,b);
 throw new AppError('Ação não encontrada.',404);
}
