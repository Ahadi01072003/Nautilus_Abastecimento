import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addPortalClient,addPortalUser,addLocation,servicePrices,asIsLines,ONBOARD,priceType} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin} from '../lib/portal-auth';
import {saveBerth} from '../lib/berths';
import {documentsVersion,saveService} from '../lib/portal-services';
import {saveClientPrice} from '../lib/commercial-prices';
import {proposeBooking} from '../lib/bookings';
import {flowsMutate} from '../lib/flows';
import {PORTAL_ROUTES} from '../lib/portal';
import {GET,POST} from '../app/api/portal/v1/[...path]/route';
import type {ServiceDocument} from '../lib/booking-lines';
import type {Database} from '../lib/db';
import type {Member} from '../lib/permissions';

// Isolamento: acesso a dado de outro cliente devolve 404, nunca 403 e nunca o dado.
// Toda rota nova do portal obriga a atualizar as listas abaixo e, com isso, a pensar no isolamento dela.
const GET_ROUTES=['availability','bookings','equipment-types','invite','me','services','vessels'];
const POST_ROUTES=['account/password','auth/invite/accept','auth/login','auth/logout','auth/password/forgot','bookings/answer','bookings/submit','signup'];

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,serviceId:string,typeId:string;
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>false,send:async()=>{}});
 actor=await addMember(db,'manager');
 await saveBerth(db,actor,{name:'Berço Isolado',locationId:await addLocation(db),active:true});
 const flow=(await flowsMutate('flows/save',{code:'ATR',name:'Atracação',steps:[{key:'atra-0001',name:'Atracação'}]},actor) as {id:string}).id;
 serviceId=(await saveService(db,actor,{name:'Atracação',...servicePrices(100000),activityTypeId:flow,active:true,documents:[{name:'Seguro do casco',description:'Apólice vigente'}]})).id;
 typeId='tp-iso';
 await db.run('INSERT INTO equipment_types(id,name,created_at,updated_at) VALUES(?,?,?,?)',typeId,'Guindaste Isolado',new Date().toISOString(),new Date().toISOString());
 await priceType(db,typeId,150000);
 await db.run('INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,?,?,?,ARRAY[]::text[],1)','eq-iso','GDT-ISO','Guindaste','Guindaste Isolado',typeId);
});
after(async()=>{setPortalMailer(null);await ctx.drop();});

const BASE='http://localhost/api/portal/v1/';
let ipCounter=0;
function request(method:'GET'|'POST',path:string,token:string,body?:unknown){
 const headers:Record<string,string>={'x-forwarded-for':`10.1.0.${++ipCounter}`,Origin:'http://localhost',Cookie:`nautilus_portal=${token}`};
 if(body!==undefined)headers['Content-Type']='application/json';
 return new Request(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
}
const get=(path:string,token:string)=>GET(request('GET',path,token));
const post=(path:string,token:string,body:unknown)=>POST(request('POST',path,token,body));
const hour=(h:number)=>new Date((Math.floor(Date.now()/3600000)+h)*3600000).toISOString();

async function signedIn(name:string){
 const {orgId}=await addPortalClient(db,{name});
 const u=await addPortalUser(db,orgId);
 const {token}=await portalLogin(u.email,u.password,null);
 return {orgId,token,email:u.email};
}

let world:Promise<Awaited<ReturnType<typeof setup>>>|null=null;
async function setup(){
 const A=await signedIn('Armadora Alfa Zeta'),B=await signedIn('Transportes Beta Omega');
 // A tem preço especial no serviço (a origem do preço nunca aparece ao cliente).
 await saveClientPrice(db,actor,{orgId:A.orgId,kind:'servico',itemId:serviceId,hourlyCents:88000});
 const svc=await db.first<{documents:unknown}>('SELECT documents FROM portal_services WHERE id=?',serviceId);
 const r=await post('bookings/submit',A.token,{serviceId,onboard:ONBOARD,documentsAck:true,documentsVersion:documentsVersion(svc!.documents as ServiceDocument[]),equipment:[{typeId,quantity:2,hours:1}],vessel:{name:'Zephyr Maximus Carrier',imo:'9074729'},startsAt:hour(30),endsAt:hour(32),notes:'Carga sigilosa'});
 assert.equal(r.status,200,await r.clone().text());
 const {id}=await r.json();
 const k=await db.first('SELECT vessel_id,version FROM berth_bookings WHERE id=?',id);
 await proposeBooking(db,actor,{id,proposedCents:777700,proposalText:'Proposta secreta',version:k!.version,lines:await asIsLines(db,id)});
 return {A,B,bookingId:id as string,vesselId:k!.vessel_id as string,secrets:['Armadora Alfa Zeta','Zephyr Maximus Carrier','9074729','Carga sigilosa','Proposta secreta','777700',id,k!.vessel_id,A.orgId,A.email]};
}
const w=()=>world??=setup();
/** Ciente da lista atual do serviço de teste. */
const DOCS=()=>({documentsAck:true,documentsVersion:documentsVersion([{name:'Seguro do casco',description:'Apólice vigente'}])});

test('lista fixa de rotas do portal',()=>{
 assert.deepEqual([...PORTAL_ROUTES.GET].sort(),GET_ROUTES);
 assert.deepEqual([...PORTAL_ROUTES.POST].sort(),POST_ROUTES);
});

test('nenhuma leitura de B traz dado de A',async()=>{
 const {B,secrets}=await w();
 for(const path of GET_ROUTES){
  if(path==='invite')continue;
  const r=await get(path,B.token);
  assert.equal(r.status,200,path);
  const text=await r.text();
  for(const s of secrets)assert.ok(!text.includes(s),`${path} vazou ${s}`);
 }
 assert.deepEqual(await (await get('bookings',B.token)).json(),[]);
 assert.deepEqual(await (await get('vessels',B.token)).json(),[]);
});

test('o cliente nunca recebe classe, origem do preço nem dado interno',async()=>{
 const {A}=await w();
 const FORBIDDEN=['client_class','clientClass','org_class','price_source','priceSource','especial','internal_note','current_hourly_cents','hourly_cents','hourlyCents','computed_cents','recorrente','fixo','documents_suggested','documentsSuggested','conflict'];
 for(const path of ['bookings','services','equipment-types','me','vessels']){
  const text=await (await get(path,A.token)).text();
  for(const f of FORBIDDEN)assert.ok(!text.includes(f),`${path} trouxe ${f}`);
 }
 const mine=await (await get('bookings',A.token)).json() as Record<string,unknown>[];
 assert.ok(mine.length>0);
 for(const k of mine){
  for(const f of FORBIDDEN)assert.ok(!(f in k),f);
  const lines=k.lines as Record<string,unknown>[];
  assert.equal(lines.length,2);
  for(const l of lines)for(const f of FORBIDDEN)assert.ok(!(f in l),`linha trouxe ${f}`);
 }
 // O valor/hora do cliente é o especial dele (sem dizer qual) e o tipo traz só id, nome e valor/hora.
 const services=await (await get('services',A.token)).json() as Record<string,unknown>[];
 assert.deepEqual(Object.keys(services[0]).sort(),['description','documents','documents_version','id','name','price_cents']);
 assert.equal(services[0].price_cents,88000);
 const eq=await (await get('equipment-types',A.token)).json() as {jornada:Record<string,unknown>;types:Record<string,unknown>[]};
 assert.deepEqual(Object.keys(eq).sort(),['jornada','types']);
 assert.deepEqual(Object.keys(eq.jornada).sort(),['end','start']);
 assert.deepEqual(Object.keys(eq.types[0]).sort(),['id','name','price_cents']);
 assert.ok(!/units|unidades|quantity|quantidade/i.test(JSON.stringify(eq)));
 // O envio devolve só o id e o número da OS (com um cliente à parte, para não mexer nos pedidos de A).
 const C=await signedIn('Cliente Gama');
 const r=await post('bookings/submit',C.token,{...DOCS(),serviceId,onboard:ONBOARD,vessel:{name:'Barco Gamma'},startsAt:hour(50),endsAt:hour(51)});
 assert.equal(r.status,200,await r.clone().text());
 assert.deepEqual(Object.keys(await r.json()).sort(),['id','osNumber']);
});

test('B não responde pedido de A (404); o pedido continua com a proposta',async()=>{
 const {B,bookingId}=await w();
 for(const accept of [true,false]){
  const r=await post('bookings/answer',B.token,{id:bookingId,accept,proposalVersion:1,reason:'não'});
  assert.equal(r.status,404);
  assert.ok(!(await r.text()).includes('Zephyr'));
 }
 assert.equal((await db.first('SELECT status FROM berth_bookings WHERE id=?',bookingId))?.status,'proposta_enviada');
 // A vê o próprio pedido com a proposta.
 const {A}=await w();
 const mine=await (await get('bookings',A.token)).json() as Record<string,unknown>[];
 assert.equal(mine.length,1);assert.equal(mine[0].proposed_cents,777700);
});

test('envio de B com embarcação de A → 404; org do corpo é ignorada',async()=>{
 const {A,B,vesselId}=await w();
 const r=await post('bookings/submit',B.token,{...DOCS(),serviceId,onboard:ONBOARD,vesselId,startsAt:hour(40),endsAt:hour(41)});
 assert.equal(r.status,404);
 assert.ok(!(await r.text()).includes('Zephyr'));
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM berth_bookings WHERE org_id=?',B.orgId))!.n,0);
 const ok=await post('bookings/submit',B.token,{...DOCS(),serviceId,onboard:ONBOARD,vessel:{name:'Barco Beta'},startsAt:hour(40),endsAt:hour(41),orgId:A.orgId});
 assert.equal(ok.status,200);
 const {id}=await ok.json();
 assert.equal((await db.first('SELECT org_id FROM berth_bookings WHERE id=?',id))?.org_id,B.orgId);
 assert.equal((await db.first<{n:number}>("SELECT count(*)::int n FROM vessels WHERE org_id=? AND name='Barco Beta'",A.orgId))!.n,0);
});

test('rota fora da lista responde 404 mesmo com sessão',async()=>{
 const {B}=await w();
 for(const path of ['home','vessel','notifications','terms','commercial/clients'])assert.equal((await get(path,B.token)).status,404,path);
 for(const path of ['vessels/save','terms/accept','account/mfa','commercial/clients/create'])assert.equal((await post(path,B.token,{})).status,404,path);
});
