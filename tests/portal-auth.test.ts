import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,sendLoginCode,verifyLoginCode,startTotp,confirmTotp,verifyTotp,createInvite,inviteInfo,acceptInvite,requestPasswordReset,changePortalPassword} from '../lib/portal-auth';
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
/** Login completo com o código por e-mail. */
async function signIn(mail:string,password:string){
 const {token}=await portalLogin(mail,password,null);
 const pending=(await portalSession(token,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 await verifyLoginCode(pending,lastCode(),null);
 return {token,s:(await portalSession(token))!};
}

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
 assert.deepEqual(await verifyLoginCode(s,code,null),{ok:true});
 assert.equal((await portalSession(token))?.mfaOk,true);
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
 const {secret,uri,qrSvg}=await startTotp(s);
 assert.match(uri,/^otpauth:\/\/totp\//);
 assert.match(qrSvg,/<svg/);
 const code=totpCode(secret,Math.floor(Date.now()/30000));
 assert.deepEqual(await confirmTotp(s,code,null),{ok:true});
 const full=await portalSession(token);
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
 const {secret}=await startTotp((await portalSession(token,{allowPendingMfa:true}))!);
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
