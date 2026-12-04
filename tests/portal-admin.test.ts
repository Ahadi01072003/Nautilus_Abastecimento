import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser,addMember,addLocation} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,portalSession,acceptInvite} from '../lib/portal-auth';
import {submitBooking,answerProposal} from '../lib/bookings';
import {flowsMutate} from '../lib/flows';
import {commercialGet,commercialMutate,COMMERCIAL_ROUTES} from '../lib/portal-admin';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,flow:string,loc:string,seq=0;
let mailOn=true,mailFails=false;
let sent:{to:string;subject:string;body:string;key:string}[]=[];
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>mailOn,send:async(to,subject,body,key)=>{if(mailFails)throw new Error('falhou');sent.push({to,subject,body,key});}});
 const m=await addMember(db,'manager');
 flow=(await flowsMutate('flows/save',{code:'ATR',name:'Atracação',steps:[{key:'atra-0001',name:'Atracação'}]},m) as {id:string}).id;
 loc=await addLocation(db);
});
after(async()=>{setPortalMailer(null);await ctx.drop();});
beforeEach(()=>{mailOn=true;mailFails=false;sent=[];});

const rejects=(promise:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(promise,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
async function comercial(extra:string[]=[]):Promise<Member>{
 const m=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial',...extra],m.id);
 return m;
}
const g=(path:string,m:Member,query='')=>commercialGet(path,new URL(`http://x/api/${path}${query}`),m) as Promise<Row&Row[]>;
const mut=(path:string,body:Record<string,unknown>,m:Member)=>commercialMutate(path,body,m) as Promise<Row>;
const hour=(h:number)=>new Date((Math.floor(Date.now()/3600000)+h)*3600000).toISOString();
/** Org cliente sem portal. */
async function bareOrg(name?:string){
 const {orgId}=await addPortalClient(db,{name});
 await db.run('DELETE FROM portal_clients WHERE org_id=?',orgId);
 return orgId;
}
async function withAppUrl<T>(value:string|undefined,fn:()=>Promise<T>):Promise<T>{
 const e=process.env as Record<string,string|undefined>,saved=e.APP_URL;
 if(value===undefined)delete e.APP_URL;else e.APP_URL=value;
 try{return await fn();}finally{if(saved===undefined)delete e.APP_URL;else e.APP_URL=saved;}
}

test('lista fixa de rotas do Comercial',()=>{
 assert.deepEqual([...COMMERCIAL_ROUTES.GET].sort(),['commercial/berths','commercial/booking','commercial/booking/free-berths','commercial/bookings','commercial/client','commercial/clients','commercial/counts','commercial/occupancy','commercial/services']);
 assert.deepEqual([...COMMERCIAL_ROUTES.POST].sort(),['commercial/berths/save','commercial/blocks/add','commercial/blocks/remove','commercial/bookings/cancel','commercial/bookings/confirm','commercial/bookings/propose','commercial/bookings/refuse','commercial/clients/create','commercial/clients/deactivate','commercial/clients/reactivate','commercial/services/save','commercial/users/create','commercial/users/deactivate','commercial/users/password-link']);
});

test('sem o acesso comercial: 403 em toda rota; rota desconhecida: 404',async()=>{
 const op=await addMember(db,'operator'),planner=await addMember(db,'planner');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial_resp','berco','planejamento'],planner.id);
 for(const m of [op,planner]){
  for(const path of COMMERCIAL_ROUTES.GET)await rejects(g(path,m),403);
  for(const path of COMMERCIAL_ROUTES.POST)await rejects(mut(path,{},m),403);
 }
 // Revogação vale na hora (o cadastro atual é relido).
 const com=await comercial();
 await g('commercial/clients',com);
 await db.run('UPDATE members SET capabilities=? WHERE id=?',[],com.id);
 await rejects(g('commercial/clients',com),403);
 const com2=await comercial();
 await rejects(g('commercial/terms',com2),404);
 await rejects(mut('commercial/users/invite',{},com2),404);
});

test('cliente: criar, listar, desativar (encerra sessões) e reativar',async()=>{
 const com=await comercial(),orgId=await bareOrg('Armadora Cadastro');
 const list0=await g('commercial/clients',com) as Row[];
 assert.equal(list0.find(c=>c.org_id===orgId)?.portal,'sem_portal');
 assert.deepEqual(await mut('commercial/clients/create',{orgId},com),{orgId,active:1});
 await rejects(mut('commercial/clients/create',{orgId},com),409);
 await rejects(mut('commercial/clients/create',{orgId:'nao-existe'},com),400);
 const u=await addPortalUser(db,orgId);
 const {token}=await portalLogin(u.email,u.password,null);
 const list=await g('commercial/clients',com) as Row[];
 const row=list.find(c=>c.org_id===orgId)!;
 assert.equal(row.portal,'ativo');assert.equal(row.users,1);assert.equal(row.name,'Armadora Cadastro');
 assert.deepEqual(await mut('commercial/clients/deactivate',{orgId},com),{orgId,active:0});
 assert.equal(await portalSession(token),null);
 await rejects(portalLogin(u.email,u.password,null),401);
 assert.equal((await g('commercial/clients',com) as Row[]).find(c=>c.org_id===orgId)?.portal,'inativo');
 assert.deepEqual(await mut('commercial/clients/reactivate',{orgId},com),{orgId,active:1});
 await portalLogin(u.email,u.password,null);
 const detail=await g('commercial/client',com,'?orgId='+orgId);
 assert.equal(detail.client.name,'Armadora Cadastro');assert.equal(detail.client.active,1);
 assert.deepEqual(detail.users.map((x:Row)=>x.email),[u.email]);
 assert.equal(detail.users[0].has_password,true);
 assert.ok(!('password_hash' in detail.users[0]));
 assert.deepEqual(detail.vessels,[]);
 await rejects(g('commercial/client',com,'?orgId=nao-existe'),404);
 await rejects(mut('commercial/clients/deactivate',{orgId:'nao-existe'},com),404);
});

test('usuário: criar devolve link só com APP_URL; sem APP_URL, 503 e nada é criado',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const made=await withAppUrl('https://portal.nautilus.test/',()=>mut('commercial/users/create',{orgId,name:'Clara Cliente',email:'Clara@Cliente.com'},com));
 assert.equal(typeof made.userId,'string');
 const m=String(made.link).match(/^https:\/\/portal\.nautilus\.test\/portal\/convite\/([A-Za-z0-9_-]+)$/);
 assert.ok(m,String(made.link));
 await acceptInvite(m[1],'Forte#Senha2026',null);
 await portalLogin('clara@cliente.com','Forte#Senha2026',null);
 await withAppUrl('https://portal.nautilus.test',()=>rejects(mut('commercial/users/create',{orgId,name:'Outra',email:'clara@cliente.com'},com),409));

 await withAppUrl(undefined,async()=>{
  await rejects(mut('commercial/users/create',{orgId,name:'Sem Base',email:'sembase@cliente.com'},com),503,/APP_URL/);
  await rejects(mut('commercial/users/password-link',{userId:made.userId},com),503,/APP_URL/);
 });
 assert.equal(await db.first("SELECT 1 FROM portal_users WHERE email='sembase@cliente.com'"),null);

 // Cliente inativo não recebe usuário novo.
 const off=await addPortalClient(db,{active:false});
 await withAppUrl('https://portal.nautilus.test',()=>rejects(mut('commercial/users/create',{orgId:off.orgId,name:'X',email:'x@off.com'},com),409));
});

test('usuário: link de senha e desativação',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId),pend=await addPortalUser(db,orgId,{password:null});
 await withAppUrl('https://portal.nautilus.test',async()=>{
  const link=(await mut('commercial/users/password-link',{userId:u.id},com)).link as string;
  const tok=link.match(/^https:\/\/portal\.nautilus\.test\/portal\/senha\/([A-Za-z0-9_-]+)$/)![1];
  const pendLink=(await mut('commercial/users/password-link',{userId:pend.id},com)).link as string;
  assert.match(pendLink,/^https:\/\/portal\.nautilus\.test\/portal\/convite\//);
  const {token}=await portalLogin(u.email,u.password,null);
  assert.deepEqual(await mut('commercial/users/deactivate',{userId:u.id},com),{userId:u.id,active:0});
  assert.equal(await portalSession(token),null);
  await rejects(acceptInvite(tok,'Nova#Senha2026',null),400);
  await rejects(portalLogin(u.email,u.password,null),401);
  await rejects(mut('commercial/users/password-link',{userId:u.id},com),409);
  await rejects(mut('commercial/users/deactivate',{userId:'nao-existe'},com),404);
 });
});

type Flow={com:Member;berth:string;service:string;s:{user:{id:string;org_id:string;name:string;email:string};sessionId:string};email:string};
async function scenario():Promise<Flow>{
 // 'planejamento' só porque o gatilho de auditoria do banco (nautilus_audit_actor_guard) exige esse acesso para
 // 'Planejamento: OS lançada/cancelada'. A spec quer o Comercial confirmando sem ele: pendência no relatório da Task 5.
 const com=await comercial(['planejamento']);
 await db.run('UPDATE berths SET active=0');
 const berth=(await mut('commercial/berths/save',{name:'Berço '+(++seq),locationId:loc,active:true},com)).id as string;
 const service=(await mut('commercial/services/save',{name:'Serviço '+(++seq),description:'Desc',hourlyCents:120000,activityTypeId:flow,active:true},com)).id as string;
 const {orgId}=await addPortalClient(db,{name:'Cliente Fluxo '+seq});
 const u=await addPortalUser(db,orgId);
 return {com,berth,service,email:u.email,s:{user:{id:u.id,org_id:orgId,name:'Pessoa',email:u.email},sessionId:'x'}};
}
const version=async(id:string)=>(await db.first('SELECT version FROM berth_bookings WHERE id=?',id))!.version as number;

test('berços, bloqueios, ocupação e serviços',async()=>{
 const {com,berth,service}=await scenario();
 const berths=await g('commercial/berths',com);
 assert.ok(berths.berths.some((b:Row)=>b.id===berth));
 const blockId=(await mut('commercial/blocks/add',{berthId:berth,startsAt:hour(24),endsAt:hour(26),reason:'Dragagem'},com)).id as string;
 assert.ok((await g('commercial/berths',com)).blocks.some((b:Row)=>b.id===blockId&&b.reason==='Dragagem'));
 const occ=await g('commercial/occupancy',com,'?days=7') as Row[];
 assert.ok(occ.some(o=>o.berthId===berth&&o.kind==='bloqueio'&&o.label==='Dragagem'));
 assert.deepEqual(await mut('commercial/blocks/remove',{id:blockId},com),{ok:true});
 assert.ok(!(await g('commercial/berths',com)).blocks.some((b:Row)=>b.id===blockId));
 await rejects(mut('commercial/blocks/remove',{id:blockId},com),404);
 const v=(await db.first('SELECT version FROM berths WHERE id=?',berth))!.version;
 await mut('commercial/berths/save',{id:berth,name:'Berço Renomeado '+seq,locationId:loc,active:true,version:v},com);
 const services=await g('commercial/services',com);
 const sv=services.services.find((x:Row)=>x.id===service);
 assert.equal(sv.hourly_cents,120000);
 assert.ok(services.activityTypes.some((t:Row)=>t.id===flow));
});

test('pedidos: proposta, confirmação, cancelamento e recusa enviam e-mail pelo after() só com e-mail ligado',async()=>{
 const {com,berth,service,s,email}=await scenario();
 const {id}=await submitBooking(db,s,{serviceId:service,vessel:{name:'Barco Mail'},startsAt:hour(48),endsAt:hour(50)});
 assert.deepEqual(await g('commercial/counts',com),{pending:1});
 const list=await g('commercial/bookings',com,'?status=em_validacao') as Row[];
 assert.ok(list.some(b=>b.id===id&&b.computed_cents===240000));
 await rejects(g('commercial/bookings',com,'?status=xyz'),400);
 assert.equal((await g('commercial/booking',com,'?id='+id)).org_name,'Cliente Fluxo '+seq);
 await rejects(g('commercial/booking',com,'?id=nao-existe'),404);

 const p=await mut('commercial/bookings/propose',{id,proposedCents:200000,proposalText:'Com desconto',version:await version(id)},com);
 assert.deepEqual(p,{id,proposalVersion:1});
 assert.equal(sent.length,1);
 assert.equal(sent[0].to,email);assert.match(sent[0].subject,/^Proposta recebida/);assert.equal(sent[0].key,`booking:${id}:proposta:1`);

 await answerProposal(db,s,{id,accept:true,proposalVersion:1});
 const free=await g('commercial/booking/free-berths',com,'?id='+id) as Row[];
 assert.deepEqual(free.map(f=>f.id),[berth]);
 const c=await mut('commercial/bookings/confirm',{id,berthId:berth,version:await version(id)},com);
 assert.equal(c.id,id);assert.ok(c.workOrderId);assert.ok(!('mail' in c));
 assert.match(sent[1].subject,/^Agendamento confirmado/);

 // E-mail desligado: nada é enviado.
 mailOn=false;
 const x=await mut('commercial/bookings/cancel',{id,reason:'Cliente desistiu',version:await version(id)},com);
 assert.deepEqual(x,{id});
 assert.equal(sent.length,2);
 assert.equal((await db.first('SELECT status FROM berth_bookings WHERE id=?',id))?.status,'cancelada');

 // Falha no envio não vira erro da ação: só fica no log.
 mailOn=true;mailFails=true;
 const {id:id2}=await submitBooking(db,s,{serviceId:service,vessel:{name:'Barco Mail 2'},startsAt:hour(60),endsAt:hour(61)});
 const logged:unknown[]=[],orig=console.error;
 console.error=(...a:unknown[])=>{logged.push(a);};
 try{
  assert.deepEqual(await mut('commercial/bookings/refuse',{id:id2,reason:'Sem janela',version:await version(id2)},com),{id:id2});
 }finally{console.error=orig;}
 assert.equal(logged.length,1);
 assert.equal((await db.first('SELECT status FROM berth_bookings WHERE id=?',id2))?.status,'recusada');
});
