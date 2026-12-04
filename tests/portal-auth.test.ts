import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,portalLogout,createInvite,inviteInfo,acceptInvite,requestPasswordReset,changePortalPassword,MAX_FAILED} from '../lib/portal-auth';
import {imo} from '../lib/portal-rules';
import {saveVessel,listVessels} from '../lib/vessels';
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
const ago=(ms:number)=>new Date(Date.now()-ms).toISOString();

// Ana (ana@cliente.com) é usada em mais de um teste; o e-mail é único no banco.
let anaUser:{id:string;email:string;password:string}|null=null;
async function ana(){
 if(!anaUser){const {orgId}=await addPortalClient(db);anaUser=await addPortalUser(db,orgId,{email:'ana@cliente.com'});}
 return anaUser;
}
async function signIn(mail:string,password:string){
 const {token}=await portalLogin(mail,password,null);
 return {token,s:(await portalSession(token))!};
}

test('login devolve só {token}',async()=>{
 const u=await ana();
 const r=await portalLogin(u.email,u.password,null);
 assert.deepEqual(Object.keys(r),['token']);
 assert.ok(r.token.length>=40);
 const s=await portalSession(r.token);
 assert.deepEqual(Object.keys(s!.user).sort(),['email','id','name','org_id']);
 assert.equal(s!.user.email,u.email);
});

test('convite define a senha e não vale de novo',async()=>{
 const {orgId,memberId}=await addPortalClient(db,{name:'Navegação Convite'});
 const u=await addPortalUser(db,orgId,{password:null});
 const old=await createInvite(db,u.id,'convite',memberId);
 const token=await createInvite(db,u.id,'convite',memberId);
 assert.deepEqual(await inviteInfo(token),{name:'Pessoa '+u.email.split('@')[0],email:u.email,orgName:'Navegação Convite',purpose:'convite'});
 assert.deepEqual(await acceptInvite(token,'Barco2026x',null),{email:u.email});
 await rejects(acceptInvite(token,'Barco2026y',null),400,/convite inválido ou vencido/i);
 await rejects(acceptInvite(old,'Barco2026y',null),400,/convite inválido ou vencido/i);
 assert.deepEqual(Object.keys(await portalLogin(u.email,'Barco2026x',null)),['token']);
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
 assert.ok(r.token.length>=40);
});

test('senha errada conta tentativa; 5 erros bloqueiam por 15 min',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 await rejects(portalLogin(u.email,'Errada2026',null),401,/^E-mail ou senha inválidos\.$/);
 assert.equal((await db.first<{failed_attempts:number}>('SELECT failed_attempts FROM portal_users WHERE id=?',u.id))!.failed_attempts,1);
 for(let i=0;i<3;i++)await rejects(portalLogin(u.email,'Errada2026',null),401,/^E-mail ou senha inválidos\.$/);
 await rejects(portalLogin(u.email,'Errada2026',null),423,/15 minutos/);
 await rejects(portalLogin(u.email,u.password,null),423,/15 minutos/);
 // Quando o bloqueio vence, a senha certa entra e o contador zera.
 await db.run('UPDATE portal_users SET locked_until=? WHERE id=?',ago(1000),u.id);
 assert.ok((await portalLogin(u.email,u.password,null)).token);
 assert.equal((await db.first<{failed_attempts:number}>('SELECT failed_attempts FROM portal_users WHERE id=?',u.id))!.failed_attempts,0);
});

test('login recusa cliente inativo e usuário inativo',async()=>{
 const off=await addPortalClient(db,{active:false});
 const p=await addPortalUser(db,off.orgId);
 await rejects(portalLogin(p.email,p.password,null),401,/^E-mail ou senha inválidos\.$/);
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 await db.run('UPDATE portal_users SET active=0 WHERE id=?',u.id);
 await rejects(portalLogin(u.email,u.password,null),401,/^E-mail ou senha inválidos\.$/);
});

test('sessão de usuário inativo é recusada',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 assert.ok(a.s);
 await db.run('UPDATE portal_users SET active=0 WHERE id=?',u.id);
 assert.equal(await portalSession(a.token),null);
 const {orgId:o2}=await addPortalClient(db);
 const v=await addPortalUser(db,o2);
 const b=await signIn(v.email,v.password);
 await db.run('UPDATE portal_clients SET active=0 WHERE org_id=?',o2);
 assert.equal(await portalSession(b.token),null);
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

test('login apaga sessões vencidas e logout apaga a sessão',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 await db.run('UPDATE portal_sessions SET expires_at=? WHERE id=?',ago(1000),a.s.sessionId);
 const b=await signIn(u.email,u.password);
 assert.equal((await db.all('SELECT 1 FROM portal_sessions WHERE user_id=?',u.id)).length,1);
 await portalLogout(b.token,null);
 assert.equal(await portalSession(b.token),null);
 await portalLogout(b.token,null); // já não existe: nada a fazer
});

test('troca de senha exige a atual, encerra as outras sessões e conta no bloqueio',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const a=await signIn(u.email,u.password);
 const b=await signIn(u.email,u.password);
 await rejects(changePortalPassword(a.s,'Errada2026','Navio2027z',null),400,/senha atual/);
 assert.deepEqual(await changePortalPassword(a.s,u.password,'Navio2027z',null),{ok:true});
 assert.equal(await portalSession(b.token),null);
 assert.ok(await portalSession(a.token));
 await rejects(portalLogin(u.email,u.password,null),401);
 assert.ok((await portalLogin(u.email,'Navio2027z',null)).token);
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
 assert.ok((await portalLogin(u.email,'Ancora2028w',null)).token);
 mailOn=false;
 await rejects(requestPasswordReset(u.email,'https://portal.test'),409,/^Recuperação por e-mail indisponível\. Peça um novo convite ao Comercial\.$/);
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

test('imo vazio vira null',()=>{
 assert.equal(imo(''),null);
 assert.equal(imo(undefined),null);
 assert.equal(imo('  '),null);
 assert.equal(imo('IMO 9074729'),'9074729');
});

test('imo com 6 dígitos é recusado',()=>{
 assert.throws(()=>imo('907472'),/IMO inválido/);
 assert.throws(()=>imo('9074720'),/IMO inválido/); // dígito de controle errado
});

test('embarcação: só nome é obrigatório, grava observações e isola por cliente',async()=>{
 const a=await addPortalClient(db),b=await addPortalClient(db);
 const {id}=await saveVessel(db,a.orgId,{name:' Atlântico I ',imo:'',flag:'Brasil',notes:'Casco azul'});
 const [v]=await listVessels(db,a.orgId);
 assert.equal(v.id,id);assert.equal(v.name,'Atlântico I');assert.equal(v.imo,null);assert.equal(v.flag,'Brasil');assert.equal(v.notes,'Casco azul');
 assert.deepEqual(await listVessels(db,b.orgId),[]);
 await rejects(saveVessel(db,a.orgId,{name:'  '}),400,/obrigatório/);
 await rejects(saveVessel(db,a.orgId,{name:'atlântico i'}),409,/nome/);
 await saveVessel(db,b.orgId,{name:'Atlântico I',imo:'9074729'});
 await rejects(saveVessel(db,b.orgId,{name:'Outro',imo:'9074729'}),409,/IMO/);
 const upd=await saveVessel(db,a.orgId,{id,name:'Atlântico II',imo:'9074729',version:0});
 assert.equal(upd.id,id);
 await rejects(saveVessel(db,a.orgId,{id,name:'Atlântico III',version:0}),409,/Atualize/);
 await rejects(saveVessel(db,b.orgId,{id,name:'X',version:1}),404);
 assert.equal(Object.keys((await listVessels(db,a.orgId))[0]).includes('loa_m'),false);
});
