import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {freshDatabase,addMember} from './helpers';
import type {Database} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
before(async()=>{ctx=await freshDatabase();db=ctx.database;});
after(async()=>{await ctx.drop();});

const t=()=>new Date().toISOString();
const code=async(p:Promise<unknown>)=>{try{await p;}catch(e){return (e as {code?:string}).code;}return undefined;};
const at=(h:number)=>`2030-01-01T${String(h).padStart(2,'0')}:00:00Z`;
let seq=0;
const berth=async()=>{
 const loc='loc'+(++seq),id='b'+seq;
 await db.run("INSERT INTO locations(id,kind,name,created_at,updated_at) VALUES(?,'unidade',?,?,?)",loc,'Unidade '+seq,t(),t());
 await db.run("INSERT INTO berths(id,name,location_id,position,created_at,updated_at) VALUES(?,?,?,?,?,?)",id,'Berço '+seq,loc,seq,t(),t());
 return id;
};
const block=async(berth_id:string,s:number,e:number)=>{
 const id='bl'+(++seq);
 await db.run("INSERT INTO berth_blocks(id,berth_id,starts_at,ends_at,reason,created_at) VALUES(?,?,?,?,'x',?)",id,berth_id,at(s),at(e),t());
 return id;
};
const occupy=async(berth_id:string,s:number,e:number)=>{
 const blk=await block(berth_id,s,e);
 await db.run("INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,block_id) VALUES(?,?,?,?,?)",'o'+(++seq),berth_id,at(s),at(e),blk);
};
const booking=async(over:{status?:string;s?:number;e?:number}={})=>{
 const n=++seq,o='org'+n;
 await db.run("INSERT INTO requester_orgs(id,name,acronym,category,color,created_at,updated_at) VALUES(?,?,?,'cliente','#112233',?,?)",o,'Cliente '+n,'C'+n,t(),t());
 await db.run("INSERT INTO portal_clients(org_id,created_at) VALUES(?,?)",o,t());
 const u='u'+n,v='v'+n,sv='s'+n,m=await addMember(db,'operator');
 await db.run("INSERT INTO portal_users(id,org_id,name,email,created_at) VALUES(?,?,'Ana',?,?)",u,o,`u${n}@x.com`,t());
 await db.run("INSERT INTO vessels(id,org_id,name,created_at,updated_at) VALUES(?,?,'Navio',?,?)",v,o,t(),t());
 await db.run("INSERT INTO activity_types(id,code,name,created_at,created_by,updated_at) VALUES(?,?,?,?,?,?)",'at'+n,'AT'+n,'Atividade '+n,t(),m.id,t());
 await db.run("INSERT INTO portal_services(id,name,hourly_cents,recorrente_cents,fixo_cents,activity_type_id,created_at,updated_at) VALUES(?,?,10000,9000,8000,?,?,?)",sv,'Serviço '+n,'at'+n,t(),t());
 return db.run("INSERT INTO berth_bookings(id,os_number,org_id,user_id,service_id,vessel_id,starts_at,ends_at,hours,hourly_cents,computed_cents,status,created_at) VALUES(?,?,?,?,?,?,?,?,2,10000,20000,?,?)",
  'bk'+n,1000+n,o,u,sv,v,at(over.s??8),at(over.e??10),over.status??'em_validacao',t());
};

test('berth_occupancy recusa sobreposição no mesmo berço',async()=>{
 const a=await berth(),b=await berth();
 await occupy(a,8,12);
 assert.equal(await code(occupy(a,11,13)),'23P01');
 await occupy(b,11,13);
 await occupy(a,12,14);
});

test('berth_occupancy exige exatamente uma origem',async()=>{
 const a=await berth(),blk=await block(a,1,2);
 assert.equal(await code(db.run("INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at) VALUES('ox',?,?,?)",a,at(3),at(4))),'23514');
 assert.equal(await code(db.run("INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,block_id) VALUES('oy',?,?,?,?)",a,at(1),at(2),blk)),undefined);
});

test('berth_bookings.status só aceita as 7 situações',async()=>{
 for(const s of ['em_validacao','proposta_enviada','aceita','confirmada','recusada','recusada_cliente','cancelada'])assert.equal(await code(booking({status:s})),undefined,s);
 assert.equal(await code(booking({status:'aceito'})),'23514');
});

test('starts_at e ends_at precisam ser hora cheia e fim > início',async()=>{
 assert.equal(await code(booking({s:10,e:10})),'23514');
 assert.equal(await code(booking({s:11,e:10})),'23514');
 const a=await berth();
 assert.equal(await code(db.run("INSERT INTO berth_blocks(id,berth_id,starts_at,ends_at,reason,created_at) VALUES('bh',?,?,?,'x',?)",a,'2030-01-01T08:30:00Z','2030-01-01T10:00:00Z',t())),'23514');
 assert.equal(await code(db.run("INSERT INTO berth_blocks(id,berth_id,starts_at,ends_at,reason,created_at) VALUES('bh2',?,?,?,'x',?)",a,at(8),'2030-01-01T10:00:30Z',t())),'23514');
});

test('IMO opcional com 7 dígitos e nome único por cliente',async()=>{
 await booking();
 const o=(await db.first<{org_id:string}>("SELECT org_id FROM vessels LIMIT 1"))!.org_id;
 const ins=(id:string,name:string,imo:string|null)=>db.run("INSERT INTO vessels(id,org_id,name,imo,created_at,updated_at) VALUES(?,?,?,?,?,?)",id,o,name,imo,t(),t());
 assert.equal(await code(ins('vi1','Outro','12AB567')),'23514');
 assert.equal(await code(ins('vi2','Outro','1234567')),undefined);
 assert.equal(await code(ins('vi3','Sem IMO',null)),undefined);
 assert.equal(await code(ins('vi4','OUTRO',null)),'23505');
});

test('tabelas removidas não existem',async()=>{
 for(const n of ['portal_terms','portal_mfa_codes','client_projects','vessel_documents','portal_notifications','portal_audits']){
  const r=await db.first<{x:string|null}>("SELECT to_regclass(?) AS x",n);
  assert.equal(r?.x,null,n);
 }
});

test('migração roda duas vezes sem erro',async()=>{
 const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0036_portal_fundacao.sql'),'utf8');
 await db.run(sql);
 await db.run(sql);
});

test('0036 recusa banco com sobras do Portal M1 (tabela, coluna ou formato antigo) e não grava nada',async()=>{
 const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0036_portal_fundacao.sql'),'utf8');
 const leftovers=[
  'CREATE TABLE portal_terms(version int PRIMARY KEY)',
  'CREATE TABLE portal_mfa_codes(session_id text PRIMARY KEY)',
  'CREATE TABLE client_projects(id text PRIMARY KEY)',
  'CREATE TABLE vessel_documents(id text PRIMARY KEY)',
  'CREATE TABLE portal_notifications(id text PRIMARY KEY)',
  'CREATE TABLE portal_audits(id text PRIMARY KEY)',
  "ALTER TABLE portal_clients ADD COLUMN status text NOT NULL DEFAULT 'em_analise'",
  'ALTER TABLE portal_clients DROP COLUMN active',
  'ALTER TABLE vessels ADD COLUMN loa_m numeric(6,2)',
  'ALTER TABLE vessels ADD COLUMN draft_m numeric(5,2)',
  "ALTER TABLE portal_users ADD COLUMN role text NOT NULL DEFAULT 'leitor'",
  'ALTER TABLE portal_sessions ADD COLUMN mfa_ok int NOT NULL DEFAULT 0',
 ];
 for(const leftover of leftovers){
  await assert.rejects(db.tx(async tx=>{await tx.run(leftover);await tx.run(sql);}),
   (e:{message:string})=>{assert.match(e.message,/Portal do M1 ainda presente: apague as tabelas antes da 0036/,leftover);return true;},leftover);
 }
 // A transação voltou atrás: o banco segue no formato novo e a 0036 roda de novo sem erro.
 assert.ok(await db.first("SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='portal_clients' AND column_name='active'"));
 await db.run(sql);
});

test('0036 sobre tabelas no formato do M1 (sem apagar) recusa em vez de seguir com NOTICE',async()=>{
 // Esquema de rascunho só com as tabelas do portal no formato do M1, como num banco em que a linha da 0036 foi apagada.
 const old=`CREATE TABLE portal_clients(org_id text PRIMARY KEY,status text NOT NULL DEFAULT 'em_analise',created_at text NOT NULL)`;
 await assert.rejects(db.tx(async tx=>{
  await tx.run('CREATE SCHEMA m1_sobra');
  await tx.run('SET LOCAL search_path TO m1_sobra,public');
  await tx.run(old);
  await tx.run(readFileSync(join(import.meta.dirname,'..','db','migrations','0036_portal_fundacao.sql'),'utf8'));
 }),/Portal do M1 ainda presente: apague as tabelas antes da 0036/);
 assert.equal((await db.first<{x:string|null}>("SELECT to_regnamespace('m1_sobra')::text x"))?.x,null);
});

test('membro aceita o acesso comercial; comercial_resp e berco (sobras do M1) são recusados',async()=>{
 const m=await addMember(db,'operator');
 await db.run("UPDATE members SET capabilities='{comercial,planejamento}' WHERE id=?",m.id);
 assert.equal(await code(db.run("UPDATE members SET capabilities='{vendas}' WHERE id=?",m.id)),'23514');
 assert.equal(await code(db.run("UPDATE members SET capabilities='{comercial_resp}' WHERE id=?",m.id)),'23514');
 assert.equal(await code(db.run("UPDATE members SET capabilities='{berco}' WHERE id=?",m.id)),'23514');
});

test('0036 converte comercial_resp em comercial (sem repetir) e tira comercial_resp e berco de todos',async()=>{
 // Banco que ainda tem os acessos do M1: sem a CHECK nova, como antes da 0036 reescrita.
 const resp=await addMember(db,'operator'),both=await addMember(db,'operator'),berco=await addMember(db,'planner'),plain=await addMember(db,'operator');
 await db.run('ALTER TABLE members DROP CONSTRAINT member_capabilities');
 await db.run("UPDATE members SET capabilities='{operacao,comercial_resp,berco}' WHERE id=?",resp.id);
 await db.run("UPDATE members SET capabilities='{comercial,comercial_resp}' WHERE id=?",both.id);
 await db.run("UPDATE members SET capabilities='{berco,planejamento}' WHERE id=?",berco.id);
 await db.run("UPDATE members SET capabilities='{financeiro}' WHERE id=?",plain.id);
 await db.run(readFileSync(join(import.meta.dirname,'..','db','migrations','0036_portal_fundacao.sql'),'utf8'));
 const caps=async(id:string)=>(await db.first<{capabilities:string[]}>('SELECT capabilities FROM members WHERE id=?',id))!.capabilities;
 assert.deepEqual(await caps(resp.id),['operacao','comercial']);
 assert.deepEqual(await caps(both.id),['comercial']);
 assert.deepEqual(await caps(berco.id),['planejamento']);
 assert.deepEqual(await caps(plain.id),['financeiro']);
 const left=await db.first<{n:number}>("SELECT count(*)::int n FROM members WHERE capabilities && ARRAY['comercial_resp','berco']::text[]");
 assert.equal(left!.n,0);
 // A CHECK voltou, já sem as sobras.
 assert.equal(await code(db.run("UPDATE members SET capabilities='{comercial_resp}' WHERE id=?",plain.id)),'23514');
});

test('dois confirmando o mesmo berço ao mesmo tempo: um passa, o outro recebe 23P01 (sem deadlock)',async()=>{
 const a=await berth();
 let ready=0;
 let release:()=>void=()=>{};
 const gate=new Promise<void>(r=>{release=r;});
 const attempt=(tag:string,s:number,e:number)=>db.tx(async tx=>{
  const id='cb'+tag+(++seq);
  // O bloqueio entra primeiro e toma FOR KEY SHARE no berço pela chave estrangeira.
  await tx.run("INSERT INTO berth_blocks(id,berth_id,starts_at,ends_at,reason,created_at) VALUES(?,?,?,?,'x',?)",id,a,at(s),at(e),t());
  if(++ready===2)release();
  await gate;
  await tx.run("INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,block_id) VALUES(?,?,?,?,?)",'oc'+id,a,at(s),at(e),id);
 });
 const r=await Promise.allSettled([attempt('x',8,12),attempt('y',10,14)]);
 const ok=r.filter(x=>x.status==='fulfilled').length;
 const codes=r.flatMap(x=>x.status==='rejected'?[(x.reason as {code?:string}).code]:[]);
 assert.equal(ok,1);
 assert.deepEqual(codes,['23P01']);
});
