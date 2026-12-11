// Cadastros gerais: solicitantes, locais, tipos e equipamentos, colaboradores e funções,
// modelos de checklist e categorias de apontamentos. Toda alteração grava auditoria na
// mesma transação; o gatilho de auditoria confere o acesso também no banco.
import {db,type Executor,type Row} from './db';
import {AppError,required,text,email} from './domain';
import {type Member,isManager,requireCapability,modules} from './permissions';
import {defaultPassword,TEMPORARY_PASSWORD_DAYS} from './auth';
import {readProfileDefaults} from './alert-defaults';
import {macroOf} from './maintenance-macro';

const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const flag=(value:unknown)=>value===false||value===0?0:1;
const bool=(value:unknown)=>value===true||value===1?1:0;
const idOf=(value:unknown,label:string)=>required(value,label,100);
const all=(q:string,...v:unknown[])=>db().all(q,...v);
const first=(q:string,...v:unknown[])=>db().first(q,...v);

export function audit(tx:Executor,a:Member,action:string,entityId:string,detail:unknown){
 return tx.run('INSERT INTO audits(id,action,entity_id,author_id,author_name,created_at,detail) VALUES(?,?,?,?,?,?,?)',id(),action,entityId,a.id,a.name,now(),JSON.stringify(detail??{}));
}
/** Barra de HH da OS para uma organização nova: OCP OCEANPACT → OCP; as demais → Equinor. */
export function defaultBar(name:string,acronym:string){
 return acronym==='OCP'||acronym==='OCPT'||/^OCP/i.test(name)||/^OCEAN\s*PACT/i.test(name)?'ocp':'equinor';
}
/** Lista de IDs (sem repetição) enviada pela tela. */
export function idList(value:unknown,label:string,max=200){
 if(value==null)return [] as string[];
 if(!Array.isArray(value)||value.length>max||value.some(v=>typeof v!=='string'||!v||v.length>100))throw new AppError(`${label}: seleção inválida.`);
 return [...new Set(value as string[])];
}
/** Recusa de `hourlyValue` (Cadastros e Manutenção): o valor/hora do tipo é o Spot, definido só no Comercial. */
export const HOURLY_MOVED='O valor/hora agora é o preço Spot do tipo, definido no Comercial › Equipamentos.';
/** Controle de versão otimista: recusa gravar sobre um cadastro alterado por outra pessoa. */
function fresh(old:Row|null,b:Row){
 if(old&&b.updatedAt!==old.updated_at)throw new AppError('Este cadastro foi alterado por outra pessoa. Atualize a tela e confira antes de salvar.',409);
}
async function existing(table:string,value:unknown,label:string){
 if(!value)return null;
 const row=await first(`SELECT * FROM ${table} WHERE id=?`,idOf(value,label));
 if(!row)throw new AppError(`${label} não encontrado.`,404);
 return row;
}
/** Confere que todos os IDs existem e estão ativos (ou já estavam vinculados antes). */
async function activeIds(table:string,ids:string[],label:string,keep:string[]=[]){
 if(!ids.length)return;
 const rows=await all(`SELECT id,active FROM ${table} WHERE id = ANY(?::text[])`,ids);
 for(const v of ids){const r=rows.find(x=>x.id===v);if(!r||(!r.active&&!keep.includes(v)))throw new AppError(`${label}: há item inativo ou inexistente na seleção.`);}
}

const COLOR=/^#[0-9A-F]{6}$/;
/** Código do setor: maiúsculas, letras, números, ponto, barra, hífen e sublinhado (até 30). */
export function sectorCode(value:unknown){
 const v=text(value,40).toUpperCase().replace(/\s+/g,'');
 if(!v)throw new AppError('Código do setor é obrigatório.');
 if(!/^[A-Z0-9][A-Z0-9./_-]{0,29}$/.test(v))throw new AppError('Código do setor: use letras, números, ponto, barra, hífen ou sublinhado (até 30).');
 return v;
}
const MOMENTS=['pre_atividade','pre_uso','durante','pos_atividade'];
const ANSWERS=['C','NC','NA'];

export async function registryState(member:Member){
 const a=await requireCapability(member,'cadastros');
 const manager=isManager(a);
 const none=Promise.resolve([] as Row[]);
 // Telas por pessoa: cada lista vai só para quem vê uma tela que a usa (as demais vão vazias).
 const visible=modules(a),sees=(...v:string[])=>manager||v.some(x=>visible.includes(x));
 const when=(ok:boolean,q:()=>Promise<Row[]>)=>ok?q():none;
 const solicitantes=sees('cad-solicitantes'),equipamentos=sees('cad-equipamentos'),colaboradores=sees('cad-colaboradores'),checklistsView=sees('cad-checklists');
 const [orgs,people,locations,equipmentTypes,equipment,fuels,functions,materials,operators,categories,templates,versions,questions,links,activityTypes,members,audits,sectors]=await Promise.all([
  when(solicitantes,()=>all('SELECT * FROM requester_orgs ORDER BY name')),
  when(solicitantes,()=>all('SELECT * FROM requester_people ORDER BY name')),
  // Locais: a tela de locais e o caminho do local de cada equipamento.
  when(sees('cad-locais','cad-equipamentos'),()=>all('SELECT * FROM locations ORDER BY name')),
  when(equipamentos||checklistsView,()=>all('SELECT t.*,(SELECT count(*) FROM equipment e WHERE e.type_id=t.id) equipment_count FROM equipment_types t ORDER BY name')),
  // Equipamentos: a tela de equipamentos, a contagem por local e os vínculos dos checklists.
  when(sees('cad-equipamentos','cad-locais','cad-checklists'),()=>all('SELECT * FROM equipment ORDER BY tag')),
  when(equipamentos,()=>all('SELECT id,name,active FROM fuels ORDER BY name')),
  when(colaboradores,()=>all('SELECT * FROM job_functions ORDER BY name')),
  when(equipamentos,()=>all('SELECT * FROM materials ORDER BY name')),
  when(colaboradores,()=>all("SELECT o.*,coalesce(array_agg(f.function_id) FILTER (WHERE f.function_id IS NOT NULL),'{}') function_ids,m.name member_name,m.username member_username FROM operators o LEFT JOIN operator_functions f ON f.operator_id=o.id LEFT JOIN members m ON m.id=o.member_id GROUP BY o.id,m.name,m.username ORDER BY o.name")),
  when(sees('cad-categorias'),()=>all('SELECT * FROM occurrence_categories ORDER BY kind,name')),
  when(checklistsView,()=>all('SELECT * FROM checklist_templates ORDER BY code')),
  when(checklistsView,()=>all('SELECT v.* FROM checklist_versions v JOIN checklist_templates t ON t.id=v.template_id AND t.current_version=v.version')),
  when(checklistsView,()=>all('SELECT q.* FROM checklist_questions q JOIN checklist_versions v ON v.id=q.version_id JOIN checklist_templates t ON t.id=v.template_id AND t.current_version=v.version ORDER BY q.position')),
  when(checklistsView,()=>all('SELECT l.* FROM checklist_links l JOIN checklist_versions v ON v.id=l.version_id JOIN checklist_templates t ON t.id=v.template_id AND t.current_version=v.version')),
  when(checklistsView,()=>all('SELECT id,code,name,active FROM activity_types ORDER BY name')),
  manager?all("SELECT id,username,email,name,profile AS role,capabilities,org_scope,to_jsonb(members)->'hidden_screens' hidden_screens,planning_bars,alert_types,notify_requests,notify_schedule,active,created_at,must_change_password,password_changed_at,locked_until,last_login_at FROM members ORDER BY name"):none,
  manager?all('SELECT * FROM audits ORDER BY created_at DESC LIMIT 150'):none,
  when(solicitantes,()=>all(`SELECT s.*,(SELECT count(*) FROM work_orders w WHERE w.code=s.code)::int orders FROM sectors s ORDER BY s.code`)),
 ]);
 const checklists:Row[]=templates.map(t=>{
  const v=versions.find(x=>x.template_id===t.id);
  const own=links.filter(l=>l.version_id===v?.id);
  return {...t,current:v?{...v,questions:questions.filter(q=>q.version_id===v.id),activity_type_ids:own.filter(l=>l.activity_type_id).map(l=>l.activity_type_id),equipment_ids:own.filter(l=>l.equipment_id).map(l=>l.equipment_id),equipment_type_ids:own.filter(l=>l.equipment_type_id).map(l=>l.equipment_type_id)}:null};
 });
 let standard:string|null=null;
 if(manager){try{standard=defaultPassword();}catch{standard=null;}}
 return {
  actor:{id:a.id,manager},
  orgs,people,locations,equipmentTypes,equipment,fuels,functions,materials,operators,categories,checklists,activityTypes,sectors,
  members,audits,...(manager?{alertDefaults:(await readProfileDefaults()).defaults,access:{defaultPassword:standard,temporaryPasswordDays:TEMPORARY_PASSWORD_DAYS}}:{}),
  generatedAt:now(),
 };
}

export async function checklistVersions(member:Member,templateId:string){
 await requireCapability(member,'cadastros');
 return {versions:await all('SELECT id,version,title,notes,created_at,created_by_name FROM checklist_versions WHERE template_id=? ORDER BY version DESC',idOf(templateId,'Checklist'))};
}

export async function registryMutate(path:string,b:Row,member:Member){
 const a=await requireCapability(member,'cadastros');
 const t=now();

 if(path==='registry/orgs'){
  const old=await existing('requester_orgs',b.id,'Organização');fresh(old,b);
  const name=required(b.name,'Nome',120),acronym=required(b.acronym,'Sigla',12).toUpperCase(),color=required(b.color,'Cor',30).toUpperCase();
  if(!['interna','cliente'].includes(b.category))throw new AppError('Escolha a categoria: operação interna ou cliente.');
  if(!/^[A-Z0-9][A-Z0-9 ._-]{0,11}$/.test(acronym))throw new AppError('Sigla deve ter até 12 letras ou números.');
  if(!COLOR.test(color))throw new AppError('Cor inválida. Use o formato #RRGGBB.');
  // Barra de HH da OS (planejamento): OCP OCEANPACT → OCP; os demais → Equinor (a Gestão pode mudar).
  const bar=b.bar==null||b.bar===''?(old?.bar||defaultBar(name,acronym)):String(b.bar);
  if(!['ocp','equinor'].includes(bar))throw new AppError('Barra inválida: OCP ou Equinor.');
  const oid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO requester_orgs(id,name,acronym,category,color,active,created_at,updated_at,bar) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,acronym=excluded.acronym,category=excluded.category,color=excluded.color,active=excluded.active,bar=excluded.bar,updated_at=excluded.updated_at',oid,name,acronym,b.category,color,active,old?.created_at||t,t,bar);
   await audit(tx,a,old?'Cadastros gerais: organização atualizada':'Cadastros gerais: organização cadastrada',oid,{before:old,after:{name,acronym,category:b.category,color,active,bar}});
  });
  return {id:oid};
 }

 if(path==='registry/people'){
  const old=await existing('requester_people',b.id,'Pessoa solicitante');fresh(old,b);
  const name=required(b.name,'Nome',180),role=text(b.role,120),phone=text(b.phone,40),addr=b.email?email(b.email):null;
  const org=await existing('requester_orgs',idOf(b.orgId,'Organização'),'Organização');
  if(!org?.active&&org?.id!==old?.org_id)throw new AppError('Escolha uma organização ativa.');
  const pid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO requester_people(id,org_id,name,role,email,phone,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET org_id=excluded.org_id,name=excluded.name,role=excluded.role,email=excluded.email,phone=excluded.phone,active=excluded.active,updated_at=excluded.updated_at',pid,org!.id,name,role,addr,phone,active,old?.created_at||t,t);
   await audit(tx,a,old?'Cadastros gerais: solicitante atualizado':'Cadastros gerais: solicitante cadastrado',pid,{before:old,after:{orgId:org!.id,name,role,email:addr,phone,active}});
  });
  return {id:pid};
 }

 if(path==='registry/locations'){
  const old=await existing('locations',b.id,'Local');fresh(old,b);
  const kind=old?.kind||b.kind;
  if(!['unidade','area','local'].includes(kind))throw new AppError('Escolha o nível: unidade, área ou local.');
  const name=required(b.name,'Nome',120),code=text(b.code,30).toUpperCase(),description=text(b.description,500);
  const parent=kind==='unidade'?null:await existing('locations',idOf(b.parentId,kind==='area'?'Unidade':'Unidade ou área'),'Local superior');
  if(parent&&!parent.active&&parent.id!==old?.parent_id)throw new AppError('Escolha um local superior ativo.');
  const lid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO locations(id,parent_id,kind,code,name,description,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,code=excluded.code,name=excluded.name,description=excluded.description,active=excluded.active,updated_at=excluded.updated_at',lid,parent?.id||null,kind,code,name,description,active,old?.created_at||t,t);
   await audit(tx,a,old?'Cadastros gerais: local atualizado':'Cadastros gerais: local cadastrado',lid,{before:old,after:{kind,parentId:parent?.id||null,code,name,active}});
  });
  return {id:lid};
 }

 if(path==='registry/equipment-types'){
  const old=await existing('equipment_types',b.id,'Tipo de equipamento');fresh(old,b);
  const name=required(b.name,'Nome',100),description=text(b.description,500),tid=old?.id||id(),active=flag(b.active);
  // Tipo macro: campo ausente mantém o que havia; vazio limpa. O preço (Spot, Recorrente e Fixo) é só do Comercial.
  const macroType=b.macroType===undefined?(old?.macro_type??null):macroOf(b.macroType);
  if(b.hourlyValue!==undefined)throw new AppError(HOURLY_MOVED);
  await db().tx(async tx=>{
   // Os preços ficam fora do upsert: tipo novo nasce sem preço (os três nulos) e o existente mantém os que o Comercial definiu.
   await tx.run('INSERT INTO equipment_types(id,name,description,active,macro_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,active=excluded.active,macro_type=excluded.macro_type,updated_at=excluded.updated_at',tid,name,description,active,macroType,old?.created_at||t,t);
   // O nome do tipo também aparece nos formulários de abastecimento.
   if(old&&old.name!==name)await tx.run('UPDATE equipment SET type=? WHERE type_id=?',name,tid);
   await audit(tx,a,old?'Cadastros gerais: tipo de equipamento atualizado':'Cadastros gerais: tipo de equipamento cadastrado',tid,{before:old,after:{name,description,active,macroType}});
  });
  return {id:tid};
 }

 if(path==='registry/equipment'){
  const old=await existing('equipment',b.id,'Equipamento');
  const tag=required(b.tag,'TAG',60).toUpperCase(),description=required(b.description,'Descrição',250),capacity=text(b.capacity,60);
  // Combustíveis compatíveis são opcionais: sem nenhum, o equipamento não aparece no Abastecimento
  // (nem para solicitar nem para registrar), mas segue disponível nos demais módulos.
  const fuelIds=idList(b.fuelIds,'Combustíveis',50);
  // Combustível já vinculado continua aceito mesmo inativo; um novo vínculo exige combustível ativo.
  const kept:string[]=old?.fuel_ids||[],fuels=fuelIds.length?await all('SELECT id,active FROM fuels WHERE id = ANY(?::text[])',fuelIds):[];
  if(fuelIds.some(f=>{const v=fuels.find(x=>x.id===f);return !v||(!v.active&&!kept.includes(f));}))throw new AppError('Combustível inválido ou inativo.');
  const removed=kept.filter(f=>!fuelIds.includes(f));
  if(removed.length){const open=await first("SELECT count(*)::int n,string_agg(DISTINCT fuel_name,', ') names FROM appointments WHERE equipment_id=? AND fuel_id = ANY(?::text[]) AND status IN ('requested','scheduled')",old!.id,removed);
   if(open?.n)throw new AppError(`O equipamento ${old!.tag} tem ${open.n} abastecimento(s) de ${open.names} solicitado(s) ou agendado(s). Registre ou cancele antes de remover o combustível.`,409);}
  const type=await existing('equipment_types',idOf(b.typeId,'Tipo'),'Tipo de equipamento');
  if(!type?.active&&type?.id!==old?.type_id)throw new AppError('Escolha um tipo de equipamento ativo.');
  const location=b.locationId?await existing('locations',b.locationId,'Local'):null;
  if(location&&!location.active&&location.id!==old?.location_id)throw new AppError('Escolha um local ativo.');
  const eid=old?.id||id(),active=flag(b.active);
  // Inativar com reservas a partir de agora deixaria OS e rascunhos contando com um equipamento fora
  // de uso: a pessoa precisa substituí-lo (Editar OS) ou cancelar antes.
  if(old?.active&&!active){
   const held=await all(`SELECT w.number,p.author_name,r.start_at FROM reservations r JOIN plans p ON p.id=r.plan_id LEFT JOIN work_orders w ON w.id=p.work_order_id
    WHERE r.equipment_id=? AND r.status<>'liberada' AND p.mode<>'realizada' AND r.end_at::timestamptz > now() AND p.status='launched' AND w.status IN ('programada','em_andamento','encerramento_pendente')
    ORDER BY r.start_at::timestamptz LIMIT 6`,eid);
   if(held.length){const names=[...new Set(held.map(h=>h.number?`OS ${String(h.number).padStart(6,'0')}`:`rascunho de ${h.author_name}`))];
    throw new AppError(`O equipamento ${old.tag} tem reservas a partir de agora (${names.join(', ')}${held.length>5?' e outras':''}). Substitua-o nessas OS (Editar OS) ou cancele-as antes de inativar.`,409);}
   const fuel=await all("SELECT status FROM appointments WHERE equipment_id=? AND status IN ('requested','scheduled')",eid);
   if(fuel.length)throw new AppError(`O equipamento ${old.tag} tem ${fuel.length} abastecimento(s) solicitado(s) ou agendado(s). Registre ou cancele antes de inativar.`,409);
  }
  await db().tx(async tx=>{
   await tx.run('INSERT INTO equipment(id,tag,description,type,type_id,location_id,capacity,fuel_ids,active) VALUES(?,?,?,?,?,?,?,?::text[],?) ON CONFLICT(id) DO UPDATE SET tag=excluded.tag,description=excluded.description,type=excluded.type,type_id=excluded.type_id,location_id=excluded.location_id,capacity=excluded.capacity,fuel_ids=excluded.fuel_ids,active=excluded.active',eid,tag,description,type!.name,type!.id,location?.id||null,capacity,fuelIds,active);
   await audit(tx,a,old?'Cadastros gerais: equipamento atualizado':'Cadastros gerais: equipamento cadastrado',eid,{before:old,after:{tag,description,typeId:type!.id,locationId:location?.id||null,capacity,fuelIds,active}});
  });
  return {id:eid};
 }

 if(path==='registry/materials'){
  const old=await existing('materials',b.id,'Material');fresh(old,b);
  const name=required(b.name,'Nome',100),unit=required(b.unit,'Unidade de medida',12),description=text(b.description,500),mid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO materials(id,name,unit,description,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,unit=excluded.unit,description=excluded.description,active=excluded.active,updated_at=excluded.updated_at',mid,name,unit,description,active,old?.created_at||t,t);
   await audit(tx,a,old?'Cadastros gerais: material atualizado':'Cadastros gerais: material cadastrado',mid,{before:old,after:{name,unit,description,active}});
  });
  return {id:mid};
 }

 if(path==='registry/sectors'){
  const old=await existing('sectors',b.id,'Setor');fresh(old,b);
  // O código identifica o setor nas OS: definido na criação e não muda depois.
  const code=old?old.code:sectorCode(b.code);
  const name=required(b.name,'Nome do setor',120),description=text(b.description,500),sid=old?.id||id(),active=flag(b.active);
  if(!old&&await first('SELECT 1 FROM sectors WHERE code=?',code))throw new AppError(`O código ${code} já está cadastrado.`,409);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO sectors(id,code,name,description,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,active=excluded.active,updated_at=excluded.updated_at',sid,code,name,description,active,old?.created_at||t,t);
   await audit(tx,a,old?'Cadastros gerais: setor atualizado':'Cadastros gerais: setor cadastrado',sid,{before:old,after:{code,name,description,active}});
  });
  return {id:sid,code};
 }

 if(path==='registry/functions'){
  const old=await existing('job_functions',b.id,'Função');fresh(old,b);
  const name=required(b.name,'Nome',100),description=text(b.description,500),fid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO job_functions(id,name,description,active,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,active=excluded.active,updated_at=excluded.updated_at',fid,name,description,active,old?.created_at||t,t);
   await audit(tx,a,old?'Cadastros gerais: função atualizada':'Cadastros gerais: função cadastrada',fid,{before:old,after:{name,description,active}});
  });
  return {id:fid};
 }

 if(path==='registry/operators'){
  const old=await existing('operators',b.id,'Colaborador');
  const name=required(b.name,'Nome',180),badge=text(b.badge,60),functionIds=idList(b.functionIds,'Funções',30);
  const before=old?(await all('SELECT function_id FROM operator_functions WHERE operator_id=?',old.id)).map(r=>r.function_id as string):[];
  await activeIds('job_functions',functionIds,'Funções',before);
  // Vincular um usuário de acesso é decisão do gestor (gestão de acessos).
  const memberId=b.memberId?idOf(b.memberId,'Usuário'):null;
  if((memberId||null)!==(old?.member_id||null)){
   if(!isManager(a))throw new AppError('Somente o gestor vincula colaboradores a usuários de acesso.',403);
   if(memberId&&!await first('SELECT id FROM members WHERE id=?',memberId))throw new AppError('Usuário não encontrado.',404);
  }
  // Programação do dia: barra (OCP/Equinor) e escala (ADM, Turno A, Turno B; vazio = fora do HH).
  const bar=b.bar===undefined?(old?.bar??null):b.bar||null,schedule=b.schedule===undefined?(old?.schedule??null):b.schedule||null;
  if(bar&&!['ocp','equinor'].includes(bar))throw new AppError('Barra inválida: OCP ou Equinor.');
  if(schedule&&!['adm','turno_a','turno_b'].includes(schedule))throw new AppError('Escala inválida: ADM, Turno A, Turno B ou fora do HH.');
  const oid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO operators(id,name,badge,active,member_id,bar,schedule) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,badge=excluded.badge,active=excluded.active,member_id=excluded.member_id,bar=excluded.bar,schedule=excluded.schedule',oid,name,badge,active,memberId,bar,schedule);
   await tx.run('DELETE FROM operator_functions WHERE operator_id=?',oid);
   for(const f of functionIds)await tx.run('INSERT INTO operator_functions(operator_id,function_id) VALUES(?,?)',oid,f);
   await audit(tx,a,old?'Cadastros gerais: colaborador atualizado':'Cadastros gerais: colaborador cadastrado',oid,{before:old?{...old,functionIds:before}:null,after:{name,badge,functionIds,memberId,active,bar,schedule}});
  });
  return {id:oid};
 }

 if(path==='registry/categories'){
  const old=await existing('occurrence_categories',b.id,'Categoria');fresh(old,b);
  const kind=old?.kind||b.kind;
  if(!['ocorrencia','impacto','bloqueio'].includes(kind))throw new AppError('Escolha o tipo: ocorrência, impacto ou bloqueio.');
  const name=required(b.name,'Nome',100),description=text(b.description,500),cid=old?.id||id(),active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('INSERT INTO occurrence_categories(id,kind,name,description,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,active=excluded.active,updated_at=excluded.updated_at',cid,kind,name,description,active,old?.created_at||t,t);
   await audit(tx,a,old?'Cadastros gerais: categoria atualizada':'Cadastros gerais: categoria cadastrada',cid,{before:old,after:{kind,name,description,active}});
  });
  return {id:cid};
 }

 if(path==='registry/checklists')return saveChecklist(b,a);

 if(path==='registry/checklists/status'){
  const old=await existing('checklist_templates',idOf(b.id,'Checklist'),'Checklist');fresh(old,b);
  const active=flag(b.active);
  await db().tx(async tx=>{
   await tx.run('UPDATE checklist_templates SET active=?,updated_at=? WHERE id=?',active,t,old!.id);
   await audit(tx,a,active?'Cadastros gerais: checklist reativado':'Cadastros gerais: checklist inativado',old!.id,{code:old!.code});
  });
  return {ok:true};
 }

 throw new AppError('Ação não encontrada.',404);
}

/** Normaliza perguntas e vínculos; a comparação evita criar versão idêntica à vigente. */
function checklistContent(b:Row){
 const title=required(b.title,'Título',160),description=text(b.description,1000),instructions=text(b.instructions,2000),notes=text(b.notes,500);
 if(!MOMENTS.includes(b.moment))throw new AppError('Escolha o momento de aplicação.');
 if(!Array.isArray(b.questions)||!b.questions.length)throw new AppError('Inclua ao menos uma pergunta.');
 if(b.questions.length>150)throw new AppError('Use no máximo 150 perguntas por checklist.');
 const questions=b.questions.map((q:Row,i:number)=>{
  if(!q||typeof q!=='object')throw new AppError('Pergunta inválida.');
  const label=`Pergunta ${i+1}`;
  const textValue=required(q.text,label,500);
  if(!['atividade','equipamento'].includes(q.target))throw new AppError(`${label}: indique se a pergunta é sobre a atividade ou o equipamento.`);
  const answers=(v:unknown,what:string)=>{const list=idList(v,`${label} · ${what}`,3);if(list.some(x=>!ANSWERS.includes(x)))throw new AppError(`${label}: resposta inválida em ${what}.`);return ANSWERS.filter(x=>list.includes(x));};
  const allowNa=bool(q.allowNa),noteOn=answers(q.noteOn,'observação obrigatória'),evidenceOn:string[]=[];
  if(!allowNa&&noteOn.includes('NA'))throw new AppError(`${label}: N/A não é permitido, então não pode exigir observação para N/A.`);
  return {text:textValue,required:bool(q.required),critical:bool(q.critical),target:q.target as string,allowNa,noteOn,evidenceOn};
 });
 const links=b.links&&typeof b.links==='object'?b.links:{};
 const activityTypeIds=idList(links.activityTypeIds,'Tipos de atividade').sort(),equipmentIds=idList(links.equipmentIds,'Equipamentos').sort(),equipmentTypeIds=idList(links.equipmentTypeIds,'Tipos de equipamento').sort();
 const generalUse=bool(b.generalUse);
 if(!generalUse&&!activityTypeIds.length&&!equipmentIds.length&&!equipmentTypeIds.length)throw new AppError('Vincule o checklist a tipos de atividade, equipamentos ou tipos de equipamento, ou marque “uso geral”.');
 return {title,description,instructions,notes,moment:b.moment as string,mandatory:bool(b.mandatory),generalUse,questions,activityTypeIds,equipmentIds,equipmentTypeIds};
}

async function saveChecklist(b:Row,a:Member){
 const old=await existing('checklist_templates',b.id,'Checklist');
 const c=checklistContent(b);
 let current:Row|null=null,before:{activity:string[],equipment:string[],types:string[]}={activity:[],equipment:[],types:[]};
 if(old){
  if(b.expectedVersion!==old.current_version)throw new AppError('Este checklist ganhou uma nova versão enquanto você editava. Atualize a tela e confira antes de salvar.',409);
  current=await first('SELECT * FROM checklist_versions WHERE template_id=? AND version=?',old.id,old.current_version);
  const qs=await all('SELECT * FROM checklist_questions WHERE version_id=? ORDER BY position',current!.id);
  const ls=await all('SELECT * FROM checklist_links WHERE version_id=?',current!.id);
  before={activity:ls.filter(l=>l.activity_type_id).map(l=>l.activity_type_id).sort(),equipment:ls.filter(l=>l.equipment_id).map(l=>l.equipment_id).sort(),types:ls.filter(l=>l.equipment_type_id).map(l=>l.equipment_type_id).sort()};
  const same=JSON.stringify({title:current!.title,description:current!.description,instructions:current!.instructions,moment:current!.moment,mandatory:current!.mandatory,generalUse:current!.general_use,questions:qs.map(q=>({text:q.text,required:q.required,critical:q.critical,target:q.target,allowNa:q.allow_na,noteOn:q.note_on,evidenceOn:q.evidence_on})),activityTypeIds:before.activity,equipmentIds:before.equipment,equipmentTypeIds:before.types})
   ===JSON.stringify({title:c.title,description:c.description,instructions:c.instructions,moment:c.moment,mandatory:c.mandatory,generalUse:c.generalUse,questions:c.questions,activityTypeIds:c.activityTypeIds,equipmentIds:c.equipmentIds,equipmentTypeIds:c.equipmentTypeIds});
  if(same)return {id:old.id,version:old.current_version,unchanged:true,message:'Nenhuma alteração: a versão vigente foi mantida.'};
 }
 await activeIds('activity_types',c.activityTypeIds,'Tipos de atividade',before.activity);
 await activeIds('equipment',c.equipmentIds,'Equipamentos',before.equipment);
 await activeIds('equipment_types',c.equipmentTypeIds,'Tipos de equipamento',before.types);
 const code=old?.code||required(b.code,'Código',20).toUpperCase();
 if(!/^[A-Z0-9][A-Z0-9._-]{1,19}$/.test(code))throw new AppError('Código deve ter de 2 a 20 letras, números, ponto, hífen ou sublinhado.');
 const tid=old?.id||id(),version=(old?.current_version||0)+1,vid=id(),t=now();
 await db().tx(async tx=>{
  if(old){
   const changed=await tx.run('UPDATE checklist_templates SET current_version=?,updated_at=? WHERE id=? AND current_version=?',version,t,tid,old.current_version);
   if(!changed)throw new AppError('Este checklist ganhou uma nova versão enquanto você editava. Atualize a tela.',409);
  }else await tx.run('INSERT INTO checklist_templates(id,code,active,current_version,created_at,created_by,updated_at) VALUES(?,?,1,1,?,?,?)',tid,code,t,a.id,t);
  await tx.run('INSERT INTO checklist_versions(id,template_id,version,title,description,instructions,moment,mandatory,general_use,notes,created_at,created_by,created_by_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',vid,tid,version,c.title,c.description,c.instructions,c.moment,c.mandatory,c.generalUse,c.notes,t,a.id,a.name);
  for(const [i,q] of c.questions.entries())await tx.run('INSERT INTO checklist_questions(id,version_id,position,text,required,critical,target,allow_na,note_on,evidence_on) VALUES(?,?,?,?,?,?,?,?,?::text[],?::text[])',id(),vid,i+1,q.text,q.required,q.critical,q.target,q.allowNa,q.noteOn,q.evidenceOn);
  for(const v of c.activityTypeIds)await tx.run('INSERT INTO checklist_links(id,version_id,activity_type_id) VALUES(?,?,?)',id(),vid,v);
  for(const v of c.equipmentIds)await tx.run('INSERT INTO checklist_links(id,version_id,equipment_id) VALUES(?,?,?)',id(),vid,v);
  for(const v of c.equipmentTypeIds)await tx.run('INSERT INTO checklist_links(id,version_id,equipment_type_id) VALUES(?,?,?)',id(),vid,v);
  await audit(tx,a,old?'Cadastros gerais: nova versão de checklist':'Cadastros gerais: checklist cadastrado',tid,{code,version,title:c.title,questions:c.questions.length,critical:c.questions.filter(q=>q.critical).length,notes:c.notes});
 });
 return {id:tid,version,message:old?`Versão ${version} publicada. Preenchimentos anteriores continuam na versão em que foram feitos.`:'Checklist cadastrado (versão 1).'};
}
