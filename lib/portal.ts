// Portal do cliente · API v1: leituras e ações do usuário do portal.
// A org vem sempre da sessão (s.user.org_id), nunca do corpo ou da URL; id de outra org responde 404.
import {db,env,type Row} from './db';
import {AppError,required} from './domain';
import {portalAudit,type AuditActor} from './portal-audit';
import {portalMailer} from './portal-mail';
import {changePortalPassword,checkCurrentPassword,type PortalSession,type PortalRole} from './portal-auth';
import {saoPauloDate} from './sp-date';
import {listVessels,saveVessel,saveVesselDocument,removeVesselDocument,vesselDocumentFile,type VesselInput} from './vessels';

/** origin: base confiável para links (APP_URL; fora da produção, a origem da requisição). Vazia em produção sem APP_URL. */
export type Ctx={s:PortalSession;ip:string|null;origin:string};
type Get=(ctx:Ctx,url:URL)=>Promise<unknown>;
type Post=(ctx:Ctx,body:Row)=>Promise<unknown>;

const NOT_FOUND='Não encontrado.';
const ALL:PortalRole[]=['solicitante','aprovador','financeiro','leitor'];
export const PORTAL_ACTION_ROLES:Record<string,PortalRole[]>={
 'vessels/save':['solicitante','aprovador'],
 'vessel-documents/upload':['solicitante','aprovador'],
 'vessel-documents/remove':['solicitante','aprovador'],
 'terms/accept':['aprovador'],
 'account/password':ALL,
 'account/mfa':ALL,
 'notifications/read':ALL,
};

/** Sessão com MFA confirmado (as leituras e ações do portal nunca aceitam sessão pendente). */
function requireMfa(s:PortalSession){
 if(!s.mfaOk)throw new AppError('Confirme o acesso para continuar.',401,'MFA_REQUIRED');
}
/** Papel do usuário (lido da sessão a cada requisição) permite a ação, ou 403. */
export function allowAction(s:PortalSession,action:string){
 requireMfa(s);
 if(!PORTAL_ACTION_ROLES[action]?.includes(s.user.role))throw new AppError('Seu perfil no portal não permite esta ação.',403);
}

/** Base dos links enviados por e-mail: só APP_URL. A origem da requisição (Host, que o cliente controla) só vale fora da produção. */
export function trustedOrigin(req:Request):string|null{
 const app=env().APP_URL;
 if(app)return app.replace(/\/+$/,'');
 return process.env.NODE_ENV==='production'?null:new URL(req.url).origin;
}

/** Senha atual do usuário, exigida para mudar o MFA com a sessão já confirmada. Errada conta para o bloqueio. */
export const confirmPassword=checkCurrentPassword;

/** Hoje no calendário de São Paulo: a validade dos documentos não vira um dia antes depois das 21h. */
const today=()=>saoPauloDate();
const actorOf=(s:PortalSession):AuditActor=>({kind:'portal',id:s.user.id,name:s.user.name});
const idParam=(url:URL)=>{const v=url.searchParams.get('id')||'';if(!v||v.length>100)throw new AppError(NOT_FOUND,404);return v;};
const currentTerms=()=>db().first<{version:number;body:string}>('SELECT version,body FROM portal_terms ORDER BY version DESC LIMIT 1');
async function clientOf(orgId:string){
 const c=await db().first('SELECT o.name,o.acronym,c.status,c.terms_version FROM portal_clients c JOIN requester_orgs o ON o.id=c.org_id WHERE c.org_id=?',orgId);
 if(!c)throw new AppError(NOT_FOUND,404);
 return c;
}

const reads:Record<string,Get>={
 async me({s}){
  const [c,t]=await Promise.all([clientOf(s.user.org_id),currentTerms()]);
  return {
   user:{name:s.user.name,email:s.user.email,role:s.user.role,mfaMethod:s.user.mfa_method},
   client:{name:c.name,acronym:c.acronym,status:c.status,termsAccepted:!!t&&c.terms_version===t.version,termsVersion:c.terms_version??null},
  };
 },
 async home({s}){
  const [vessels,unread,projects]=await Promise.all([
   listVessels(db(),s.user.org_id,today()),
   db().first<{n:number}>('SELECT count(*)::int n FROM portal_notifications WHERE user_id=? AND read_at IS NULL',s.user.id),
   db().first<{n:number}>('SELECT count(*)::int n FROM client_projects WHERE org_id=? AND active=1',s.user.org_id),
  ]);
  const active=vessels.filter(v=>v.active===1);
  const documentsDue=active
   .flatMap(v=>(v.documents as Row[]).filter(d=>d.status==='vencendo'||d.status==='vencido').map(d=>({vesselName:v.name as string,docType:d.doc_type as string,validUntil:d.valid_until as string,status:d.status as string})))
   .sort((a,b)=>a.validUntil.localeCompare(b.validUntil));
  return {documentsDue,unread:unread?.n??0,vessels:active.length,projects:projects?.n??0};
 },
 vessels:({s})=>listVessels(db(),s.user.org_id,today()),
 async vessel({s},url){
  const id=idParam(url);
  const v=(await listVessels(db(),s.user.org_id,today())).find(x=>x.id===id);
  if(!v)throw new AppError(NOT_FOUND,404);
  return v;
 },
 // Download do arquivo: fica na trilha de acesso (sem o conteúdo).
 async 'vessel-document'({s,ip},url){
  const id=idParam(url);
  const file=await vesselDocumentFile(db(),s.user.org_id,id);
  await portalAudit(db(),actorOf(s),{orgId:s.user.org_id,entity:'vessel_document',entityId:id,action:'Documento baixado',ip});
  return file;
 },
 projects:({s})=>db().all('SELECT id,name,cost_center,client_ref FROM client_projects WHERE org_id=? AND active=1 ORDER BY lower(name)',s.user.org_id),
 notifications:({s})=>db().all('SELECT id,kind,title,body,link,created_at,(read_at IS NOT NULL) AS read FROM portal_notifications WHERE user_id=? ORDER BY created_at DESC,id LIMIT 50',s.user.id),
 async terms({s}){
  const [c,t]=await Promise.all([clientOf(s.user.org_id),currentTerms()]);
  return {version:t?.version??null,body:t?.body??'',accepted:!!t&&c.terms_version===t.version};
 },
};

const actions:Record<string,Post>={
 'vessels/save':({s,ip},b)=>{
  // Só os campos da embarcação: orgId do corpo nunca chega ao serviço.
  const input:VesselInput={name:b.name,imo:b.imo,mmsi:b.mmsi,flag:b.flag,loa:b.loa,beam:b.beam,draft:b.draft,vesselType:b.vesselType,agency:b.agency,active:b.active,version:b.version};
  if(b.id!==undefined)input.id=b.id;
  return db().tx(tx=>saveVessel(tx,s.user.org_id,input,actorOf(s),ip));
 },
 'vessel-documents/remove':({s,ip},b)=>db().tx(tx=>removeVesselDocument(tx,s.user.org_id,required(b.id,'Documento',100),actorOf(s),ip)),
 async 'notifications/read'({s},b){
  const t=new Date().toISOString();
  if(b.all===true)await db().run('UPDATE portal_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL',t,s.user.id);
  else if(await db().run('UPDATE portal_notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND user_id=?',t,required(b.id,'Aviso',100),s.user.id)!==1)throw new AppError(NOT_FOUND,404);
  return {ok:true};
 },
 'terms/accept':({s,ip},b)=>db().tx(async tx=>{
  const orgId=s.user.org_id;
  const t=await tx.first<{version:number}>('SELECT version FROM portal_terms ORDER BY version DESC LIMIT 1');
  if(!t)throw new AppError('Nenhuma condição geral publicada.',409);
  if(b.version!==t.version)throw new AppError('As condições gerais foram atualizadas. Leia a versão atual antes de aceitar.',409);
  const before=await tx.first('SELECT terms_version,terms_accepted_at,terms_accepted_by FROM portal_clients WHERE org_id=? FOR UPDATE',orgId);
  if(!before)throw new AppError(NOT_FOUND,404);
  if(before.terms_version===t.version)return {version:t.version};
  await tx.run('UPDATE portal_clients SET terms_version=?,terms_accepted_at=?,terms_accepted_by=? WHERE org_id=?',t.version,new Date().toISOString(),s.user.id,orgId);
  await portalAudit(tx,actorOf(s),{orgId,entity:'portal_client',entityId:orgId,action:'Condições gerais aceitas',before,after:{terms_version:t.version,terms_accepted_by:s.user.id},ip});
  return {version:t.version};
 }),
 'account/password':({s,ip},b)=>changePortalPassword(s,b.currentPassword,b.newPassword,ip),
 async 'account/mfa'({s,ip},b){
  // Ativar o app é pelo cadastro (auth/totp/start e confirm). Aqui só se volta ao código por e-mail, com a senha.
  if(b.method!=='email'&&b.method!=='totp')throw new AppError('Método de confirmação inválido.');
  const row=await db().first<{totp_confirmed:number}>('SELECT totp_confirmed FROM portal_users WHERE id=? AND active=1',s.user.id);
  if(!row)throw new AppError('Sua sessão terminou. Entre novamente.',401);
  if(b.method==='totp'){
   if(!row.totp_confirmed)throw new AppError('Cadastre o app autenticador antes de escolhê-lo.',409);
   return {mfaMethod:'totp'};
  }
  if(!row.totp_confirmed)return {mfaMethod:'email'};
  if(!portalMailer().available())throw new AppError('Envio de e-mail indisponível: o app autenticador continua obrigatório.',409);
  await confirmPassword(s,b.password,ip);
  await db().tx(async tx=>{
   await tx.run("UPDATE portal_users SET totp_secret=NULL,totp_confirmed=0,totp_last_step=NULL,mfa_method='email' WHERE id=?",s.user.id);
   await portalAudit(tx,actorOf(s),{orgId:s.user.org_id,entity:'portal_user',entityId:s.user.id,action:'Método de MFA alterado',before:{mfa_method:'totp'},after:{mfa_method:'email'},ip});
  });
  return {mfaMethod:'email'};
 },
};

/** Leituras: exigem MFA confirmado. A rota também confere, antes, a sessão e o limite. */
export const PORTAL_GET:Record<string,Get>=Object.fromEntries(Object.entries(reads).map(([k,f])=>[k,async(ctx:Ctx,url:URL)=>{requireMfa(ctx.s);return f(ctx,url);}]));
/** Ações: cada uma confere o papel em PORTAL_ACTION_ROLES antes de rodar. */
export const PORTAL_POST:Record<string,Post>=Object.fromEntries(Object.entries(actions).map(([k,f])=>[k,async(ctx:Ctx,body:Row)=>{allowAction(ctx.s,k);return f(ctx,body);}]));

/** Documento da embarcação: corpo binário (PDF, JPG ou PNG pelo conteúdo, até 4 MB) e dados na URL. */
export async function uploadVesselDocument(ctx:Ctx,params:URLSearchParams,file:Uint8Array){
 allowAction(ctx.s,'vessel-documents/upload');
 const meta={docType:params.get('docType'),number:params.get('number'),validUntil:params.get('validUntil'),fileName:params.get('fileName')};
 return await db().tx(tx=>saveVesselDocument(tx,ctx.s.user.org_id,params.get('vesselId')||'',meta,file,actorOf(ctx.s),ctx.ip));
}
