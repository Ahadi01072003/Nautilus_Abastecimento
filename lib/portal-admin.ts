// Comercial: clientes do portal, usuários, projetos, embarcações e condições gerais.
// Quem pode: `canCommercial` (Comercial) ou `isCommercialLead` (Responsável), sempre sobre o cadastro atual.
import {randomUUID} from 'node:crypto';
import {db,type Row,type Executor} from './db';
import {AppError,required,text} from './domain';
import {type Member,canCommercial,isCommercialLead,loadAccess} from './permissions';
import {portalAudit,type AuditActor} from './portal-audit';
import {createInvite,endUserSessions,endOrgSessions,type PortalRole} from './portal-auth';
import {portalMailer} from './portal-mail';
import {normalizeEmail} from './portal-rules';
import {saveVessel,listVessels,flag,version,type VesselInput} from './vessels';
import {saoPauloDate} from './sp-date';

const DENIED='Seu acesso não permite esta ação.';
const STALE='Outra pessoa alterou este cliente. Atualize a tela.';
const NOT_FOUND='Não encontrado.';
const ROLES:PortalRole[]=['solicitante','aprovador','financeiro','leitor'];
const USER_COLS='id,org_id,name,email,role,active,mfa_method,totp_confirmed,failed_attempts,mfa_failed,locked_until,created_at,password_changed_at,last_login_at';

async function access(member:Member,lead=false){
 const a=await loadAccess(member);
 if(!(lead?isCommercialLead(a):canCommercial(a)))throw new AppError(DENIED,403);
 return a;
}
const actorOf=(m:Member):AuditActor=>({kind:'membro',id:m.id,name:m.name});
const role=(v:unknown)=>{if(!ROLES.includes(v as PortalRole))throw new AppError('Perfil de acesso inválido.');return v as PortalRole;};
const reason=(v:unknown)=>{const s=text(v,300);if(s.length<5)throw new AppError('Informe o motivo (mínimo de 5 caracteres).');return s;};
const idOf=(v:unknown,label:string)=>{const s=required(v,label,80);return s;};
/** Base confiável dos links (APP_URL; fora da produção, a origem da requisição). Sem ela, nada é gerado. */
const linkBase=(origin:string)=>{if(!origin)throw new AppError('Endereço do portal não configurado no servidor (APP_URL). Fale com o suporte.',503);return origin;};

async function loadClient(ex:Executor,orgId:string){
 const c=await ex.first('SELECT org_id,status,suspended_reason,version FROM portal_clients WHERE org_id=?',orgId);
 if(!c)throw new AppError(NOT_FOUND,404);
 return c;
}
async function loadUser(ex:Executor,userId:string){
 const u=await ex.first('SELECT u.id,u.org_id,u.name,u.email,u.role,u.active,u.mfa_method,u.totp_confirmed,u.locked_until,u.failed_attempts,u.mfa_failed,(u.password_hash IS NOT NULL) has_password,c.status client_status FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.id=?',userId);
 if(!u)throw new AppError(NOT_FOUND,404);
 return u;
}
const publicUser=(u:Row)=>({name:u.name,email:u.email,role:u.role,active:u.active});

export async function commercialGet(path:string,url:URL,member:Member):Promise<unknown>{
 await access(member);
 if(path==='commercial/clients'){
  return await db().all("SELECT o.id org_id,o.name,o.acronym,COALESCE(c.status,'sem_portal') portal_status,c.version,(SELECT count(*)::int FROM portal_users u WHERE u.org_id=o.id) users FROM requester_orgs o LEFT JOIN portal_clients c ON c.org_id=o.id WHERE o.category='cliente' AND o.active=1 ORDER BY lower(o.name)");
 }
 if(path==='commercial/client'){
  const orgId=idOf(url.searchParams.get('org'),'Cliente');
  const client=await db().first('SELECT o.id org_id,o.name,o.acronym,c.status,c.suspended_reason,c.created_at,c.created_by_name,c.approved_at,c.approved_by_name,c.terms_version,c.terms_accepted_at,c.version FROM portal_clients c JOIN requester_orgs o ON o.id=c.org_id WHERE c.org_id=?',orgId);
  if(!client)throw new AppError(NOT_FOUND,404);
  const [users,projects,vessels,audits]=await Promise.all([
   db().all(`SELECT ${USER_COLS},(password_hash IS NOT NULL) has_password FROM portal_users WHERE org_id=? ORDER BY lower(name)`,orgId),
   db().all('SELECT id,name,cost_center,client_ref,active,created_at FROM client_projects WHERE org_id=? ORDER BY lower(name)',orgId),
   listVessels(db(),orgId,saoPauloDate()),
   db().all('SELECT id,actor_kind,actor_name,entity,entity_id,action,before,after,created_at FROM portal_audits WHERE org_id=? ORDER BY created_at DESC LIMIT 50',orgId),
  ]);
  return {client,users,projects,vessels,audits};
 }
 if(path==='commercial/terms'){
  const history=await db().all('SELECT version,created_at,created_by_name FROM portal_terms ORDER BY version DESC');
  const current=await db().first('SELECT version,body,created_at,created_by_name FROM portal_terms ORDER BY version DESC LIMIT 1');
  return {current,history};
 }
 throw new AppError('Página não encontrada.',404);
}

/** Envia o convite (ou o link de nova senha) por e-mail; sem envio disponível, devolve o link para entrega manual.
 *  O token nunca vai para a auditoria. */
async function deliverInvite(ex:Executor,m:Member,u:{id:string;org_id:string;name:string;email:string},token:string,origin:string,ip:string|null,purpose:'convite'|'senha'='convite'){
 const convite=purpose==='convite',link=`${origin}/portal/${convite?'convite':'senha'}/${token}`,mailer=portalMailer();
 let sent=false;
 if(mailer.available()){
  try{
   if(convite)await mailer.send(u.email,'Convite para o portal Nautilus',`Olá, ${u.name}.\n\nVocê foi convidado a acessar o portal Nautilus. Para definir sua senha, acesse:\n${link}\n\nO link vale por 7 dias e pode ser usado uma única vez.`,`portal-convite/${randomUUID()}`);
   else await mailer.send(u.email,'Nova senha do portal Nautilus',`Olá, ${u.name}.\n\nO Comercial da Nautilus gerou um link para você definir uma nova senha do portal:\n${link}\n\nO link vale por 1 hora e pode ser usado uma única vez. Se você não pediu, avise o Comercial.`,`portal-senha/${randomUUID()}`);
   sent=true;
  }catch{console.error(convite?'portal: falha ao enviar o e-mail de convite':'portal: falha ao enviar o e-mail de nova senha');}
 }
 const action=convite?(sent?'Convite enviado por e-mail':'Convite gerado para entrega manual'):(sent?'Link de nova senha enviado por e-mail':'Link de nova senha gerado para entrega manual');
 await portalAudit(ex,actorOf(m),{orgId:u.org_id,entity:'portal_user',entityId:u.id,action,ip});
 return sent?{userId:u.id,sent:true}:{userId:u.id,sent:false,link};
}

export async function commercialMutate(path:string,body:Row,member:Member,ip:string|null,origin:string):Promise<unknown>{
 const lead=path==='commercial/clients/approve'||path==='commercial/clients/suspend'||path==='commercial/clients/reactivate'||path==='commercial/terms/publish';
 await access(member,lead);
 const actor=actorOf(member),now=new Date().toISOString();

 if(path==='commercial/clients/create'){
  const orgId=idOf(body.orgId,'Cliente');
  return await db().tx(async tx=>{
   const org=await tx.first("SELECT id FROM requester_orgs WHERE id=? AND category='cliente' AND active=1",orgId);
   if(!org)throw new AppError('Escolha uma organização cliente ativa.');
   if(await tx.first('SELECT 1 FROM portal_clients WHERE org_id=?',orgId))throw new AppError('Este cliente já tem portal.');
   await tx.run("INSERT INTO portal_clients(org_id,status,created_at,created_by,created_by_name,version) VALUES(?,'em_analise',?,?,?,0)",orgId,now,member.id,member.name);
   await portalAudit(tx,actor,{orgId,entity:'portal_client',entityId:orgId,action:'Portal criado',after:{status:'em_analise'},ip});
   return {orgId,status:'em_analise',version:0};
  });
 }

 if(path==='commercial/clients/approve'||path==='commercial/clients/suspend'||path==='commercial/clients/reactivate'){
  const orgId=idOf(body.orgId,'Cliente'),v=version(body.version);
  const why=path==='commercial/clients/suspend'?reason(body.reason):'';
  return await db().tx(async tx=>{
   const before=await loadClient(tx,orgId);
   const from=path.endsWith('suspend')?'aprovado':path.endsWith('approve')?'em_analise':'suspenso';
   const to=path.endsWith('suspend')?'suspenso':'aprovado';
   if(before.status!==from)throw new AppError(STALE,409);
   const changed=path.endsWith('approve')
    ?await tx.run("UPDATE portal_clients SET status='aprovado',suspended_reason='',approved_at=?,approved_by=?,approved_by_name=?,version=version+1 WHERE org_id=? AND status=? AND version=?",now,member.id,member.name,orgId,from,v)
    :await tx.run('UPDATE portal_clients SET status=?,suspended_reason=?,version=version+1 WHERE org_id=? AND status=? AND version=?',to,why,orgId,from,v);
   if(changed!==1)throw new AppError(STALE,409);
   if(to==='suspenso')await endOrgSessions(tx,orgId);
   if(path.endsWith('approve')){
    const org=await tx.first('SELECT name FROM requester_orgs WHERE id=?',orgId);
    for(const u of await tx.all('SELECT id FROM portal_users WHERE org_id=? AND active=1',orgId))
     await tx.run('INSERT INTO portal_notifications(id,user_id,kind,title,body,link,created_at) VALUES(?,?,?,?,?,?,?)',randomUUID(),u.id,'cadastro_aprovado','Cadastro aprovado',`O cadastro de ${org?.name||'sua empresa'} foi aprovado.`,'',now);
   }
   await portalAudit(tx,actor,{orgId,entity:'portal_client',entityId:orgId,action:path.endsWith('approve')?'Cliente aprovado':path.endsWith('suspend')?'Cliente suspenso':'Cliente reativado',before:{status:before.status,suspended_reason:before.suspended_reason},after:{status:to,suspended_reason:why},ip});
   return {orgId,status:to,version:v+1};
  });
 }

 if(path==='commercial/users/invite'){
  linkBase(origin);
  const orgId=idOf(body.orgId,'Cliente'),name=required(body.name,'Nome',120),mail=normalizeEmail(body.email),r=role(body.role);
  const made=await db().tx(async tx=>{
   const c=await loadClient(tx,orgId);
   if(c.status!=='aprovado')throw new AppError('O convite só pode ser enviado para cliente aprovado.');
   if(await tx.first('SELECT 1 FROM portal_users WHERE email=?',mail))throw new AppError('Este e-mail já tem acesso ao portal.',409);
   const id=crypto.randomUUID();
   await tx.run('INSERT INTO portal_users(id,org_id,name,email,role,created_at,created_by) VALUES(?,?,?,?,?,?,?)',id,orgId,name,mail,r,now,member.id);
   const token=await createInvite(tx,id,'convite',member.id);
   await portalAudit(tx,actor,{orgId,entity:'portal_user',entityId:id,action:'Usuário convidado',after:{name,email:mail,role:r,active:1},ip});
   return {u:{id,org_id:orgId,name,email:mail},token};
  });
  return await deliverInvite(db(),member,made.u,made.token,origin,ip);
 }

 if(path==='commercial/users/reinvite'){
  linkBase(origin);
  const userId=idOf(body.userId,'Usuário');
  const made=await db().tx(async tx=>{
   const u=await loadUser(tx,userId);
   if(u.has_password)throw new AppError('Este usuário já ativou o acesso; use "Gerar link de nova senha".');
   if(u.client_status!=='aprovado'||!u.active)throw new AppError('O convite só pode ser reenviado para usuário ativo de cliente aprovado.');
   return {u:{id:u.id,org_id:u.org_id,name:u.name,email:u.email},token:await createInvite(tx,u.id,'convite',member.id)};
  });
  return await deliverInvite(db(),member,made.u,made.token,origin,ip);
 }

 // Link de nova senha gerado pelo Comercial (esqueceu a senha, inclusive sem e-mail no ambiente): só para quem já
 // ativou o acesso. Com e-mail, vai por e-mail; sem, volta o link para entrega manual. Vale 1 hora, uma vez.
 if(path==='commercial/users/password-link'){
  linkBase(origin);
  const userId=idOf(body.userId,'Usuário');
  const made=await db().tx(async tx=>{
   const u=await loadUser(tx,userId);
   if(u.client_status!=='aprovado'||!u.active)throw new AppError('O link de nova senha só pode ser gerado para usuário ativo de cliente aprovado.');
   if(!u.has_password)throw new AppError('Este usuário ainda não ativou o acesso; use "Reenviar convite".');
   return {u:{id:u.id,org_id:u.org_id,name:u.name,email:u.email},token:await createInvite(tx,u.id,'senha',member.id)};
  });
  return await deliverInvite(db(),member,made.u,made.token,origin,ip,'senha');
 }

 if(path==='commercial/users/update'){
  const userId=idOf(body.userId,'Usuário'),name=required(body.name,'Nome',120),r=role(body.role),active=flag(body.active);
  return await db().tx(async tx=>{
   const before=await loadUser(tx,userId);
   await tx.run('UPDATE portal_users SET name=?,role=?,active=? WHERE id=? AND org_id=?',name,r,active,userId,before.org_id);
   // Desativar encerra as sessões e vence os convites e links de senha abertos (não voltam a valer ao reativar).
   if(!active){
    await endUserSessions(tx,userId);
    await tx.run('UPDATE portal_invites SET expires_at=? WHERE user_id=? AND used_at IS NULL AND expires_at>?',now,userId,now);
   }
   await portalAudit(tx,actor,{orgId:before.org_id,entity:'portal_user',entityId:userId,action:'Usuário alterado',before:publicUser(before),after:{name,email:before.email,role:r,active},ip});
   return {ok:true};
  });
 }

 if(path==='commercial/users/reset-mfa'||path==='commercial/users/unlock'){
  const userId=idOf(body.userId,'Usuário'),isReset=path.endsWith('reset-mfa'),why=isReset?reason(body.reason):'';
  return await db().tx(async tx=>{
   const u=await loadUser(tx,userId);
   if(isReset){
    // totp_enroll_ok=1: sem e-mail no ambiente, o usuário cadastra um app novo no próximo acesso (até confirmá-lo).
    await tx.run("UPDATE portal_users SET totp_secret=NULL,totp_confirmed=0,mfa_method='email',totp_last_step=NULL,mfa_failed=0,totp_enroll_ok=1 WHERE id=? AND org_id=?",userId,u.org_id);
    await endUserSessions(tx,userId);
   }else await tx.run('UPDATE portal_users SET locked_until=NULL,failed_attempts=0,mfa_failed=0 WHERE id=? AND org_id=?',userId,u.org_id);
   await portalAudit(tx,actor,{orgId:u.org_id,entity:'portal_user',entityId:userId,action:isReset?'Autenticador redefinido':'Usuário desbloqueado',before:isReset?{mfa_method:u.mfa_method,totp_confirmed:u.totp_confirmed}:{locked_until:u.locked_until,failed_attempts:u.failed_attempts,mfa_failed:u.mfa_failed},after:isReset?{mfa_method:'email',totp_confirmed:0,reason:why}:{locked_until:null,failed_attempts:0,mfa_failed:0},ip});
   return {ok:true};
  });
 }

 if(path==='commercial/projects/save'){
  const orgId=idOf(body.orgId,'Cliente'),name=required(body.name,'Nome do projeto',120),costCenter=text(body.costCenter,60),clientRef=text(body.clientRef,120),active=flag(body.active);
  return await db().tx(async tx=>{
   await loadClient(tx,orgId);
   const cols='id,name,cost_center,client_ref,active';
   if(!body.id){
    const id=crypto.randomUUID();
    if(await tx.first('SELECT 1 FROM client_projects WHERE org_id=? AND lower(name)=lower(?)',orgId,name))throw new AppError('Já existe um projeto com este nome para este cliente.',409);
    await tx.run('INSERT INTO client_projects(id,org_id,name,cost_center,client_ref,active,created_at,created_by,created_by_name) VALUES(?,?,?,?,?,?,?,?,?)',id,orgId,name,costCenter,clientRef,active,now,member.id,member.name);
    await portalAudit(tx,actor,{orgId,entity:'client_project',entityId:id,action:'Projeto cadastrado',after:{name,cost_center:costCenter,client_ref:clientRef,active},ip});
    return {id};
   }
   const id=idOf(body.id,'Projeto');
   const before=await tx.first(`SELECT ${cols} FROM client_projects WHERE id=? AND org_id=?`,id,orgId);
   if(!before)throw new AppError(NOT_FOUND,404);
   if(await tx.first('SELECT 1 FROM client_projects WHERE org_id=? AND lower(name)=lower(?) AND id<>?',orgId,name,id))throw new AppError('Já existe um projeto com este nome para este cliente.',409);
   await tx.run('UPDATE client_projects SET name=?,cost_center=?,client_ref=?,active=? WHERE id=? AND org_id=?',name,costCenter,clientRef,active,id,orgId);
   await portalAudit(tx,actor,{orgId,entity:'client_project',entityId:id,action:'Projeto alterado',before,after:{id,name,cost_center:costCenter,client_ref:clientRef,active},ip});
   return {id};
  });
 }

 if(path==='commercial/vessels/save'){
  const orgId=idOf(body.orgId,'Cliente');
  return await db().tx(tx=>saveVessel(tx,orgId,body as unknown as VesselInput,actor,ip));
 }

 if(path==='commercial/terms/publish'){
  const text_=required(body.body,'Texto das condições gerais',50000);
  if(text_.length<20)throw new AppError('O texto das condições gerais é muito curto.');
  return await db().tx(async tx=>{
   const row=await tx.first<{version:number}>('INSERT INTO portal_terms(version,body,created_at,created_by,created_by_name) SELECT COALESCE(MAX(version),0)+1,?,?,?,? FROM portal_terms RETURNING version',text_,now,member.id,member.name);
   await portalAudit(tx,actor,{orgId:null,entity:'portal_terms',entityId:String(row!.version),action:'Condições gerais publicadas',after:{version:row!.version}, ip});
   return {version:row!.version};
  });
 }

 throw new AppError('Página não encontrada.',404);
}
