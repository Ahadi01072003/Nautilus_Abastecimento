// Comercial: clientes e usuários do portal, berços, bloqueios, serviços e pedidos.
// Toda rota exige o acesso `comercial`, conferido no cadastro atual a cada requisição.
import {db,type Row,type Executor} from './db';
import {AppError,required} from './domain';
import {type Member,requireAny} from './permissions';
import {createInvite,endUserSessions,endOrgSessions} from './portal-auth';
import {portalMailer} from './portal-mail';
import {normalizeEmail} from './portal-rules';
import {listVessels} from './vessels';
import {saveBerth,listBerths,addBlock,removeBlock,freeBerths,occupancy} from './berths';
import {saveService,listServices} from './portal-services';
import {listEquipmentPrices,saveEquipmentPrices,setClientClass,saveClientPrice,removeClientPrice} from './commercial-prices';
import {proposeBooking,setOnboard,refuseBooking,confirmBooking,cancelBooking,bookingDetail,listBookings,bookingCounts,sendBookingMail,mailData,type BookingMailKind,type BookingMailData} from './bookings';
import {cancelOrder} from './cancel';
import {afterResponse,linkBase,linkOf,newOrgFields,insertClientOrg,trustedOrigin} from './portal';
import {pendingSignups,listSignups,signupDetail,approveSignup,refuseSignup,reopenSignup,sendApprovalMail,sendRefusalMail} from './portal-signup';
import {audit} from './registry';
import {saoPauloDate} from './sp-date';

type Get=(url:URL,member:Member)=>Promise<unknown>;
type Post=(body:Row,member:Member)=>Promise<unknown>;

const NOT_FOUND='Não encontrado.';
const idOf=(v:unknown,label:string)=>required(v,label,100);
const param=(url:URL,name:string,label:string)=>{const v=url.searchParams.get(name)||'';if(!v||v.length>100)throw new AppError(`${label} não encontrado.`,404);return v;};
const optId=(v:unknown)=>typeof v==='string'&&v?v:undefined;
const bool=(v:unknown)=>v===true||v===1;
const str=(v:unknown)=>typeof v==='string'?v:'';
/** `prices` da tela: só `null` explícito limpa os três (chave ausente ou outro valor não-objeto dá 400); objeto traz Spot, Recorrente e Fixo (validados em `priceTriple`). */
function pricesOf(v:unknown){
 if(v===null)return null;
 if(!v||typeof v!=='object'||Array.isArray(v))throw new AppError('Valor por hora inválido.');
 const o=v as Row;
 return {spotCents:o.spotCents,recorrenteCents:o.recorrenteCents,fixoCents:o.fixoCents};
}
const DAY_RE=/^\d{4}-\d{2}-\d{2}$/;

async function loadUser(ex:Executor,userId:string){
 const u=await ex.first('SELECT u.id,u.org_id,u.active,(u.password_hash IS NOT NULL) has_password,c.active client_active FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.id=?',userId);
 if(!u)throw new AppError(NOT_FOUND,404);
 return u;
}
async function setClientActive(orgId:string,active:0|1){
 return db().tx(async tx=>{
  if(await tx.run('UPDATE portal_clients SET active=? WHERE org_id=?',active,orgId)!==1)throw new AppError(NOT_FOUND,404);
  if(!active)await endOrgSessions(tx,orgId);
  return {orgId,active};
 });
}

/** E-mail ao cliente depois da resposta, só com o e-mail ligado. Falha no envio fica só no log. */
async function mailLater(kind:BookingMailKind,data:BookingMailData){
 if(!portalMailer().available())return;
 await afterResponse(()=>sendBookingMail(kind,data),`portal: falha ao enviar o e-mail do pedido (${kind})`);
}
/** Ação de pedido: devolve o resultado sem os dados do e-mail e agenda o envio. */
async function withMail<T extends {mail:BookingMailData}>(kind:BookingMailKind,run:Promise<T>):Promise<Omit<T,'mail'>>{
 const {mail,...rest}=await run;
 await mailLater(kind,mail);
 return rest;
}

/** planning/cancel: cancela a OS (cancelOrder) e, se ela era de um pedido do portal, avisa o cliente do cancelamento
 *  depois da resposta, pelo mesmo caminho dos e-mails do Comercial. O id do pedido não vai na resposta. */
export async function cancelOrderAndNotify(body:Row,member:Member){
 const {bookingId,...rest}=await cancelOrder(body,member) as Awaited<ReturnType<typeof cancelOrder>>&{bookingId?:string};
 if(bookingId&&portalMailer().available())await mailLater('cancelado',await mailData(db(),bookingId));
 return rest;
}

const reads:Record<string,Get>={
 // Base do link do portal que o Comercial copia para o cliente: a mesma APP_URL dos convites (null sem ela).
 'commercial/portal-link':async()=>({base:trustedOrigin()}),
 'commercial/clients':()=>db().all(
  `SELECT o.id org_id,o.name,o.acronym,CASE WHEN c.org_id IS NULL THEN 'sem_portal' WHEN c.active=1 THEN 'ativo' ELSE 'inativo' END portal,c.client_class,
    (SELECT count(*)::int FROM portal_users u WHERE u.org_id=o.id) users
   FROM requester_orgs o LEFT JOIN portal_clients c ON c.org_id=o.id
   WHERE o.category='cliente' AND (o.active=1 OR c.org_id IS NOT NULL) ORDER BY lower(o.name)`),
 async 'commercial/client'(url){
  const orgId=param(url,'orgId','Cliente');
  const client=await db().first('SELECT o.id org_id,o.name,o.acronym,c.active,c.client_class,c.created_at,c.created_by_name FROM portal_clients c JOIN requester_orgs o ON o.id=c.org_id WHERE c.org_id=?',orgId);
  if(!client)throw new AppError(NOT_FOUND,404);
  const [users,vessels,cnpjs,classHistory,prices]=await Promise.all([
   db().all('SELECT id,name,email,active,(password_hash IS NOT NULL) has_password,locked_until,created_at,last_login_at FROM portal_users WHERE org_id=? ORDER BY lower(name)',orgId),
   listVessels(db(),orgId),
   db().all('SELECT cnpj,created_at FROM org_cnpjs WHERE org_id=? ORDER BY created_at,cnpj',orgId),
   db().all('SELECT id,from_class,to_class,reason,changed_at,changed_by,changed_by_name FROM portal_client_class_history WHERE org_id=? ORDER BY changed_at DESC,id DESC',orgId),
   // Preço especial com o valor da tabela da classe atual ao lado (`class_cents`; nulo = tipo sem preço).
   db().all(`SELECT p.id,CASE WHEN p.service_id IS NOT NULL THEN 'servico' ELSE 'equipamento' END kind,coalesce(p.service_id,p.equipment_type_id) item_id,
     coalesce(s.name,t.name) item_name,p.hourly_cents,
     CASE c.client_class WHEN 'fixo' THEN coalesce(s.fixo_cents,t.fixo_cents) WHEN 'recorrente' THEN coalesce(s.recorrente_cents,t.recorrente_cents) ELSE coalesce(s.hourly_cents,t.hourly_cents) END class_cents
    FROM portal_client_prices p JOIN portal_clients c ON c.org_id=p.org_id LEFT JOIN portal_services s ON s.id=p.service_id LEFT JOIN equipment_types t ON t.id=p.equipment_type_id
    WHERE p.org_id=? ORDER BY lower(coalesce(s.name,t.name)),p.id`,orgId),
  ]);
  return {client,users,vessels,cnpjs,classHistory,prices};
 },
 async 'commercial/berths'(){
  // Locais ativos (com o pai, para mostrar o caminho): o formulário do berço não depende do acesso aos Cadastros.
  const [berths,blocks,locations]=await Promise.all([
   listBerths(db()),
   db().all('SELECT id,berth_id,starts_at,ends_at,reason,created_at,created_by_name FROM berth_blocks WHERE removed_at IS NULL AND ends_at>now() ORDER BY starts_at'),
   db().all('SELECT id,name,kind,parent_id FROM locations WHERE active=1 ORDER BY lower(name)'),
  ]);
  return {berths,locations,blocks:blocks.map(b=>({...b,starts_at:new Date(b.starts_at).toISOString(),ends_at:new Date(b.ends_at).toISOString()}))};
 },
 'commercial/occupancy':url=>{
  const from=url.searchParams.get('from')||saoPauloDate();
  if(!DAY_RE.test(from))throw new AppError('Data inválida.');
  const days=Number(url.searchParams.get('days')||14);
  return occupancy(db(),from,Number.isFinite(days)?days:14);
 },
 async 'commercial/services'(){
  const [services,activityTypes]=await Promise.all([
   listServices(db(),{activeOnly:false}),
   // Tipos ativos de cadastro (sem o de sistema) e, marcados como inativos (active=0), os que algum serviço ainda usa.
   db().all(`SELECT id,code,name,CASE WHEN t.system=1 THEN 0 ELSE t.active END active FROM activity_types t
    WHERE (t.active=1 AND t.system=0) OR EXISTS(SELECT 1 FROM portal_services s WHERE s.activity_type_id=t.id) ORDER BY lower(name)`),
  ]);
  return {services,activityTypes};
 },
 'commercial/equipment-prices':()=>listEquipmentPrices(db()),
 'commercial/bookings':url=>listBookings(db(),{status:url.searchParams.get('status')||undefined}),
 'commercial/booking':url=>bookingDetail(db(),param(url,'id','Pedido')),
 async 'commercial/booking/free-berths'(url){
  const b=await bookingDetail(db(),param(url,'id','Pedido'));
  return freeBerths(db(),b.starts_at,b.ends_at);
 },
 async 'commercial/counts'(){
  const [b,signups]=await Promise.all([bookingCounts(db()),pendingSignups(db())]);
  return {...b,signups};
 },
 'commercial/signups':url=>{
  const status=url.searchParams.get('status')||'em_analise';
  if(status!=='em_analise'&&status!=='recusado')throw new AppError('Situação inválida.');
  return listSignups(db(),status);
 },
 'commercial/signup':url=>signupDetail(db(),param(url,'id','Cadastro')),
};

const actions:Record<string,Post>={
 // Cliente cadastrado é cliente ativo: sem aprovação e sem termos. A empresa é uma já cadastrada (orgId) ou uma
 // nova (newOrg), criada aqui como Cliente na mesma transação: o Comercial não depende do acesso aos Cadastros.
 async 'commercial/clients/create'(b,m){
  if(b.newOrg!=null&&b.orgId!=null)throw new AppError('Escolha uma empresa cadastrada ou informe uma nova, não as duas.');
  const org=b.newOrg!=null?newOrgFields(b.newOrg):null;
  const orgId=org?crypto.randomUUID():idOf(b.orgId,'Cliente');
  return db().tx(async tx=>{
   const t=new Date().toISOString();
   if(org){
    await insertClientOrg(tx,org,orgId,t);
   }else{
    if(!await tx.first("SELECT 1 FROM requester_orgs WHERE id=? AND category='cliente' AND active=1",orgId))throw new AppError('Escolha uma empresa cliente ativa.');
    if(await tx.first('SELECT 1 FROM portal_clients WHERE org_id=?',orgId))throw new AppError('Este cliente já tem portal.',409);
   }
   await tx.run('INSERT INTO portal_clients(org_id,active,created_at,created_by,created_by_name) VALUES(?,1,?,?,?)',orgId,t,m.id,m.name);
   // Depois do portal: a auditoria só aceita esta ação do Comercial para a empresa cujo portal o próprio autor abriu.
   if(org)await audit(tx,m,'Comercial: empresa cliente cadastrada',orgId,{after:{name:org.name,acronym:org.acronym,category:'cliente',color:org.color,active:1}});
   return {orgId,active:1};
  });
 },
 'commercial/clients/deactivate':b=>setClientActive(idOf(b.orgId,'Cliente'),0),
 'commercial/clients/reactivate':b=>setClientActive(idOf(b.orgId,'Cliente'),1),
 // Cria o usuário e devolve o link de definição de senha (7 dias, uma vez) para o Comercial entregar.
 async 'commercial/users/create'(b,m){
  const base=linkBase();
  const orgId=idOf(b.orgId,'Cliente'),name=required(b.name,'Nome',120),mail=normalizeEmail(b.email);
  return db().tx(async tx=>{
   const c=await tx.first('SELECT active FROM portal_clients WHERE org_id=?',orgId);
   if(!c)throw new AppError(NOT_FOUND,404);
   if(!c.active)throw new AppError('Reative o cliente antes de criar usuários.',409);
   if(await tx.first('SELECT 1 FROM portal_users WHERE lower(email)=?',mail))throw new AppError('Este e-mail já tem acesso ao portal.',409);
   if(await tx.first("SELECT 1 FROM portal_signups WHERE email=? AND status='em_analise'",mail))throw new AppError('Este e-mail tem um cadastro em análise. Analise-o na aba Cadastros.',409);
   const id=crypto.randomUUID();
   await tx.run('INSERT INTO portal_users(id,org_id,name,email,created_at,created_by) VALUES(?,?,?,?,?,?)',id,orgId,name,mail,new Date().toISOString(),m.id);
   return {userId:id,link:linkOf(base,'convite',await createInvite(tx,id,'convite',m.id))};
  });
 },
 // Desativar encerra as sessões e vence os links abertos (não voltam a valer).
 async 'commercial/users/deactivate'(b){
  const userId=idOf(b.userId,'Usuário');
  return db().tx(async tx=>{
   await loadUser(tx,userId);
   const now=new Date().toISOString();
   await tx.run('UPDATE portal_users SET active=0 WHERE id=?',userId);
   await endUserSessions(tx,userId);
   await tx.run('UPDATE portal_invites SET expires_at=? WHERE user_id=? AND used_at IS NULL AND expires_at>?',now,userId,now);
   return {userId,active:0};
  });
 },
 // Link novo: nova senha (1 hora) para quem já ativou; convite (7 dias) para quem ainda não definiu a senha.
 async 'commercial/users/password-link'(b,m){
  const base=linkBase(),userId=idOf(b.userId,'Usuário');
  return db().tx(async tx=>{
   const u=await loadUser(tx,userId);
   if(!u.active||!u.client_active)throw new AppError('O link só pode ser gerado para usuário ativo de cliente ativo.',409);
   const purpose=u.has_password?'senha':'convite';
   return {userId,link:linkOf(base,purpose,await createInvite(tx,userId,purpose,m.id))};
  });
 },
 'commercial/berths/save':(b,m)=>saveBerth(db(),m,{id:optId(b.id),name:b.name,locationId:b.locationId,active:bool(b.active),position:b.position,version:b.version}),
 'commercial/blocks/add':(b,m)=>addBlock(db(),m,{berthId:idOf(b.berthId,'Berço'),startsAt:str(b.startsAt),endsAt:str(b.endsAt),reason:b.reason}),
 async 'commercial/blocks/remove'(b,m){await removeBlock(db(),m,idOf(b.id,'Bloqueio'));return {ok:true};},
 'commercial/services/save':(b,m)=>saveService(db(),m,{id:optId(b.id),name:b.name,description:b.description,hourlyCents:b.hourlyCents,recorrenteCents:b.recorrenteCents,fixoCents:b.fixoCents,activityTypeId:b.activityTypeId,active:bool(b.active),version:b.version,documents:b.documents}),
 'commercial/clients/class':(b,m)=>setClientClass(db(),m,{orgId:b.orgId,clientClass:b.clientClass,reason:b.reason}),
 'commercial/client-prices/save':(b,m)=>saveClientPrice(db(),m,{orgId:b.orgId,kind:b.kind as 'servico'|'equipamento',itemId:b.itemId,hourlyCents:b.hourlyCents}),
 'commercial/client-prices/remove':(b,m)=>removeClientPrice(db(),m,{id:b.id}),
 'commercial/equipment-prices/save':(b,m)=>saveEquipmentPrices(db(),m,{id:b.id,updatedAt:b.updatedAt,prices:pricesOf(b.prices)}),
 // Aprovar e recusar avisam a pessoa por e-mail depois da resposta (só com o e-mail ligado); o link também volta ao Comercial.
 async 'commercial/signups/approve'(b,m){
  const {mail,...rest}=await approveSignup(db(),m,{id:b.id,version:b.version,mode:b.mode as 'nova'|'vincular'|undefined,orgId:b.orgId,newOrg:b.newOrg,clientClass:b.clientClass});
  if(portalMailer().available())await afterResponse(()=>sendApprovalMail(mail),'portal: falha ao enviar o e-mail de cadastro aprovado');
  return rest;
 },
 async 'commercial/signups/refuse'(b,m){
  const {mail,...rest}=await refuseSignup(db(),m,{id:b.id,version:b.version,reason:b.reason});
  if(portalMailer().available())await afterResponse(()=>sendRefusalMail(mail),'portal: falha ao enviar o e-mail de cadastro recusado');
  return rest;
 },
 'commercial/signups/reopen':(b,m)=>reopenSignup(db(),m,{id:b.id,version:b.version}),
 'commercial/bookings/propose':(b,m)=>withMail('proposta',proposeBooking(db(),m,{id:b.id,proposedCents:b.proposedCents,proposalText:b.proposalText,internalNote:b.internalNote,version:b.version,period:b.period,lines:b.lines,added:b.added})),
 'commercial/bookings/onboard':(b,m)=>setOnboard(db(),m,{id:b.id,version:b.version,name:b.name,phone:b.phone}),
 'commercial/bookings/refuse':(b,m)=>withMail('recusado',refuseBooking(db(),m,{id:b.id,reason:b.reason,version:b.version})),
 'commercial/bookings/confirm':(b,m)=>withMail('confirmado',confirmBooking(db(),m,{id:b.id,berthId:b.berthId,version:b.version})),
 'commercial/bookings/cancel':(b,m)=>withMail('cancelado',cancelBooking(db(),m,{id:b.id,reason:b.reason,version:b.version})),
};

/** Rotas atendidas pelo Comercial (a lista fixa dos testes). */
export const COMMERCIAL_ROUTES:{GET:readonly string[];POST:readonly string[]}={GET:Object.keys(reads),POST:Object.keys(actions)};

export async function commercialGet(path:string,url:URL,member:Member):Promise<unknown>{
 if(!Object.hasOwn(reads,path))throw new AppError('Página não encontrada.',404);
 const m=await requireAny(member,['comercial']);
 return reads[path](url,m);
}

export async function commercialMutate(path:string,body:Row,member:Member):Promise<unknown>{
 if(!Object.hasOwn(actions,path))throw new AppError('Página não encontrada.',404);
 const m=await requireAny(member,['comercial']);
 return actions[path](body,m);
}
