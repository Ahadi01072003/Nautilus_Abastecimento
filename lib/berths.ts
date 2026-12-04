// Berços, bloqueios, disponibilidade e ocupação. Instantes são timestamptz em hora cheia (fim exclusivo);
// a grade e as datas são do dia de São Paulo.
import type {Executor,Database,Row} from './db';
import {AppError,required,text} from './domain';
import type {Member} from './permissions';
import {saoPauloDate} from './sp-date';

/** ISO em hora cheia (UTC). */
export type Hour=string;
const HOUR=3600000,DAY=24*HOUR,MAX_DAYS=90;
/** America/Sao_Paulo é UTC−3 sem horário de verão. Único ponto que assume isso. */
const SP_OFFSET_HOURS=3;
const BERTH_COLS='id,name,location_id,active,position,created_at,updated_at,version';
const NOT_FOUND='Não encontrado.';

/** Executa em transação: usa a do chamador (Executor) ou abre uma quando recebe o Database. */
function atomic<T>(ex:Executor,fn:(tx:Executor)=>Promise<T>):Promise<T>{
 const d=ex as Partial<Database>;
 return typeof d.tx==='function'?d.tx(fn):fn(ex);
}
const invalid=()=>new AppError('Período inválido.');

export function hourRange(startsAt:string,endsAt:string):{starts:Date;ends:Date;hours:number}{
 if(typeof startsAt!=='string'||typeof endsAt!=='string')throw invalid();
 const s=new Date(startsAt),e=new Date(endsAt);
 if(!Number.isFinite(s.valueOf())||!Number.isFinite(e.valueOf()))throw invalid();
 if(s.valueOf()%HOUR!==0||e.valueOf()%HOUR!==0||e<=s||e.valueOf()-s.valueOf()>MAX_DAYS*DAY)throw invalid();
 return {starts:s,ends:e,hours:(e.valueOf()-s.valueOf())/HOUR};
}

/** Instante (ms) da 00h de uma data civil de São Paulo. */
function spMidnight(date:string):number{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new AppError('Data inválida.');
 const [y,m,d]=date.split('-').map(Number),ms=Date.UTC(y,m-1,d,SP_OFFSET_HOURS);
 if(saoPauloDate(new Date(ms))!==date)throw new AppError('Data inválida.');
 return ms;
}
/** Janela reservável (a mesma da grade): de agora até a 00h de São Paulo de hoje + 90 dias (exclusivo).
 *  Uma hora vale se começa em `from` ou depois e termina até `until`; a hora em andamento já não vale. */
export function bookingWindow(nowMs:number=Date.now()):{from:number;until:number}{
 return {from:nowMs,until:spMidnight(saoPauloDate(new Date(nowMs)))+MAX_DAYS*DAY};
}
const clampDays=(days:number)=>Math.min(31,Math.max(1,Math.trunc(Number(days))||1));

export async function saveBerth(ex:Executor,actor:Member,input:{id?:string;name:unknown;locationId:unknown;active:boolean;position?:number;version?:number}):Promise<{id:string}>{
 void actor;
 const name=required(input.name,'Nome do berço',120),locationId=required(input.locationId,'Local',100);
 const position=input.position===undefined?0:input.position;
 if(!Number.isInteger(position)||position<0||position>100000)throw new AppError('Posição inválida.');
 if(!await ex.first('SELECT 1 FROM locations WHERE id=?',locationId))throw new AppError('Local não encontrado.',404);
 if(await ex.first('SELECT id FROM berths WHERE lower(name)=lower(?) AND id<>?',name,input.id||''))throw new AppError('Já existe um berço com este nome.',409);
 const active=input.active?1:0,now=new Date().toISOString();
 if(!input.id){
  const id=crypto.randomUUID();
  await ex.run('INSERT INTO berths(id,name,location_id,active,position,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,0)',id,name,locationId,active,position,now,now);
  return {id};
 }
 if(typeof input.version!=='number'||!Number.isInteger(input.version)||input.version<0)throw new AppError('Versão inválida. Atualize a tela.');
 const version=input.version,id=input.id;
 return atomic(ex,async tx=>{
  // Trava o berço antes de conferir: uma confirmação em andamento (o gatilho da ocupação pega o mesmo bloqueio)
  // termina antes, e a conferência abaixo já a enxerga.
  await tx.first('SELECT 1 FROM berths WHERE id=? FOR NO KEY UPDATE',id);
  if(!active&&await tx.first('SELECT 1 FROM berth_occupancy WHERE berth_id=? AND booking_id IS NOT NULL AND ends_at>now()',id))
   throw new AppError('Há agendamentos confirmados neste berço.',409);
  const changed=await tx.run('UPDATE berths SET name=?,location_id=?,active=?,position=?,updated_at=?,version=version+1 WHERE id=? AND version=?',name,locationId,active,position,now,id,version);
  if(changed!==1){
   if(!await tx.first('SELECT 1 FROM berths WHERE id=?',id))throw new AppError(NOT_FOUND,404);
   throw new AppError('Outra pessoa alterou este berço. Atualize a tela.',409);
  }
  return {id};
 });
}

export async function listBerths(ex:Executor):Promise<Row[]>{
 return ex.all(`SELECT ${BERTH_COLS} FROM berths ORDER BY position,lower(name)`);
}

export async function addBlock(ex:Executor,actor:Member,input:{berthId:string;startsAt:string;endsAt:string;reason:unknown}):Promise<{id:string}>{
 const {starts,ends}=hourRange(input.startsAt,input.endsAt),reason=text(input.reason,200);
 return atomic(ex,async tx=>{
  if(!await tx.first('SELECT 1 FROM berths WHERE id=?',input.berthId))throw new AppError(NOT_FOUND,404);
  const id=crypto.randomUUID(),now=new Date().toISOString();
  await tx.run('INSERT INTO berth_blocks(id,berth_id,starts_at,ends_at,reason,created_at,created_by,created_by_name) VALUES(?,?,?,?,?,?,?,?)',id,input.berthId,starts.toISOString(),ends.toISOString(),reason,now,actor.id,actor.name);
  try{
   await tx.run('INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,block_id) VALUES(?,?,?,?,?)',crypto.randomUUID(),input.berthId,starts.toISOString(),ends.toISOString(),id);
  }catch(e){
   if((e as {code?:string}).code==='23P01')throw new AppError('O período se sobrepõe a um agendamento ou bloqueio.',409);
   throw e;
  }
  return {id};
 });
}

export async function removeBlock(ex:Executor,actor:Member,blockId:string):Promise<void>{
 await atomic(ex,async tx=>{
  const changed=await tx.run('UPDATE berth_blocks SET removed_at=?,removed_by=? WHERE id=? AND removed_at IS NULL',new Date().toISOString(),actor.id,blockId);
  if(changed!==1)throw new AppError(NOT_FOUND,404);
  await tx.run('DELETE FROM berth_occupancy WHERE block_id=?',blockId);
 });
}

/** Grade de 24 horas por dia (SP). Verde = algum berço ativo livre; passado e fora do horizonte de 90 dias = false. */
export async function availability(ex:Executor,fromDate:string,days:number,nowMs:number=Date.now()):Promise<{from:string;days:{date:string;free:boolean[]}[]}>{
 const n=clampDays(days),start=spMidnight(fromDate),end=start+n*DAY;
 const horizon=bookingWindow(nowMs).until;
 const active=(await ex.first<{n:number}>('SELECT count(*)::int n FROM berths WHERE active=1'))?.n??0;
 const rows=await ex.all<{berth_id:string;s:string;e:string}>(
  `SELECT o.berth_id,o.starts_at s,o.ends_at e FROM berth_occupancy o JOIN berths b ON b.id=o.berth_id
   WHERE b.active=1 AND o.starts_at<? AND o.ends_at>?`,new Date(end).toISOString(),new Date(start).toISOString());
 const busy=new Map<number,Set<string>>();
 for(const r of rows){
  const s=Math.max(new Date(r.s).valueOf(),start),e=Math.min(new Date(r.e).valueOf(),end);
  for(let t=s;t<e;t+=HOUR){const k=(t-start)/HOUR;(busy.get(k)||busy.set(k,new Set()).get(k)!).add(r.berth_id);}
 }
 const out:{date:string;free:boolean[]}[]=[];
 for(let d=0;d<n;d++){
  const free:boolean[]=[];
  for(let h=0;h<24;h++){
   const t=start+(d*24+h)*HOUR;
   free.push(t>=nowMs&&t<horizon&&active>0&&(busy.get(d*24+h)?.size??0)<active);
  }
  out.push({date:saoPauloDate(new Date(start+d*DAY)),free});
 }
 return {from:fromDate,days:out};
}

export async function freeBerths(ex:Executor,startsAt:string,endsAt:string):Promise<{id:string;name:string}[]>{
 const {starts,ends}=hourRange(startsAt,endsAt);
 return ex.all<{id:string;name:string}>(
  `SELECT b.id,b.name FROM berths b WHERE b.active=1
   AND NOT EXISTS(SELECT 1 FROM berth_occupancy o WHERE o.berth_id=b.id AND o.starts_at<? AND o.ends_at>?)
   ORDER BY b.position,lower(b.name)`,ends.toISOString(),starts.toISOString());
}

/** Visão do Comercial: quem ocupa cada berço no intervalo. Nunca exposta ao portal do cliente. */
export async function occupancy(ex:Executor,fromDate:string,days:number):Promise<{berthId:string;berthName:string;startsAt:string;endsAt:string;kind:'pedido'|'bloqueio';label:string}[]>{
 const start=spMidnight(fromDate),end=start+clampDays(days)*DAY;
 const rows=await ex.all(
  `SELECT o.berth_id,b.name berth_name,o.starts_at,o.ends_at,o.booking_id,k.os_number,c.name org_name,bl.reason
   FROM berth_occupancy o JOIN berths b ON b.id=o.berth_id
   LEFT JOIN berth_bookings k ON k.id=o.booking_id
   LEFT JOIN requester_orgs c ON c.id=k.org_id
   LEFT JOIN berth_blocks bl ON bl.id=o.block_id
   WHERE o.starts_at<? AND o.ends_at>? ORDER BY o.starts_at,b.position,lower(b.name)`,new Date(end).toISOString(),new Date(start).toISOString());
 return rows.map(r=>({berthId:r.berth_id,berthName:r.berth_name,startsAt:new Date(r.starts_at).toISOString(),endsAt:new Date(r.ends_at).toISOString(),
  kind:r.booking_id?'pedido' as const:'bloqueio' as const,label:r.booking_id?`OS ${r.os_number} · ${r.org_name}`:String(r.reason||'')}));
}
