import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,sendLoginCode,verifyLoginCode} from '../lib/portal-auth';
import {PORTAL_GET,PORTAL_POST} from '../lib/portal';
import {saveVessel,saveVesselDocument} from '../lib/vessels';
import {GET,POST} from '../app/api/portal/v1/[...path]/route';
import type {Database} from '../lib/db';

// Isolamento: acesso a dado de outro cliente devolve 404, nunca 403 e nunca o dado.
// Toda rota nova do portal obriga a atualizar as listas abaixo e, com isso, a pensar no isolamento dela.
const GET_ROUTES=['home','me','notifications','projects','terms','vessel','vessel-document','vessels'];
const POST_ROUTES=['account/mfa','account/password','notifications/read','terms/accept','vessel-documents/remove','vessels/save'];

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
const sent:{to:string;subject:string;body:string}[]=[];
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>true,send:async(to,subject,body)=>{sent.push({to,subject,body});}});
});
after(async()=>{setPortalMailer(null);await ctx.drop();});

const BASE='http://localhost/api/portal/v1/';
let ipCounter=0;
type Opts={token:string;body?:unknown;bytes?:Uint8Array};
function request(method:'GET'|'POST',path:string,o:Opts){
 const headers:Record<string,string>={'x-forwarded-for':`10.1.0.${++ipCounter}`,Origin:'http://localhost',Cookie:`nautilus_portal=${o.token}`};
 let body:BodyInit|undefined;
 if(o.bytes){headers['Content-Type']='application/octet-stream';body=new Blob([new Uint8Array(o.bytes)]);}
 else if(o.body!==undefined){headers['Content-Type']='application/json';body=JSON.stringify(o.body);}
 return new Request(BASE+path,{method,headers,body});
}
const get=(path:string,token:string)=>GET(request('GET',path,{token}));
const post=(path:string,o:Opts)=>POST(request('POST',path,o));
const PDF=new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');

/** Aprovador com MFA por e-mail confirmado: o papel nunca mascara um vazamento como 403. O MFA troca o token. */
async function approver(orgId:string){
 const u=await addPortalUser(db,orgId,{role:'aprovador'});
 const login=await portalLogin(u.email,u.password,null);
 const pending=(await portalSession(login.token,{allowPendingMfa:true}))!;
 await sendLoginCode(pending);
 const {token}=await verifyLoginCode(pending,sent.at(-1)!.body.match(/\b(\d{6})\b/)![1],null);
 const s=(await portalSession(token))!;
 assert.ok(s?.mfaOk);
 return {...u,token,s};
}
const actor=(id:string)=>({kind:'portal' as const,id,name:'Teste'});

type World={a:Awaited<ReturnType<typeof setup>>['a'];b:Awaited<ReturnType<typeof setup>>['b'];secrets:string[]};
async function setup(){
 const ca=await addPortalClient(db,{name:'Armadora Alfa Zeta'}),cb=await addPortalClient(db,{name:'Transportes Beta Omega'});
 const A=await approver(ca.orgId),B=await approver(cb.orgId);
 // B aceitou as condições gerais, caso alguma rota exija.
 const terms=await db.first<{version:number}>("INSERT INTO portal_terms(version,body,created_at,created_by_name) SELECT COALESCE(MAX(version),0)+1,'Condições gerais de uso do portal Nautilus, versão de teste.',?,'Teste' FROM portal_terms RETURNING version",new Date().toISOString());
 await db.run('UPDATE portal_clients SET terms_version=?,terms_accepted_at=?,terms_accepted_by=? WHERE org_id IN (?,?)',terms!.version,new Date().toISOString(),A.id,ca.orgId,cb.orgId);
 // Dados de A.
 const vesselName='Zephyr Maximus Carrier',imo='9074729';
 const {id:vesselId}=await saveVessel(db,ca.orgId,{name:vesselName,imo,mmsi:'227123456',flag:'Brasil',loa:120.5,beam:20,draft:7.5,vesselType:'Graneleiro',agency:'Agência Sigilosa'},actor(A.id),null);
 const {id:docId}=await saveVesselDocument(db,ca.orgId,vesselId,{docType:'Certificado de arqueação',number:'ARQ-SIGILO-77',validUntil:'2099-01-01',fileName:'sigilo-alfa.pdf'},PDF,actor(A.id),null);
 const projectId=crypto.randomUUID(),projectName='Projeto Dragagem Oculta';
 await db.run('INSERT INTO client_projects(id,org_id,name,cost_center,client_ref,active,created_at) VALUES(?,?,?,?,?,1,?)',projectId,ca.orgId,projectName,'CC-ALFA-9','REF-ALFA-9',new Date().toISOString());
 const noticeId=crypto.randomUUID(),noticeTitle='Aviso Reservado do Alfa';
 await db.run('INSERT INTO portal_notifications(id,user_id,kind,title,body,link,created_at) VALUES(?,?,?,?,?,?,?)',noticeId,A.id,'info',noticeTitle,'Corpo reservado do aviso','',new Date().toISOString());
 // Dados de B: as listas e as contagens de B têm de ser exatamente as dele (não passam por estarem vazias).
 const {id:bVesselId}=await saveVessel(db,cb.orgId,{name:'Beta Navio Proprio',imo:'9176187',loa:80,beam:15,draft:5},actor(B.id),null);
 const soon=new Date(Date.now()+5*86400000).toISOString().slice(0,10);
 const {id:bDocId}=await saveVesselDocument(db,cb.orgId,bVesselId,{docType:'Certificado de B',number:'B-1',validUntil:soon,fileName:'beta.pdf'},PDF,actor(B.id),null);
 const bProjectId=crypto.randomUUID();
 await db.run('INSERT INTO client_projects(id,org_id,name,active,created_at) VALUES(?,?,?,1,?)',bProjectId,cb.orgId,'Projeto Beta',new Date().toISOString());
 const bNoticeId=crypto.randomUUID();
 await db.run('INSERT INTO portal_notifications(id,user_id,kind,title,body,link,created_at) VALUES(?,?,?,?,?,?,?)',bNoticeId,B.id,'info','Aviso do Beta','Corpo do Beta','',new Date().toISOString());
 const a={orgId:ca.orgId,user:A,vesselId,docId,projectId,noticeId};
 const b={orgId:cb.orgId,user:B,vesselId:bVesselId,docId:bDocId,projectId:bProjectId,noticeId:bNoticeId};
 const secrets=[ca.orgId,A.id,A.email,vesselId,docId,projectId,noticeId,vesselName,imo,'227123456','Agência Sigilosa','ARQ-SIGILO-77','sigilo-alfa.pdf',projectName,'CC-ALFA-9','REF-ALFA-9',noticeTitle,'Armadora Alfa Zeta'];
 return {a,b,secrets};
}
let world:Promise<World>;
const getWorld=()=>world??=setup();

/** Estado de A que as rotas de escrita poderiam alterar (sem o binário, só o tamanho). */
async function snapshotA(w:World){
 return {
  vessels:await db.all('SELECT * FROM vessels WHERE org_id=? ORDER BY id',w.a.orgId),
  documents:await db.all('SELECT id,vessel_id,doc_type,number,valid_until,file_name,content_type,size_bytes,md5(content) h,active FROM vessel_documents WHERE vessel_id=? ORDER BY id',w.a.vesselId),
  notifications:await db.all('SELECT * FROM portal_notifications WHERE user_id=? ORDER BY id',w.a.user.id),
 };
}

test('cada rota de leitura do portal: B nunca vê dado de A',async()=>{
 const w=await getWorld();
 const routes=Object.keys(PORTAL_GET);
 const idFor:Record<string,string>={vessel:w.a.vesselId,'vessel-document':w.a.docId};
 for(const route of routes){
  const path=idFor[route]?`${route}?id=${encodeURIComponent(idFor[route])}`:route;
  const r=await get(path,w.b.user.token);
  const text=await r.text();
  assert.notEqual(r.status,403,`${route}: 403 em vez de 404`);
  if(idFor[route])assert.equal(r.status,404,`${route} com id de A deve ser 404 (veio ${r.status})`);
  else assert.equal(r.status,200,`${route}: leitura de B deveria funcionar (${r.status}: ${text.slice(0,120)})`);
  for(const secret of w.secrets)assert.ok(!text.includes(secret),`${route} vazou "${secret}" de A`);
  // Cabeçalhos também não carregam nome de arquivo de A.
  assert.ok(!(r.headers.get('Content-Disposition')||'').includes('sigilo-alfa'),`${route}: Content-Disposition vazou`);
 }
 // B enxerga exatamente o que é dele: listas e contagens do início.
 const ids=async(route:string)=>((await (await get(route,w.b.user.token)).json()) as {id:string}[]).map(x=>x.id);
 assert.deepEqual(await ids('vessels'),[w.b.vesselId]);
 assert.deepEqual(await ids('projects'),[w.b.projectId]);
 assert.deepEqual(await ids('notifications'),[w.b.noticeId]);
 const vb=await (await get(`vessel?id=${w.b.vesselId}`,w.b.user.token)).json() as {documents:{id:string}[]};
 assert.deepEqual(vb.documents.map(d=>d.id),[w.b.docId]);
 const home=await (await get('home',w.b.user.token)).json() as {vessels:number;projects:number;unread:number;documentsDue:{vesselName:string;docType:string}[]};
 assert.deepEqual({vessels:home.vessels,projects:home.projects,unread:home.unread},{vessels:1,projects:1,unread:1});
 assert.deepEqual(home.documentsDue.map(d=>[d.vesselName,d.docType]),[['Beta Navio Proprio','Certificado de B']]);
 assert.equal((await get(`vessel-document?id=${w.b.docId}`,w.b.user.token)).status,200);
 // O dono ainda enxerga o próprio dado (o teste não passa por estar tudo vazio).
 const own=await (await get(`vessel?id=${w.a.vesselId}`,w.a.user.token)).text();
 assert.ok(own.includes('Zephyr Maximus Carrier'));
 assert.equal((await get(`vessel-document?id=${w.a.docId}`,w.a.user.token)).status,200);
});

test('cada rota de escrita do portal: B não altera dado de A',async()=>{
 const w=await getWorld(),token=w.b.user.token;
 const before=await snapshotA(w);
 assert.ok(before.vessels.length===1&&before.documents.length===1&&before.notifications.length===1);
 const version=Number(before.vessels[0].version);
 const attempts:{path:string;body:Record<string,unknown>}[]=[
  {path:'vessels/save',body:{id:w.a.vesselId,name:'Sequestrada por B',imo:'9176474',loa:10,beam:5,draft:3,active:false,version}},
  {path:'vessel-documents/remove',body:{id:w.a.docId}},
  {path:'notifications/read',body:{id:w.a.noticeId}},
 ];
 for(const {path,body} of attempts){
  const r=await post(path,{token,body});
  assert.equal(r.status,404,`${path} com id de A deve ser 404 (veio ${r.status}: ${await r.text()})`);
 }
 // orgId no corpo não muda a org da ação.
 const forced=await post('vessels/save',{token,body:{orgId:w.a.orgId,id:w.a.vesselId,name:'Sequestrada por B',imo:'9176474',loa:10,beam:5,draft:3,version}});
 assert.equal(forced.status,404);
 // Upload binário na embarcação de A, pela rota HTTP (não está em PORTAL_POST).
 const up=await post(`vessel-documents/upload?vesselId=${w.a.vesselId}&docType=${encodeURIComponent('Certificado de arqueação')}&fileName=a.pdf`,{token,bytes:PDF});
 assert.equal(up.status,404,`upload em embarcação de A deve ser 404 (veio ${up.status})`);
 assert.deepEqual(await snapshotA(w),before);
 assert.equal(Number((await db.first('SELECT count(*)::int n FROM vessel_documents WHERE vessel_id=?',w.a.vesselId))!.n),1);
 // Nada novo apareceu para B: só a embarcação e o documento dele.
 assert.deepEqual((await db.all('SELECT id FROM vessels WHERE org_id=?',w.b.orgId)).map(r=>r.id),[w.b.vesselId]);
 assert.deepEqual((await db.all('SELECT d.id FROM vessel_documents d JOIN vessels v ON v.id=d.vessel_id WHERE v.org_id=?',w.b.orgId)).map(r=>r.id),[w.b.docId]);
});

test('rotas novas entram no teste',()=>{
 assert.deepEqual(Object.keys(PORTAL_GET).sort(),GET_ROUTES,'rota de leitura nova: cubra o isolamento dela e atualize GET_ROUTES');
 assert.deepEqual(Object.keys(PORTAL_POST).sort(),POST_ROUTES,'rota de escrita nova: cubra o isolamento dela e atualize POST_ROUTES');
});
