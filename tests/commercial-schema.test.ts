import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import postgres from 'postgres';
import {ADMIN_URL,freshDatabase,addMember,addPortalClient,seedBooking,addActivityType} from './helpers';
import {derivedPrices} from '../lib/commercial-pricing';
import type {Database} from '../lib/db';

const NOW='2026-12-10T12:00:00.000Z';
const code=async(p:Promise<unknown>)=>{try{await p;return null;}catch(e){return (e as {code?:string}).code??String(e);}};

const addOrg=(db:Database,id:string)=>db.run("INSERT INTO requester_orgs(id,name,acronym,category,color,created_at,updated_at) VALUES(?,?,?,'cliente','#112233',?,?)",id,'Empresa '+id,id.toUpperCase(),NOW,NOW);
const addType=(db:Database,id:string,cols:{h:number|null;r:number|null;f:number|null})=>db.run('INSERT INTO equipment_types(id,name,hourly_cents,recorrente_cents,fixo_cents,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',id,'Tipo '+id,cols.h,cols.r,cols.f,NOW,NOW);
const addSignup=(db:Database,id:string,email:string,status:string)=>db.run(
 "INSERT INTO portal_signups(id,kind,cnpj,legal_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,status,created_at) VALUES(?,'empresa_nova','11222333000181','Empresa Ltda','(21) 3000-0000','Rio de Janeiro','RJ','Fulano',?,'(21) 99999-0000','Gerente',1,?,?,?)",id,email,NOW,status,NOW);
const audit=(db:Database,authorId:string,action:string)=>db.run("INSERT INTO audits(id,action,entity_id,author_id,author_name,created_at,detail) VALUES(?,?,?,?,'Fulano',?,'{}')",crypto.randomUUID(),action,crypto.randomUUID(),authorId,NOW);

test('migração 0044: arredondamento do SQL igual ao de derivedPrices',async()=>{
 const t=await freshDatabase();
 try{
  for(const x of [15000,25000,65000,150000,55000,5000,12345]){
   const r=await t.database.first('SELECT (round(?::int*0.9/1000.0)*1000)::int AS rec,(round(?::int*0.8/1000.0)*1000)::int AS fix',x,x);
   assert.deepEqual({recorrenteCents:r?.rec,fixoCents:r?.fix},derivedPrices(x),String(x));
  }
 }finally{await t.drop();}
});

test('migração 0044: preenchimento dos preços derivados e reaplicação',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0044_comercial_cadastro_precos.sql'),'utf8');
  // Volta ao estado de antes da migração (colunas novas vazias, sem a regra de tudo ou nada) e roda a migração inteira de novo.
  await db.run('ALTER TABLE portal_services ALTER COLUMN recorrente_cents DROP NOT NULL');
  await db.run('ALTER TABLE portal_services ALTER COLUMN fixo_cents DROP NOT NULL');
  await db.run('ALTER TABLE equipment_types DROP CONSTRAINT equipment_types_prices_all_or_none');
  const at=await addActivityType(db);
  for(const [id,h] of [['s1',65000],['s2',15000],['s3',150000]] as const)
   await db.run('INSERT INTO portal_services(id,name,hourly_cents,activity_type_id,created_at,updated_at) VALUES(?,?,?,?,?,?)',id,'Serviço '+id,h,at,NOW,NOW);
  await db.run('INSERT INTO equipment_types(id,name,hourly_cents,created_at,updated_at) VALUES(?,?,?,?,?)','e1','Tipo e1',25000,NOW,NOW);
  await db.run('INSERT INTO equipment_types(id,name,created_at,updated_at) VALUES(?,?,?,?)','e2','Tipo e2',NOW,NOW);
  // Pedido antigo (Spot) mantém a classe congelada: reaplicar a migração não a sobrescreve com a classe atual da empresa.
  const bk=await seedBooking(db,{startsAt:'2027-01-05T10:00:00Z',endsAt:'2027-01-05T12:00:00Z'});
  await db.run("UPDATE portal_clients SET client_class='fixo' WHERE org_id=?",bk.orgId);
  // O arquivo tem vários comandos: conexão própria (protocolo simples), no mesmo banco do teste.
  const url=new URL(ADMIN_URL);url.pathname='/'+(await db.first('SELECT current_database() AS n'))?.n;
  const raw=postgres(url.toString(),{max:1,onnotice:()=>{}});
  try{await raw.unsafe(sql);await raw.unsafe(sql);}finally{await raw.end();}
  const sv=Object.fromEntries((await db.all('SELECT id,recorrente_cents,fixo_cents FROM portal_services WHERE id IN (?,?,?)','s1','s2','s3')).map(r=>[r.id,[r.recorrente_cents,r.fixo_cents]]));
  assert.deepEqual(sv,{s1:[59000,52000],s2:[14000,12000],s3:[135000,120000]});
  const ty=Object.fromEntries((await db.all("SELECT id,recorrente_cents,fixo_cents FROM equipment_types WHERE id IN ('e1','e2')")).map(r=>[r.id,[r.recorrente_cents,r.fixo_cents]]));
  assert.deepEqual(ty,{e1:[23000,20000],e2:[null,null]});
  assert.equal((await db.first('SELECT client_class FROM berth_bookings WHERE id=?',bk.id))?.client_class,'spot');
  assert.equal(await code(db.run("UPDATE equipment_types SET hourly_cents=1000 WHERE id='e2'")),'23514');
 }finally{await t.drop();}
});

test('migração 0044: tipo com os três valores ou nenhum',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  await addType(db,'t1',{h:25000,r:23000,f:20000});
  assert.equal(await code(addType(db,'t2',{h:25000,r:null,f:null})),'23514');
  assert.equal(await code(addType(db,'t3',{h:null,r:23000,f:20000})),'23514');
  assert.equal(await code(addType(db,'t4',{h:25000,r:23000,f:null})),'23514');
  await addType(db,'t5',{h:null,r:null,f:null});
 }finally{await t.drop();}
});

test('migração 0044: CNPJ único entre empresas',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  await addOrg(db,'a');await addOrg(db,'b');
  const add=(cnpj:string,org:string)=>db.run("INSERT INTO org_cnpjs(cnpj,org_id,created_at) VALUES(?,?,?)",cnpj,org,NOW);
  await add('11222333000181','a');
  assert.equal(await code(add('11222333000181','b')),'23505');
  await add('11222333000262','a');
  assert.equal(await code(add('1122233300026','a')),'23514');
  assert.equal(await code(add('1122233300026x','a')),'23514');
 }finally{await t.drop();}
});

test('migração 0044: CNPJ alfanumérico aceito, minúscula recusada',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  await addOrg(db,'a');
  const add=(cnpj:string)=>db.run('INSERT INTO org_cnpjs(cnpj,org_id,created_at) VALUES(?,?,?)',cnpj,'a',NOW);
  const sign=(id:string,cnpj:string)=>db.run("INSERT INTO portal_signups(id,kind,cnpj,legal_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,created_at) VALUES(?,'empresa_nova',?,'E','1','R','RJ','F',?,'1','G',1,?,?)",id,cnpj,id+'@x.com',NOW,NOW);
  await add('12ABC34501DE35');
  assert.equal(await code(add('12abc34501de36')),'23514');
  assert.equal(await code(add('12ABC34501DE3A')),'23514');
  assert.equal(await code(add('12ABC34501DE')),'23514');
  await sign('a1','12ABC34501DE35');
  assert.equal(await code(sign('a2','12abc34501de35')),'23514');
  assert.equal(await code(sign('a3','12ABC34501DEA5')),'23514');
 }finally{await t.drop();}
});

test('migração 0044: cadastro com e-mail em aberto é único',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  await addSignup(db,'s1','a@x.com','em_analise');
  assert.equal(await code(addSignup(db,'s2','a@x.com','em_analise')),'23505');
  assert.equal(await code(addSignup(db,'s3','a@x.com','recusado')),'23505');
  await addSignup(db,'s4','b@x.com','aprovado');
  await addSignup(db,'s5','b@x.com','em_analise');
  await addSignup(db,'s6','b@x.com','aprovado');
  assert.equal(await code(addSignup(db,'s7','C@x.com','em_analise')),'23514');
  // acesso a empresa existente exige a empresa de destino
  assert.equal(await code(db.run("INSERT INTO portal_signups(id,kind,cnpj,legal_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,created_at) VALUES('s8','acesso','11222333000181','E','1','R','RJ','F','d@x.com','1','G',1,?,?)",NOW,NOW)),'23514');
 }finally{await t.drop();}
});

test('migração 0044: classe do cliente, histórico, preços especiais e pedidos',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const {orgId}=await addPortalClient(db);
  assert.equal((await db.first('SELECT client_class FROM portal_clients WHERE org_id=?',orgId))?.client_class,'spot');
  assert.equal(await code(db.run("UPDATE portal_clients SET client_class='ouro' WHERE org_id=?",orgId)),'23514');
  await db.run("UPDATE portal_clients SET client_class='fixo' WHERE org_id=?",orgId);
  await db.run("INSERT INTO portal_client_class_history(id,org_id,from_class,to_class,changed_at) VALUES('h1',?,NULL,'spot',?)",orgId,NOW);
  assert.equal(await code(db.run("INSERT INTO portal_client_class_history(id,org_id,from_class,to_class,changed_at) VALUES('h2',?,'spot','ouro',?)",orgId,NOW)),'23514');
  // preço especial: serviço ou tipo (um só), um por empresa
  await addType(db,'t1',{h:25000,r:23000,f:20000});
  const s=await seedBooking(db,{startsAt:'2027-01-05T10:00:00Z',endsAt:'2027-01-05T12:00:00Z'});
  const price=(id:string,svc:string|null,typ:string|null,cents=1000)=>db.run('INSERT INTO portal_client_prices(id,org_id,service_id,equipment_type_id,hourly_cents,updated_at) VALUES(?,?,?,?,?,?)',id,s.orgId,svc,typ,cents,NOW);
  await price('p1',s.serviceId,null);
  assert.equal(await code(price('p2',s.serviceId,null)),'23505');
  await price('p3',null,'t1');
  assert.equal(await code(price('p4',null,'t1')),'23505');
  assert.equal(await code(price('p5',s.serviceId,'t1')),'23514');
  assert.equal(await code(price('p6',null,null)),'23514');
  assert.equal(await code(price('p7',null,'t1',100000001)),'23514');
 }finally{await t.drop();}
});

test('migração 0044: pedidos recebem a classe',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const b=await seedBooking(db,{startsAt:'2027-01-05T10:00:00Z',endsAt:'2027-01-05T12:00:00Z'});
  assert.equal((await db.first('SELECT client_class FROM berth_bookings WHERE id=?',b.id))?.client_class,'spot');
  assert.equal(await code(db.run("UPDATE berth_bookings SET client_class='ouro' WHERE id=?",b.id)),'23514');
 }finally{await t.drop();}
});

test('migração 0044: auditoria do Comercial',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const ACTIONS=['Comercial: cadastro aprovado','Comercial: cadastro recusado','Comercial: cadastro reaberto','Comercial: classe do cliente alterada','Comercial: serviço salvo','Comercial: preço do tipo de equipamento alterado','Comercial: preço especial alterado','Comercial: CNPJ vinculado à empresa'];
  const com=await addMember(db,'operator');
  await db.run("UPDATE members SET capabilities=ARRAY['comercial']::text[] WHERE id=?",com.id);
  for(const a of ACTIONS)await audit(db,com.id,a);
  const sem=await addMember(db,'operator');
  await db.run("UPDATE members SET capabilities=ARRAY[]::text[] WHERE id=?",sem.id);
  for(const a of ACTIONS)await assert.rejects(()=>audit(db,sem.id,a),/Auditoria sem autorização/,a);
  // A ação não vira curinga: outra do Comercial sem vínculo continua recusada.
  await assert.rejects(()=>audit(db,com.id,'Comercial: qualquer coisa'),/Auditoria sem autorização/);
 }finally{await t.drop();}
});

test('migração 0044: avisos',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const NOVOS=['portal_cadastro','portal_pedido','portal_resposta'];
  assert.deepEqual((await db.first("SELECT types FROM alert_profile_defaults WHERE profile='manager'"))?.types.slice(-3),NOVOS);
  for(const p of ['planner','operator','maintainer','fueler','almoxarife'])
   assert.ok(!(await db.first('SELECT types FROM alert_profile_defaults WHERE profile=?',p))?.types.includes('portal_cadastro'),p);
  const com=await addMember(db,'operator'),semAcesso=await addMember(db,'operator'),vazio=await addMember(db,'operator'),semLista=await addMember(db,'operator');
  await db.run("UPDATE members SET capabilities=ARRAY['comercial']::text[] WHERE id IN (?,?,?)",com.id,vazio.id,semLista.id);
  await db.run("UPDATE members SET capabilities=ARRAY['planejamento']::text[] WHERE id=?",semAcesso.id);
  await db.run("UPDATE members SET alert_types=ARRAY['nc_critica']::text[] WHERE id IN (?,?)",com.id,semAcesso.id);
  await db.run("UPDATE members SET alert_types='{}'::text[] WHERE id=?",vazio.id);
  // Gestão guarda capabilities vazias (já tem todos os acessos): a lista própria também recebe os três tipos. Operador sem `comercial` não.
  const gestor=await addMember(db,'manager'),opLista=await addMember(db,'operator');
  await db.run("UPDATE members SET capabilities='{}'::text[],alert_types=ARRAY['nc_critica']::text[] WHERE id IN (?,?)",gestor.id,opLista.id);
  // Roda de novo só os UPDATE da migração (os de padrões e de listas personalizadas).
  const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0044_comercial_cadastro_precos.sql'),'utf8');
  const stmts=sql.match(/^UPDATE (?:alert_profile_defaults|members)[^;]*;/gm)||[];
  assert.ok(stmts.length>=2);
  const apply=async()=>{for(const s of stmts)await db.run(s);};
  const types=async(id:string)=>(await db.first('SELECT alert_types FROM members WHERE id=?',id))?.alert_types;
  await apply();
  assert.deepEqual(await types(com.id),['nc_critica',...NOVOS]);
  await apply();
  assert.deepEqual(await types(com.id),['nc_critica',...NOVOS]);
  assert.deepEqual(await types(semAcesso.id),['nc_critica']);
  assert.deepEqual(await types(gestor.id),['nc_critica',...NOVOS]);
  assert.deepEqual(await types(opLista.id),['nc_critica']);
  assert.deepEqual(await types(vazio.id),[]);
  assert.equal(await types(semLista.id),null);
  const m=(await db.first("SELECT types FROM alert_profile_defaults WHERE profile='manager'"))?.types;
  assert.equal(m.filter((x:string)=>x==='portal_cadastro').length,1);
  assert.deepEqual(m.slice(-3),NOVOS);
 }finally{await t.drop();}
});
