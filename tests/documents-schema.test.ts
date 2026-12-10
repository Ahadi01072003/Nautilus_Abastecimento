import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {freshDatabase,addMember} from './helpers';
import type {Database} from '../lib/db';

const NOW='2026-12-10T12:00:00.000Z';

async function seed(db:Database){
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES('eq1','EMP-01','Empilhadeira','Empilhadeira',ARRAY[]::text[],1)");
 await db.run("INSERT INTO document_types(id,name,created_at,updated_at) VALUES('dt1','CRLV',?,?)",NOW,NOW);
 const m=await addMember(db,'manager');
 return m;
}
const addDoc=(db:Database,id:string,status='ativo',extra:{closed?:string}={})=>db.run(
 'INSERT INTO equipment_documents(id,equipment_id,document_type_id,status,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name,close_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
 id,'eq1','dt1',status,NOW,null,'Fulano',status==='encerrado'?NOW:null,status==='encerrado'?extra.closed??null:null,status==='encerrado'?'Fulano':null,status==='encerrado'?'Substituído':null);
const addVersion=(db:Database,id:string,over:{expires_on?:string|null;content_type?:string;size_bytes?:number}={})=>db.run(
 'INSERT INTO equipment_document_versions(id,document_id,expires_on,file_name,content_type,size_bytes,content,created_at,created_by_name) VALUES(?,?,?,?,?,?,?,?,?)',
 id,'d1',over.expires_on===undefined?'2026-12-31':over.expires_on,'a.pdf',over.content_type??'application/pdf',over.size_bytes??3,Buffer.from('abc'),NOW,'Fulano');

test('migração 0042: um ativo por equipamento e tipo',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;const m=await seed(db);
  await addDoc(db,'d1');
  await assert.rejects(()=>addDoc(db,'d2'),/unique|duplicate|único/i);
  await db.run("UPDATE equipment_documents SET status='encerrado',closed_at=?,closed_by=?,closed_by_name='Fulano',close_reason='Troca' WHERE id='d1'",NOW,m.id);
  await addDoc(db,'d2');
  await assert.rejects(()=>addDoc(db,'d4','encerrado'),/closure|check|violação/i);
  await addDoc(db,'d3','encerrado',{closed:m.id});
 }finally{await t.drop();}
});

test('migração 0042: versão é imutável e documento não é apagado',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;const m=await seed(db);
  await addDoc(db,'d1');await addVersion(db,'v1');
  await assert.rejects(()=>db.run("UPDATE equipment_document_versions SET notes='x' WHERE id='v1'"));
  await assert.rejects(()=>db.run("DELETE FROM equipment_document_versions WHERE id='v1'"));
  await assert.rejects(()=>db.run("DELETE FROM equipment_documents WHERE id='d1'"));
  // Encerrar sem os campos de encerramento é barrado pelo CHECK; mudar a identidade é barrado pelo gatilho.
  await assert.rejects(()=>db.run("UPDATE equipment_documents SET status='encerrado' WHERE id='d1'"));
  // Encerrar sem dizer quem encerrou também é barrado: closed_by é obrigatório no encerrado.
  await assert.rejects(()=>db.run("UPDATE equipment_documents SET status='encerrado',closed_at=?,closed_by_name='Fulano',close_reason='Troca' WHERE id='d1'",NOW));
  await assert.rejects(()=>db.run("UPDATE equipment_documents SET created_by_name='Outro' WHERE id='d1'"));
  await db.run("UPDATE equipment_documents SET status='encerrado',closed_at=?,closed_by=?,closed_by_name='Fulano',close_reason='Troca' WHERE id='d1'",NOW,m.id);
  await assert.rejects(()=>db.run("UPDATE equipment_documents SET status='ativo',closed_at=NULL,closed_by=NULL,closed_by_name=NULL,close_reason=NULL WHERE id='d1'"));
  await assert.rejects(()=>db.run("UPDATE equipment_documents SET close_reason='Outra' WHERE id='d1'"));
  assert.equal((await db.first("SELECT status FROM equipment_documents WHERE id='d1'"))?.status,'encerrado');
 }finally{await t.drop();}
});

test('migração 0042: validade e arquivo validados',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;await seed(db);
  await addDoc(db,'d1');
  await assert.rejects(()=>addVersion(db,'v1',{expires_on:'12/12/2026'}));
  await assert.rejects(()=>addVersion(db,'v1',{size_bytes:4194305}));
  await assert.rejects(()=>addVersion(db,'v1',{size_bytes:0}));
  await assert.rejects(()=>addVersion(db,'v1',{content_type:'text/plain'}));
  await assert.rejects(()=>db.run("INSERT INTO document_types(id,name,alert_days,created_at,updated_at) VALUES('dt2','Outro',366,?,?)",NOW,NOW));
  await assert.rejects(()=>db.run("INSERT INTO document_types(id,name,created_at,updated_at) VALUES('dt3','crlv',?,?)",NOW,NOW));
  await addVersion(db,'v1',{expires_on:null});
  await addVersion(db,'v2',{size_bytes:4194304,content_type:'image/png'});
 }finally{await t.drop();}
});

test('migração 0042: avisos de documento nos padrões e nas listas personalizadas',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  for(const profile of ['manager','maintainer']){
   const r=await db.first('SELECT types FROM alert_profile_defaults WHERE profile=?',profile);
   // Gestão ganha depois os avisos do Comercial (0044): os de documento seguem juntos, nesta ordem.
   const i=r?.types.indexOf('doc_vencendo');
   assert.ok(i>=0,profile);
   assert.deepEqual(r?.types.slice(i,i+2),['doc_vencendo','doc_vencido'],profile);
  }
  for(const profile of ['planner','operator','fueler','almoxarife']){
   const r=await db.first('SELECT types FROM alert_profile_defaults WHERE profile=?',profile);
   assert.ok(!r?.types.includes('doc_vencendo'),profile);
  }
  const maint=await addMember(db,'maintainer'),planner=await addMember(db,'planner'),semLista=await addMember(db,'manager');
  await db.run("UPDATE members SET alert_types=ARRAY['nc_critica']::text[] WHERE id=?",maint.id);
  await db.run("UPDATE members SET alert_types=ARRAY['nc_critica']::text[] WHERE id=?",planner.id);
  const vazio=await addMember(db,'maintainer');
  await db.run("UPDATE members SET alert_types='{}'::text[] WHERE id=?",vazio.id);
  // Roda de novo só os UPDATE da migração (os de padrões e de listas personalizadas).
  const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0042_documentos.sql'),'utf8');
  const stmts=sql.match(/^UPDATE (?:alert_profile_defaults|members)[^;]*;/gm)||[];
  assert.ok(stmts.length>=4);
  const apply=async()=>{for(const s of stmts)await db.run(s);};
  await apply();
  assert.deepEqual((await db.first('SELECT alert_types FROM members WHERE id=?',maint.id))?.alert_types,['nc_critica','doc_vencendo','doc_vencido']);
  await apply();
  assert.deepEqual((await db.first('SELECT alert_types FROM members WHERE id=?',maint.id))?.alert_types,['nc_critica','doc_vencendo','doc_vencido']);
  assert.deepEqual((await db.first('SELECT alert_types FROM members WHERE id=?',planner.id))?.alert_types,['nc_critica']);
  assert.equal((await db.first('SELECT alert_types FROM members WHERE id=?',semLista.id))?.alert_types,null);
  // Lista vazia é "não recebo nada": a migração não liga aviso para quem desligou todos.
  assert.deepEqual((await db.first('SELECT alert_types FROM members WHERE id=?',vazio.id))?.alert_types,[]);
  const r=await db.first("SELECT types FROM alert_profile_defaults WHERE profile='manager'");
  assert.equal(r?.types.filter((x:string)=>x==='doc_vencendo').length,1);
 }finally{await t.drop();}
});
