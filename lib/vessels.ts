// Embarcações do cliente (Comercial e portal). Toda função recebe o orgId e filtra por ele.
import type {Executor,Row} from './db';
import {AppError,required,text} from './domain';
import {imo} from './portal-rules';

export type VesselInput={id?:string;name:unknown;imo?:unknown;flag?:unknown;notes?:unknown;version?:number};
const NOT_FOUND='Não encontrado.';
const VESSEL_COLS='id,org_id,name,imo,flag,notes,active,created_at,updated_at,version';
const version=(v:unknown)=>{if(typeof v!=='number'||!Number.isInteger(v)||v<0)throw new AppError('Versão inválida. Atualize a tela.');return v;};

export async function saveVessel(ex:Executor,orgId:string,input:VesselInput):Promise<{id:string}>{
 const v={name:required(input.name,'Nome da embarcação',120),imo:imo(input.imo),flag:text(input.flag,60),notes:text(input.notes,500)};
 if(input.id!==undefined&&(typeof input.id!=='string'||!input.id))throw new AppError('Embarcação inválida. Atualize a tela.');
 const ver=input.id?version(input.version):0;
 if(!await ex.first('SELECT 1 FROM portal_clients WHERE org_id=?',orgId))throw new AppError(NOT_FOUND,404);
 if(await ex.first('SELECT id FROM vessels WHERE org_id=? AND lower(name)=lower(?) AND id<>?',orgId,v.name,input.id||''))throw new AppError('Já existe uma embarcação com este nome para este cliente.',409);
 if(v.imo&&await ex.first('SELECT id FROM vessels WHERE org_id=? AND imo=? AND id<>?',orgId,v.imo,input.id||''))throw new AppError('Já existe uma embarcação com este IMO para este cliente.',409);
 const now=new Date().toISOString();
 if(!input.id){
  const id=crypto.randomUUID();
  await ex.run('INSERT INTO vessels(id,org_id,name,imo,flag,notes,active,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1,?,?,0)',id,orgId,v.name,v.imo,v.flag,v.notes,now,now);
  return {id};
 }
 const changed=await ex.run('UPDATE vessels SET name=?,imo=?,flag=?,notes=?,updated_at=?,version=version+1 WHERE id=? AND org_id=? AND version=?',v.name,v.imo,v.flag,v.notes,now,input.id,orgId,ver);
 if(changed!==1){
  if(!await ex.first('SELECT 1 FROM vessels WHERE id=? AND org_id=?',input.id,orgId))throw new AppError(NOT_FOUND,404);
  throw new AppError('Outra pessoa alterou esta embarcação. Atualize a tela.',409);
 }
 return {id:input.id};
}

export async function listVessels(ex:Executor,orgId:string):Promise<Row[]>{
 return ex.all(`SELECT ${VESSEL_COLS} FROM vessels WHERE org_id=? ORDER BY lower(name)`,orgId);
}
