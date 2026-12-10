// Serviços do portal: nome, valor por hora e o tipo de atividade que vira a OS ao confirmar.
import type {Executor,Row} from './db';
import {AppError,required,text} from './domain';
import {derivedPrices} from './commercial-pricing';
import type {Member} from './permissions';

const COLS='id,name,description,hourly_cents,activity_type_id,active,created_at,updated_at,version';

export async function saveService(ex:Executor,actor:Member,input:{id?:string;name:unknown;description?:unknown;hourlyCents:unknown;activityTypeId:unknown;active:boolean;version?:number}):Promise<{id:string}>{
 void actor;
 const name=required(input.name,'Nome do serviço',120),description=text(input.description,500);
 const cents=input.hourlyCents;
 if(typeof cents!=='number'||!Number.isInteger(cents)||cents<0||cents>100000000)throw new AppError('Valor por hora inválido.');
 const typeId=required(input.activityTypeId,'Tipo de atividade',100);
 // Tipo ativo e de cadastro (o de sistema, da OS sem fluxo, não serve) só é exigido para serviço novo, serviço ativo ou
 // troca de tipo: um serviço cujo tipo foi desativado depois ainda pode ser desativado e editado enquanto inativo.
 const current=input.id?await ex.first<{activity_type_id:string}>('SELECT activity_type_id FROM portal_services WHERE id=?',input.id):null;
 if(!input.id||input.active||current?.activity_type_id!==typeId){
  const type=await ex.first('SELECT active,system FROM activity_types WHERE id=?',typeId);
  if(!type||!type.active||type.system)throw new AppError('Tipo de atividade inválido ou inativo.');
 }
 if(await ex.first('SELECT id FROM portal_services WHERE lower(name)=lower(?) AND id<>?',name,input.id||''))throw new AppError('Já existe um serviço com este nome.',409);
 const active=input.active?1:0,now=new Date().toISOString();
 if(!input.id){
  const id=crypto.randomUUID();
  const d=derivedPrices(cents);
  await ex.run('INSERT INTO portal_services(id,name,description,hourly_cents,recorrente_cents,fixo_cents,activity_type_id,active,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,0)',id,name,description,cents,d.recorrenteCents,d.fixoCents,typeId,active,now,now);
  return {id};
 }
 if(typeof input.version!=='number'||!Number.isInteger(input.version)||input.version<0)throw new AppError('Versão inválida. Atualize a tela.');
 // Spot novo refaz Recorrente e Fixo pela regra; Spot igual mantém os valores (o Comercial v2 passa a editá-los).
 const d=derivedPrices(cents);
 const changed=await ex.run('UPDATE portal_services SET name=?,description=?,recorrente_cents=CASE WHEN hourly_cents=? THEN recorrente_cents ELSE ? END,fixo_cents=CASE WHEN hourly_cents=? THEN fixo_cents ELSE ? END,hourly_cents=?,activity_type_id=?,active=?,updated_at=?,version=version+1 WHERE id=? AND version=?',name,description,cents,d.recorrenteCents,cents,d.fixoCents,cents,typeId,active,now,input.id,input.version);
 if(changed!==1){
  if(!await ex.first('SELECT 1 FROM portal_services WHERE id=?',input.id))throw new AppError('Não encontrado.',404);
  throw new AppError('Outra pessoa alterou este serviço. Atualize a tela.',409);
 }
 return {id:input.id};
}

export async function listServices(ex:Executor,opts:{activeOnly:boolean}):Promise<Row[]>{
 return ex.all(`SELECT ${COLS} FROM portal_services ${opts.activeOnly?'WHERE active=1':''} ORDER BY lower(name)`);
}
