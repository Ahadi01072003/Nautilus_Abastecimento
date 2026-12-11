import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addPortalClient,addPortalUser,addLocation,seedBooking,servicePrices,asIsLines,ONBOARD} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {createInvite} from '../lib/portal-auth';
import {saveBerth} from '../lib/berths';
import {saveService} from '../lib/portal-services';
import {flowsMutate} from '../lib/flows';
import {proposeBooking,answerProposal,confirmBooking} from '../lib/bookings';
import {cancelOrderAndNotify} from '../lib/portal-admin';
import {createSession} from '../lib/auth';
import {saoPauloDate} from '../lib/sp-date';
import {GET,POST} from '../app/api/portal/v1/[...path]/route';
import type {Database} from '../lib/db';
import type {Member} from '../lib/permissions';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,loc:string,serviceId:string,seq=0;
let sent:{to:string;subject:string;body:string}[]=[];
let mailOn=true;
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>mailOn,send:async(to,subject,body)=>{sent.push({to,subject,body});}});
 actor=await addMember(db,'manager');loc=await addLocation(db);
 const flow=(await flowsMutate('flows/save',{code:'ATR',name:'Atracação',steps:[{key:'atra-0001',name:'Atracação'}]},actor) as {id:string}).id;
 serviceId=(await saveService(db,actor,{name:'Atracação Sigilosa',description:'Atracação no cais',...servicePrices(150000),activityTypeId:flow,active:true})).id;
});
after(async()=>{setPortalMailer(null);await ctx.drop();});
beforeEach(()=>{sent=[];mailOn=true;});

const BASE='http://localhost/api/portal/v1/';
const ORIGIN='http://localhost';
let ipCounter=0;
type Opts={token?:string;body?:unknown;origin?:string|null};
function request(method:'GET'|'POST',path:string,o:Opts={}){
 const headers:Record<string,string>={'x-forwarded-for':`10.0.0.${++ipCounter}`};
 if(o.origin!==null)headers.Origin=o.origin||ORIGIN;
 if(o.token)headers.Cookie=`outro=1; nautilus_portal=${o.token}`;
 let body:BodyInit|undefined;
 if(o.body!==undefined){headers['Content-Type']='application/json';body=JSON.stringify(o.body);}
 return new Request(BASE+path,{method,headers,body});
}
const get=(path:string,o:Opts={})=>GET(request('GET',path,o));
const post=(path:string,o:Opts={})=>POST(request('POST',path,o));
const cookieOf=(r:Response)=>{const m=(r.headers.get('Set-Cookie')||'').match(/^nautilus_portal=([^;]*);/);return m?m[1]:null;};
/** Hora cheia daqui a h horas. */
const hour=(h:number)=>new Date((Math.floor(Date.now()/3600000)+h)*3600000).toISOString();
const onlyBerth=async()=>{await db.run('UPDATE berths SET active=0');return (await saveBerth(db,actor,{name:'Berço Reservado '+(++seq),locationId:loc,active:true})).id;};
async function login(email:string,password:string){
 const r=await post('auth/login',{body:{email,password}});
 assert.equal(r.status,200);
 const token=cookieOf(r);assert.ok(token);
 return token;
}

test('login → envio → meus pedidos, pelo handler da rota, com cookie e origem',async()=>{
 await onlyBerth();
 const {orgId}=await addPortalClient(db,{name:'Armadora Login'});
 const u=await addPortalUser(db,orgId);
 const r=await post('auth/login',{body:{email:u.email,password:u.password}});
 assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{ok:true});
 const cookie=r.headers.get('Set-Cookie')||'';
 assert.match(cookie,/^nautilus_portal=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/);
 const token=cookieOf(r)!;

 const me=await get('me',{token});
 assert.equal(me.status,200);
 assert.equal(me.headers.get('Cache-Control'),'no-store');
 assert.deepEqual(await me.json(),{user:{name:'Pessoa '+u.email.split('@')[0],email:u.email},org:{name:'Armadora Login'}});

 const services=await (await get('services',{token})).json() as Record<string,unknown>[];
 const svc=services.find(s=>s.id===serviceId)!;
 assert.deepEqual(Object.keys(svc).sort(),['description','documents','documents_version','id','name','price_cents']);
 assert.deepEqual([svc.name,svc.description,svc.documents],['Atracação Sigilosa','Atracação no cais',[]]);
 assert.equal(typeof svc.price_cents,'number');assert.equal(typeof svc.documents_version,'string');

 const startsAt=hour(30),endsAt=hour(33);
 const sub=await post('bookings/submit',{token,body:{serviceId,onboard:ONBOARD,vessel:{name:'Netuno Login',imo:'9074729'},startsAt,endsAt,notes:'Chegada cedo',orgId:'outra'}});
 assert.equal(sub.status,200,await sub.clone().text());
 const {id,osNumber}=await sub.json();
 assert.ok(id);assert.equal(typeof osNumber,'number');
 assert.equal((await db.first('SELECT org_id FROM berth_bookings WHERE id=?',id))?.org_id,orgId);

 const list=await (await get('bookings',{token})).json() as Record<string,unknown>[];
 assert.equal(list.length,1);
 assert.equal(list[0].id,id);assert.equal(list[0].status_label,'Em análise');assert.equal(list[0].vessel_name,'Netuno Login');
 assert.equal(list[0].proposed_cents,null);
 assert.ok(!('computed_cents' in list[0])&&!('hourly_cents' in list[0])&&!('internal_note' in list[0]));
 assert.equal(list[0].onboard_name,ONBOARD.name);assert.equal((list[0].lines as unknown[]).length,1);

 const vessels=await (await get('vessels',{token})).json() as Record<string,unknown>[];
 assert.deepEqual(vessels.map(v=>v.name),['Netuno Login']);

 const out=await post('auth/logout',{token});
 assert.equal(out.status,200);
 assert.match(out.headers.get('Set-Cookie')||'',/^nautilus_portal=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0$/);
 assert.equal((await get('me',{token})).status,401);
});

test('POST sem origem válida → 403',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 assert.equal((await post('auth/login',{body:{email:u.email,password:u.password},origin:null})).status,403);
 assert.equal((await post('auth/login',{body:{email:u.email,password:u.password},origin:'https://outro.site'})).status,403);
 const token=await login(u.email,u.password);
 const body={serviceId,onboard:ONBOARD,vessel:{name:'Barco Origem'},startsAt:hour(30),endsAt:hour(31)};
 assert.equal((await post('bookings/submit',{token,body,origin:null})).status,403);
 assert.equal((await post('bookings/submit',{token,body,origin:'https://outro.site'})).status,403);
 assert.equal((await post('account/password',{token,body:{currentPassword:u.password,newPassword:'Outra#Senha2026'},origin:null})).status,403);
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM berth_bookings WHERE org_id=?',orgId))!.n,0);
});

test('sem sessão: 401; cookie da área interna não vale; rota desconhecida: 404',async()=>{
 const r=await get('availability');
 assert.equal(r.status,401);
 assert.deepEqual(await r.json(),{error:'Sua sessão expirou. Entre novamente.',code:'AUTH_REQUIRED'});
 const internal=await createSession((await addMember(db,'manager')).id);
 assert.equal((await get('availability',{token:internal})).status,401);
 assert.equal((await post('bookings/submit',{token:internal,body:{}})).status,401);
 assert.equal((await get('home')).status,404);
 assert.equal((await post('vessels/save',{body:{}})).status,404);
});

test('availability nunca contém cliente, nome, serviço ou pedido, e não revela ocupação',async()=>{
 const berthId=await onlyBerth();
 const A=await addPortalClient(db,{name:'Armadora Alfa Sigilosa'});
 const startsAt=hour(50),endsAt=hour(52);
 const k=await seedBooking(db,{orgId:A.orgId,startsAt,endsAt,status:'confirmada',berthId,serviceId});
 await db.run('INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,booking_id) VALUES(?,?,?,?,?)',crypto.randomUUID(),berthId,startsAt,endsAt,k.id);
 const berth=await db.first<{name:string}>('SELECT name FROM berths WHERE id=?',berthId);
 const vessel=await db.first<{name:string}>('SELECT name FROM vessels WHERE id=?',k.vesselId);

 const B=await addPortalClient(db,{name:'Transportes Beta'});
 const u=await addPortalUser(db,B.orgId);
 const token=await login(u.email,u.password);
 const from=saoPauloDate(new Date(Date.now()+86400000));
 const r=await get(`availability?from=${from}&days=3`,{token});
 assert.equal(r.status,200);
 const body=await r.json();
 assert.deepEqual(Object.keys(body).sort(),['days','from']);
 assert.equal(body.from,from);assert.equal(body.days.length,3);
 for(const d of body.days){
  assert.deepEqual(Object.keys(d).sort(),['date','free']);
  assert.equal(d.free.length,24);
  assert.ok(d.free.every((x:unknown)=>typeof x==='boolean'));
 }
 // A agenda não olha a ocupação: as horas do confirmado de A (único berço ativo) continuam livres.
 const all=body.days.flatMap((d:{date:string;free:boolean[]})=>d.free.map((f:boolean,h:number)=>({date:d.date,h,f})));
 const mark=(ms:number)=>{const sp=new Date(ms-3*3600000);return {date:sp.toISOString().slice(0,10),h:sp.getUTCHours()};};
 for(const ms of [Date.parse(startsAt),Date.parse(startsAt)+3600000]){const m=mark(ms);assert.equal(all.find((x:{date:string;h:number;f:boolean})=>x.date===m.date&&x.h===m.h)?.f,true,`hora ocupada deve vir livre: ${m.date} ${m.h}h`);}
 const text=JSON.stringify(body);
 for(const secret of ['Armadora Alfa Sigilosa','Atracação Sigilosa',k.id,A.orgId,serviceId,berthId,berth!.name,vessel!.name,'org','name','service'])
  assert.ok(!text.includes(secret),`não deve conter ${secret}`);
 // Sem parâmetros: hoje (SP) e 14 dias.
 const def=await (await get('availability',{token})).json();
 assert.equal(def.from,saoPauloDate());assert.equal(def.days.length,14);
 assert.equal((await get('availability?from=2030-13-40',{token})).status,400);
});

test('senha esquecida: link só com APP_URL; sem APP_URL, recusa mesmo com Host forjado',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const e=process.env as Record<string,string|undefined>,saved=e.APP_URL;
 try{
  e.APP_URL='https://portal.nautilus.test/';
  const r=await POST(new Request(BASE+'auth/password/forgot',{method:'POST',headers:{Origin:'http://evil.test',Host:'evil.test','Content-Type':'application/json','x-forwarded-for':'10.9.9.1'},body:JSON.stringify({email:u.email})}));
  assert.equal(r.status,200,await r.clone().text());
  assert.deepEqual(await r.json(),{ok:true});
  const mail=sent.find(m=>m.to===u.email);
  assert.ok(mail);
  assert.match(mail.body,/https:\/\/portal\.nautilus\.test\/portal\/senha\/[A-Za-z0-9_-]+/);
  assert.ok(!mail.body.includes('evil.test'));
  delete e.APP_URL;
  const r2=await post('auth/password/forgot',{body:{email:u.email}});
  assert.equal(r2.status,503);
 }finally{if(saved===undefined)delete e.APP_URL;else e.APP_URL=saved;}
});

test('convite: informação e aceite pelo handler; troca de senha na conta',async()=>{
 const {orgId}=await addPortalClient(db,{name:'Convidada SA'});
 const u=await addPortalUser(db,orgId,{password:null});
 const token=await createInvite(db,u.id,'convite',null);
 const info=await get('invite?token='+token);
 assert.equal(info.status,200);
 assert.deepEqual(await info.json(),{name:'Pessoa '+u.email.split('@')[0],email:u.email,orgName:'Convidada SA',purpose:'convite'});
 const ok=await post('auth/invite/accept',{body:{token,password:'Nova#Senha2026'}});
 assert.equal(ok.status,200);
 const session=await login(u.email,'Nova#Senha2026');
 const wrong=await post('account/password',{token:session,body:{currentPassword:'errada',newPassword:'Outra#Senha2026'}});
 assert.equal(wrong.status,400);
 const changed=await post('account/password',{token:session,body:{currentPassword:'Nova#Senha2026',newPassword:'Outra#Senha2026'}});
 assert.equal(changed.status,200);
 await login(u.email,'Outra#Senha2026');
});

test('aceite da proposta pelo handler; resposta repetida → 409',async()=>{
 await onlyBerth();
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 const token=await login(u.email,u.password);
 const {id}=await (await post('bookings/submit',{token,body:{serviceId,onboard:ONBOARD,vessel:{name:'Barco Aceite'},startsAt:hour(60),endsAt:hour(62)}})).json();
 await db.run("UPDATE berth_bookings SET status='proposta_enviada',proposed_cents=300000,proposal_text='Valor',proposal_version=1 WHERE id=?",id);
 const list=await (await get('bookings',{token})).json() as Record<string,unknown>[];
 assert.equal(list[0].proposed_cents,300000);assert.equal(list[0].status_label,'Proposta recebida');
 assert.equal((await post('bookings/answer',{token,body:{id,accept:'sim',proposalVersion:1}})).status,400);
 const r=await post('bookings/answer',{token,body:{id,accept:true,proposalVersion:1}});
 assert.equal(r.status,200);
 assert.equal((await db.first('SELECT status FROM berth_bookings WHERE id=?',id))?.status,'aceita');
 assert.equal((await post('bookings/answer',{token,body:{id,accept:true,proposalVersion:1}})).status,409);
});

test('OS do pedido cancelada no Planejamento: Meus pedidos (rota) e o e-mail mostram só o texto neutro, sem o motivo interno',async()=>{
 const berth=await onlyBerth();
 const {orgId}=await addPortalClient(db,{name:'Armadora Neutra'});
 const u=await addPortalUser(db,orgId);
 const token=await login(u.email,u.password);
 const sub=await post('bookings/submit',{token,body:{serviceId,onboard:ONBOARD,vessel:{name:'Netuno Neutro'},startsAt:hour(60),endsAt:hour(62)}});
 assert.equal(sub.status,200,await sub.clone().text());
 const {id}=await sub.json() as {id:string};
 const ver=async()=>(await db.first('SELECT version,proposal_version FROM berth_bookings WHERE id=?',id))!;
 await proposeBooking(db,actor,{id,proposedCents:300000,version:(await ver()).version,lines:await asIsLines(db,id)});
 await answerProposal(db,{user:{id:u.id,org_id:orgId,name:'Pessoa',email:u.email},sessionId:'x'},{id,accept:true,proposalVersion:(await ver()).proposal_version});
 const {workOrderId}=await confirmBooking(db,actor,{id,berthId:berth,version:(await ver()).version});
 sent=[];
 await cancelOrderAndNotify({workOrderId,reason:'Guindaste quebrado, custo interno'},actor);
 const list=await (await get('bookings',{token})).json() as Record<string,unknown>[];
 const mine=list.find(r=>r.id===id)!;
 assert.equal(mine.status_label,'Cancelado');
 assert.equal(mine.cancel_reason,'Agendamento cancelado pela base. O Comercial vai entrar em contato.');
 assert.ok(!JSON.stringify(list).includes('Guindaste'));
 assert.equal(sent.length,1);
 assert.match(sent[0].body,/Agendamento cancelado pela base\. O Comercial vai entrar em contato\./);
 assert.ok(!sent[0].body.includes('Guindaste'));
});
