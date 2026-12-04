import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,portalLogout,sendLoginCode,verifyLoginCode,startTotp,confirmTotp,verifyTotp,createInvite,inviteInfo,acceptInvite,requestPasswordReset,changePortalPassword,MFA_MAX_FAILED,MAX_FAILED,CODE_SENDS} from '../lib/portal-auth';
import {totpCode} from '../lib/portal-rules';
import type {Database} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let mailOn=true;
let sent:{to:string;subject:string;body:string}[]=[];
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>mailOn,send:async(to,subject,body)=>{sent.push({to,subject,body});}});
});
after(async()=>{setPortalMailer(null);await ctx.drop();});
beforeEach(()=>{mailOn=true;sent=[];});

const rejects=(promise:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(promise,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const lastCode=()=>{const m=sent.at(-1)?.body.match(/\b(\d{6})\b/);assert.ok(m,'código no e-mail');return m[1];};
const wrong=(code:string)=>code==='000000'?'111111':'000000';
const ago=(ms:number)=>new Date(Date.now()-ms).toISOString();

// Ana (ana@cliente.com) é usada em mais de um teste; o e-mail é único no banco.
let anaUser:{id:string;email:string;password:string}|null=null;
async function ana(){
 if(!anaUser){const {orgId}=await addPortalClient(db);anaUser=await addPortalUser(db,orgId,{email:'ana@cliente.com'});}
 return anaUser;
}
/** Login completo com o código por e-mail. O MFA troca o token: devolve o novo. */
async function signIn(mail:string,password:string){
 const login=await portalLogin(mail,password,null);
 const pending=(await portalSession(login.token,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 const {token}=await verifyLoginCode(pending,lastCode(),null);
 return {token,s:(await portalSession(token))!};
}

/** Usuário com app autenticador já ativado (primeiro acesso sem e-mail). Devolve o segredo. */
async function withTotp(){
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const before=mailOn;mailOn=false;
 const {token}=await portalLogin(u.email,u.password,null);
 const s=(await portalSession(token,{allowPendingMfa:true}))!;
 const {secret}=await startTotp(s,null);
 await confirmTotp(s,totpCode(secret,Math.floor(Date.now()/30000)),null);
 mailOn=before;
 return {...u,orgId,secret};
}
/** Código de 6 dígitos que não vale em nenhum passo próximo. */
const wrongTotp=(secret:string)=>{
 const step=Math.floor(Date.now()/30000),valid=new Set([-2,-1,0,1,2].map(d=>totpCode(secret,step+d)));
 for(let i=0;;i++){const c=String(i).padStart(6,'0');if(!valid.has(c))return c;}
};
const pendingLogin=async(mail:string,password:string)=>{
 const {token}=await portalLogin(mail,password,null);
 return {token,s:(await portalSession(token,{allowPendingMfa:true}))!};
};

test('convite define a senha e não vale de novo',async()=>{
 const {orgId,memberId}=await addPortalClient(db,{name:'Navegação Convite'});
 const u=await addPortalUser(db,orgId,{password:null});
 const old=await createInvite(db,u.id,'convite',memberId);
 const token=await createInvite(db,u.id,'convite',memberId);
 assert.deepEqual(await inviteInfo(token),{name:'Pessoa '+u.email.split('@')[0],email:u.email,orgName:'Navegação Convite',purpose:'convite'});
 assert.deepEqual(await acceptInvite(token,'Barco2026x',null),{email:u.email});
 await rejects(acceptInvite(token,'Barco2026y',null),400,/convite inválido ou vencido/i);
 await rejects(acceptInvite(old,'Barco2026y',null),400,/convite inválido ou vencido/i);
 assert.equal((await portalLogin(u.email,'Barco2026x',null)).next,'mfa_email');
});

test('convite vencido não vale',async()=>{
 const {orgId,memberId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId,{password:null});
 const token=await createInvite(db,u.id,'convite',memberId);
 await db.run('UPDATE portal_invites SET expires_at=? WHERE user_id=?',ago(60_000),u.id);
 await rejects(acceptInvite(token,'Barco2026x',null),400,/convite inválido ou vencido/i);
 await rejects(inviteInfo(token),400,/convite inválido ou vencido/i);
});

test('login aceita e-mail com maiúsculas e espaços',async()=>{
 await ana();
 const r=await portalLogin(' ANA@Cliente.com ','Barco2026x',null);
 assert.equal(r.next,'mfa_email');
 assert.ok(r.token.length>=40);
});

test('login recusa cliente não aprovado e bloqueia na 5ª senha errada',async()=>{
 const pending=await addPortalClient(db,{status:'em_analise'});
 const p=await addPortalUser(db,pending.orgId);
 await rejects(portalLogin(p.email,p.password,null),401,/^E-mail ou senha inválidos\.$/);
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 for(let i=0;i<4;i++)await rejects(portalLogin(u.email,'Errada2026',null),401,/^E-mail ou senha inválidos\.$/);
 await rejects(portalLogin(u.email,'Errada2026',null),423,/15 minutos/);
 await rejects(portalLogin(u.email,u.password,null),423,/15 minutos/);
});

test('sessão sem MFA não acessa o portal',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token}=await portalLogin(u.email,u.password,null);
 assert.equal(await portalSession(token),null);
 const s=await portalSession(token,{allowPendingMfa:true});
 assert.equal(s?.mfaOk,false);
 assert.equal(s?.user.email,u.email);
 // Depois de MFA_PENDING_MS a sessão pendente não vale nem para o MFA.
 await db.run('UPDATE portal_sessions SET created_at=? WHERE id=?',ago(11*60_000),s!.sessionId);
 assert.equal(await portalSession(token,{allowPendingMfa:true}),null);
});

test('código por e-mail: uma vez, 10 min, 5 tentativas',async()=>{
 const u=await ana();
 const {token}=await portalLogin(u.email,u.password,null);
 const s=(await portalSession(token,{allowPendingMfa:true}))!;
 assert.deepEqual(await sendLoginCode(s),{sentTo:'an***@cliente.com'});
 assert.equal(sent[0].to,'ana@cliente.com');
 const first=lastCode();
 for(let i=0;i<4;i++)await rejects(verifyLoginCode(s,wrong(first),null),400);
 await rejects(verifyLoginCode(s,wrong(first),null),429,/^Código bloqueado\. Peça um novo\.$/);
 await rejects(verifyLoginCode(s,first,null),400);
 await sendLoginCode(s);
 const code=lastCode();
 const ok=await verifyLoginCode(s,code,null);
 assert.equal(ok.ok,true);
 assert.equal((await portalSession(ok.token))?.mfaOk,true);
 assert.equal(await portalSession(token,{allowPendingMfa:true}),null);
 await rejects(verifyLoginCode(s,code,null),400);
 // Código vencido também não vale.
 const other=await portalLogin(u.email,u.password,null);
 const s2=(await portalSession(other.token,{allowPendingMfa:true}))!;
 await sendLoginCode(s2);
 await db.run('UPDATE portal_mfa_codes SET expires_at=? WHERE session_id=?',ago(1000),s2.sessionId);
 await rejects(verifyLoginCode(s2,lastCode(),null),400);
});

test('reenviar o código não zera as tentativas',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token}=await portalLogin(u.email,u.password,null);
 const s=(await portalSession(token,{allowPendingMfa:true}))!;
 await sendLoginCode(s);
 for(let i=0;i<3;i++)await rejects(verifyLoginCode(s,wrong(lastCode()),null),400);
 await sendLoginCode(s);
 await rejects(verifyLoginCode(s,wrong(lastCode()),null),400);
 await rejects(verifyLoginCode(s,wrong(lastCode()),null),429,/Código bloqueado/);
 await rejects(verifyLoginCode(s,lastCode(),null),400);
});

test('sem e-mail, o primeiro acesso exige o app autenticador',async()=>{
 mailOn=false;
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token,next}=await portalLogin(u.email,u.password,null);
 assert.equal(next,'totp_enroll');
 const s=(await portalSession(token,{allowPendingMfa:true}))!;
 await rejects(sendLoginCode(s),409,/^Envio de e-mail indisponível: use o app autenticador\.$/);
 const {secret,uri,qrSvg}=await startTotp(s,null);
 assert.match(uri,/^otpauth:\/\/totp\//);
 assert.match(qrSvg,/<svg/);
 const code=totpCode(secret,Math.floor(Date.now()/30000));
 const confirmed=await confirmTotp(s,code,null);
 assert.equal(confirmed.ok,true);
 const full=await portalSession(confirmed.token);
 assert.equal(full?.mfaOk,true);
 assert.equal(full?.user.mfa_method,'totp');
 assert.equal(full?.user.totp_confirmed,1);
 const again=await portalLogin(u.email,u.password,null);
 assert.equal(again.next,'mfa_totp');
 const s2=(await portalSession(again.token,{allowPendingMfa:true}))!;
 await rejects(verifyTotp(s2,code,null),400);
 assert.equal(await portalSession(again.token),null);
});

test('segredo TOTP fica cifrado no banco',async()=>{
 mailOn=false;
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token}=await portalLogin(u.email,u.password,null);
 const {secret}=await startTotp((await portalSession(token,{allowPendingMfa:true}))!,null);
 const row=await db.first<{totp_secret:string}>('SELECT totp_secret FROM portal_users WHERE id=?',u.id);
 assert.ok(row!.totp_secret.startsWith('v1.'));
 assert.ok(!row!.totp_secret.includes(secret));
});

test('sessão expira por inatividade e pelo máximo',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 assert.ok(a.s);
 await db.run('UPDATE portal_sessions SET last_seen_at=?,expires_at=? WHERE id=?',ago(31*60_000),ago(31*60_000),a.s.sessionId);
 assert.equal(await portalSession(a.token),null);
 const b=await signIn(u.email,u.password);
 assert.ok(b.s);
 await db.run('UPDATE portal_sessions SET created_at=? WHERE id=?',ago(12*3600_000+60_000),b.s.sessionId);
 assert.equal(await portalSession(b.token),null);
});

test('troca de senha encerra as outras sessões',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 const b=await signIn(u.email,u.password);
 await rejects(changePortalPassword(a.s,'Errada2026','Navio2027z',null),400,/senha atual/);
 assert.deepEqual(await changePortalPassword(a.s,u.password,'Navio2027z',null),{ok:true});
 assert.equal(await portalSession(b.token),null);
 assert.equal((await portalSession(a.token))?.mfaOk,true);
 await rejects(portalLogin(u.email,u.password,null),401);
 assert.equal((await portalLogin(u.email,'Navio2027z',null)).next,'mfa_email');
});

test('recuperação de senha não revela e-mail inexistente',async()=>{
 assert.deepEqual(await requestPasswordReset('ninguem@x.com','https://portal.test'),{ok:true});
 assert.equal(sent.length,0);
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 sent=[];
 assert.deepEqual(await requestPasswordReset(u.email.toUpperCase(),'https://portal.test'),{ok:true});
 assert.equal(sent.length,1);
 assert.equal(sent[0].to,u.email);
 const link=sent[0].body.match(/https:\/\/portal\.test\/portal\/senha\/([A-Za-z0-9_-]+)/);
 assert.ok(link,'link de redefinição');
 assert.equal((await inviteInfo(link[1])).purpose,'senha');
 await acceptInvite(link[1],'Ancora2028w',null);
 assert.equal(await portalSession(a.token),null); // redefinir encerra as sessões
 assert.equal((await portalLogin(u.email,'Ancora2028w',null)).next,'mfa_email');
 mailOn=false;
 await rejects(requestPasswordReset(u.email,'https://portal.test'),409,/^Recuperação por e-mail indisponível\. Peça um novo convite ao Comercial\.$/);
});

test('auditoria do login sem segredos',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token}=await portalLogin(u.email,u.password,'10.0.0.9');
 const s=(await portalSession(token,{allowPendingMfa:true}))!;
 await sendLoginCode(s);
 const code=lastCode();
 await verifyLoginCode(s,code,'10.0.0.9');
 const rows=await db.all('SELECT * FROM portal_audits WHERE actor_id=? ORDER BY created_at',u.id);
 const actions=rows.map(r=>r.action);
 assert.ok(actions.includes('Login'));
 assert.ok(actions.includes('MFA confirmado'));
 assert.ok(rows.every(r=>r.actor_kind==='portal'&&r.org_id===orgId));
 const all=JSON.stringify(rows);
 assert.ok(!all.includes(u.password));
 assert.ok(!all.includes(code));
 assert.ok(!all.includes(token));
});

test('senhas erradas em paralelo mantêm o bloqueio',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const results=await Promise.allSettled(Array.from({length:8},()=>portalLogin(u.email,'Errada2026',null)));
 const statuses=results.map(r=>r.status==='rejected'?(r.reason as {status:number}).status:200);
 assert.ok(statuses.every(x=>x===401||x===423),String(statuses));
 assert.ok(statuses.includes(423),String(statuses));
 const row=await db.first<{locked_until:string|null}>('SELECT locked_until FROM portal_users WHERE id=?',u.id);
 assert.ok(row!.locked_until&&row!.locked_until>new Date().toISOString(),'conta continua bloqueada');
 await rejects(portalLogin(u.email,u.password,null),423,/15 minutos/);
});

test('códigos TOTP errados bloqueiam o usuário e encerram a sessão pendente',async()=>{
 const u=await withTotp();
 const {token,s}=await pendingLogin(u.email,u.password);
 for(let i=1;i<MFA_MAX_FAILED;i++)await rejects(verifyTotp(s,wrongTotp(u.secret),null),400);
 await rejects(verifyTotp(s,wrongTotp(u.secret),null),423,/15 minutos/);
 assert.equal(await portalSession(token,{allowPendingMfa:true}),null);
 await rejects(portalLogin(u.email,u.password,null),423,/15 minutos/);
});

test('reenvio do código tem limite por sessão',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token,s}=await pendingLogin(u.email,u.password);
 for(let i=0;i<CODE_SENDS;i++)await sendLoginCode(s);
 assert.equal(sent.length,CODE_SENDS);
 await rejects(sendLoginCode(s),429,/Entre novamente/);
 assert.equal(sent.length,CODE_SENDS);
 assert.equal(await portalSession(token,{allowPendingMfa:true}),null);
});

test('novo login não zera o contador do MFA',async()=>{
 const u=await withTotp();
 const first=await pendingLogin(u.email,u.password);
 const half=Math.ceil(MFA_MAX_FAILED/2);
 for(let i=0;i<half;i++)await rejects(verifyTotp(first.s,wrongTotp(u.secret),null),400);
 const second=await pendingLogin(u.email,u.password); // senha certa não zera o contador do MFA
 for(let i=half+1;i<MFA_MAX_FAILED;i++)await rejects(verifyTotp(second.s,wrongTotp(u.secret),null),400);
 await rejects(verifyTotp(second.s,wrongTotp(u.secret),null),423);
 // Erros de código por e-mail também contam e só o MFA confirmado zera o contador.
 const {orgId}=await addPortalClient(db);
 const e=await addPortalUser(db,orgId);
 const a=await pendingLogin(e.email,e.password);
 await sendLoginCode(a.s);
 for(let i=0;i<3;i++)await rejects(verifyLoginCode(a.s,wrong(lastCode()),null),400);
 await verifyLoginCode(a.s,lastCode(),null);
 assert.equal((await db.first<{mfa_failed:number}>('SELECT mfa_failed FROM portal_users WHERE id=?',e.id))!.mfa_failed,0);
});

test('sem e-mail, só o primeiro acesso cadastra o app autenticador',async()=>{
 const {orgId}=await addPortalClient(db);
 const old=await addPortalUser(db,orgId);
 await signIn(old.email,old.password); // já entrou com o código por e-mail
 const pending=await pendingLogin(old.email,old.password); // sessão aberta antes de o e-mail cair
 mailOn=false;
 await rejects(portalLogin(old.email,old.password,null),409,/^Código por e-mail indisponível\. Fale com o Comercial da Nautilus\.$/);
 await rejects(startTotp(pending.s,null),409,/Fale com o Comercial/);
 const fresh=await addPortalUser(db,orgId);
 const {token,next}=await portalLogin(fresh.email,fresh.password,null);
 assert.equal(next,'totp_enroll');
 const s=(await portalSession(token,{allowPendingMfa:true}))!;
 const {secret}=await startTotp(s,null);
 const c=await confirmTotp(s,totpCode(secret,Math.floor(Date.now()/30000)),null);
 assert.equal((await portalSession(c.token))?.mfaOk,true);
});

test('MFA certo não passa com o usuário bloqueado',async()=>{
 const future='2999-01-01T00:00:00.000Z';
 const mfaOk=async(sessionId:string)=>(await db.first<{mfa_ok:number}>('SELECT mfa_ok FROM portal_sessions WHERE id=?',sessionId))?.mfa_ok;
 const t=await withTotp();
 const e=await (async()=>{const {orgId}=await addPortalClient(db);return addPortalUser(db,orgId);})();
 // 1) Sessão pendente aberta antes do bloqueio: código certo do app e do e-mail recebem 423.
 const pt=await pendingLogin(t.email,t.password);
 const pe=await pendingLogin(e.email,e.password);
 await sendLoginCode(pe.s);
 const emailCode=lastCode();
 await db.run('UPDATE portal_users SET locked_until=? WHERE id IN (?,?)',future,t.id,e.id);
 await rejects(verifyTotp(pt.s,totpCode(t.secret,Math.floor(Date.now()/30000)+1),null),423,/15 minutos/);
 await rejects(verifyLoginCode(pe.s,emailCode,null),423,/15 minutos/);
 await db.run('UPDATE portal_users SET locked_until=NULL WHERE id IN (?,?)',t.id,e.id);
 // 2) O bloqueio chega depois da checagem inicial (simulado por gatilho, na mesma transação do código):
 //    a gravação do sucesso tem de recusar e desfazer tudo.
 await db.run(`CREATE FUNCTION t_lock_user() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_TABLE_NAME='portal_users' THEN
   IF NEW.totp_last_step IS DISTINCT FROM OLD.totp_last_step THEN NEW.locked_until := '${future}'; END IF;
   RETURN NEW;
  END IF;
  UPDATE portal_users SET locked_until='${future}' WHERE id=(SELECT user_id FROM portal_sessions WHERE id=NEW.session_id);
  RETURN NEW;
 END $$`);
 await db.run(`CREATE TRIGGER t_lock_totp BEFORE UPDATE ON portal_users FOR EACH ROW WHEN (NEW.id='${t.id}') EXECUTE FUNCTION t_lock_user()`);
 await db.run(`CREATE TRIGGER t_lock_code AFTER UPDATE OF attempts ON portal_mfa_codes FOR EACH ROW EXECUTE FUNCTION t_lock_user()`);
 try{
  await rejects(verifyTotp(pt.s,totpCode(t.secret,Math.floor(Date.now()/30000)+1),null),423,/15 minutos/);
  await rejects(verifyLoginCode(pe.s,emailCode,null),423,/15 minutos/);
 }finally{
  await db.run('DROP TRIGGER t_lock_totp ON portal_users');
  await db.run('DROP TRIGGER t_lock_code ON portal_mfa_codes');
  await db.run('DROP FUNCTION t_lock_user()');
 }
 assert.equal(await mfaOk(pt.s.sessionId),0);
 assert.equal(await mfaOk(pe.s.sessionId),0);
 assert.equal(await portalSession(pt.token),null);
 assert.equal(await portalSession(pe.token),null);
});

test('MFA confirmado troca o token da sessão',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token:old}=await portalLogin(u.email,u.password,null);
 const pending=(await portalSession(old,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 const r=await verifyLoginCode(pending,lastCode(),null) as {ok:true;token?:string};
 assert.ok(r.token&&r.token!==old,'token novo');
 assert.equal(await portalSession(old,{allowPendingMfa:true}),null,'token antigo não vale mais');
 const s=(await portalSession(r.token))!;
 assert.equal(s.mfaOk,true);
 // App: confirmar o cadastro (primeiro acesso) e confirmar o acesso também trocam o token.
 mailOn=false;
 const f=await addPortalUser(db,orgId);
 const a=await pendingLogin(f.email,f.password);
 const {secret}=await startTotp(a.s,null);
 const c=await confirmTotp(a.s,totpCode(secret,Math.floor(Date.now()/30000)),null) as {ok:true;token?:string};
 assert.ok(c.token&&c.token!==a.token);
 assert.equal(await portalSession(a.token,{allowPendingMfa:true}),null);
 assert.equal((await portalSession(c.token))?.mfaOk,true);
 const b=await pendingLogin(f.email,f.password);
 const v=await verifyTotp(b.s,totpCode(secret,Math.floor(Date.now()/30000)+1),null) as {ok:true;token?:string};
 assert.ok(v.token&&v.token!==b.token);
 assert.equal(await portalSession(b.token,{allowPendingMfa:true}),null);
 assert.equal((await portalSession(v.token))?.mfaOk,true);
});

test('redefinir a senha não tira o bloqueio do MFA',async()=>{
 const u=await withTotp();
 const {s}=await pendingLogin(u.email,u.password);
 for(let i=1;i<MFA_MAX_FAILED;i++)await rejects(verifyTotp(s,wrongTotp(u.secret),null),400);
 await rejects(verifyTotp(s,wrongTotp(u.secret),null),423);
 const before=await db.first<{locked_until:string;mfa_failed:number}>('SELECT locked_until,mfa_failed FROM portal_users WHERE id=?',u.id);
 const link=await createInvite(db,u.id,'senha',null);
 await acceptInvite(link,'Ancora2029q',null);
 const after=await db.first<{locked_until:string;mfa_failed:number}>('SELECT locked_until,mfa_failed FROM portal_users WHERE id=?',u.id);
 assert.equal(after!.locked_until,before!.locked_until,'bloqueio do MFA continua');
 assert.equal(after!.mfa_failed,before!.mfa_failed);
 await rejects(portalLogin(u.email,'Ancora2029q',null),423,/15 minutos/);
 // Quando o bloqueio vence, a senha nova entra.
 await db.run('UPDATE portal_users SET locked_until=? WHERE id=?',ago(1000),u.id);
 assert.equal((await portalLogin(u.email,'Ancora2029q',null)).next,'mfa_totp');
});

test('senha atual errada na troca de senha conta para o bloqueio e encerra as sessões',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 const other=await signIn(u.email,u.password);
 for(let i=1;i<MAX_FAILED;i++){
  await rejects(changePortalPassword(a.s,'Errada2026','Navio2027z','10.0.0.7'),400,/senha atual/);
  // Senha certa em outro lugar não zera o contador aqui (só o login concluído zera).
  if(i===2)await rejects(changePortalPassword(a.s,u.password,'curta','10.0.0.7'),400);
 }
 await rejects(changePortalPassword(a.s,'Errada2026','Navio2027z','10.0.0.7'),423,/15 minutos/);
 assert.equal(await portalSession(a.token),null,'sessão encerrada');
 assert.equal(await portalSession(other.token),null,'todas as sessões');
 await rejects(portalLogin(u.email,u.password,null),423);
 const lock=await db.all("SELECT ip,after FROM portal_audits WHERE entity_id=? AND action='Acesso bloqueado por senha errada'",u.id);
 assert.equal(lock.length,1);assert.equal(lock[0].ip,'10.0.0.7');
});

test('bloqueios por senha e por MFA ficam na auditoria, uma vez cada',async()=>{
 const {orgId}=await addPortalClient(db);
 const p=await addPortalUser(db,orgId);
 for(let i=1;i<MAX_FAILED;i++)await rejects(portalLogin(p.email,'Errada2026','10.0.0.5'),401);
 await rejects(portalLogin(p.email,'Errada2026','10.0.0.5'),423);
 await rejects(portalLogin(p.email,'Errada2026','10.0.0.5'),423); // já bloqueado: não grava de novo
 const pl=await db.all("SELECT actor_kind,org_id,ip,after FROM portal_audits WHERE entity_id=? AND action='Acesso bloqueado por senha errada'",p.id);
 assert.equal(pl.length,1);
 assert.equal(pl[0].org_id,orgId);assert.equal(pl[0].ip,'10.0.0.5');assert.ok(pl[0].after.locked_until);
 // Tentativas com e-mail desconhecido não geram linha.
 await rejects(portalLogin('ninguem@desconhecido.com','Errada2026','10.0.0.5'),401);
 assert.equal((await db.all("SELECT 1 FROM portal_audits WHERE ip='10.0.0.5' AND entity_id<>?",p.id)).length,0);
 const t=await withTotp();
 const {s}=await pendingLogin(t.email,t.password);
 for(let i=1;i<MFA_MAX_FAILED;i++)await rejects(verifyTotp(s,wrongTotp(t.secret),'10.0.0.6'),400);
 await rejects(verifyTotp(s,wrongTotp(t.secret),'10.0.0.6'),423);
 const ml=await db.all("SELECT org_id,ip,after FROM portal_audits WHERE entity_id=? AND action='Acesso bloqueado por erros no MFA'",t.id);
 assert.equal(ml.length,1);
 assert.equal(ml[0].org_id,t.orgId);assert.equal(ml[0].ip,'10.0.0.6');assert.ok(ml[0].after.locked_until);
});

test('cadastro do app iniciado e logout ficam na auditoria, sem segredo',async()=>{
 mailOn=false;
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const {token,s}=await pendingLogin(u.email,u.password);
 const {secret}=await startTotp(s,'10.0.0.8');
 const start=await db.all("SELECT ip,before,after FROM portal_audits WHERE entity_id=? AND action='Cadastro do app iniciado'",u.id);
 assert.equal(start.length,1);assert.equal(start[0].ip,'10.0.0.8');
 const c=await confirmTotp(s,totpCode(secret,Math.floor(Date.now()/30000)),null) as {ok:true;token?:string};
 await portalLogout(c.token??token,'10.0.0.9');
 const out=await db.all("SELECT actor_kind,actor_id,org_id,ip FROM portal_audits WHERE entity_id=? AND action='Logout'",u.id);
 assert.equal(out.length,1);
 assert.deepEqual({...out[0]},{actor_kind:'portal',actor_id:u.id,org_id:orgId,ip:'10.0.0.9'});
 await portalLogout(c.token??token,'10.0.0.9'); // sessão que não existe mais: nada a registrar
 assert.equal((await db.all("SELECT 1 FROM portal_audits WHERE entity_id=? AND action='Logout'",u.id)).length,1);
 const all=JSON.stringify(await db.all('SELECT * FROM portal_audits WHERE entity_id=?',u.id));
 assert.ok(!all.includes(secret));
});
