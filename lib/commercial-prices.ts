// Preços por classe dos tipos de equipamento (Spot, Recorrente, Fixo): só o Comercial muda. O Spot (`hourly_cents`) também é a base
// do lucro cessante da Manutenção. Os três valores andam juntos (CHECK da 0044): ou os três preenchidos ou os três nulos.
import type {Database,Executor,Row} from './db';
import {AppError,required,text} from './domain';
import {priceTriple,isClientClass,classPrice,type ClientClass} from './commercial-pricing';
import {audit} from './registry';
import type {Member} from './permissions';

/** Tipos ativos por nome, com a quantidade de equipamentos ativos de cada um e os três preços (nulos = sem preço). */
export async function listEquipmentPrices(ex:Executor):Promise<Row[]>{
 const rows=await ex.all(`SELECT t.id,t.name,t.macro_type,(SELECT count(*) FROM equipment e WHERE e.type_id=t.id AND e.active=1)::int units,
  t.hourly_cents,t.recorrente_cents,t.fixo_cents,t.updated_at FROM equipment_types t WHERE t.active=1 ORDER BY lower(t.name),t.id`);
 return rows.map(r=>({...r,units:Number(r.units)}));
}

const priceOf=(r:Row)=>({hourlyCents:r.hourly_cents as number|null,recorrenteCents:r.recorrente_cents as number|null,fixoCents:r.fixo_cents as number|null});

/** Grava os três preços do tipo (`prices:null` limpa os três). `spotChanged` avisa a tela que o lucro cessante das corretivas em andamento muda.
 * Versão otimista pelo `updated_at`: 409 se outra pessoa mexeu no tipo. */
export async function saveEquipmentPrices(db:Database,actor:Member,input:{id:unknown;updatedAt:unknown;prices:{spotCents:unknown;recorrenteCents:unknown;fixoCents:unknown}|null}):Promise<{id:string;spotChanged:boolean}>{
 const id=required(input.id,'Tipo de equipamento',100);
 const p=input.prices==null?null:priceTriple(input.prices);
 if(typeof input.updatedAt!=='string')throw new AppError('Versão inválida. Atualize a tela.');
 return db.tx(async tx=>{
  const old=await tx.first('SELECT id,hourly_cents,recorrente_cents,fixo_cents,updated_at FROM equipment_types WHERE id=? FOR UPDATE',id);
  if(!old)throw new AppError('Tipo de equipamento não encontrado.',404);
  if(old.updated_at!==input.updatedAt)throw new AppError('Este cadastro foi alterado por outra pessoa. Atualize a tela e confira antes de salvar.',409);
  const after={hourlyCents:p?.spotCents??null,recorrenteCents:p?.recorrenteCents??null,fixoCents:p?.fixoCents??null};
  await tx.run('UPDATE equipment_types SET hourly_cents=?,recorrente_cents=?,fixo_cents=?,updated_at=? WHERE id=?',after.hourlyCents,after.recorrenteCents,after.fixoCents,new Date().toISOString(),id);
  await audit(tx,actor,'Comercial: preço do tipo de equipamento alterado',id,{before:priceOf(old),after});
  return {id,spotChanged:old.hourly_cents!==after.hourlyCents};
 });
}

// ---------------------------------------------------------------- Classe do cliente e preço especial

const NOT_FOUND='Não encontrado.';
const MAX_CENTS=100_000_000;
const nowIso=()=>new Date().toISOString();

/** Troca a classe do cliente (Spot, Recorrente, Fixo), com histórico e auditoria. Vale para os pedidos novos: os já enviados
 * guardam o preço e a classe do envio. A linha do cliente fica travada: duas trocas ao mesmo tempo viram uma e uma recusa. */
export async function setClientClass(ex:Database,actor:Member,input:{orgId:unknown;clientClass:unknown;reason?:unknown}):Promise<{orgId:string;clientClass:ClientClass}>{
 const orgId=required(input.orgId,'Cliente',100);
 if(!isClientClass(input.clientClass))throw new AppError('Classe inválida.');
 const to=input.clientClass,reason=text(input.reason,500);
 return ex.tx(async tx=>{
  const c=await tx.first<{client_class:ClientClass}>('SELECT client_class FROM portal_clients WHERE org_id=? FOR UPDATE',orgId);
  if(!c)throw new AppError(NOT_FOUND,404);
  if(c.client_class===to)throw new AppError('O cliente já está nesta classe.');
  await tx.run('UPDATE portal_clients SET client_class=? WHERE org_id=?',to,orgId);
  await tx.run('INSERT INTO portal_client_class_history(id,org_id,from_class,to_class,reason,changed_at,changed_by,changed_by_name) VALUES(?,?,?,?,?,?,?,?)',
   crypto.randomUUID(),orgId,c.client_class,to,reason,nowIso(),actor.id,actor.name);
  await audit(tx,actor,'Comercial: classe do cliente alterada',orgId,{before:c.client_class,after:to,reason});
  return {orgId,clientClass:to};
 });
}

/** Item do preço especial: serviço do portal ou tipo de equipamento. */
async function itemOf(tx:Executor,kind:unknown,itemId:string):Promise<{column:'service_id'|'equipment_type_id';name:string}>{
 if(kind!=='servico'&&kind!=='equipamento')throw new AppError('Tipo de item inválido.');
 const column=kind==='servico'?'service_id':'equipment_type_id';
 const it=await tx.first<{name:string}>(`SELECT name FROM ${kind==='servico'?'portal_services':'equipment_types'} WHERE id=?`,itemId);
 if(!it)throw new AppError(NOT_FOUND,404);
 return {column,name:it.name};
}

/** Valor/hora especial de um cliente para um serviço ou tipo de equipamento (um por item: salvar de novo atualiza). */
export async function saveClientPrice(ex:Database,actor:Member,input:{orgId:unknown;kind:'servico'|'equipamento';itemId:unknown;hourlyCents:unknown}):Promise<{id:string}>{
 const orgId=required(input.orgId,'Cliente',100),itemId=required(input.itemId,'Item',100),cents=input.hourlyCents;
 if(typeof cents!=='number'||!Number.isInteger(cents)||cents<0||cents>MAX_CENTS)throw new AppError('Valor por hora inválido.');
 return ex.tx(async tx=>{
  const item=await itemOf(tx,input.kind,itemId);
  if(!await tx.first('SELECT 1 FROM portal_clients WHERE org_id=? FOR SHARE',orgId))throw new AppError(NOT_FOUND,404);
  const old=await tx.first<{id:string;hourly_cents:number}>(`SELECT id,hourly_cents FROM portal_client_prices WHERE org_id=? AND ${item.column}=? FOR UPDATE`,orgId,itemId);
  let id:string;
  if(old){
   id=old.id;
   await tx.run('UPDATE portal_client_prices SET hourly_cents=?,updated_at=?,updated_by=?,updated_by_name=? WHERE id=?',cents,nowIso(),actor.id,actor.name,id);
  }else{
   id=crypto.randomUUID();
   await tx.run(`INSERT INTO portal_client_prices(id,org_id,${item.column},hourly_cents,updated_at,updated_by,updated_by_name) VALUES(?,?,?,?,?,?,?)`,id,orgId,itemId,cents,nowIso(),actor.id,actor.name);
  }
  await audit(tx,actor,'Comercial: preço especial alterado',orgId,{kind:input.kind,itemId,item:item.name,before:old?{hourlyCents:old.hourly_cents}:null,after:{hourlyCents:cents}});
  return {id};
 });
}

/** Tira o preço especial: o item volta ao preço da classe. */
export async function removeClientPrice(ex:Database,actor:Member,input:{id:unknown}):Promise<{ok:true}>{
 const id=required(input.id,'Preço especial',100);
 return ex.tx(async tx=>{
  const old=await tx.first<{org_id:string;service_id:string|null;equipment_type_id:string|null;hourly_cents:number}>('SELECT org_id,service_id,equipment_type_id,hourly_cents FROM portal_client_prices WHERE id=? FOR UPDATE',id);
  if(!old)throw new AppError(NOT_FOUND,404);
  await tx.run('DELETE FROM portal_client_prices WHERE id=?',id);
  await audit(tx,actor,'Comercial: preço especial alterado',old.org_id,{kind:old.service_id?'servico':'equipamento',itemId:old.service_id??old.equipment_type_id,before:{hourlyCents:old.hourly_cents},after:null});
  return {ok:true};
 });
}

/** Valor/hora de um serviço para o cliente hoje: o preço especial, se houver; senão o da classe atual do cliente. */
export async function servicePriceFor(ex:Executor,orgId:string,serviceId:string):Promise<{hourlyCents:number;clientClass:ClientClass;source:'classe'|'especial'}>{
 const r=await ex.first<{client_class:ClientClass;hourly_cents:number;recorrente_cents:number;fixo_cents:number;special:number|null}>(
  `SELECT c.client_class,s.hourly_cents,s.recorrente_cents,s.fixo_cents,p.hourly_cents special
   FROM portal_clients c,portal_services s LEFT JOIN portal_client_prices p ON p.org_id=? AND p.service_id=s.id
   WHERE c.org_id=? AND s.id=?`,orgId,orgId,serviceId);
 if(!r)throw new AppError(NOT_FOUND,404);
 if(r.special!=null)return {hourlyCents:Number(r.special),clientClass:r.client_class,source:'especial'};
 return {hourlyCents:classPrice({spotCents:r.hourly_cents,recorrenteCents:r.recorrente_cents,fixoCents:r.fixo_cents},r.client_class),clientClass:r.client_class,source:'classe'};
}

type EquipmentPriceRow={id:string;name:string;hourly_cents:number;recorrente_cents:number;fixo_cents:number;client_class:ClientClass;special:number|null};
/** Tipos ativos com os três preços e o valor/hora do cliente (especial ou da classe de hoje); `typeId` restringe a um tipo. */
async function equipmentRows(ex:Executor,orgId:string,typeId:string|null):Promise<{id:string;name:string;hourlyCents:number;source:'classe'|'especial'}[]>{
 const rows=await ex.all<EquipmentPriceRow>(
  `SELECT t.id,t.name,t.hourly_cents,t.recorrente_cents,t.fixo_cents,c.client_class,p.hourly_cents special
   FROM portal_clients c,equipment_types t LEFT JOIN portal_client_prices p ON p.org_id=? AND p.equipment_type_id=t.id
   WHERE c.org_id=? AND t.active=1 AND t.hourly_cents IS NOT NULL AND t.recorrente_cents IS NOT NULL AND t.fixo_cents IS NOT NULL ${typeId==null?'':'AND t.id=?'}
   ORDER BY lower(t.name),t.id`,orgId,orgId,...(typeId==null?[]:[typeId]));
 return rows.map(r=>r.special!=null
  ?{id:r.id,name:r.name,hourlyCents:Number(r.special),source:'especial' as const}
  :{id:r.id,name:r.name,hourlyCents:classPrice({spotCents:r.hourly_cents,recorrenteCents:r.recorrente_cents,fixoCents:r.fixo_cents},r.client_class),source:'classe' as const});
}

/** Valor/hora de um tipo de equipamento para o cliente hoje (o especial, se houver; senão o da classe). Nulo: tipo inexistente, inativo ou sem os três preços. */
export async function equipmentPriceFor(ex:Executor,orgId:string,typeId:string):Promise<{hourlyCents:number;source:'classe'|'especial'}|null>{
 const r=(await equipmentRows(ex,orgId,typeId))[0];
 return r?{hourlyCents:r.hourlyCents,source:r.source}:null;
}

/** Tipos que o cliente pode pedir (ativos e com preço), por nome, com o valor/hora dele. */
export const equipmentPricesFor=(ex:Executor,orgId:string)=>equipmentRows(ex,orgId,null);
