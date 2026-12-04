import {randomBytes,createHash,timingSafeEqual,randomUUID} from 'node:crypto';
import {db,type Executor} from './db';
import {AppError} from './domain';
import {hashPassword,verifyPassword,checkPasswordPolicy} from './auth';
import {totpSecret,totpVerify,otpauthUri,totpQrSvg,sealSecret,openSecret,newCode,hashCode,maskEmail,normalizeEmail} from './portal-rules';
import {portalMailer} from './portal-mail';
import {portalAudit,type AuditActor} from './portal-audit';

export const PORTAL_COOKIE='nautilus_portal';
export const PORTAL_IDLE_MS=30*60_000;       // expira após 30 min sem uso
export const PORTAL_MAX_MS=12*3600_000;      // e no máximo 12 h após o login
export const MFA_PENDING_MS=10*60_000;       // sessão sem MFA vale só para o MFA, por até 10 min
export const INVITE_MS=7*86400_000;
export const RESET_MS=3600_000;
export const CODE_MS=10*60_000;
export const CODE_ATTEMPTS=5;
export const MAX_FAILED=5;
export const LOCK_MS=15*60_000;
export const CODE_SENDS=3;                   // códigos por e-mail por sessão pendente
export const MFA_MAX_FAILED=10;              // erros de MFA (e-mail ou app) até bloquear; só o MFA confirmado zera

export type PortalRole='solicitante'|'aprovador'|'financeiro'|'leitor';
export type PortalUser={id:string;org_id:string;name:string;email:string;role:PortalRole;mfa_method:'email'|'totp';totp_confirmed:number};
export type PortalSession={user:PortalUser;sessionId:string;mfaOk:boolean};
export type NextStep='mfa_email'|'mfa_totp'|'totp_enroll';

const INVALID_LOGIN='E-mail ou senha inválidos.';
const LOCKED='Acesso bloqueado temporariamente por tentativas inválidas. Aguarde 15 minutos e tente novamente.';
const INVALID_CODE='Código inválido ou vencido.';
const BLOCKED_CODE='Código bloqueado. Peça um novo.';
const INVALID_TOTP='Código inválido. Confira o app autenticador.';
const INVALID_INVITE='Convite inválido ou vencido.';
const NO_EMAIL_MFA='Envio de e-mail indisponível: use o app autenticador.';
const NO_EMAIL_RESET='Recuperação por e-mail indisponível. Peça um novo convite ao Comercial.';
const SESSION_GONE='Sua sessão terminou. Entre novamente.';
const NO_EMAIL_CONTACT='Código por e-mail indisponível. Fale com o Comercial da Nautilus.';
const SENDS_CAPPED='Limite de códigos atingido. Entre novamente.';

const nowIso=()=>new Date().toISOString();
const tokenId=(token:string)=>createHash('sha256').update(token).digest('hex');
const newToken=()=>randomBytes(32).toString('base64url');
const sameHex=(a:string,b:string)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const actorOf=(u:{id:string;name:string}):AuditActor=>({kind:'portal',id:u.id,name:u.name});
const SYSTEM:AuditActor={kind:'sistema',id:null,name:'Portal'};
/** Nome usado na política de senha: a parte do e-mail antes do @ (o e-mail inteiro se ela for curta demais). */
const policyName=(mail:string)=>{const local=mail.split('@')[0];return local.length>=3?local:mail;};

const USER_COLUMNS='u.id,u.org_id,u.name,u.email,u.role,u.mfa_method,u.totp_confirmed';
const toUser=(r:Record<string,unknown>):PortalUser=>({id:r.id as string,org_id:r.org_id as string,name:r.name as string,email:r.email as string,role:r.role as PortalRole,mfa_method:r.mfa_method as PortalUser['mfa_method'],totp_confirmed:Number(r.totp_confirmed)});
/** Usuário ativo de cliente aprovado, para os passos do MFA: recusa quem está bloqueado. */
async function mfaUser(id:string){
 const r=await db().first(`SELECT ${USER_COLUMNS},u.locked_until,u.last_login_at,u.totp_enroll_ok FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.id=? AND u.active=1 AND c.status='aprovado'`,id);
 if(!r)throw new AppError(SESSION_GONE,401);
 if(r.locked_until&&r.locked_until>nowIso())throw new AppError(LOCKED,423);
 return {user:toUser(r),enroll:{firstAccess:!r.last_login_at,allowed:r.totp_enroll_ok===1}};
}
type Enroll={firstAccess:boolean;allowed:boolean};
/** Sem envio de e-mail, só cadastra o app sem MFA confirmado quem nunca concluiu o MFA (primeiro acesso)
 *  ou quem teve o MFA redefinido pelo Comercial (totp_enroll_ok=1, até confirmar o app). */
const emailMfaStranded=(user:PortalUser,e:Enroll)=>user.mfa_method==='email'&&!user.totp_confirmed&&!e.firstAccess&&!e.allowed&&!portalMailer().available();
/** Conta um erro de MFA. Ao chegar a MFA_MAX_FAILED bloqueia o usuário por LOCK_MS, encerra as sessões pendentes e
 *  registra o bloqueio (uma vez, quando ele é gravado). Atômico: nunca grava por cima de um bloqueio ainda vigente.
 *  Devolve true quando o usuário está bloqueado. */
async function mfaFailure(ex:Executor,userId:string,ip:string|null){
 const t=Date.now(),iso=new Date(t).toISOString();
 const r=await ex.first<{locked_until:string|null;org_id:string}>('UPDATE portal_users SET mfa_failed=CASE WHEN mfa_failed+1>=? THEN 0 ELSE mfa_failed+1 END,locked_until=CASE WHEN mfa_failed+1>=? THEN ? ELSE locked_until END WHERE id=? AND (locked_until IS NULL OR locked_until<=?) RETURNING locked_until,org_id',
  MFA_MAX_FAILED,MFA_MAX_FAILED,new Date(t+LOCK_MS).toISOString(),userId,iso);
 if(r&&!(r.locked_until&&r.locked_until>iso))return false;
 await ex.run('DELETE FROM portal_sessions WHERE user_id=? AND mfa_ok=0',userId);
 if(r)await portalAudit(ex,SYSTEM,{orgId:r.org_id,entity:'portal_user',entityId:userId,action:'Acesso bloqueado por erros no MFA',after:{locked_until:r.locked_until,tentativas:MFA_MAX_FAILED},ip});
 return true;
}
/** Conta uma senha errada (login ou senha atual pedida com a sessão aberta). Ao chegar a MAX_FAILED bloqueia por
 *  LOCK_MS e registra o bloqueio uma vez; com endSessions, encerra também todas as sessões do usuário (cookie roubado
 *  não segue tentando). Atômico e condicionado ao bloqueio: 0 linhas = já bloqueado. Devolve true quando bloqueado. */
async function passwordFailure(ex:Executor,userId:string,ip:string|null,endSessions:boolean){
 const t=Date.now(),iso=new Date(t).toISOString();
 const r=await ex.first<{locked_until:string|null;org_id:string}>('UPDATE portal_users SET failed_attempts=CASE WHEN failed_attempts+1>=? THEN 0 ELSE failed_attempts+1 END,locked_until=CASE WHEN failed_attempts+1>=? THEN ? ELSE NULL END WHERE id=? AND (locked_until IS NULL OR locked_until<=?) RETURNING locked_until,org_id',
  MAX_FAILED,MAX_FAILED,new Date(t+LOCK_MS).toISOString(),userId,iso);
 if(r&&!r.locked_until)return false;
 if(endSessions)await endUserSessions(ex,userId);
 if(r)await portalAudit(ex,SYSTEM,{orgId:r.org_id,entity:'portal_user',entityId:userId,action:'Acesso bloqueado por senha errada',after:{locked_until:r.locked_until,tentativas:MAX_FAILED},ip});
 return true;
}
/** Senha atual pedida com a sessão aberta (trocar a senha, mudar o MFA). Errada conta para o bloqueio, como no login;
 *  no bloqueio, encerra todas as sessões e responde 423. Certa não zera o contador: só o login concluído zera. */
export async function checkCurrentPassword(s:PortalSession,password:unknown,ip:string|null){
 const row=await db().first<{password_hash:string|null;locked_until:string|null}>('SELECT password_hash,locked_until FROM portal_users WHERE id=? AND active=1',s.user.id);
 if(!row)throw new AppError(SESSION_GONE,401);
 const ok=typeof password==='string'&&await verifyPassword(password.slice(0,200),row.password_hash);
 if(row.locked_until&&row.locked_until>nowIso())throw new AppError(LOCKED,423);
 if(ok)return;
 if(await db().tx(tx=>passwordFailure(tx,s.user.id,ip,true)))throw new AppError(LOCKED,423);
 throw new AppError('A senha atual não confere.');
}

export function nextStep(user:PortalUser):NextStep{
 if(user.totp_confirmed)return 'mfa_totp';
 if(user.mfa_method==='email'&&portalMailer().available())return 'mfa_email';
 return 'totp_enroll';
}

export async function portalLogin(emailInput:unknown,passwordInput:unknown,ip:string|null):Promise<{token:string;next:NextStep}>{
 const raw=String(emailInput??'').trim().slice(0,260),password=typeof passwordInput==='string'?passwordInput.slice(0,200):'';
 if(!raw||!password)throw new AppError('Informe e-mail e senha.');
 let mail:string|null=null;try{mail=normalizeEmail(raw);}catch{mail=null;}
 const row=mail?await db().first(`SELECT ${USER_COLUMNS},u.active,u.password_hash,u.locked_until,u.last_login_at,u.totp_enroll_ok,c.status FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.email=?`,mail):null;
 // Sempre calcula o hash, para não revelar pelo tempo quem existe.
 const ok=await verifyPassword(password,row?.password_hash);
 if(!row||!row.active||row.status!=='aprovado'||!row.password_hash)throw new AppError(INVALID_LOGIN,401);
 const t=new Date(),iso=t.toISOString();
 if(row.locked_until&&row.locked_until>iso)throw new AppError(LOCKED,423);
 if(!ok){
  // Atômico e condicionado ao bloqueio: tentativas simultâneas não apagam um bloqueio vigente.
  // No login, o bloqueio não derruba a sessão já aberta do usuário (quem erra a senha na entrada não a tem).
  if(await db().tx(tx=>passwordFailure(tx,row.id,ip,false)))throw new AppError(LOCKED,423);
  throw new AppError(INVALID_LOGIN,401);
 }
 const user=toUser(row),next=nextStep(user),token=newToken();
 if(next==='totp_enroll'&&emailMfaStranded(user,{firstAccess:!row.last_login_at,allowed:row.totp_enroll_ok===1}))throw new AppError(NO_EMAIL_CONTACT,409);
 await db().tx(async tx=>{
  // O contador do MFA (mfa_failed) não é zerado pela senha certa; o bloqueio vigente também não.
  if(await tx.run('UPDATE portal_users SET failed_attempts=0,locked_until=NULL WHERE id=? AND (locked_until IS NULL OR locked_until<=?)',user.id,iso)!==1)throw new AppError(LOCKED,423);
  await tx.run('DELETE FROM portal_sessions WHERE expires_at<?',iso);
  await tx.run('INSERT INTO portal_sessions(id,user_id,created_at,expires_at,last_seen_at,mfa_ok) VALUES(?,?,?,?,?,0)',tokenId(token),user.id,iso,new Date(t.valueOf()+PORTAL_IDLE_MS).toISOString(),iso);
  await portalAudit(tx,actorOf(user),{orgId:user.org_id,entity:'portal_user',entityId:user.id,action:'Login',after:{next},ip});
 });
 return {token,next};
}

/** Sessão válida do portal, ou null. Sem MFA confirmado só vale com allowPendingMfa, e por até MFA_PENDING_MS. */
export async function portalSession(token:string|undefined,opts:{allowPendingMfa?:boolean}={}):Promise<PortalSession|null>{
 if(!token||typeof token!=='string'||token.length>100)return null;
 const id=tokenId(token);
 const row=await db().first(`SELECT s.created_at session_created,s.expires_at,s.last_seen_at,s.mfa_ok,${USER_COLUMNS},u.active,c.status FROM portal_sessions s JOIN portal_users u ON u.id=s.user_id JOIN portal_clients c ON c.org_id=u.org_id WHERE s.id=?`,id);
 if(!row)return null;
 const t=Date.now(),created=Date.parse(row.session_created),mfaOk=row.mfa_ok===1;
 if(!row.active||row.status!=='aprovado'||row.expires_at<new Date(t).toISOString()||created+PORTAL_MAX_MS<t||(!mfaOk&&created+MFA_PENDING_MS<t)){
  await db().run('DELETE FROM portal_sessions WHERE id=?',id);return null;
 }
 if(!mfaOk&&!opts.allowPendingMfa)return null;
 // Renova a validade por inatividade no máximo a cada 5 minutos.
 if(Date.parse(row.last_seen_at)<t-300_000)await db().run('UPDATE portal_sessions SET last_seen_at=?,expires_at=? WHERE id=?',new Date(t).toISOString(),new Date(t+PORTAL_IDLE_MS).toISOString(),id);
 return {user:toUser(row),sessionId:id,mfaOk};
}

/** Grava o MFA confirmado, dentro da transação do código, e troca o token: a sessão segue com um id novo
 *  (mesmo início, para o limite de 12 h) e a linha antiga é apagada, então o token de antes do MFA não vale mais.
 *  Lança (e desfaz a transação inteira) se o usuário estiver bloqueado agora, mesmo que a checagem inicial de
 *  mfaUser tenha passado, ou se a sessão já não existir. Devolve o token novo, que a rota grava no cookie. */
async function markMfa(tx:Executor,s:PortalSession,user:PortalUser,method:'email'|'totp',ip:string|null,t:string):Promise<string>{
 // Acesso concluído: zera os erros de MFA e marca o último acesso. Condicionado ao bloqueio, antes de liberar a sessão.
 if(await tx.run('UPDATE portal_users SET mfa_failed=0,last_login_at=? WHERE id=? AND (locked_until IS NULL OR locked_until<=?)',t,user.id,t)!==1)throw new AppError(LOCKED,423);
 const token=newToken();
 const moved=await tx.first(`INSERT INTO portal_sessions(id,user_id,created_at,expires_at,last_seen_at,mfa_ok,mfa_at,mfa_sends)
  SELECT ?,user_id,created_at,?,?,1,COALESCE(mfa_at,?),mfa_sends FROM portal_sessions WHERE id=? RETURNING id`,
  tokenId(token),new Date(Date.parse(t)+PORTAL_IDLE_MS).toISOString(),t,t,s.sessionId);
 if(!moved)throw new AppError(SESSION_GONE,401);
 await tx.run('DELETE FROM portal_sessions WHERE id=?',s.sessionId);
 await portalAudit(tx,actorOf(user),{orgId:user.org_id,entity:'portal_user',entityId:user.id,action:'MFA confirmado',after:{metodo:method},ip});
 return token;
}

export async function sendLoginCode(s:PortalSession):Promise<{sentTo:string}>{
 const mailer=portalMailer();
 if(!mailer.available())throw new AppError(NO_EMAIL_MFA,409);
 const {user}=await mfaUser(s.user.id);
 if(nextStep(user)!=='mfa_email')throw new AppError('Use o app autenticador para confirmar o acesso.',409);
 const code=newCode(),t=new Date(),iso=t.toISOString();
 const result=await db().tx(async tx=>{
  // No máximo CODE_SENDS códigos por sessão pendente; passou disso, a sessão é encerrada.
  if(!await tx.first('UPDATE portal_sessions SET mfa_sends=mfa_sends+1 WHERE id=? AND mfa_ok=0 AND mfa_sends<? RETURNING mfa_sends',s.sessionId,CODE_SENDS)){
   const session=await tx.first<{mfa_ok:number}>('SELECT mfa_ok FROM portal_sessions WHERE id=?',s.sessionId);
   if(!session)return 'gone' as const;
   if(session.mfa_ok)return 'done' as const;
   await tx.run('DELETE FROM portal_sessions WHERE id=?',s.sessionId);
   return 'capped' as const;
  }
  // Um código vivo por sessão. Reenviar troca o código, mas mantém as tentativas de um código ainda válido.
  const row=await tx.first<{attempts:number}>(`INSERT INTO portal_mfa_codes(session_id,code_hash,expires_at,attempts,created_at) VALUES(?,?,?,0,?)
  ON CONFLICT(session_id) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,created_at=excluded.created_at,used_at=NULL,
  attempts=CASE WHEN portal_mfa_codes.used_at IS NULL AND portal_mfa_codes.expires_at>excluded.created_at THEN portal_mfa_codes.attempts ELSE 0 END
  RETURNING attempts`,s.sessionId,hashCode(code,s.sessionId),new Date(t.valueOf()+CODE_MS).toISOString(),iso);
  return row&&row.attempts>=CODE_ATTEMPTS?'blocked' as const:'ok' as const;
 });
 if(result==='gone')throw new AppError(SESSION_GONE,401);
 if(result==='done')throw new AppError('O acesso já foi confirmado.',409);
 if(result==='capped')throw new AppError(SENDS_CAPPED,429);
 if(result==='blocked')throw new AppError(BLOCKED_CODE,429);
 await mailer.send(user.email,'Código de acesso ao portal Nautilus',
  `Seu código de acesso ao portal Nautilus é ${code}.\n\nEle vale por 10 minutos e pode ser usado uma única vez. Se não foi você que tentou entrar, ignore este e-mail e troque a sua senha.`,
  `portal-mfa/${randomUUID()}`);
 return {sentTo:maskEmail(user.email)};
}

export async function verifyLoginCode(s:PortalSession,code:unknown,ip:string|null):Promise<{ok:true;token:string}>{
 const given=String(code??'').trim();
 if(!/^\d{6}$/.test(given))throw new AppError(INVALID_CODE);
 const {user}=await mfaUser(s.user.id),iso=nowIso();
 // Erros dentro da transação desfariam a contagem: o resultado sai como valor e o erro é lançado depois.
 const result=await db().tx(async tx=>{
  const row=await tx.first<{code_hash:string;attempts:number}>('UPDATE portal_mfa_codes SET attempts=attempts+1 WHERE session_id=? AND used_at IS NULL AND expires_at>? AND attempts<? RETURNING code_hash,attempts',s.sessionId,iso,CODE_ATTEMPTS);
  if(!row)return 'invalid' as const;
  if(!sameHex(row.code_hash,hashCode(given,s.sessionId))){
   if(await mfaFailure(tx,user.id,ip))return 'locked' as const;
   if(row.attempts<CODE_ATTEMPTS)return 'invalid' as const;
   await tx.run('DELETE FROM portal_mfa_codes WHERE session_id=?',s.sessionId);
   return 'blocked' as const;
  }
  await tx.run('UPDATE portal_mfa_codes SET used_at=? WHERE session_id=?',iso,s.sessionId);
  return {token:await markMfa(tx,s,user,'email',ip,iso)};
 });
 if(result==='locked')throw new AppError(LOCKED,423);
 if(result==='blocked')throw new AppError(BLOCKED_CODE,429);
 if(typeof result!=='object')throw new AppError(INVALID_CODE);
 return {ok:true,token:result.token};
}

/** Passo TOTP aceito, ou null. Segredo ilegível (chave trocada ou valor adulterado) conta como código inválido. */
function totpStep(sealed:string,code:unknown,lastStep:number|null):number|null{
 let secret:string;
 try{secret=openSecret(sealed);}catch{console.error('portal: segredo do autenticador ilegível');return null;}
 return totpVerify(secret,String(code??''),Date.now(),lastStep);
}
/** Código do app errado: conta para o bloqueio do MFA e sempre termina em erro (400, ou 423 ao bloquear). */
async function totpFailure(userId:string,ip:string|null):Promise<never>{
 if(await db().tx(tx=>mfaFailure(tx,userId,ip)))throw new AppError(LOCKED,423);
 throw new AppError(INVALID_TOTP);
}
/** Cadastrar o app só com MFA já confirmado, ou quando ele é o próximo passo obrigatório. Nunca substitui um app já ativo. */
function canEnroll(s:PortalSession,user:PortalUser,e:Enroll){
 if(user.totp_confirmed)throw new AppError('O app autenticador já está configurado.',409);
 if(!s.mfaOk&&emailMfaStranded(user,e))throw new AppError(NO_EMAIL_CONTACT,409);
 if(!s.mfaOk&&nextStep(user)!=='totp_enroll')throw new AppError('Confirme o acesso pelo código enviado por e-mail.',409);
}

export async function startTotp(s:PortalSession,ip:string|null):Promise<{secret:string;uri:string;qrSvg:string}>{
 const {user,enroll}=await mfaUser(s.user.id);
 canEnroll(s,user,enroll);
 const secret=totpSecret(),uri=otpauthUri(secret,user.email),sealed=sealSecret(secret);
 const n=await db().tx(async tx=>{
  if(await tx.run('UPDATE portal_users SET totp_secret=?,totp_last_step=NULL WHERE id=? AND totp_confirmed=0',sealed,user.id)!==1)return 0;
  await portalAudit(tx,actorOf(user),{orgId:user.org_id,entity:'portal_user',entityId:user.id,action:'Cadastro do app iniciado',ip});
  return 1;
 });
 if(n!==1)throw new AppError('O app autenticador já está configurado.',409);
 return {secret,uri,qrSvg:await totpQrSvg(uri)};
}

export async function confirmTotp(s:PortalSession,code:unknown,ip:string|null):Promise<{ok:true;token:string}>{
 const {user,enroll}=await mfaUser(s.user.id);
 canEnroll(s,user,enroll);
 const row=await db().first<{totp_secret:string|null;totp_last_step:number|null}>('SELECT totp_secret,totp_last_step FROM portal_users WHERE id=?',user.id);
 if(!row?.totp_secret)throw new AppError('Gere o QR code do app autenticador antes de confirmar.',409);
 const step=totpStep(row.totp_secret,code,row.totp_last_step);
 if(step===null)return totpFailure(user.id,ip);
 const iso=nowIso();
 const result=await db().tx(async tx=>{
  // App ativo: a liberação dada pelo Comercial (totp_enroll_ok) acaba aqui.
  const n=await tx.run("UPDATE portal_users SET totp_confirmed=1,mfa_method='totp',totp_last_step=?,totp_enroll_ok=0 WHERE id=? AND totp_secret=? AND totp_confirmed=0 AND (totp_last_step IS NULL OR totp_last_step<?)",step,user.id,row.totp_secret,step);
  if(n!==1)return 'invalid' as const;
  await portalAudit(tx,actorOf(user),{orgId:user.org_id,entity:'portal_user',entityId:user.id,action:'App autenticador ativado',ip});
  return {token:await markMfa(tx,s,user,'totp',ip,iso)};
 });
 if(typeof result!=='object')throw new AppError(INVALID_TOTP);
 return {ok:true,token:result.token};
}

export async function verifyTotp(s:PortalSession,code:unknown,ip:string|null):Promise<{ok:true;token:string}>{
 const {user}=await mfaUser(s.user.id);
 const row=await db().first<{totp_secret:string|null;totp_confirmed:number;totp_last_step:number|null}>('SELECT totp_secret,totp_confirmed,totp_last_step FROM portal_users WHERE id=?',user.id);
 if(!row?.totp_confirmed||!row.totp_secret)throw new AppError('O app autenticador não está configurado.',409);
 const step=totpStep(row.totp_secret,code,row.totp_last_step);
 if(step===null)return totpFailure(user.id,ip);
 const iso=nowIso();
 const result=await db().tx(async tx=>{
  // Atualização condicional: duas requisições com o mesmo código não passam juntas.
  const n=await tx.run('UPDATE portal_users SET totp_last_step=? WHERE id=? AND totp_confirmed=1 AND (totp_last_step IS NULL OR totp_last_step<?)',step,user.id,step);
  if(n!==1)return 'invalid' as const;
  return {token:await markMfa(tx,s,user,'totp',ip,iso)};
 });
 if(typeof result!=='object')throw new AppError(INVALID_TOTP);
 return {ok:true,token:result.token};
}

/** Sair: apaga a sessão do token e registra o logout (só quando havia sessão). */
export async function portalLogout(token:string|undefined,ip:string|null){
 if(!token||typeof token!=='string'||token.length>100)return;
 await db().tx(async tx=>{
  const u=await tx.first<{id:string;org_id:string;name:string}>('WITH gone AS (DELETE FROM portal_sessions WHERE id=? RETURNING user_id) SELECT u.id,u.org_id,u.name FROM gone JOIN portal_users u ON u.id=gone.user_id',tokenId(token));
  if(u)await portalAudit(tx,actorOf(u),{orgId:u.org_id,entity:'portal_user',entityId:u.id,action:'Logout',ip});
 });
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

export async function acceptInvite(token:unknown,passwordInput:unknown,ip:string|null):Promise<{email:string}>{
 const i=await openInvite(db(),token);
 const password=checkPasswordPolicy(passwordInput,policyName(i.email));
 const hash=await hashPassword(password);
 await db().tx(async tx=>{
  const iso=nowIso();
  if(await tx.run('UPDATE portal_invites SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?',iso,i.id,iso)!==1)throw new AppError(INVALID_INVITE);
  await tx.run('UPDATE portal_invites SET expires_at=? WHERE user_id=? AND used_at IS NULL AND expires_at>?',iso,i.user_id,iso);
  // Zera só os erros de senha: o bloqueio vigente (locked_until, também usado pelo MFA) e os erros do MFA continuam.
  if(await tx.run('UPDATE portal_users SET password_hash=?,password_changed_at=?,failed_attempts=0 WHERE id=? AND active=1',hash,iso,i.user_id)!==1)throw new AppError(INVALID_INVITE);
  await endUserSessions(tx,i.user_id);
  // Quem gerou o link: um membro do Comercial (convite ou link de nova senha) ou o próprio portal (recuperação por e-mail).
  await portalAudit(tx,actorOf({id:i.user_id,name:i.name}),{orgId:i.org_id,entity:'portal_user',entityId:i.user_id,
   action:i.purpose==='convite'?'Convite aceito':'Senha redefinida por link',
   after:{link:i.purpose,created_by:i.created_by,created_by_name:i.created_by_name??(i.created_by?null:'Recuperação de senha pelo portal')},ip});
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
 const user=await db().first<{id:string;org_id:string;name:string;email:string}>("SELECT u.id,u.org_id,u.name,u.email FROM portal_users u JOIN portal_clients c ON c.org_id=u.org_id WHERE u.email=? AND u.active=1 AND c.status='aprovado'",mail);
 // E-mail desconhecido recebe a mesma resposta: não revela quem tem cadastro.
 if(!user)return {ok:true};
 const token=await db().tx(async tx=>{
  const value=await createInvite(tx,user.id,'senha',null);
  await portalAudit(tx,{kind:'sistema',id:null,name:'Portal'},{orgId:user.org_id,entity:'portal_user',entityId:user.id,action:'Recuperação de senha solicitada'});
  return value;
 });
 try{
  await mailer.send(user.email,'Nova senha do portal Nautilus',
   `Olá, ${user.name}.\n\nPara definir uma nova senha do portal Nautilus, acesse:\n${base}/portal/senha/${token}\n\nO link vale por 1 hora e pode ser usado uma única vez. Se você não pediu, ignore este e-mail.`,
   `portal-senha/${randomUUID()}`);
 }catch{console.error('portal: falha ao enviar o e-mail de recuperação de senha');}
 return {ok:true};
}

export async function changePortalPassword(s:PortalSession,current:unknown,next:unknown,ip:string|null):Promise<{ok:true}>{
 if(!s.mfaOk)throw new AppError('Confirme o acesso antes de trocar a senha.',401);
 const row=await db().first<{id:string;org_id:string;name:string;email:string;active:number}>('SELECT id,org_id,name,email,active FROM portal_users WHERE id=?',s.user.id);
 if(!row?.active)throw new AppError(SESSION_GONE,401);
 await checkCurrentPassword(s,current,ip);
 const password=checkPasswordPolicy(next,policyName(row.email));
 if(password===current)throw new AppError('A nova senha deve ser diferente da atual.');
 const hash=await hashPassword(password);
 await db().tx(async tx=>{
  const iso=nowIso();
  // Zera só os erros de senha; um bloqueio vigente e os erros do MFA continuam.
  await tx.run('UPDATE portal_users SET password_hash=?,password_changed_at=?,failed_attempts=0 WHERE id=?',hash,iso,row.id);
  // Outras sessões e links de senha abertos desta conta são encerrados.
  await tx.run('DELETE FROM portal_sessions WHERE user_id=? AND id<>?',row.id,s.sessionId);
  await tx.run("UPDATE portal_invites SET expires_at=? WHERE user_id=? AND purpose='senha' AND used_at IS NULL AND expires_at>?",iso,row.id,iso);
  await portalAudit(tx,actorOf(row),{orgId:row.org_id,entity:'portal_user',entityId:row.id,action:'Senha alterada',ip});
 });
 return {ok:true};
}
