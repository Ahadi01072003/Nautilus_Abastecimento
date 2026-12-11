// Portal do cliente · API v1: leituras e ações do usuário do portal.
// A org vem sempre da sessão (s.user.org_id), nunca do corpo ou da URL; recurso de outra org responde 404.
import {after} from 'next/server';
import {db,env,type Row,type Executor} from './db';
import {AppError,required} from './domain';
import {defaultBar} from './registry';
import {changePortalPassword,type PortalSession} from './portal-auth';
import {listVessels} from './vessels';
import {listServices,documentsVersion} from './portal-services';
import {servicePriceFor,equipmentPricesFor} from './commercial-prices';
import {jornadaSetting} from './maintenance';
import type {ServiceDocument} from './booking-lines';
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

/** Base dos links de senha: só APP_URL. Sem ela, nada é gerado (nem o usuário). */
export function linkBase():string{
 const base=trustedOrigin();
 if(!base)throw new AppError('Endereço do portal não configurado no servidor (APP_URL). Fale com o suporte.',503);
 return base;
}
export const linkOf=(base:string,purpose:'convite'|'senha',token:string)=>`${base}/portal/${purpose}/${token}`;

/** Empresa nova vinda do Comercial: nome (até 120), sigla (até 12, maiúsculas) e cor opcional da etiqueta. */
const ACRONYM_RE=/^[A-Z0-9][A-Z0-9 ._-]{0,11}$/,COLOR_RE=/^#[0-9A-F]{6}$/,DEFAULT_COLOR='#1F6F8B';
export type NewOrg={name:string;acronym:string;color:string};
export function newOrgFields(v:unknown):NewOrg{
 if(!v||typeof v!=='object'||Array.isArray(v))throw new AppError('Informe o nome e a sigla da empresa.');
 const o=v as Row,name=required(o.name,'Nome da empresa',120).replace(/\s+/g,' ');
 const acronym=required(o.acronym,'Sigla',12).toUpperCase();
 if(!ACRONYM_RE.test(acronym))throw new AppError('Sigla deve ter até 12 letras ou números.');
 const color=o.color==null||o.color===''?DEFAULT_COLOR:(typeof o.color==='string'?o.color:'').trim().toUpperCase();
 if(!COLOR_RE.test(color))throw new AppError('Cor inválida. Use o formato #RRGGBB.');
 return {name,acronym,color};
}
/** Insere a empresa como Cliente ativa (nome e sigla únicos: 409 com a orientação). Quem chama abre o portal e audita. */
export async function insertClientOrg(tx:Executor,org:NewOrg,orgId:string,t:string){
 if(await tx.first('SELECT 1 FROM requester_orgs WHERE lower(name)=lower(?)',org.name))throw new AppError('Já existe uma empresa com este nome. Escolha-a em “Empresa de Solicitantes”.',409);
 if(await tx.first('SELECT 1 FROM requester_orgs WHERE acronym=?',org.acronym))throw new AppError('Já existe uma empresa com esta sigla. Use outra.',409);
 await tx.run("INSERT INTO requester_orgs(id,name,acronym,category,color,active,created_at,updated_at,bar) VALUES(?,?,?,'cliente',?,1,?,?,?)",orgId,org.name,org.acronym,org.color,t,t,defaultBar(org.name,org.acronym));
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
 // Serviços ativos com o valor/hora do cliente (o especial ou o da classe, sem dizer qual), os documentos e a versão da lista.
 // Nunca `documents_suggested` (dado interno do Comercial).
 services:async({s})=>{
  const rows=await listServices(db(),{activeOnly:true});
  return Promise.all(rows.map(async r=>{
   const documents=r.documents as ServiceDocument[];
   return {id:r.id,name:r.name,description:r.description,price_cents:(await servicePriceFor(db(),s.user.org_id,r.id)).hourlyCents,documents,documents_version:documentsVersion(documents)};
  }));
 },
 // Tipos ativos com preço (por nome) e o valor/hora do cliente, mais a jornada para sugerir as horas. Sem quantidade de unidades da frota.
 'equipment-types':async({s})=>({jornada:await jornadaSetting(db()),types:(await equipmentPricesFor(db(),s.user.org_id)).map(t=>({id:t.id,name:t.name,price_cents:t.hourlyCents}))}),
 vessels:async({s})=>(await listVessels(db(),s.user.org_id)).filter(v=>v.active===1)
  .map(v=>({id:v.id,name:v.name,imo:v.imo,flag:v.flag,notes:v.notes,version:v.version})),
 // Só a regra de tempo por hora (livre = futuro dentro do horizonte): nunca cliente, serviço, berço, pedido nem ocupação.
 async availability(_ctx,url){
  const from=url.searchParams.get('from')||saoPauloDate();
  if(!DAY_RE.test(from))throw new AppError('Data inválida.');
  const days=Number(url.searchParams.get('days')||14);
  const r=availability(from,Number.isFinite(days)?days:14);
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
   equipment:b.equipment,documentsAck:b.documentsAck,documentsVersion:b.documentsVersion,onboard:b.onboard,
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
export const PUBLIC_POST=['auth/login','auth/logout','auth/password/forgot','auth/invite/accept','signup'] as const;
/** Tudo o que a rota atende. Qualquer outro caminho responde 404 antes de qualquer outra coisa. */
export const PORTAL_ROUTES:{GET:readonly string[];POST:readonly string[]}={
 GET:[...PUBLIC_GET,...Object.keys(reads)],
 POST:[...PUBLIC_POST,...Object.keys(actions)],
};
