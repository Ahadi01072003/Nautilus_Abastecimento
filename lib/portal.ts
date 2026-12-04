// Portal do cliente · API v1: leituras e ações do usuário do portal.
// A org vem sempre da sessão (s.user.org_id), nunca do corpo ou da URL; recurso de outra org responde 404.
import {after} from 'next/server';
import {db,env,type Row} from './db';
import {AppError} from './domain';
import {changePortalPassword,type PortalSession} from './portal-auth';
import {listVessels} from './vessels';
import {listServices} from './portal-services';
import {availability} from './berths';
import {submitBooking,listMyBookings,answerProposal} from './bookings';
import {saoPauloDate} from './sp-date';

export type Ctx={s:PortalSession;ip:string|null};
type Get=(ctx:Ctx,url:URL)=>Promise<unknown>;
type Post=(ctx:Ctx,body:Row)=>Promise<unknown>;

const NOT_FOUND='Não encontrado.';
const INVALID='Dados inválidos.';

/** Base dos links de senha: só APP_URL (sem barra final). Nunca a origem da requisição (Host, que o cliente controla). */
export function trustedOrigin():string|null{
 const app=(env().APP_URL||'').trim();
 return app?app.replace(/\/+$/,''):null;
}

/** Depois da resposta (after() do Next). Fora de uma requisição do Next (testes), roda na hora.
 *  Erros nunca escapam: ficam só no log, com o rótulo informado. */
export async function afterResponse(task:()=>Promise<unknown>,label:string){
 const run=async()=>{try{await task();}catch{console.error(label);}};
 try{after(run);}catch{await run();}
}

const DAY_RE=/^\d{4}-\d{2}-\d{2}$/;
const asObject=(v:unknown):Row|null=>v&&typeof v==='object'&&!Array.isArray(v)?v as Row:null;

const reads:Record<string,Get>={
 async me({s}){
  const org=await db().first<{name:string}>('SELECT o.name FROM portal_clients c JOIN requester_orgs o ON o.id=c.org_id WHERE c.org_id=?',s.user.org_id);
  if(!org)throw new AppError(NOT_FOUND,404);
  return {user:{name:s.user.name,email:s.user.email},org:{name:org.name}};
 },
 // Serviços ativos, sem preço: o cliente só vê valor na proposta.
 services:async()=>(await listServices(db(),{activeOnly:true})).map(r=>({id:r.id,name:r.name,description:r.description})),
 vessels:async({s})=>(await listVessels(db(),s.user.org_id)).filter(v=>v.active===1)
  .map(v=>({id:v.id,name:v.name,imo:v.imo,flag:v.flag,notes:v.notes,version:v.version})),
 // Só livre/ocupado por hora: nunca cliente, serviço, berço ou pedido.
 async availability(_ctx,url){
  const from=url.searchParams.get('from')||saoPauloDate();
  if(!DAY_RE.test(from))throw new AppError('Data inválida.');
  const days=Number(url.searchParams.get('days')||14);
  const r=await availability(db(),from,Number.isFinite(days)?days:14);
  return {from:r.from,days:r.days.map(d=>({date:d.date,free:d.free.map(x=>x===true)}))};
 },
 bookings:({s})=>listMyBookings(db(),s),
};

const actions:Record<string,Post>={
 'account/password':({s,ip},b)=>changePortalPassword(s,b.currentPassword,b.newPassword,ip),
 // Só os campos do pedido: orgId e userId do corpo nunca chegam ao serviço.
 'bookings/submit':({s},b)=>{
  const vessel=asObject(b.vessel);
  if(b.vessel!==undefined&&b.vessel!==null&&!vessel)throw new AppError(INVALID);
  return submitBooking(db(),s,{
   serviceId:b.serviceId,
   vesselId:b.vesselId??undefined,
   vessel:vessel?{name:vessel.name,imo:vessel.imo,flag:vessel.flag,notes:vessel.notes}:undefined,
   startsAt:b.startsAt,endsAt:b.endsAt,notes:b.notes,
  });
 },
 'bookings/answer':({s},b)=>{
  if(typeof b.accept!=='boolean')throw new AppError(INVALID);
  return answerProposal(db(),s,{id:b.id,accept:b.accept,proposalVersion:b.proposalVersion,reason:b.reason});
 },
};

/** Leituras com sessão. A rota confere, antes, a sessão e o limite. */
export const PORTAL_GET:Readonly<Record<string,Get>>=reads;
/** Ações com sessão. A rota confere, antes, a origem, a sessão e o limite. */
export const PORTAL_POST:Readonly<Record<string,Post>>=actions;
/** Rotas sem sessão (tratadas na própria rota: cookie, limite por endereço). */
export const PUBLIC_GET=['invite'] as const;
export const PUBLIC_POST=['auth/login','auth/logout','auth/password/forgot','auth/invite/accept'] as const;
/** Tudo o que a rota atende. Qualquer outro caminho responde 404 antes de qualquer outra coisa. */
export const PORTAL_ROUTES:{GET:readonly string[];POST:readonly string[]}={
 GET:[...PUBLIC_GET,...Object.keys(reads)],
 POST:[...PUBLIC_POST,...Object.keys(actions)],
};
