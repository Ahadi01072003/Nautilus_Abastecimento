// Preços por classe dos tipos de equipamento (Spot, Recorrente, Fixo): só o Comercial muda. O Spot (`hourly_cents`) também é a base
// do lucro cessante da Manutenção. Os três valores andam juntos (CHECK da 0044): ou os três preenchidos ou os três nulos.
import type {Database,Executor,Row} from './db';
import {AppError,required} from './domain';
import {priceTriple} from './commercial-pricing';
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
