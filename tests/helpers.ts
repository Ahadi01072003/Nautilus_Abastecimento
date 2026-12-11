// Banco Postgres isolado por arquivo de teste. Requer TEST_DATABASE_URL apontando
// para um servidor local descartável (nunca produção). Nenhum e-mail real é enviado.
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import postgres from 'postgres';
import {connect,setTestDatabase,type Database} from '../lib/db';
import {hashPassword} from '../lib/auth';
import {effectiveCaps,type Member} from '../lib/permissions';
import {derivedPrices} from '../lib/commercial-pricing';

export const ADMIN_URL=process.env.TEST_DATABASE_URL||'postgres://postgres@127.0.0.1:55432/postgres';
process.env.DEFAULT_PASSWORD='Primeiro@2026';
process.env.EMAIL_ENABLED='false';

export async function freshDatabase(){
 const name='nautilus_t_'+Math.random().toString(36).slice(2,10);
 const admin=postgres(ADMIN_URL,{max:1,onnotice:()=>{}});
 await admin.unsafe(`CREATE DATABASE ${name}`);
 const url=new URL(ADMIN_URL);url.pathname='/'+name;
 const setup=postgres(url.toString(),{max:1,onnotice:()=>{}});
 const dir=join(import.meta.dirname,'..','db','migrations');
 for(const file of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await setup.unsafe(readFileSync(join(dir,file),'utf8'));
 await setup.end();
 const database=connect(url.toString(),{max:4});
 setTestDatabase(database);
 return {database,async drop(){setTestDatabase(null);await database.end();await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);await admin.end();}};
}

let counter=0;
export async function addMember(database:Database,profile:Member['profile'],opts:{username?:string;email?:string|null;password?:string;mustChange?:boolean;active?:boolean}={}){
 const id=crypto.randomUUID(),username=opts.username||`${profile}${++counter}`,t=new Date().toISOString();
 await database.run('INSERT INTO members(id,username,email,name,profile,active,created_at,password_hash,must_change_password,password_changed_at,capabilities) VALUES(?,?,?,?,?,?,?,?,?,?,?::text[])',id,username,opts.email===undefined?`${username}@example.com`:opts.email,'Pessoa '+username,profile,opts.active===false?0:1,t,await hashPassword(opts.password||'Primeiro@2026'),opts.mustChange===false?0:1,t,effectiveCaps(profile,[]).filter(c=>profile!=='manager'&&!!c));
 return {id,username,name:'Pessoa '+username,profile,active:1} as Member&{username:string};
}

/** Cadastro operacional mínimo: diesel (L) e gás (cilindros), equipamento e operador. */
export async function seedOperation(database:Database){
 await database.run("INSERT INTO fuels(id,name,unit,integral,capacity_milli,minimum_milli,stock_milli,lead_days,provisional,active) VALUES('diesel','Diesel','L',0,1000000,100000,0,2,1,1),('gas','Gás','cilindros',1,10000,2000,0,5,1,1)");
 await database.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES('eq1','EMP-01','Empilhadeira','Empilhadeira',ARRAY['diesel'],1),('eq2','EMP-02','Empilhadeira a gás','Empilhadeira',ARRAY['gas'],1)");
 await database.run("INSERT INTO operators(id,name,badge,active) VALUES('op1','Operador Um','',1)");
}
export const key=()=>crypto.randomUUID();

/** Cliente do portal: org `cliente`, o gestor que a cadastrou e o registro em portal_clients (ativo por padrão). */
export async function addPortalClient(database:Database,opts:{active?:boolean;name?:string}={}){
 const n=++counter,orgId=crypto.randomUUID(),t=new Date().toISOString();
 const manager=await addMember(database,'manager');
 await database.run("INSERT INTO requester_orgs(id,name,acronym,category,color,created_at,updated_at) VALUES(?,?,?,'cliente','#112233',?,?)",orgId,opts.name||`Cliente ${n}`,`CL${n}`,t,t);
 await database.run('INSERT INTO portal_clients(org_id,active,created_at,created_by,created_by_name) VALUES(?,?,?,?,?)',orgId,opts.active===false?0:1,t,manager.id,manager.name);
 return {orgId,memberId:manager.id};
}
/** Usuário do portal com senha definida (password:null = convite ainda não aceito). */
export async function addPortalUser(database:Database,orgId:string,opts:{email?:string;password?:string|null}={}){
 const id=crypto.randomUUID(),mail=opts.email||`usuario${++counter}@cliente.com`,password=opts.password===undefined?'Barco2026x':opts.password;
 await database.run('INSERT INTO portal_users(id,org_id,name,email,password_hash,created_at,password_changed_at) VALUES(?,?,?,?,?,?,?)',id,orgId,'Pessoa '+mail.split('@')[0],mail,password===null?null:await hashPassword(password),new Date().toISOString(),password===null?null:new Date().toISOString());
 return {id,email:mail,password:password??''};
}

/** Unidade (local raiz) mínima, para berços. */
export async function addLocation(database:Database,name?:string){
 const id=crypto.randomUUID(),t=new Date().toISOString();
 await database.run("INSERT INTO locations(id,kind,name,created_at,updated_at) VALUES(?,'unidade',?,?,?)",id,name||`Unidade ${++counter}`,t,t);
 return id;
}
/** Preço do tipo de equipamento nos três valores (Spot e os derivados pela regra) ou os três nulos: o CHECK da 0044 exige tudo ou nada. */
export async function priceType(database:Database,typeId:string,spotCents:number|null){
 const d=spotCents==null?null:derivedPrices(spotCents);
 await database.run('UPDATE equipment_types SET hourly_cents=?,recorrente_cents=?,fixo_cents=? WHERE id=?',spotCents,d?.recorrenteCents??null,d?.fixoCents??null,typeId);
}
/** Os três valores de um serviço a partir do Spot (para `saveService` e `commercial/services/save`). */
export const servicePrices=(spotCents:number)=>({hourlyCents:spotCents,...derivedPrices(spotCents)});
/** Tipo de atividade mínimo (ativo por padrão). Precisa de um membro existente como autor. */
export async function addActivityType(database:Database,opts:{active?:boolean}={}){
 const n=++counter,id='at'+crypto.randomUUID().slice(0,8),t=new Date().toISOString(),author=await addMember(database,'manager');
 await database.run('INSERT INTO activity_types(id,code,name,active,created_at,created_by,updated_at) VALUES(?,?,?,?,?,?,?)',id,'AT'+n,'Atividade '+n,opts.active===false?0:1,t,author.id,t);
 return id;
}
let osCounter=1000;
/** Pedido mínimo (berth_bookings) que satisfaz CHECKs e FKs: cliente, usuário, serviço, atividade e embarcação.
 *  Não cria ocupação: quem testa insere em berth_occupancy. Datas em ISO (hora cheia). */
export async function seedBooking(database:Database,opts:{startsAt:string;endsAt:string;status?:string;berthId?:string|null;orgId?:string;userId?:string;serviceId?:string;vesselId?:string}){
 const t=new Date().toISOString(),id=crypto.randomUUID();
 const orgId=opts.orgId||(await addPortalClient(database)).orgId;
 const userId=opts.userId||(await addPortalUser(database,orgId)).id;
 let serviceId=opts.serviceId;
 if(!serviceId){
  serviceId=crypto.randomUUID();
  await database.run('INSERT INTO portal_services(id,name,hourly_cents,recorrente_cents,fixo_cents,activity_type_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',serviceId,'Serviço '+serviceId.slice(0,6),10000,derivedPrices(10000).recorrenteCents,derivedPrices(10000).fixoCents,await addActivityType(database),t,t);
 }
 let vesselId=opts.vesselId;
 if(!vesselId){
  vesselId=crypto.randomUUID();
  await database.run('INSERT INTO vessels(id,org_id,name,created_at,updated_at) VALUES(?,?,?,?,?)',vesselId,orgId,'Barco '+vesselId.slice(0,6),t,t);
 }
 const hours=(Date.parse(opts.endsAt)-Date.parse(opts.startsAt))/3600000,osNumber=++osCounter;
 await database.run('INSERT INTO berth_bookings(id,os_number,org_id,user_id,service_id,vessel_id,starts_at,ends_at,hours,hourly_cents,computed_cents,status,berth_id,created_at,requested_starts_at,requested_ends_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,osNumber,orgId,userId,serviceId,vesselId,opts.startsAt,opts.endsAt,hours,10000,hours*10000,opts.status||'confirmada',opts.berthId??null,t,opts.startsAt,opts.endsAt);
 // Todo pedido tem a linha do serviço (quantidade 1, horas do período), como o envio grava.
 await database.run("INSERT INTO berth_booking_lines(id,booking_id,position,kind,quantity,hours,hourly_cents,computed_cents,created_at) VALUES(?,?,0,'servico',1,?,10000,?,?)",crypto.randomUUID(),id,hours,hours*10000,t);
 return {id,osNumber,orgId,userId,serviceId,vesselId};
}

/** Linhas da proposta "como pedido": todas as linhas atuais do pedido, incluídas, com a quantidade, as horas e o valor calculado do pedido original
 *  (o serviço, com as horas do período vigente). Para quem só quer enviar a proposta sem mexer em nada. */
export async function asIsLines(database:Database|import('../lib/db').Executor,bookingId:string){
 const ls=await database.all('SELECT id,kind,quantity,hours,computed_cents FROM berth_booking_lines WHERE booking_id=? ORDER BY position',bookingId);
 return ls.map(l=>({id:l.id as string,included:true,quantity:l.quantity as number,hours:l.hours as number,cents:Number(l.computed_cents)}));
}

/** Abre uma transação que executa `fn` e fica aberta (segurando os bloqueios) até `release()`. */
export async function holdTx(database:Database,fn:(tx:import('../lib/db').Executor)=>Promise<unknown>){
 let release!:()=>void,ready!:()=>void,failed!:(e:unknown)=>void;
 const gate=new Promise<void>(r=>{release=r;}),started=new Promise<void>((r,f)=>{ready=r;failed=f;});
 const done=database.tx(async tx=>{try{await fn(tx);}catch(e){failed(e);throw e;}ready();await gate;});
 await started;
 return {release,done};
}
/** Espera até alguma sessão deste banco estar parada esperando um bloqueio (falha após ~5 s). */
export async function waitForLockWait(database:Database){
 for(let i=0;i<250;i++){
  const r=await database.first<{n:number}>("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'");
  if(r!.n>0)return;
  await new Promise(res=>setTimeout(res,20));
 }
 throw new Error('Nenhuma sessão esperando bloqueio.');
}

/** Responsável a bordo válido (obrigatório no envio do pedido). */
export const ONBOARD={name:'Comandante Teste',phone:'(21) 99999-0000'};
