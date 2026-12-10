// Simulação dos documentos de equipamento (Entrega 4): SQL aplicado por cima da carga da Manutenção, como dono das tabelas.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {freshDatabase,addMember,ADMIN_URL} from './helpers';
import {buildSimulation,REAL_TESTE} from '../scripts/sim/manutencao-model';
import {toSql} from '../scripts/sim/manutencao-sql';
import {documentsSql,minimalPdf,DOC_TYPES} from '../scripts/sim/documentos-sql';
import {documentsBoard} from '../lib/documents';
import {sniff} from '../lib/finance-files';
import {saoPauloDate} from '../lib/sp-date';
import {setTestDatabase,type Database,type Row} from '../lib/db';
import type {Member} from '../lib/permissions';

const SEED=20261208,TODAY=saoPauloDate();
const maintenance=toSql(buildSimulation({today:'2026-12-08',seed:SEED,real:REAL_TESTE}));
const docs=documentsSql({today:TODAY,seed:SEED});

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,manager:Member;
let ctx2:Awaited<ReturnType<typeof freshDatabase>>,owner:postgres.Sql,owner2:postgres.Sql,admin:postgres.Sql,role:string;
const runOn=(conn:postgres.Sql,sql:string,setup='')=>conn.begin(async tx=>{await tx.unsafe(`SET LOCAL ROLE ${role}${setup}`);const last=(await tx.unsafe(sql) as unknown as Row[][]).at(-1);return last&&[...last];}) as Promise<Row[]|undefined>;
const run=(sql:string,setup='')=>runOn(owner,sql,setup);
const rejectsWith=(p:Promise<unknown>,message:string)=>assert.rejects(p,(e:Error)=>{assert.equal(e.message,message);return true;});
const count=async(q:string)=>(await db.first<{n:number}>(q))!.n;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 manager=await addMember(db,'manager',{mustChange:false});
 role='simdoc_dono_'+Math.random().toString(36).slice(2,8);
 admin=postgres(ADMIN_URL,{max:1,onnotice:()=>{}});
 await admin.unsafe(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER`);
 const connect=async(database:Database)=>{
  await database.run(`DO $$ DECLARE r record; BEGIN
   FOR r IN SELECT c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v') LOOP
    EXECUTE format('ALTER %s %I OWNER TO ${role}',CASE r.relkind WHEN 'r' THEN 'TABLE' ELSE 'VIEW' END,r.relname);
   END LOOP; END $$`);
  const name=(await database.first<{d:string}>('SELECT current_database() d'))!.d;
  const url=new URL(ADMIN_URL);url.pathname='/'+name;
  return postgres(url.toString(),{max:1,onnotice:()=>{}});
 };
 owner=await connect(db);
 // Segundo banco, sem a simulação da Manutenção.
 ctx2=await freshDatabase();owner2=await connect(ctx2.database);setTestDatabase(db);
 await run(maintenance.mirror);
 for(const file of maintenance.apply)await run(file);
});
after(async()=>{await owner.end();await owner2.end();await ctx2.drop();await ctx.drop();await admin.unsafe(`DROP ROLE IF EXISTS ${role}`);await admin.end();});

test('PDF mínimo é reconhecido pelo conteúdo',()=>{
 assert.equal(sniff(minimalPdf()),'application/pdf');
 assert.match(minimalPdf().toString('latin1'),/Documento simulado/);
});

test('simulação: documentos nas proporções',async()=>{
 await run(docs.apply);
 const board=await documentsBoard(manager);
 const lines=board.equipment.filter(e=>e.tag.startsWith('SIM-')).flatMap(e=>e.lines.filter(l=>l.required));
 const n=(s:string)=>lines.filter(l=>l.status===s).length;
 assert.ok(n('vencido')>=1&&n('vencido')<=3,`vencidos ${n('vencido')}`);
 assert.ok(n('vencendo')>=3&&n('vencendo')<=6,`vencendo ${n('vencendo')}`);
 assert.ok(n('faltando')>=2&&n('faltando')<=6,`faltando ${n('faltando')}`);
 assert.ok(lines.filter(l=>l.status==='encerrado').length+board.equipment.flatMap(e=>e.lines).filter(l=>l.status==='encerrado').length>=1,'encerrado');
 assert.ok(n('em_dia')>=10,`em dia ${n('em_dia')}`);
 // Só SIM- tem documento simulado; os 5 tipos existem; os arquivos são PDF.
 assert.equal(await count("SELECT count(*)::int n FROM equipment_documents WHERE id LIKE 'sim-doc-%' AND equipment_id NOT LIKE 'sim-%'"),0);
 assert.equal(await count('SELECT count(*)::int n FROM document_types'),DOC_TYPES.length);
 assert.equal(await count("SELECT count(*)::int n FROM equipment_document_versions WHERE id LIKE 'sim-docv-%' AND (content_type<>'application/pdf' OR size_bytes<>octet_length(content) OR convert_from(substr(content,1,5),'LATIN1')<>'%PDF-')"),0);
 assert.ok(await count("SELECT count(*)::int n FROM equipment_documents d WHERE (SELECT count(*) FROM equipment_document_versions v WHERE v.document_id=d.id)>1")>=1,'histórico de versões');
 assert.equal(await count("SELECT count(*)::int n FROM equipment_document_versions v JOIN members m ON m.id=v.created_by WHERE v.id LIKE 'sim-docv-%' AND (m.id NOT LIKE 'sim-%' OR m.profile<>'maintainer')"),0);
 assert.equal(await count('SELECT count(*)::int n FROM document_type_requirements'),DOC_TYPES.reduce((s,t)=>s+t.equipmentTypes.length,0));
});

test('simulação: recusas',async()=>{
 await rejectsWith(run(docs.apply),'Documentos simulados já aplicados: rode documentos-remove.sql antes.');
 await rejectsWith(runOn(owner2,docs.apply),'Carregue a simulação da Manutenção antes.');
 await db.run(`CREATE SCHEMA IF NOT EXISTS nautilus; GRANT USAGE ON SCHEMA nautilus TO ${role}`);
 const prod='; SET LOCAL search_path TO nautilus, public';
 await rejectsWith(run(docs.apply,prod),'Simulação não pode ser aplicada na produção.');
 await rejectsWith(run(docs.remove,prod),'Simulação não pode ser removida na produção.');
});

test('simulação: a mesma semente gera o mesmo SQL',()=>{
 assert.equal(documentsSql({today:TODAY,seed:SEED}).apply,docs.apply);
 assert.notEqual(documentsSql({today:TODAY,seed:SEED+1}).apply,docs.apply);
});

test('simulação: remoção',async()=>{
 await run(docs.remove);
 assert.equal(await count("SELECT count(*)::int n FROM equipment_documents WHERE id LIKE 'sim-doc-%'"),0);
 assert.equal(await count("SELECT count(*)::int n FROM equipment_document_versions WHERE id LIKE 'sim-docv-%'"),0);
 assert.equal(await count('SELECT count(*)::int n FROM document_types'),5);
 await run(docs.remove);// de novo, sem erro
 // O remove.sql da Manutenção roda com documentos simulados carregados.
 await run(docs.apply);
 assert.ok(await count("SELECT count(*)::int n FROM equipment_documents WHERE id LIKE 'sim-doc-%'")>0);
 await run(maintenance.remove);
 assert.equal(await count("SELECT count(*)::int n FROM equipment_documents WHERE id LIKE 'sim-doc-%'"),0);
 assert.equal(await count("SELECT count(*)::int n FROM equipment WHERE id LIKE 'sim-%'"),0);
 assert.equal(await count('SELECT count(*)::int n FROM document_types'),5);
 // Travas religadas depois da remoção.
 assert.equal(await count("SELECT count(*)::int n FROM pg_trigger WHERE tgname IN ('document_guard','document_version_immutable') AND tgenabled='O'"),2);
});

test('simulação: documento real num SIM- segura o equipamento na remoção',async()=>{
 for(const file of maintenance.apply)await run(file);
 await run(docs.apply);
 const target=(await db.first<{equipment_id:string}>("SELECT DISTINCT equipment_id FROM equipment_documents d WHERE id LIKE 'sim-doc-%' AND NOT EXISTS (SELECT 1 FROM equipment_documents m JOIN document_types t ON t.id=m.document_type_id WHERE m.equipment_id=d.equipment_id AND t.name='Manual do fabricante') ORDER BY 1 LIMIT 1"))!;
 await db.run("INSERT INTO equipment_documents(id,equipment_id,document_type_id,status,created_at,created_by,created_by_name) VALUES('real-doc',?,(SELECT id FROM document_types WHERE name='Manual do fabricante'),'ativo',?,?,?)",target.equipment_id,new Date().toISOString(),manager.id,manager.name);
 const out=await run(maintenance.remove);
 assert.ok(out!.some(r=>r.tabela==='equipment_documents'&&r.id==='real-doc'));
 assert.equal(await count("SELECT count(*)::int n FROM equipment_documents WHERE id LIKE 'sim-doc-%'"),0);
 assert.deepEqual(await db.all('SELECT active FROM equipment WHERE id=?',target.equipment_id),[{active:0}]);
});
