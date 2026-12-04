// Embarcações e documentos (Comercial e portal). Toda função recebe o orgId e filtra por ele.
import type {Executor,Row} from './db';
import {AppError,required,text,isoDay} from './domain';
import {imo,mmsi,meters} from './portal-rules';
import {portalAudit,type AuditActor} from './portal-audit';
import {sniff,MAX_ATTACHMENT} from './finance-files';

export type VesselInput={id?:string;name:unknown;imo:unknown;mmsi?:unknown;flag?:unknown;loa:unknown;beam:unknown;draft:unknown;vesselType?:unknown;agency?:unknown;active?:unknown;version?:number};
const NOT_FOUND='Não encontrado.';
/** 0, '0' e false significam inativo; qualquer outro valor, ativo. */
export const flag=(v:unknown)=>v===false||v===0||v==='0'?0:1;
export const version=(v:unknown)=>{if(typeof v!=='number'||!Number.isInteger(v)||v<0)throw new AppError('Versão inválida. Atualize a tela.');return v;};
const VESSEL_COLS='id,org_id,name,imo,mmsi,flag,loa_m::float8 loa_m,beam_m::float8 beam_m,draft_m::float8 draft_m,vessel_type,agency,active,created_at,updated_at,version';

export function documentStatus(validUntil:string|null,today:string):'sem_validade'|'ok'|'vencendo'|'vencido'{
 if(!validUntil)return 'sem_validade';
 const day=(s:string)=>Date.UTC(Number(s.slice(0,4)),Number(s.slice(5,7))-1,Number(s.slice(8,10)));
 const left=Math.round((day(validUntil)-day(today))/86400000);
 return left<0?'vencido':left<=30?'vencendo':'ok';
}

export async function saveVessel(ex:Executor,orgId:string,input:VesselInput,actor:AuditActor,ip:string|null):Promise<{id:string}>{
 const v={
  name:required(input.name,'Nome da embarcação',120),
  imo:imo(input.imo),mmsi:mmsi(input.mmsi),
  flag:text(input.flag,60),
  loa:meters(input.loa,'Comprimento (LOA)',500),beam:meters(input.beam,'Boca',100),draft:meters(input.draft,'Calado',50),
  vesselType:text(input.vesselType,60),agency:text(input.agency,120),
  active:flag(input.active),
 };
 if(input.id!==undefined&&(typeof input.id!=='string'||!input.id))throw new AppError('Embarcação inválida. Atualize a tela.');
 const ver=input.id?version(input.version):0;
 if(!await ex.first('SELECT 1 FROM portal_clients WHERE org_id=?',orgId))throw new AppError(NOT_FOUND,404);
 const dup=await ex.first('SELECT id FROM vessels WHERE org_id=? AND imo=? AND id<>?',orgId,v.imo,input.id||'');
 if(dup)throw new AppError('Já existe uma embarcação com este IMO para este cliente.',409);
 const now=new Date().toISOString();
 if(!input.id){
  const id=crypto.randomUUID();
  await ex.run('INSERT INTO vessels(id,org_id,name,imo,mmsi,flag,loa_m,beam_m,draft_m,vessel_type,agency,active,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)',id,orgId,v.name,v.imo,v.mmsi,v.flag,v.loa,v.beam,v.draft,v.vesselType,v.agency,v.active,now,now);
  const after=await ex.first(`SELECT ${VESSEL_COLS} FROM vessels WHERE id=?`,id);
  await portalAudit(ex,actor,{orgId,entity:'vessel',entityId:id,action:'Embarcação cadastrada',after,ip});
  return {id};
 }
 const before=await ex.first(`SELECT ${VESSEL_COLS} FROM vessels WHERE id=? AND org_id=?`,input.id,orgId);
 if(!before)throw new AppError(NOT_FOUND,404);
 const changed=await ex.run('UPDATE vessels SET name=?,imo=?,mmsi=?,flag=?,loa_m=?,beam_m=?,draft_m=?,vessel_type=?,agency=?,active=?,updated_at=?,version=version+1 WHERE id=? AND org_id=? AND version=?',v.name,v.imo,v.mmsi,v.flag,v.loa,v.beam,v.draft,v.vesselType,v.agency,v.active,now,input.id,orgId,ver);
 if(changed!==1)throw new AppError('Outra pessoa alterou esta embarcação. Atualize a tela.',409);
 const after=await ex.first(`SELECT ${VESSEL_COLS} FROM vessels WHERE id=?`,input.id);
 await portalAudit(ex,actor,{orgId,entity:'vessel',entityId:input.id,action:'Embarcação alterada',before,after,ip});
 return {id:input.id};
}

const DOC_COLS='d.id,d.vessel_id,d.doc_type,d.number,d.valid_until,d.file_name,d.content_type,d.size_bytes,d.created_at';
/** Embarcações da org, cada uma com os documentos ativos (sem o conteúdo) e o status de validade. */
export async function listVessels(ex:Executor,orgId:string,today:string):Promise<Row[]>{
 const vessels=await ex.all(`SELECT ${VESSEL_COLS} FROM vessels WHERE org_id=? ORDER BY lower(name)`,orgId);
 const docs=await ex.all(`SELECT ${DOC_COLS} FROM vessel_documents d JOIN vessels v ON v.id=d.vessel_id WHERE v.org_id=? AND d.active=1 ORDER BY d.created_at`,orgId);
 return vessels.map(v=>({...v,documents:docs.filter(d=>d.vessel_id===v.id).map(d=>({...d,status:documentStatus(d.valid_until,today)}))}));
}

export async function saveVesselDocument(ex:Executor,orgId:string,vesselId:string,meta:{docType:unknown;number?:unknown;validUntil?:unknown;fileName?:unknown},file:Uint8Array|null,actor:AuditActor,ip:string|null):Promise<{id:string}>{
 if(!await ex.first('SELECT 1 FROM vessels WHERE id=? AND org_id=?',vesselId,orgId))throw new AppError(NOT_FOUND,404);
 const docType=required(meta.docType,'Tipo do documento',80),number=text(meta.number,80);
 const validUntil=meta.validUntil?isoDay(meta.validUntil):null;
 let type:string|null=null,name:string|null=null;
 if(file){
  if(!file.byteLength)throw new AppError('Arquivo vazio.');
  if(file.byteLength>MAX_ATTACHMENT)throw new AppError('Arquivo acima de 4 MB.',413);
  type=sniff(file);
  if(!type)throw new AppError('Envie PDF, JPG ou PNG.');
  name=(required(meta.fileName,'Nome do arquivo',200).replace(/^.*[\\/]/,'').replace(/[\u0000-\u001f\u007f"]/g,'_'))||'arquivo';
 }
 const id=crypto.randomUUID();
 await ex.run('INSERT INTO vessel_documents(id,vessel_id,doc_type,number,valid_until,file_name,content_type,size_bytes,content,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)',id,vesselId,docType,number,validUntil,name,type,file?file.byteLength:null,file?Buffer.from(file):null,new Date().toISOString());
 await portalAudit(ex,actor,{orgId,entity:'vessel_document',entityId:id,action:'Documento da embarcação incluído',after:{vessel_id:vesselId,doc_type:docType,number,valid_until:validUntil,file_name:name,content_type:type,size_bytes:file?file.byteLength:null},ip});
 return {id};
}

export async function removeVesselDocument(ex:Executor,orgId:string,documentId:string,actor:AuditActor,ip:string|null):Promise<{ok:true}>{
 const d=await ex.first('SELECT d.id,d.vessel_id,d.doc_type,d.number,d.valid_until,d.file_name FROM vessel_documents d JOIN vessels v ON v.id=d.vessel_id WHERE d.id=? AND v.org_id=? AND d.active=1',documentId,orgId);
 if(!d)throw new AppError(NOT_FOUND,404);
 await ex.run('UPDATE vessel_documents SET active=0 WHERE id=?',documentId);
 await portalAudit(ex,actor,{orgId,entity:'vessel_document',entityId:documentId,action:'Documento da embarcação removido',before:d,ip});
 return {ok:true};
}

export async function vesselDocumentFile(ex:Executor,orgId:string,documentId:string):Promise<Response>{
 const d=await ex.first('SELECT d.file_name,d.content_type,d.content FROM vessel_documents d JOIN vessels v ON v.id=d.vessel_id WHERE d.id=? AND v.org_id=? AND d.active=1',documentId,orgId);
 if(!d||!d.content)throw new AppError(NOT_FOUND,404);
 const name=String(d.file_name||'arquivo').replace(/[^\w.\- ]/g,'_');
 return new Response(new Uint8Array(d.content),{headers:{'Content-Type':d.content_type,'Content-Disposition':`attachment; filename="${name}"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
