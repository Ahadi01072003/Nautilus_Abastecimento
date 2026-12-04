import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {db,type Executor} from './db';
import {AppError} from './domain';
import {hashPassword,verifyPassword,checkPasswordPolicy} from './auth';
import {normalizeEmail} from './portal-rules';
import {portalMailer} from './portal-mail';

export const PORTAL_COOKIE='nautilus_portal';
export const PORTAL_IDLE_MS=30*60_000;       // expira após 30 min sem uso
export const PORTAL_MAX_MS=12*3600_000;      // e no máximo 12 h após o login
export const INVITE_MS=7*86400_000;
export const RESET_MS=3600_000;
export const MAX_FAILED=5;
export const LOCK_MS=15*60_000;

export type PortalUser={id:string;org_id:string;name:string;email:string};
export type PortalSession={user:PortalUser;sessionId:string};

const INVALID_LOGIN='E-mail ou senha inválidos.';
const LOCKED='Acesso bloqueado temporariamente por tentativas inválidas. Aguarde 15 minutos e tente novamente.';
const INVALID_INVITE='Convite inválido ou vencido.';
const NO_EMAIL_RESET='Recuperação por e-mail indisponível. Peça um novo convite ao Comercial.';
const SESSION_GONE='Sua sessão terminou. Entre novamente.';

const nowIso=()=>new Date().toISOString();
const tokenId=(token:string)=>createHash('sha256').update(token).digest('hex');
const newToken=()=>randomBytes(32).toString('base64url');
/** Nome usado na política de senha: a parte do e-mail antes do @ (o e-mail inteiro se ela for curta demais). */
const policyName=(mail:string)=>{const local=mail.split('@')[0];return local.length>=3?local:mail;};

const USER_COLUMNS='u.id,u.org_id,u.name,u.email';
const toUser=(r:Record<string,unknown>):PortalUser=>({id:r.id as string,org_id:r.org_id as string,name:r.name as string,email:r.email as string});
/** Conta uma senha errada (login ou senha atual pedida com a sessão aberta). Ao chegar a MAX_FAILED bloqueia por
 *  LOCK_MS; com endSessions, encerra também todas as sessões do usuário (cookie roubado não segue tentando).
 *  Atômico e condicionado ao bloqueio: 0 linhas = já bloqueado. Devolve true quando bloqueado. */
async function passwordFailure(ex:Executor,userId:string,endSessions:boolean){
 const t=Date.now(),iso=new Date(t).toISOString();
 const r=await ex.first<{locked_until:string|null}>('UPDATE portal_users SET failed_attempts=CASE WHEN failed_attempts+1>=? THEN 0 ELSE failed_attempts+1 END,locked_until=CASE WHEN failed_attempts+1>=? THEN ? ELSE NULL END WHERE id=? AND (locked_until IS NULL OR locked_until<=?) RETURNING locked_until',
  MAX_FAILED,MAX_FAILED,new Date(t+LOCK_MS).toISOString(),userId,iso);
 if(r&&!r.locked_until)return false;
 if(endSessions)await endUserSessions(ex,userId);
 return true;
}
/** Senha atual pedida com a sessão aberta (trocar a senha). Errada conta para o bloqueio, como no login;
 *  no bloqueio, encerra todas as sessões e responde 423. Certa não zera o contador: só o login concluído zera. */
export async function checkCurrentPassword(s:PortalSession,password:unknown,_ip?:string|null){
 const row=await db().first<{password_hash:string|null;locked_until:string|null}>('SELECT password_hash,locked_until FROM portal_users WHERE id=? AND active=1',s.user.id);
 if(!row)throw new AppError(SESSION_GONE,401);
 const ok=typeof password==='string'&&await verifyPassword(password.slice(0,200),row.password_hash);
 if(row.locked_until&&row.locked_until>nowIso())throw new AppError(LOCKED,423);
 if(ok)return;
 if(await db().tx(tx=>passwordFailure(tx,s.user.id,true)))throw new AppError(LOCKED,423);
 throw new AppError('A senha atual não confere.');
}

export async function portalLogin(emailInput:unknown,passwordInput:unknown,_ip:string|null):Promise<{token:string}>{
 const raw=String(emailInput??'').trim().slice(0,260),password=typeof passwordInput==='string'?passwordInput.slice(0,200):'';
 if(!raw||!password)throw new AppError('Informe e-mail e senha.');
 let mail:string|null=null;try{mail=normalizeEmail(raw);}catch{mail=null;}
 const row=mail?await db().first(`SELECT ${USER_COLUMNS},u.active,u.password_hash,u.locked_until,c.active client_active FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.email=?`,mail):null;
 // Sempre calcula o hash, para não revelar pelo tempo quem existe.
 const ok=await verifyPassword(password,row?.password_hash);
 if(!row||!row.active||!row.client_active||!row.password_hash)throw new AppError(INVALID_LOGIN,401);
 const t=new Date(),iso=t.toISOString();
 if(row.locked_until&&row.locked_until>iso)throw new AppError(LOCKED,423);
 if(!ok){
  // Atômico e condicionado ao bloqueio: tentativas simultâneas não apagam um bloqueio vigente.
  // No login, o bloqueio não derruba a sessão já aberta do usuário (quem erra a senha na entrada não a tem).
  if(await db().tx(tx=>passwordFailure(tx,row.id,false)))throw new AppError(LOCKED,423);
  throw new AppError(INVALID_LOGIN,401);
 }
 const token=newToken();
 await db().tx(async tx=>{
  if(await tx.run('UPDATE portal_users SET failed_attempts=0,locked_until=NULL,last_login_at=? WHERE id=? AND (locked_until IS NULL OR locked_until<=?)',iso,row.id,iso)!==1)throw new AppError(LOCKED,423);
  await tx.run('DELETE FROM portal_sessions WHERE expires_at<?',iso);
  await tx.run('INSERT INTO portal_sessions(id,user_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)',tokenId(token),row.id,iso,new Date(t.valueOf()+PORTAL_IDLE_MS).toISOString(),iso);
 });
 return {token};
}

/** Sessão válida do portal, ou null. */
export async function portalSession(token:string|undefined):Promise<PortalSession|null>{
 if(!token||typeof token!=='string'||token.length>100)return null;
 const id=tokenId(token);
 const row=await db().first(`SELECT s.created_at session_created,s.expires_at,s.last_seen_at,${USER_COLUMNS},u.active,c.active client_active FROM portal_sessions s JOIN portal_users u ON u.id=s.user_id JOIN portal_clients c ON c.org_id=u.org_id WHERE s.id=?`,id);
 if(!row)return null;
 const t=Date.now(),created=Date.parse(row.session_created);
 if(!row.active||!row.client_active||row.expires_at<new Date(t).toISOString()||created+PORTAL_MAX_MS<t){
  await db().run('DELETE FROM portal_sessions WHERE id=?',id);return null;
 }
 // Renova a validade por inatividade no máximo a cada 5 minutos.
 if(Date.parse(row.last_seen_at)<t-300_000)await db().run('UPDATE portal_sessions SET last_seen_at=?,expires_at=? WHERE id=?',new Date(t).toISOString(),new Date(t+PORTAL_IDLE_MS).toISOString(),id);
 return {user:toUser(row),sessionId:id};
}

/** Sair: apaga a sessão do token. */
export async function portalLogout(token:string|undefined,_ip?:string|null){
 if(!token||typeof token!=='string'||token.length>100)return;
 await db().run('DELETE FROM portal_sessions WHERE id=?',tokenId(token));
}

export async function endUserSessions(ex:Executor,userId:string){
 await ex.run('DELETE FROM portal_sessions WHERE user_id=?',userId);
}
export async function endOrgSessions(ex:Executor,orgId:string){
 await ex.run('DELETE FROM portal_sessions WHERE user_id IN (SELECT id FROM portal_users WHERE org_id=?)',orgId);
}

/** Novo convite (ou link de senha): invalida os abertos do mesmo usuário e propósito e devolve o token. */
export async function createInvite(ex:Executor,userId:string,purpose:'convite'|'senha',createdBy:string|null):Promise<string>{
 const token=newToken(),t=new Date(),iso=t.toISOString();
 await ex.run('UPDATE portal_invites SET expires_at=? WHERE user_id=? AND purpose=? AND used_at IS NULL AND expires_at>?',iso,userId,purpose,iso);
 await ex.run('INSERT INTO portal_invites(id,user_id,purpose,expires_at,created_at,created_by) VALUES(?,?,?,?,?,?)',tokenId(token),userId,purpose,new Date(t.valueOf()+(purpose==='convite'?INVITE_MS:RESET_MS)).toISOString(),iso,createdBy);
 return token;
}

async function openInvite(ex:Executor,token:unknown){
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{20,100}$/.test(token))throw new AppError(INVALID_INVITE);
 const row=await ex.first("SELECT i.id,i.purpose,i.created_by,m.name created_by_name,u.id user_id,u.org_id,u.name,u.email,o.name org_name FROM portal_invites i JOIN portal_users u ON u.id=i.user_id JOIN requester_orgs o ON o.id=u.org_id LEFT JOIN members m ON m.id=i.created_by WHERE i.id=? AND i.used_at IS NULL AND i.expires_at>? AND u.active=1",tokenId(token),nowIso());
 if(!row)throw new AppError(INVALID_INVITE);
 return row as {id:string;purpose:'convite'|'senha';created_by:string|null;created_by_name:string|null;user_id:string;org_id:string;name:string;email:string;org_name:string};
}

export async function inviteInfo(token:unknown):Promise<{name:string;email:string;orgName:string;purpose:'convite'|'senha'}>{
 const i=await openInvite(db(),token);
 return {name:i.name,email:i.email,orgName:i.org_name,purpose:i.purpose};
}

export async function acceptInvite(token:unknown,passwordInput:unknown,_ip?:string|null):Promise<{email:string}>{
 const i=await openInvite(db(),token);
 const password=checkPasswordPolicy(passwordInput,policyName(i.email));
 const hash=await hashPassword(password);
 await db().tx(async tx=>{
  const iso=nowIso();
  if(await tx.run('UPDATE portal_invites SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?',iso,i.id,iso)!==1)throw new AppError(INVALID_INVITE);
  await tx.run('UPDATE portal_invites SET expires_at=? WHERE user_id=? AND used_at IS NULL AND expires_at>?',iso,i.user_id,iso);
  // Zera só os erros de senha; o bloqueio vigente continua.
  if(await tx.run('UPDATE portal_users SET password_hash=?,password_changed_at=?,failed_attempts=0 WHERE id=? AND active=1',hash,iso,i.user_id)!==1)throw new AppError(INVALID_INVITE);
  await endUserSessions(tx,i.user_id);
 });
 return {email:i.email};
}

export async function requestPasswordReset(emailInput:unknown,origin:string):Promise<{ok:true}>{
 const mailer=portalMailer();
 if(!mailer.available())throw new AppError(NO_EMAIL_RESET,409);
 const mail=normalizeEmail(emailInput);
 let base:string;
 try{const u=new URL(origin);if(u.protocol!=='https:'&&u.protocol!=='http:')throw new Error('protocol');base=u.origin;}
 catch{throw new AppError('Endereço do portal inválido.',500);}
 const user=await db().first<{id:string;org_id:string;name:string;email:string}>("SELECT u.id,u.org_id,u.name,u.email FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.email=? AND u.active=1 AND c.active=1",mail);
 // E-mail desconhecido recebe a mesma resposta: não revela quem tem cadastro.
 if(!user)return {ok:true};
 const token=await createInvite(db(),user.id,'senha',null);
 try{
  await mailer.send(user.email,'Nova senha do portal Nautilus',
   `Olá, ${user.name}.\n\nPara definir uma nova senha do portal Nautilus, acesse:\n${base}/portal/senha/${token}\n\nO link vale por 1 hora e pode ser usado uma única vez. Se você não pediu, ignore este e-mail.`,
   `portal-senha/${randomUUID()}`);
 }catch{console.error('portal: falha ao enviar o e-mail de recuperação de senha');}
 return {ok:true};
}

export async function changePortalPassword(s:PortalSession,current:unknown,next:unknown,ip:string|null=null):Promise<{ok:true}>{
 const row=await db().first<{id:string;email:string;active:number}>('SELECT id,email,active FROM portal_users WHERE id=?',s.user.id);
 if(!row?.active)throw new AppError(SESSION_GONE,401);
 await checkCurrentPassword(s,current,ip);
 const password=checkPasswordPolicy(next,policyName(row.email));
 if(password===current)throw new AppError('A nova senha deve ser diferente da atual.');
 const hash=await hashPassword(password);
 await db().tx(async tx=>{
  const iso=nowIso();
  // Zera só os erros de senha; um bloqueio vigente continua.
  await tx.run('UPDATE portal_users SET password_hash=?,password_changed_at=?,failed_attempts=0 WHERE id=?',hash,iso,row.id);
  // Outras sessões e links de senha abertos desta conta são encerrados.
  await tx.run('DELETE FROM portal_sessions WHERE user_id=? AND id<>?',row.id,s.sessionId);
  await tx.run("UPDATE portal_invites SET expires_at=? WHERE user_id=? AND purpose='senha' AND used_at IS NULL AND expires_at>?",iso,row.id,iso);
 });
 return {ok:true};
}
