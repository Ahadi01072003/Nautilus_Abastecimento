import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser,addMember} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,sendLoginCode,verifyLoginCode,acceptInvite,startTotp,confirmTotp,verifyTotp,createInvite} from '../lib/portal-auth';
import {totpCode} from '../lib/portal-rules';
import {commercialGet,commercialMutate} from '../lib/portal-admin';
import {documentStatus} from '../lib/vessels';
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
const ORIGIN='https://nautilus.test';
type M=Awaited<ReturnType<typeof addMember>>;
async function comercial(lead=false):Promise<M>{
 const m=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',lead?['comercial_resp']:['comercial'],m.id);
 return m;
}
const mut=(path:string,body:Record<string,unknown>,m:M)=>commercialMutate(path,body,m,'10.0.0.1',ORIGIN);
const lastCode=()=>{const x=sent.at(-1)?.body.match(/\b(\d{6})\b/);assert.ok(x,'código no e-mail');return x[1];};
/** Org cliente nova (sem portal), criada pelo cadastro de organizações. */
async function bareOrg(){
 const {orgId}=await addPortalClient(db);
 await db.run('DELETE FROM portal_clients WHERE org_id=?',orgId);
 return orgId;
}
async function signedIn(orgId:string){
 const u=await addPortalUser(db,orgId);
 const login=await portalLogin(u.email,u.password,null);
 const pending=(await portalSession(login.token,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 const {token}=await verifyLoginCode(pending,lastCode(),null);
 assert.ok(await portalSession(token));
 return {...u,token};
}
const IMO='9074729';

test('Comercial cria; só o Responsável aprova',async()=>{
 const com=await comercial(),lead=await comercial(true),orgId=await bareOrg();
 const created=await mut('commercial/clients/create',{orgId},com) as {status:string;version:number};
 assert.equal(created.status,'em_analise');
 await rejects(mut('commercial/clients/approve',{orgId,version:created.version},com),403,/não permite/);
 const pu=await addPortalUser(db,orgId);
 await mut('commercial/clients/approve',{orgId,version:created.version},lead);
 assert.equal((await db.all("SELECT id FROM portal_notifications WHERE user_id=? AND kind='cadastro_aprovado'",pu.id)).length,1);
 const row=await db.first('SELECT status,approved_by FROM portal_clients WHERE org_id=?',orgId);
 assert.equal(row?.status,'aprovado');assert.equal(row?.approved_by,lead.id);
 await rejects(mut('commercial/clients/approve',{orgId,version:created.version},lead),409);
 const interna=crypto.randomUUID(),t=new Date().toISOString();
 await db.run("INSERT INTO requester_orgs(id,name,acronym,category,color,created_at,updated_at) VALUES(?,'Interna X','INTX','interna','#112233',?,?)",interna,t,t);
 await rejects(mut('commercial/clients/create',{orgId:interna},com),400);
 await rejects(mut('commercial/clients/create',{orgId},com),400);
 const plain=await addMember(db,'operator');
 await rejects(mut('commercial/clients/create',{orgId:await bareOrg()},plain),403);
});

test('convite só para cliente aprovado e com link quando não há e-mail',async()=>{
 const com=await comercial();
 const pending=await addPortalClient(db,{status:'em_analise'});
 await rejects(mut('commercial/users/invite',{orgId:pending.orgId,name:'Rita',email:'rita@cli.com',role:'solicitante'},com),400);
 const {orgId}=await addPortalClient(db);
 mailOn=false;
 const r=await mut('commercial/users/invite',{orgId,name:'Rita',email:'  Rita@Cli.com ',role:'solicitante'},com) as {userId:string;sent:boolean;link?:string};
 assert.equal(r.sent,false);assert.match(r.link!,/^https:\/\/nautilus\.test\/portal\/convite\//);
 const token=r.link!.split('/portal/convite/')[1];
 assert.equal((await db.first('SELECT email FROM portal_users WHERE id=?',r.userId))?.email,'rita@cli.com');
 assert.equal((await acceptInvite(token,'Barco2026xyz!',null)).email,'rita@cli.com');
 const audits=JSON.stringify(await db.all('SELECT * FROM portal_audits WHERE org_id=?',orgId));
 assert.ok(!audits.includes(token));
 mailOn=true;
 const r2=await mut('commercial/users/invite',{orgId,name:'Beto',email:'beto@cli.com',role:'leitor'},com) as {sent:boolean;link?:string};
 assert.equal(r2.sent,true);assert.equal(r2.link,undefined);
 assert.match(sent.at(-1)!.body,/\/portal\/convite\//);
 const audits2=JSON.stringify(await db.all('SELECT * FROM portal_audits WHERE org_id=?',orgId));
 assert.ok(!audits2.includes(sent.at(-1)!.body.match(/convite\/([\w-]+)/)![1]));
});

test('suspender derruba a sessão aberta na hora',async()=>{
 const lead=await comercial(true),{orgId}=await addPortalClient(db);
 const u=await signedIn(orgId);
 const c=await db.first('SELECT version FROM portal_clients WHERE org_id=?',orgId);
 await rejects(mut('commercial/clients/suspend',{orgId,reason:'x',version:c!.version},lead),400);
 await mut('commercial/clients/suspend',{orgId,reason:'Inadimplência confirmada',version:c!.version},lead);
 assert.equal(await portalSession(u.token),null);
 await rejects(portalLogin(u.email,u.password,null),401);
 await mut('commercial/clients/reactivate',{orgId,version:c!.version+1},lead);
 assert.equal((await db.first('SELECT status FROM portal_clients WHERE org_id=?',orgId))?.status,'aprovado');
});

test('desativar usuário derruba a sessão',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const u=await signedIn(orgId);
 await mut('commercial/users/update',{userId:u.id,name:'Pessoa',role:'leitor',active:false},com);
 assert.equal(await portalSession(u.token),null);
 await rejects(portalLogin(u.email,u.password,null),401);
});

test('redefinir MFA zera o app e exige motivo; desbloquear limpa contadores',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const u=await signedIn(orgId);
 await db.run("UPDATE portal_users SET totp_secret='segredo',totp_confirmed=1,mfa_method='totp',totp_last_step=5,mfa_failed=4 WHERE id=?",u.id);
 await rejects(mut('commercial/users/reset-mfa',{userId:u.id,reason:'x'},com),400);
 await mut('commercial/users/reset-mfa',{userId:u.id,reason:'Perdeu o celular'},com);
 const row=await db.first('SELECT totp_secret,totp_confirmed,mfa_method,totp_last_step,mfa_failed FROM portal_users WHERE id=?',u.id);
 assert.equal(row?.totp_secret,null);assert.equal(row?.totp_confirmed,0);assert.equal(row?.mfa_method,'email');assert.equal(row?.totp_last_step,null);assert.equal(row?.mfa_failed,0);
 assert.equal(await portalSession(u.token),null);
 const a=JSON.stringify(await db.all("SELECT before,after FROM portal_audits WHERE entity_id=?",u.id));
 assert.ok(!a.includes('segredo'));
 const ra=await db.first("SELECT before,after FROM portal_audits WHERE entity_id=? AND action='Autenticador redefinido'",u.id);
 assert.deepEqual(ra?.before,{mfa_method:'totp',totp_confirmed:1});assert.deepEqual(ra?.after,{mfa_method:'email',totp_confirmed:0,reason:'Perdeu o celular'});
 await db.run("UPDATE portal_users SET locked_until=?,failed_attempts=5,mfa_failed=10 WHERE id=?",new Date(Date.now()+600000).toISOString(),u.id);
 await mut('commercial/users/unlock',{userId:u.id},com);
 const l=await db.first('SELECT locked_until,failed_attempts,mfa_failed FROM portal_users WHERE id=?',u.id);
 assert.equal(l?.locked_until,null);assert.equal(l?.failed_attempts,0);assert.equal(l?.mfa_failed,0);
 const ua=await db.first("SELECT before,after FROM portal_audits WHERE entity_id=? AND action='Usuário desbloqueado'",u.id);
 assert.equal(ua?.before.failed_attempts,5);assert.equal(ua?.before.mfa_failed,10);assert.deepEqual(ua?.after,{locked_until:null,failed_attempts:0,mfa_failed:0});
});

test('embarcação: IMO validado, versão otimista e auditoria com antes e depois',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const base={orgId,name:'Navio Um',imo:IMO,loa:100,beam:20,draft:6};
 await rejects(mut('commercial/vessels/save',{...base,imo:'1234568'},com),400,/IMO/);
 const {id}=await mut('commercial/vessels/save',base,com) as {id:string};
 await mut('commercial/vessels/save',{...base,id,loa:110.5,version:0},com);
 await rejects(mut('commercial/vessels/save',{...base,id,loa:120,version:0},com),409,/Outra pessoa alterou esta embarcação/);
 const a=await db.first("SELECT before,after FROM portal_audits WHERE entity='vessel' AND entity_id=? AND before IS NOT NULL",id);
 assert.notEqual(Number(a?.before.loa_m),Number(a?.after.loa_m));
 const other=await addPortalClient(db);
 await rejects(mut('commercial/vessels/save',{...base,id,orgId:other.orgId,version:1},com),404);
});

test('documento: status por validade',()=>{
 assert.equal(documentStatus('2026-12-20','2026-12-04'),'vencendo');
 assert.equal(documentStatus('2026-11-30','2026-12-04'),'vencido');
 assert.equal(documentStatus('2027-02-01','2026-12-04'),'ok');
 assert.equal(documentStatus(null,'2026-12-04'),'sem_validade');
});

test('condições gerais: só o Responsável publica e a versão sobe',async()=>{
 const com=await comercial(),lead=await comercial(true);
 const body='Texto das condições gerais de uso do portal.';
 await rejects(mut('commercial/terms/publish',{body},com),403);
 assert.equal((await mut('commercial/terms/publish',{body},lead) as {version:number}).version,1);
 assert.equal((await mut('commercial/terms/publish',{body:body+' v2'},lead) as {version:number}).version,2);
 const t=await commercialGet('commercial/terms',new URL('http://x/api/commercial/terms'),com) as {current:{version:number};history:unknown[]};
 assert.equal(t.current.version,2);assert.equal(t.history.length,2);
});

test('projetos: salva e atualiza dentro da org',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const {id}=await mut('commercial/projects/save',{orgId,name:'Projeto A',costCenter:'CC1',clientRef:'R1',active:true},com) as {id:string};
 await mut('commercial/projects/save',{id,orgId,name:'Projeto A2',costCenter:'CC1',clientRef:'R1',active:false},com);
 const p=await db.first('SELECT name,active FROM client_projects WHERE id=?',id);
 assert.equal(p?.name,'Projeto A2');assert.equal(p?.active,0);
 const other=await addPortalClient(db);
 await rejects(mut('commercial/projects/save',{id,orgId:other.orgId,name:'X',costCenter:'',clientRef:'',active:true},com),404);
});

test('detalhe do cliente não expõe senha nem segredo',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 await addPortalUser(db,orgId);
 await db.run("UPDATE portal_users SET totp_secret='v1.segredo',totp_last_step=3 WHERE org_id=?",orgId);
 await mut('commercial/vessels/save',{orgId,name:'Navio',imo:IMO,loa:100,beam:20,draft:6},com);
 const detail=await commercialGet('commercial/client',new URL('http://x/api/commercial/client?org='+orgId),com) as {users:unknown[];vessels:unknown[];audits:unknown[]};
 const s=JSON.stringify(detail);
 for(const bad of ['password_hash','totp_secret','totp_last_step','pbkdf2','v1.segredo'])assert.ok(!s.includes(bad),bad);
 assert.equal(detail.users.length,1);assert.equal(detail.vessels.length,1);assert.ok(detail.audits.length>=1);
 const list=await commercialGet('commercial/clients',new URL('http://x/api/commercial/clients'),com) as {org_id:string;portal_status:string;users:number}[];
 assert.equal(list.find(c=>c.org_id===orgId)?.users,1);
 await rejects(commercialGet('commercial/clients',new URL('http://x/'),await addMember(db,'operator')),403);
});

test('reenviar convite: recusa usuário que já ativou o acesso',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 await rejects(mut('commercial/users/reinvite',{userId:u.id},com),400,/já ativou o acesso; use "Gerar link de nova senha"/);
 const pend=await addPortalUser(db,orgId,{password:null});
 assert.equal((await mut('commercial/users/reinvite',{userId:pend.id},com) as {sent:boolean}).sent,true);
});

test('embarcação: entrada inválida dá 400 e active "0" grava inativo',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const base={orgId,name:'Navio Dois',imo:IMO,loa:100,beam:20,draft:6};
 const {id}=await mut('commercial/vessels/save',base,com) as {id:string};
 await rejects(mut('commercial/vessels/save',{...base,id},com),400);
 await rejects(mut('commercial/vessels/save',{...base,id:123,version:0},com),400);
 await mut('commercial/vessels/save',{...base,id,version:0,active:'0'},com);
 assert.equal((await db.first('SELECT active FROM vessels WHERE id=?',id))?.active,0);
});

const nowStep=()=>Math.floor(Date.now()/30000);

test('sem e-mail, redefinir o MFA libera o novo cadastro do app no próximo acesso',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const u=await signedIn(orgId); // já entrou: não é primeiro acesso
 await db.run("UPDATE portal_users SET totp_secret='v1.velho',totp_confirmed=1,mfa_method='totp' WHERE id=?",u.id);
 mailOn=false;
 await mut('commercial/users/reset-mfa',{userId:u.id,reason:'Trocou de celular'},com);
 assert.equal((await db.first('SELECT totp_enroll_ok FROM portal_users WHERE id=?',u.id))?.totp_enroll_ok,1);
 const login=await portalLogin(u.email,u.password,null);
 assert.equal(login.next,'totp_enroll');
 const s=(await portalSession(login.token,{allowPendingMfa:true}))!;
 const {secret}=await startTotp(s,null);
 const done=await confirmTotp(s,totpCode(secret,nowStep()),null);
 assert.equal((await portalSession(done.token))?.mfaOk,true);
 const row=await db.first('SELECT totp_enroll_ok,totp_confirmed,mfa_method FROM portal_users WHERE id=?',u.id);
 assert.deepEqual({...row},{totp_enroll_ok:0,totp_confirmed:1,mfa_method:'totp'});
 const actions=(await db.all('SELECT action FROM portal_audits WHERE entity_id=? ORDER BY created_at',u.id)).map(r=>r.action);
 for(const a of ['Autenticador redefinido','Cadastro do app iniciado','App autenticador ativado','MFA confirmado'])assert.ok(actions.includes(a),a);
});

test('link de nova senha: entrega manual sem e-mail, senha definida e login',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 // Ambiente sem e-mail: o usuário cadastrou o app no primeiro acesso.
 mailOn=false;
 const p=await addPortalUser(db,orgId);
 const first=await portalLogin(p.email,p.password,null);
 const pending=(await portalSession(first.token,{allowPendingMfa:true}))!;
 const {secret}=await startTotp(pending,null);
 const u={...p,token:(await confirmTotp(pending,totpCode(secret,nowStep()),null)).token};
 const r=await mut('commercial/users/password-link',{userId:u.id},com) as {sent:boolean;link?:string};
 assert.equal(r.sent,false);
 assert.match(r.link!,/^https:\/\/nautilus\.test\/portal\/senha\/[A-Za-z0-9_-]+$/);
 const token=r.link!.split('/portal/senha/')[1];
 assert.ok(await portalSession(u.token),'gerar o link não derruba a sessão aberta');
 assert.equal((await acceptInvite(token,'Farol2030abc',null)).email,u.email);
 assert.equal(await portalSession(u.token),null,'usar o link encerra as sessões');
 await rejects(portalLogin(u.email,u.password,null),401);
 const again=await portalLogin(u.email,'Farol2030abc',null);
 assert.equal(again.next,'mfa_totp');
 const v=await verifyTotp((await portalSession(again.token,{allowPendingMfa:true}))!,totpCode(secret,nowStep()+1),null);
 assert.equal((await portalSession(v.token))?.mfaOk,true);
 const made=await db.first("SELECT actor_kind,actor_id,ip FROM portal_audits WHERE entity_id=? AND action='Link de nova senha gerado para entrega manual'",u.id);
 assert.deepEqual({...made},{actor_kind:'membro',actor_id:com.id,ip:'10.0.0.1'});
 const used=await db.first("SELECT actor_kind,actor_id,after FROM portal_audits WHERE entity_id=? AND action='Senha redefinida por link'",u.id);
 assert.equal(used?.actor_id,u.id);
 assert.equal(used?.after.created_by,com.id);assert.equal(used?.after.created_by_name,com.name);
 const all=JSON.stringify(await db.all('SELECT * FROM portal_audits WHERE org_id=?',orgId));
 assert.ok(!all.includes(token),'token fora da auditoria');
 // Com e-mail: o link vai por e-mail e não volta na resposta.
 mailOn=true;sent=[];
 const r2=await mut('commercial/users/password-link',{userId:u.id},com) as {sent:boolean;link?:string};
 assert.equal(r2.sent,true);assert.equal(r2.link,undefined);
 assert.equal(sent.length,1);assert.equal(sent[0].to,u.email);
 assert.match(sent[0].body,/https:\/\/nautilus\.test\/portal\/senha\//);
 assert.ok(await db.first("SELECT 1 FROM portal_audits WHERE entity_id=? AND action='Link de nova senha enviado por e-mail'",u.id));
});

test('link de nova senha: só para usuário ativo que já ativou o acesso, pelo Comercial',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const pend=await addPortalUser(db,orgId,{password:null});
 await rejects(mut('commercial/users/password-link',{userId:pend.id},com),400,/ainda não ativou o acesso/);
 const off=await addPortalUser(db,orgId);
 await db.run('UPDATE portal_users SET active=0 WHERE id=?',off.id);
 await rejects(mut('commercial/users/password-link',{userId:off.id},com),400);
 const u=await addPortalUser(db,orgId);
 await rejects(mut('commercial/users/password-link',{userId:u.id},await addMember(db,'operator')),403);
 await rejects(mut('commercial/users/password-link',{userId:'nao-existe'},com),404);
 assert.equal((await db.all("SELECT 1 FROM portal_invites WHERE user_id IN (?,?,?)",pend.id,off.id,u.id)).length,0);
});

test('desativar usuário vence os convites abertos',async()=>{
 const com=await comercial(),{orgId,memberId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId,{password:null});
 const token=await createInvite(db,u.id,'convite',memberId);
 await mut('commercial/users/update',{userId:u.id,name:'Pessoa',role:'leitor',active:false},com);
 await mut('commercial/users/update',{userId:u.id,name:'Pessoa',role:'leitor',active:true},com);
 await rejects(acceptInvite(token,'Barco2026xyz!',null),400,/convite inválido ou vencido/i);
});

test('sem endereço confiável do portal, convite e link de senha são recusados',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const pend=await addPortalUser(db,orgId,{password:null});
 mailOn=false;
 await rejects(commercialMutate('commercial/users/invite',{orgId,name:'Sem Base',email:'sembase@cli.com',role:'leitor'},com,null,''),503,/APP_URL/);
 await rejects(commercialMutate('commercial/users/reinvite',{userId:pend.id},com,null,''),503);
 await rejects(commercialMutate('commercial/users/password-link',{userId:u.id},com,null,''),503);
 assert.equal(await db.first("SELECT 1 FROM portal_users WHERE email='sembase@cli.com'"),null);
 assert.equal((await db.all('SELECT 1 FROM portal_invites WHERE user_id IN (?,?)',u.id,pend.id)).length,0);
});
