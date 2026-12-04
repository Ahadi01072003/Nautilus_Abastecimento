import {test,before,after,beforeEach} from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addPortalClient,addPortalUser} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,sendLoginCode,verifyLoginCode,type PortalRole} from '../lib/portal-auth';
import {createSession} from '../lib/auth';
import {totpCode} from '../lib/portal-rules';
import {PORTAL_GET,trustedOrigin,type Ctx} from '../lib/portal';
import {GET,POST} from '../app/api/portal/v1/[...path]/route';
import type {Database} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let sent:{to:string;subject:string;body:string}[]=[];
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>true,send:async(to,subject,body)=>{sent.push({to,subject,body});}});
});
after(async()=>{setPortalMailer(null);await ctx.drop();});
beforeEach(()=>{sent=[];});

const BASE='http://localhost/api/portal/v1/';
const ORIGIN='http://localhost';
let ipCounter=0;
type Opts={token?:string;body?:unknown;bytes?:Uint8Array;origin?:string|null;ip?:string};
function request(method:'GET'|'POST',path:string,o:Opts={}){
 const headers:Record<string,string>={'x-forwarded-for':o.ip||`10.0.0.${++ipCounter}`};
 if(o.origin!==null)headers.Origin=o.origin||ORIGIN;
 if(o.token)headers.Cookie=`outro=1; nautilus_portal=${o.token}`;
 let body:BodyInit|undefined;
 if(o.bytes){headers['Content-Type']='application/octet-stream';body=new Blob([new Uint8Array(o.bytes)]);}
 else if(o.body!==undefined){headers['Content-Type']='application/json';body=JSON.stringify(o.body);}
 return new Request(BASE+path,{method,headers,body});
}
const get=(path:string,o:Opts={})=>GET(request('GET',path,o));
const post=(path:string,o:Opts={})=>POST(request('POST',path,o));
const cookieOf=(r:Response)=>{const m=(r.headers.get('Set-Cookie')||'').match(/^nautilus_portal=([^;]*);/);return m?m[1]:null;};
const lastCode=()=>{const m=sent.at(-1)?.body.match(/\b(\d{6})\b/);assert.ok(m,'código no e-mail');return m[1];};
const today=(days=0)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
const PDF=new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
const IMO='9074729';
const vesselBody={name:'Navio Teste',imo:IMO,loa:120.5,beam:20,draft:7.5};

/** Usuário do portal com MFA por e-mail já confirmado (o MFA troca o token: guarda o novo). */
async function signedIn(orgId:string,role:PortalRole='solicitante'){
 const u=await addPortalUser(db,orgId,{role});
 const login=await portalLogin(u.email,u.password,null);
 const pending=(await portalSession(login.token,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 const {token}=await verifyLoginCode(pending,lastCode(),null);
 const s=(await portalSession(token))!;
 assert.ok(s?.mfaOk);
 return {...u,token,s};
}
async function addVessel(orgId:string,imo=IMO){
 const id=crypto.randomUUID(),t=new Date().toISOString();
 await db.run('INSERT INTO vessels(id,org_id,name,imo,loa_m,beam_m,draft_m,created_at,updated_at) VALUES(?,?,?,?,100,20,7,?,?)',id,orgId,'Barco '+imo,imo,t,t);
 return id;
}
async function addDocument(vesselId:string,validUntil:string|null,content:Uint8Array|null=PDF){
 const id=crypto.randomUUID();
 await db.run('INSERT INTO vessel_documents(id,vessel_id,doc_type,number,valid_until,file_name,content_type,size_bytes,content,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)',id,vesselId,'Certificado de arqueação','N-1',validUntil,content?'arqueacao.pdf':null,content?'application/pdf':null,content?content.byteLength:null,content?Buffer.from(content):null,new Date().toISOString());
 return id;
}
async function publishTerms(){
 const row=await db.first<{version:number}>("INSERT INTO portal_terms(version,body,created_at,created_by_name) SELECT COALESCE(MAX(version),0)+1,'Condições gerais de uso do portal Nautilus, versão de teste.',?,'Teste' FROM portal_terms RETURNING version",new Date().toISOString());
 return row!.version;
}

test('sem cookie, 401 com AUTH_REQUIRED; cookie da área interna não vale',async()=>{
 const r=await get('me');
 assert.equal(r.status,401);
 assert.deepEqual(await r.json(),{error:'Sua sessão expirou. Entre novamente.',code:'AUTH_REQUIRED'});
 assert.equal(r.headers.get('Cache-Control'),'no-store');
 const member=await addMember(db,'manager');
 const internal=await createSession(member.id);
 const r2=await get('me',{token:internal});
 assert.equal(r2.status,401);
 assert.equal((await r2.json()).code,'AUTH_REQUIRED');
 const r3=await post('vessels/save',{token:internal,body:vesselBody});
 assert.equal(r3.status,401);
 assert.equal((await get('rota-que-nao-existe')).status,404);
 assert.equal((await post('rota-que-nao-existe',{body:{}})).status,404);
});

test('sessão sem MFA recebe MFA_REQUIRED fora das rotas de MFA',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const login=await post('auth/login',{body:{email:u.email,password:u.password}});
 assert.equal(login.status,200);
 assert.deepEqual(await login.json(),{next:'mfa_email'});
 const cookie=login.headers.get('Set-Cookie')||'';
 const m=cookie.match(/^nautilus_portal=([^;]+);/);
 assert.ok(m,cookie);
 let token=m[1];
 assert.match(cookie,/; HttpOnly/);assert.match(cookie,/; SameSite=Lax/);assert.match(cookie,/; Path=\//);assert.match(cookie,/; Max-Age=43200/);
 assert.doesNotMatch(cookie,/Secure/);
 const me=await get('me',{token});
 assert.equal(me.status,401);
 assert.equal((await me.json()).code,'MFA_REQUIRED');
 assert.equal((await post('vessels/save',{token,body:vesselBody})).status,401);
 const send=await post('auth/mfa/send',{token});
 assert.equal(send.status,200);
 const verified=await post('auth/mfa/verify',{token,body:{code:lastCode()}});
 assert.equal(verified.status,200);
 // O MFA troca o token: o novo vem só no cookie (nunca no corpo) e o antigo deixa de valer.
 assert.deepEqual(await verified.json(),{ok:true});
 const rotated=cookieOf(verified);
 assert.ok(rotated&&rotated!==token,'cookie novo');
 assert.match(verified.headers.get('Set-Cookie')||'',/; HttpOnly; SameSite=Lax; Max-Age=43200/);
 assert.equal((await get('me',{token})).status,401);
 token=rotated;
 const ok=await get('me',{token});
 assert.equal(ok.status,200);
 const body=await ok.json();
 assert.equal(body.user.email,u.email);
 assert.equal(body.user.role,'solicitante');
 assert.equal(body.client.status,'aprovado');
 // Método de MFA: o app só depois do cadastro; voltar ao e-mail pede a senha e desliga o app.
 assert.equal((await post('account/mfa',{token,body:{method:'totp'}})).status,409);
 // Com o acesso confirmado, cadastrar o app pede a senha atual.
 assert.equal((await post('auth/totp/start',{token})).status,415);
 assert.equal((await post('auth/totp/start',{token,body:{}})).status,400);
 assert.equal((await post('auth/totp/start',{token,body:{password:'errada'}})).status,400);
 const start=await post('auth/totp/start',{token,body:{password:u.password}});
 assert.equal(start.status,200);
 const {secret}=await start.json() as {secret:string};
 const confirmed=await post('auth/totp/confirm',{token,body:{code:totpCode(secret,Math.floor(Date.now()/30000))}});
 assert.equal(confirmed.status,200);
 const afterConfirm=cookieOf(confirmed);
 assert.ok(afterConfirm&&afterConfirm!==token);
 assert.equal((await get('me',{token})).status,401);
 token=afterConfirm;
 assert.equal((await (await get('me',{token})).json()).user.mfaMethod,'totp');
 // Entrar de novo com o app: auth/totp/verify também troca o cookie.
 const again=await post('auth/login',{body:{email:u.email,password:u.password}});
 const pendingToken=cookieOf(again)!;
 const tv=await post('auth/totp/verify',{token:pendingToken,body:{code:totpCode(secret,Math.floor(Date.now()/30000)+1)}});
 assert.equal(tv.status,200);
 const viaApp=cookieOf(tv);
 assert.ok(viaApp&&viaApp!==pendingToken);
 assert.equal((await get('me',{token:pendingToken})).status,401);
 assert.equal((await get('me',{token:viaApp})).status,200);
 assert.equal((await post('account/mfa',{token,body:{method:'email',password:'errada'}})).status,400);
 const back=await post('account/mfa',{token,body:{method:'email',password:u.password}});
 assert.deepEqual(await back.json(),{mfaMethod:'email'});
 assert.equal((await db.first('SELECT totp_confirmed FROM portal_users WHERE id=?',u.id))?.totp_confirmed,0);
 // Em https (direto ou atrás do proxy), o cookie leva Secure.
 const u2=await addPortalUser(db,orgId);
 const secure=await POST(new Request('https://portal.test/api/portal/v1/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/json'},body:JSON.stringify({email:u2.email,password:u2.password})}));
 assert.match(secure.headers.get('Set-Cookie')||'',/; Secure/);
 // Sair funciona mesmo com o limite do MFA esgotado para a sessão.
 const sessionId=createHash('sha256').update(token).digest('hex');
 await db.run('INSERT INTO rate_limits(key,window_start,hits) VALUES(?,?,1000) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start,hits=1000',sessionId+':portal_mfa',Math.floor(Date.now()/60000));
 assert.equal((await post('auth/mfa/send',{token})).status,429);
 const logout=await post('auth/logout',{token});
 assert.equal(logout.status,200);
 assert.match(logout.headers.get('Set-Cookie')||'',/^nautilus_portal=; .*Max-Age=0/);
 assert.equal((await get('me',{token})).status,401);
 const out=await db.all("SELECT actor_id,ip FROM portal_audits WHERE entity_id=? AND action='Logout'",u.id);
 assert.equal(out.length,1);assert.equal(out[0].actor_id,u.id);assert.ok(out[0].ip);
});

test('senha atual errada no cadastro do app conta para o bloqueio e encerra as sessões',async()=>{
 const {orgId}=await addPortalClient(db);
 const a=await signedIn(orgId);
 const other=await signedIn(orgId);
 // Mesmo usuário em outra sessão: ela também cai no bloqueio.
 const login=await portalLogin(a.email,a.password,null);
 const pending=(await portalSession(login.token,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 const second=(await verifyLoginCode(pending,lastCode(),null)).token;
 // Erros somam entre o cadastro do app (auth/totp/start) e a troca de senha (account/password).
 for(let i=1;i<5;i++)assert.equal((await post('auth/totp/start',{token:a.token,body:{password:'Errada2026'}})).status,400);
 const locked=await post('account/password',{token:a.token,body:{currentPassword:'Errada2026',newPassword:'Navio2027z'}});
 assert.equal(locked.status,423);
 assert.match((await locked.json()).error,/15 minutos/);
 assert.equal((await get('me',{token:a.token})).status,401);
 assert.equal((await get('me',{token:second})).status,401);
 assert.equal((await get('me',{token:other.token})).status,200,'outro usuário segue');
 const audit=await db.all("SELECT ip FROM portal_audits WHERE entity_id=? AND action='Acesso bloqueado por senha errada'",a.id);
 assert.equal(audit.length,1);assert.ok(audit[0].ip);
});

test('Leitor não cadastra embarcação; Solicitante cadastra',async()=>{
 const {orgId}=await addPortalClient(db),other=await addPortalClient(db);
 const leitor=await signedIn(orgId,'leitor');
 const denied=await post('vessels/save',{token:leitor.token,body:vesselBody});
 assert.equal(denied.status,403);
 assert.equal((await denied.json()).error,'Seu perfil no portal não permite esta ação.');
 const sol=await signedIn(orgId,'solicitante');
 // orgId no corpo é ignorado: a embarcação fica na org da sessão.
 const r=await post('vessels/save',{token:sol.token,body:{...vesselBody,orgId:other.orgId}});
 assert.equal(r.status,200);
 const {id}=await r.json() as {id:string};
 assert.equal((await db.first('SELECT org_id FROM vessels WHERE id=?',id))?.org_id,orgId);
 const audit=await db.first('SELECT actor_kind,actor_id FROM portal_audits WHERE entity=? AND entity_id=?','vessel',id);
 assert.equal(audit?.actor_kind,'portal');
 assert.equal(audit?.actor_id,sol.id);
 const list=await (await get('vessels',{token:leitor.token})).json() as {id:string}[];
 assert.deepEqual(list.map(v=>v.id),[id]);
 // Embarcação de outra org: 404, nunca os dados.
 const foreign=await addVessel(other.orgId,'9176187');
 const r404=await get(`vessel?id=${foreign}`,{token:sol.token});
 assert.equal(r404.status,404);
 assert.deepEqual(await r404.json(),{error:'Não encontrado.'});
 assert.equal((await post('vessels/save',{token:sol.token,body:{...vesselBody,imo:'9176187',id:foreign,version:0}})).status,404);
 assert.equal((await get(`vessel?id=${id}`,{token:sol.token})).status,200);
});

test('só o Aprovador aceita as condições gerais',async()=>{
 const {orgId}=await addPortalClient(db);
 const version=await publishTerms();
 const sol=await signedIn(orgId,'solicitante'),apr=await signedIn(orgId,'aprovador');
 const terms=await (await get('terms',{token:sol.token})).json();
 assert.equal(terms.version,version);assert.equal(terms.accepted,false);
 assert.equal((await post('terms/accept',{token:sol.token,body:{version}})).status,403);
 assert.equal((await post('terms/accept',{token:apr.token,body:{version:version-1}})).status,409);
 const r=await post('terms/accept',{token:apr.token,body:{version}});
 assert.equal(r.status,200);
 const c=await db.first('SELECT terms_version,terms_accepted_by,terms_accepted_at FROM portal_clients WHERE org_id=?',orgId);
 assert.equal(c?.terms_version,version);
 assert.equal(c?.terms_accepted_by,apr.id);
 assert.ok(c?.terms_accepted_at);
 const me=await (await get('me',{token:sol.token})).json();
 assert.equal(me.client.termsAccepted,true);
 assert.equal(me.client.termsVersion,version);
 assert.equal((await (await get('terms',{token:sol.token})).json()).accepted,true);
});

test('documento: tipo conferido pelo conteúdo e limite de 4 MB',async()=>{
 const {orgId}=await addPortalClient(db),other=await addPortalClient(db);
 const sol=await signedIn(orgId,'solicitante');
 const vesselId=await addVessel(orgId);
 const q=(v:string)=>`vessel-documents/upload?vesselId=${v}&docType=${encodeURIComponent('Certificado de registro')}&number=R-1&validUntil=${today(200)}&fileName=a.pdf`;
 const exe=await post(q(vesselId),{token:sol.token,bytes:new TextEncoder().encode('MZ\x90\x00 executável')});
 assert.equal(exe.status,400);
 assert.match((await exe.json()).error,/PDF, JPG ou PNG/);
 const ok=await post(q(vesselId),{token:sol.token,bytes:PDF});
 assert.equal(ok.status,200);
 const {id}=await ok.json() as {id:string};
 const row=await db.first('SELECT content_type,size_bytes,file_name FROM vessel_documents WHERE id=?',id);
 assert.deepEqual({...row},{content_type:'application/pdf',size_bytes:PDF.byteLength,file_name:'a.pdf'});
 const big=new Uint8Array(4*1024*1024+1);big.set(PDF);
 assert.equal((await post(q(vesselId),{token:sol.token,bytes:big})).status,413);
 // Download: anexo, com o mesmo conteúdo; de outra org, 404.
 const file=await get(`vessel-document?id=${id}`,{token:sol.token});
 assert.equal(file.status,200);
 assert.match(file.headers.get('Content-Disposition')||'',/^attachment;/);
 assert.deepEqual(new Uint8Array(await file.arrayBuffer()),PDF);
 // O download fica na trilha de acesso, com quem baixou e o IP.
 const dl=await db.all("SELECT actor_kind,actor_id,org_id,ip FROM portal_audits WHERE entity='vessel_document' AND entity_id=? AND action='Documento baixado'",id);
 assert.equal(dl.length,1);
 assert.deepEqual({...dl[0],ip:!!dl[0].ip},{actor_kind:'portal',actor_id:sol.id,org_id:orgId,ip:true});
 const outsider=await signedIn(other.orgId,'aprovador');
 assert.equal((await get(`vessel-document?id=${id}`,{token:outsider.token})).status,404);
 assert.equal((await db.all("SELECT 1 FROM portal_audits WHERE entity_id=? AND action='Documento baixado'",id)).length,1,'404 não registra download');
 assert.equal((await post(q(vesselId),{token:outsider.token,bytes:PDF})).status,404);
 assert.equal((await post('vessel-documents/remove',{token:outsider.token,body:{id}})).status,404);
 // Leitor não envia nem remove.
 const leitor=await signedIn(orgId,'leitor');
 assert.equal((await post(q(vesselId),{token:leitor.token,bytes:PDF})).status,403);
 assert.equal((await post('vessel-documents/remove',{token:leitor.token,body:{id}})).status,403);
 assert.equal((await post('vessel-documents/remove',{token:sol.token,body:{id}})).status,200);
 assert.equal((await get(`vessel-document?id=${id}`,{token:sol.token})).status,404);
});

test('POST sem Origin do próprio site é recusado',async()=>{
 const {orgId}=await addPortalClient(db);
 const sol=await signedIn(orgId,'solicitante');
 assert.equal((await post('vessels/save',{token:sol.token,body:vesselBody,origin:null})).status,403);
 assert.equal((await post('vessels/save',{token:sol.token,body:vesselBody,origin:'https://evil.example'})).status,403);
 assert.equal((await post('auth/login',{body:{email:sol.email,password:sol.password},origin:null})).status,403);
 assert.equal((await post('auth/password/forgot',{body:{email:sol.email},origin:'https://evil.example'})).status,403);
 assert.equal((await post('auth/logout',{token:sol.token,origin:null})).status,403);
 assert.ok(await portalSession(sol.token));
 // Recuperação de senha: mesma resposta para e-mail existente ou não, e limite por e-mail.
 const unknown=await post('auth/password/forgot',{body:{email:'ninguem@cliente.com'}});
 const known=await post('auth/password/forgot',{body:{email:sol.email}});
 assert.equal(unknown.status,200);assert.equal(known.status,200);
 assert.deepEqual(await unknown.json(),await known.json());
 assert.equal(sent.filter(m=>/nova senha/i.test(m.subject)).length,1);
 assert.equal((await post('auth/password/forgot',{body:{email:sol.email}})).status,200);
 assert.equal((await post('auth/password/forgot',{body:{email:` ${sol.email.toUpperCase()} `}})).status,200);
 assert.equal((await post('auth/password/forgot',{body:{email:sol.email}})).status,429);
});

test('início mostra documento vencendo',async()=>{
 const {orgId}=await addPortalClient(db);
 const sol=await signedIn(orgId,'leitor');
 const vesselId=await addVessel(orgId);
 await addDocument(vesselId,today(10));
 await addDocument(vesselId,today(300));
 await db.run("INSERT INTO portal_notifications(id,user_id,kind,title,body,created_at) VALUES(?,?,'aviso','Aviso','Texto',?)",crypto.randomUUID(),sol.id,new Date().toISOString());
 const r=await get('home',{token:sol.token});
 assert.equal(r.status,200);
 const home=await r.json();
 assert.deepEqual(home.documentsDue,[{vesselName:'Barco '+IMO,docType:'Certificado de arqueação',validUntil:today(10),status:'vencendo'}]);
 assert.equal(home.unread,1);
 assert.equal(home.vessels,1);
 assert.equal(home.projects,0);
 const list=await (await get('notifications',{token:sol.token})).json() as {id:string;read:boolean}[];
 assert.equal(list.length,1);assert.equal(list[0].read,false);
 assert.equal((await post('notifications/read',{token:sol.token,body:{id:list[0].id}})).status,200);
 assert.equal((await (await get('home',{token:sol.token})).json()).unread,0);
});

test('nenhuma resposta traz preço',async()=>{
 const {orgId,memberId}=await addPortalClient(db);
 const apr=await signedIn(orgId,'aprovador');
 await publishTerms();
 const vesselId=await addVessel(orgId);
 const docId=await addDocument(vesselId,today(5));
 await db.run("INSERT INTO client_projects(id,org_id,name,cost_center,client_ref,active,created_at,created_by,created_by_name) VALUES(?,?,'Projeto Norte','CC-1','REF-1',1,?,?,'Teste')",crypto.randomUUID(),orgId,new Date().toISOString(),memberId);
 await db.run("INSERT INTO portal_notifications(id,user_id,kind,title,body,created_at) VALUES(?,?,'aviso','Aviso','Texto',?)",crypto.randomUUID(),apr.id,new Date().toISOString());
 const c:Ctx={s:apr.s,ip:null,origin:ORIGIN};
 const banned=/price|valor|cents|amount/i;
 const keys=(v:unknown,out:string[]=[]):string[]=>{
  if(Array.isArray(v))v.forEach(x=>keys(x,out));
  else if(v&&typeof v==='object')for(const [k,x] of Object.entries(v)){out.push(k);keys(x,out);}
  return out;
 };
 const expected=['me','home','vessels','vessel','vessel-document','projects','notifications','terms'];
 assert.deepEqual(Object.keys(PORTAL_GET).sort(),[...expected].sort());
 for(const name of expected){
  const url=new URL(`${BASE}${name}?id=${name==='vessel-document'?docId:vesselId}`);
  const result=await PORTAL_GET[name](c,url);
  if(result instanceof Response){assert.equal(result.status,200,name);continue;}
  const found=keys(JSON.parse(JSON.stringify(result))).filter(k=>banned.test(k));
  assert.deepEqual(found,[],name);
  const r=await get(url.pathname.replace('/api/portal/v1/','')+url.search,{token:apr.token});
  assert.equal(r.status,200,name);
 }
 const projects=await PORTAL_GET.projects(c,new URL(BASE+'projects')) as {name:string}[];
 assert.deepEqual(projects.map(p=>p.name),['Projeto Norte']);
});

test('link de nova senha só usa APP_URL; em produção sem APP_URL, recusa',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const e=process.env as Record<string,string|undefined>,saved={app:e.APP_URL,node:e.NODE_ENV};
 // Host e Origin forjados passam pelo sameOrigin (mesma origem), mas o link nasce de APP_URL.
 const forged=()=>POST(new Request('http://evil.example/api/portal/v1/auth/password/forgot',{method:'POST',headers:{Host:'evil.example',Origin:'http://evil.example','Content-Type':'application/json','x-forwarded-for':`10.9.0.${++ipCounter}`},body:JSON.stringify({email:u.email})}));
 try{
  e.APP_URL='https://portal.nautilus.test';
  assert.equal((await forged()).status,200);
  const mail=sent.find(m=>m.to===u.email&&/nova senha/i.test(m.subject));
  assert.ok(mail);
  assert.match(mail.body,/https:\/\/portal\.nautilus\.test\/portal\/senha\//);
  assert.doesNotMatch(mail.body,/evil/);
  delete e.APP_URL;e.NODE_ENV='production';
  const req=new Request('http://evil.example/x');
  assert.equal(trustedOrigin(req),null);
  sent=[];
  const r=await forged();
  assert.equal(r.status,503);
  assert.match((await r.json()).error,/Recuperação de senha indisponível/);
  assert.equal(sent.length,0);
  e.NODE_ENV='test';
  assert.equal(trustedOrigin(req),'http://evil.example');
 }finally{
  if(saved.app===undefined)delete e.APP_URL;else e.APP_URL=saved.app;
  if(saved.node===undefined)delete e.NODE_ENV;else e.NODE_ENV=saved.node;
 }
});
