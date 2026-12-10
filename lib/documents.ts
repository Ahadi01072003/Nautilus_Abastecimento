// Manutenção · Documentos dos equipamentos com vencimento (Entrega 4): catálogo de tipos de documento, quadro da frota
// e ficha do equipamento. A situação é calculada (lib/document-status.ts), nunca gravada. Nada é apagado.
// Acesso a tudo: quem tem "Manutenção" (a Gestão passa).
import {db,type Row} from './db';
import {AppError,required,text} from './domain';
import {type Member,requireAny} from './permissions';
import {audit,idList} from './registry';
import {saoPauloDate} from './sp-date';
import {fileName,sniff,MAX_ATTACHMENT} from './finance-files';
import {equipmentLines,type DocLine,type DocRecord,type DocTypeInfo} from './document-status';

const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const all=(q:string,...v:unknown[])=>db().all(q,...v);
type Actor=Member&{capabilities:string[]};

/** `documents`: quantos documentos (de qualquer situação) já usam o tipo; a tela trava "Tem vencimento" quando é maior que zero. */
export type DocumentType=DocTypeInfo&{equipmentTypeIds:string[];documents:number};
export type BoardEquipment={id:string;tag:string;description:string;typeId:string|null;typeName:string|null;macro:string|null;lines:DocLine[]};
export type HistoryVersion={id:string;expiresOn:string|null;fileName:string;sizeBytes:number;createdAt:string;createdByName:string;notes:string};
export type HistoryDocument={documentId:string;status:'ativo'|'encerrado';closedAt:string|null;closeReason:string|null;versions:HistoryVersion[]};

const typeInfo=(r:Row):DocTypeInfo=>({id:r.id,name:r.name,hasExpiry:!!r.has_expiry,alertDays:r.alert_days,active:r.active===1});

/** Catálogo completo (ativos e inativos) com exigências e contagem de documentos, em três consultas. */
async function loadTypes(){
 const [types,reqs,docs]=await Promise.all([
  all('SELECT id,name,has_expiry,alert_days,active FROM document_types ORDER BY lower(name)'),
  all('SELECT document_type_id,equipment_type_id FROM document_type_requirements'),
  all('SELECT document_type_id,count(*)::int n FROM equipment_documents GROUP BY document_type_id'),
 ]);
 const byType=new Map<string,string[]>(),count=new Map<string,number>(docs.map(d=>[d.document_type_id,d.n]));
 for(const r of reqs){const l=byType.get(r.document_type_id);if(l)l.push(r.equipment_type_id);else byType.set(r.document_type_id,[r.equipment_type_id]);}
 const list:DocumentType[]=types.map(t=>({...typeInfo(t),equipmentTypeIds:(byType.get(t.id)??[]).sort(),documents:count.get(t.id)??0}));
 // Exigência por tipo de equipamento: tipos de documento exigidos.
 const required=new Map<string,Set<string>>();
 for(const r of reqs){const s=required.get(r.equipment_type_id);if(s)s.add(r.document_type_id);else required.set(r.equipment_type_id,new Set([r.document_type_id]));}
 return {list,required};
}

/** Documentos dos equipamentos com a versão mais recente de cada um (sem o conteúdo do arquivo). */
async function loadRecords(equipmentIds:string[]){
 const rows=await all(`SELECT d.id,d.equipment_id,d.document_type_id,d.status,d.created_at,d.closed_at,d.close_reason,
   v.id version_id,v.expires_on,v.file_name,v.created_at version_at,v.created_by_name version_by,v.notes
  FROM equipment_documents d
  LEFT JOIN (SELECT DISTINCT ON (document_id) id,document_id,expires_on,file_name,created_at,created_by_name,notes
    FROM equipment_document_versions ORDER BY document_id,created_at DESC,id DESC) v ON v.document_id=d.id
  WHERE d.equipment_id = ANY(?::text[])`,equipmentIds);
 const byEquipment=new Map<string,DocRecord[]>();
 for(const r of rows){
  const rec:DocRecord={documentId:r.id,typeId:r.document_type_id,status:r.status,createdAt:r.created_at,closedAt:r.closed_at,closeReason:r.close_reason,
   version:r.version_id?{id:r.version_id,expiresOn:r.expires_on,fileName:r.file_name,createdAt:r.version_at,createdByName:r.version_by,notes:r.notes}:null};
  const l=byEquipment.get(r.equipment_id);if(l)l.push(rec);else byEquipment.set(r.equipment_id,[rec]);
 }
 return byEquipment;
}

const EQUIPMENT_SQL=`SELECT e.id,e.tag,e.description,e.type_id,t.name type_name,t.macro_type FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id`;
const boardOf=(e:Row,lines:DocLine[]):BoardEquipment=>({id:e.id,tag:e.tag,description:e.description,typeId:e.type_id??null,typeName:e.type_name??null,macro:e.macro_type??null,lines});
const infoMap=(types:DocumentType[])=>new Map<string,DocTypeInfo>(types.map(t=>[t.id,{id:t.id,name:t.name,hasExpiry:t.hasExpiry,alertDays:t.alertDays,active:t.active}]));

/** Quadro da frota: equipamentos ativos com ao menos uma linha de tipo ativo (exigida ou com documento). */
export async function documentsBoard(member:Member){
 await requireAny(member,['manutencao']);
 const today=saoPauloDate();
 const [{list,required},equipment,equipmentTypes]=await Promise.all([
  loadTypes(),
  all(`${EQUIPMENT_SQL} WHERE e.active=1 ORDER BY e.tag`),
  // Inclui tipos inativos que alguma exigência ainda cita: a tela os mostra marcados, senão salvar apagaria a exigência em silêncio.
  all('SELECT id,name,macro_type,active FROM equipment_types WHERE active=1 OR id IN (SELECT equipment_type_id FROM document_type_requirements) ORDER BY name'),
 ]);
 const records=await loadRecords(equipment.map(e=>e.id));
 const types=infoMap(list.filter(t=>t.active));
 const rows:BoardEquipment[]=[];
 for(const e of equipment){
  const lines=equipmentLines({types,requiredTypeIds:required.get(e.type_id)??new Set(),docs:records.get(e.id)??[]},today);
  if(lines.length)rows.push(boardOf(e,lines));
 }
 return {today,types:list,equipmentTypes:equipmentTypes.map(t=>({id:t.id,name:t.name,macro:t.macro_type??null,active:t.active===1})),equipment:rows,
  // Todos os equipamentos ativos (inclusive os sem tipo e sem documento, que não aparecem no quadro): é a lista do "Novo documento".
  equipmentList:equipment.map(e=>({id:e.id as string,tag:e.tag as string,description:e.description as string})),canEdit:true as const};
}

/** Ficha de um equipamento: uma linha por tipo (inclusive tipos inativos com documento) e o histórico de versões por tipo. */
export async function documentsEquipment(member:Member,equipmentId:string){
 await requireAny(member,['manutencao']);
 const e=(await all(`${EQUIPMENT_SQL} WHERE e.id=?`,equipmentId))[0];
 if(!e)throw new AppError('Equipamento não encontrado.',404);
 const today=saoPauloDate();
 const [{list,required},records,versions]=await Promise.all([
  loadTypes(),
  loadRecords([e.id]),
  all(`SELECT v.id,v.document_id,v.expires_on,v.file_name,v.size_bytes,v.created_at,v.created_by_name,v.notes
   FROM equipment_document_versions v JOIN equipment_documents d ON d.id=v.document_id WHERE d.equipment_id=? ORDER BY v.created_at DESC,v.id DESC`,e.id),
 ]);
 const docs=records.get(e.id)??[];
 const lines=equipmentLines({types:infoMap(list),requiredTypeIds:required.get(e.type_id)??new Set(),docs},today);
 const byDoc=new Map<string,HistoryVersion[]>();
 for(const v of versions){
  const item:HistoryVersion={id:v.id,expiresOn:v.expires_on,fileName:v.file_name,sizeBytes:v.size_bytes,createdAt:v.created_at,createdByName:v.created_by_name,notes:v.notes};
  const l=byDoc.get(v.document_id);if(l)l.push(item);else byDoc.set(v.document_id,[item]);
 }
 const history:Record<string,HistoryDocument[]>={};
 for(const d of [...docs].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.documentId.localeCompare(a.documentId))){
  (history[d.typeId]??=[]).push({documentId:d.documentId,status:d.status,closedAt:d.closedAt,closeReason:d.closeReason,versions:byDoc.get(d.documentId)??[]});
 }
 const hasActive=new Set(docs.filter(d=>d.status==='ativo').map(d=>d.typeId));
 return {today,equipment:boardOf(e,lines),history,availableTypes:list.filter(t=>t.active&&!hasActive.has(t.id))};
}

/** Cria ou edita um tipo de documento e regrava as exigências, tudo na mesma transação. */
async function saveType(a:Actor,b:Row){
 const name=required(b.name,'Nome',80);
 if(typeof b.hasExpiry!=='boolean')throw new AppError('Informe se o tipo tem vencimento.');
 // Sem vencimento o prazo é ignorado no cálculo: grava o recebido se válido, senão o padrão (3).
 const raw=b.alertDays,valid=typeof raw==='number'&&Number.isInteger(raw)&&raw>=0&&raw<=365;
 if(b.hasExpiry&&!valid)throw new AppError('Aviso com antecedência: informe um número inteiro de dias, de 0 a 365.');
 const alertDays=valid?raw as number:3,active=b.active===false?0:1;
 const typeIds=idList(b.equipmentTypeIds,'Tipos de equipamento');
 if(typeIds.length){
  const found=await all('SELECT id FROM equipment_types WHERE id = ANY(?::text[])',typeIds);
  if(found.length!==typeIds.length)throw new AppError('Tipo de equipamento inválido.');
 }
 const editing=b.id!=null&&b.id!=='';
 const tid=editing?required(b.id,'Tipo de documento',100):id();
 try{
  await db().tx(async tx=>{
   const old=editing?await tx.first('SELECT * FROM document_types WHERE id=? FOR UPDATE',tid):null;
   if(editing&&!old)throw new AppError('Tipo de documento não encontrado.',404);
   if(await tx.first('SELECT 1 x FROM document_types WHERE lower(name)=lower(?) AND id<>?',name,tid))throw new AppError('Já existe um tipo com esse nome.',409);
   if(old&&!!old.has_expiry!==b.hasExpiry&&(await tx.first('SELECT 1 x FROM equipment_documents WHERE document_type_id=? LIMIT 1',tid)))
    throw new AppError('Este tipo já tem documentos: para mudar o vencimento, crie outro tipo.',409);
   const t=now();
   if(old)await tx.run('UPDATE document_types SET name=?,has_expiry=?,alert_days=?,active=?,updated_at=? WHERE id=?',name,b.hasExpiry,alertDays,active,t,tid);
   else await tx.run('INSERT INTO document_types(id,name,has_expiry,alert_days,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',tid,name,b.hasExpiry,alertDays,active,t,t);
   const before=(await tx.all('SELECT equipment_type_id FROM document_type_requirements WHERE document_type_id=? ORDER BY 1',tid)).map(r=>r.equipment_type_id);
   await tx.run('DELETE FROM document_type_requirements WHERE document_type_id=?',tid);
   for(const eq of typeIds)await tx.run('INSERT INTO document_type_requirements(document_type_id,equipment_type_id) VALUES(?,?)',tid,eq);
   await audit(tx,a,'Manutenção: tipo de documento salvo',tid,{name,
    before:old?{name:old.name,hasExpiry:!!old.has_expiry,alertDays:old.alert_days,active:old.active,equipmentTypeIds:before}:null,
    after:{name,hasExpiry:b.hasExpiry,alertDays,active,equipmentTypeIds:[...typeIds].sort()}});
  });
 }catch(e){
  // Dois envios do mesmo nome ao mesmo tempo: a trava única do banco responde como o aviso comum.
  if(/document_types_name_key/.test((e as Error).message))throw new AppError('Já existe um tipo com esse nome.',409);
  throw e;
 }
 return {id:tid,message:'Tipo de documento salvo.'};
}

/** Data civil AAAA-MM-DD que existe no calendário (2026-02-30 não vale). */
function civilDate(v:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(`${v}T00:00:00Z`);
 return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;
}

/** Anexa (documento novo) ou atualiza (versão nova) o documento ativo do par equipamento + tipo. Corpo binário; campos na URL. */
export async function uploadDocument(member:Member,params:URLSearchParams,body:Uint8Array){
 const a=await requireAny(member,['manutencao']) as Actor;
 // Primeiro o corpo, depois os parâmetros e o banco.
 if(!body.byteLength)throw new AppError('Arquivo vazio.');
 if(body.byteLength>MAX_ATTACHMENT)throw new AppError('Arquivo acima de 4 MB.',413);
 const contentType=sniff(body);
 if(!contentType)throw new AppError('Envie PDF, JPG ou PNG.',415);
 const equipmentId=required(params.get('equipment'),'Equipamento',100),typeId=required(params.get('type'),'Tipo de documento',100);
 const expires=text(params.get('expires'),10),notes=text(params.get('notes'),300),name=fileName(params.get('name'));
 if(expires&&!civilDate(expires))throw new AppError('Validade inválida.');
 return await db().tx(async tx=>{
  // Equipamento e tipo travados: dois envios do mesmo par esperam um ao outro, e o tipo não troca "Tem vencimento" no meio.
  const e=await tx.first('SELECT id,tag,active FROM equipment WHERE id=? FOR UPDATE',equipmentId);
  if(!e||e.active!==1)throw new AppError('Equipamento não encontrado ou inativo.',404);
  const t=await tx.first('SELECT id,name,has_expiry,active FROM document_types WHERE id=? FOR UPDATE',typeId);
  if(!t)throw new AppError('Tipo de documento não encontrado.',404);
  if(t.has_expiry&&!expires)throw new AppError('Informe a validade.');
  const expiresOn=t.has_expiry?expires:null;
  let doc=await tx.first('SELECT id FROM equipment_documents WHERE equipment_id=? AND document_type_id=? AND status=? FOR UPDATE',e.id,t.id,'ativo');
  const created=!doc,at=now();
  if(!doc){
   if(t.active!==1)throw new AppError('Tipo de documento inativo.');
   doc={id:id()};
   await tx.run('INSERT INTO equipment_documents(id,equipment_id,document_type_id,status,created_at,created_by,created_by_name) VALUES(?,?,?,?,?,?,?)',doc.id,e.id,t.id,'ativo',at,a.id,a.name);
  }
  const versionId=id();
  await tx.run('INSERT INTO equipment_document_versions(id,document_id,expires_on,notes,file_name,content_type,size_bytes,content,created_at,created_by,created_by_name) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   versionId,doc.id,expiresOn,notes,name,contentType,body.byteLength,Buffer.from(body.buffer,body.byteOffset,body.byteLength),at,a.id,a.name);
  await audit(tx,a,created?'Manutenção: documento anexado':'Manutenção: documento atualizado',doc.id,
   {equipment:e.tag,type:t.name,expiresOn,file:name,contentType,size:body.byteLength,versionId});
  return {documentId:doc.id as string,versionId,created,message:created?`Documento anexado a ${e.tag}.`:`Documento de ${e.tag} atualizado.`};
 });
}

/** Encerra um documento ativo com motivo; anexar de novo cria outro documento. */
async function closeDocument(a:Actor,b:Row){
 const docId=required(b.documentId,'Documento',100),reason=required(b.reason,'Motivo',300);
 await db().tx(async tx=>{
  const d=await tx.first('SELECT d.id,d.status,d.equipment_id,e.tag,t.name type_name FROM equipment_documents d JOIN equipment e ON e.id=d.equipment_id JOIN document_types t ON t.id=d.document_type_id WHERE d.id=? FOR UPDATE OF d',docId);
  if(!d)throw new AppError('Documento não encontrado.',404);
  if(d.status!=='ativo')throw new AppError('Este documento já está encerrado.',409);
  await tx.run("UPDATE equipment_documents SET status='encerrado',closed_at=?,closed_by=?,closed_by_name=?,close_reason=? WHERE id=?",now(),a.id,a.name,reason,d.id);
  await audit(tx,a,'Manutenção: documento encerrado',d.id,{equipment:d.tag,type:d.type_name,reason});
 });
 return {ok:true,message:'Documento encerrado.'};
}

/** Baixa o arquivo de uma versão, com os mesmos cabeçalhos do anexo do Financeiro; a leitura entra na auditoria. */
export async function downloadDocument(member:Member,versionId:string){
 const a=await requireAny(member,['manutencao']) as Actor;
 const v=await db().first<Row>('SELECT v.*,d.id doc_id,e.tag,t.name type_name FROM equipment_document_versions v JOIN equipment_documents d ON d.id=v.document_id JOIN equipment e ON e.id=d.equipment_id JOIN document_types t ON t.id=d.document_type_id WHERE v.id=?',required(versionId,'Versão',100));
 if(!v)throw new AppError('Documento não encontrado.',404);
 await db().tx(tx=>audit(tx,a,'Exportação: documento de equipamento',v.doc_id,{equipment:v.tag,type:v.type_name,version:v.id,file:v.file_name}));
 const content=Uint8Array.from(v.content as Uint8Array);
 return new Response(content,{headers:{
  'Content-Type':v.content_type,'Content-Length':String(content.byteLength),
  'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(v.file_name)}`,
  'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store',
 }});
}

export async function documentsMutate(path:string,b:Row,member:Member):Promise<unknown>{
 const a=await requireAny(member,['manutencao']) as Actor;
 if(path==='maint/documents/type')return saveType(a,b);
 if(path==='maint/documents/close')return closeDocument(a,b);
 throw new AppError('Ação não encontrada.',404);
}
