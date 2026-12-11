// Serviços do portal: nome, valor por hora e o tipo de atividade que vira a OS ao confirmar.
import type {Database,Executor,Row} from './db';
import {AppError,required,text} from './domain';
import {priceTriple} from './commercial-pricing';
import {audit} from './registry';
import type {Member} from './permissions';
import {normalizeDocuments} from './booking-lines';
import type {ServiceDocument} from './booking-lines';
import {createHash} from 'node:crypto';

const COLS='id,name,description,hourly_cents,recorrente_cents,fixo_cents,activity_type_id,active,documents,documents_suggested,created_at,updated_at,version';

type ServiceInput={id?:string;name:unknown;description?:unknown;hourlyCents:unknown;recorrenteCents:unknown;fixoCents:unknown;activityTypeId:unknown;active:boolean;version?:number;documents?:unknown};

/** Identifica a lista de documentos de um serviço (sha-256, 16 primeiros caracteres): o pedido guarda a versão que o cliente viu. */
export const documentsVersion=(list:ServiceDocument[]):string=>createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0,16);

/** Salva o serviço com os três valores por hora (Spot, Recorrente e Fixo, do Comercial) e audita antes/depois, na mesma transação. */
export const saveService=(db:Database,actor:Member,input:ServiceInput):Promise<{id:string}>=>db.tx(tx=>saveIn(tx,actor,input));

async function saveIn(ex:Executor,actor:Member,input:ServiceInput):Promise<{id:string}>{
 const name=required(input.name,'Nome do serviço',120),description=text(input.description,500);
 const price=priceTriple({spotCents:input.hourlyCents,recorrenteCents:input.recorrenteCents,fixoCents:input.fixoCents});
 const typeId=required(input.activityTypeId,'Tipo de atividade',100);
 // Tipo ativo e de cadastro (o de sistema, da OS sem fluxo, não serve) só é exigido para serviço novo, serviço ativo ou
 // troca de tipo: um serviço cujo tipo foi desativado depois ainda pode ser desativado e editado enquanto inativo.
 const current=input.id?await ex.first<{activity_type_id:string}>('SELECT activity_type_id FROM portal_services WHERE id=?',input.id):null;
 if(!input.id||input.active||current?.activity_type_id!==typeId){
  const type=await ex.first('SELECT active,system FROM activity_types WHERE id=?',typeId);
  if(!type||!type.active||type.system)throw new AppError('Tipo de atividade inválido ou inativo.');
 }
 if(await ex.first('SELECT id FROM portal_services WHERE lower(name)=lower(?) AND id<>?',name,input.id||''))throw new AppError('Já existe um serviço com este nome.',409);
 // Ausente = mantém a lista; presente = normaliza e grava (e o selo de sugestão cai, porque o Comercial revisou).
 const docs=input.documents===undefined?undefined:normalizeDocuments(input.documents);
 const active=input.active?1:0,now=new Date().toISOString();
 const priced=(r:{hourly_cents:number;recorrente_cents:number;fixo_cents:number})=>({hourlyCents:r.hourly_cents,recorrenteCents:r.recorrente_cents,fixoCents:r.fixo_cents});
 if(!input.id){
  const id=crypto.randomUUID();
  await ex.run('INSERT INTO portal_services(id,name,description,hourly_cents,recorrente_cents,fixo_cents,activity_type_id,active,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,0)',id,name,description,price.spotCents,price.recorrenteCents,price.fixoCents,typeId,active,now,now);
  if(docs)await ex.run('UPDATE portal_services SET documents=?::text::jsonb WHERE id=?',JSON.stringify(docs),id);
  await audit(ex,actor,'Comercial: serviço salvo',id,{name,before:null,after:{...priced({hourly_cents:price.spotCents,recorrente_cents:price.recorrenteCents,fixo_cents:price.fixoCents}),active:!!active,documents:docs??[]}});
  return {id};
 }
 if(typeof input.version!=='number'||!Number.isInteger(input.version)||input.version<0)throw new AppError('Versão inválida. Atualize a tela.');
 const old=await ex.first<{hourly_cents:number;recorrente_cents:number;fixo_cents:number;active:number;documents:ServiceDocument[]}>('SELECT hourly_cents,recorrente_cents,fixo_cents,active,documents FROM portal_services WHERE id=? FOR UPDATE',input.id);
 const changed=await ex.run('UPDATE portal_services SET name=?,description=?,hourly_cents=?,recorrente_cents=?,fixo_cents=?,activity_type_id=?,active=?,updated_at=?,version=version+1'+(docs?',documents=?::text::jsonb,documents_suggested=0':'')+' WHERE id=? AND version=?',name,description,price.spotCents,price.recorrenteCents,price.fixoCents,typeId,active,now,...(docs?[JSON.stringify(docs)]:[]),input.id,input.version);
 if(changed!==1){
  if(!old)throw new AppError('Não encontrado.',404);
  throw new AppError('Outra pessoa alterou este serviço. Atualize a tela.',409);
 }
 await audit(ex,actor,'Comercial: serviço salvo',input.id,{name,before:{...priced(old!),active:!!old!.active,documents:old!.documents},after:{...priced({hourly_cents:price.spotCents,recorrente_cents:price.recorrenteCents,fixo_cents:price.fixoCents}),active:!!active,documents:docs??old!.documents}});
 return {id:input.id};
}

export async function listServices(ex:Executor,opts:{activeOnly:boolean}):Promise<Row[]>{
 return ex.all(`SELECT ${COLS} FROM portal_services ${opts.activeOnly?'WHERE active=1':''} ORDER BY lower(name)`);
}
