import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addActivityType,servicePrices,ADMIN_URL} from './helpers';
import {connect} from '../lib/db';
import {saveService,listServices,documentsVersion} from '../lib/portal-services';
import {normalizeDocuments} from '../lib/booking-lines';
import {SUGGESTED_DOCUMENTS,suggestedDocumentsSql,suggestedDocumentsScript} from '../scripts/sim/comercial-documentos';
import type {Database} from '../lib/db';
import type {Member} from '../lib/permissions';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,flow:string,seq=0;
before(async()=>{ctx=await freshDatabase();db=ctx.database;actor=await addMember(db,'manager');flow=await addActivityType(db);});
after(()=>ctx.drop());

const base=(name:string)=>({name,...servicePrices(10000),activityTypeId:flow,active:true});
const get=async(id:string)=>(await listServices(db,{activeOnly:false})).find(s=>s.id===id)!;
const lastAudit=async(id:string)=>JSON.parse((await db.first<{detail:string}>("SELECT detail FROM audits WHERE entity_id=? AND action='Comercial: serviço salvo' ORDER BY created_at DESC,id DESC LIMIT 1",id))!.detail);

test('serviço guarda a lista de documentos normalizada e audita antes e depois',async()=>{
 const {id}=await saveService(db,actor,{...base('Docs '+(++seq)),documents:[{name:' APR ',description:'Análise preliminar'}]});
 const s=await get(id);
 assert.deepEqual(s.documents,[{name:'APR',description:'Análise preliminar'}]);
 assert.equal((await lastAudit(id)).after.documents.length,1);
 await saveService(db,actor,{...base(s.name),id,version:s.version,documents:[{name:'APR',description:'Análise preliminar'},{name:'Plano de içamento',description:''}]});
 const a=await lastAudit(id);
 assert.deepEqual(a.before.documents,[{name:'APR',description:'Análise preliminar'}]);
 assert.equal(a.after.documents.length,2);
});

test('salvar sem documents mantém a lista; salvar o diálogo tira o selo de sugestão',async()=>{
 const {id}=await saveService(db,actor,{...base('Docs '+(++seq)),documents:[{name:'APR',description:''}]});
 await db.run('UPDATE portal_services SET documents_suggested=1 WHERE id=?',id);
 let s=await get(id);
 assert.equal(s.documents_suggested,1);
 await saveService(db,actor,{...base(s.name),id,version:s.version,description:'ajuste'});
 s=await get(id);
 assert.deepEqual(s.documents,[{name:'APR',description:''}]);
 assert.equal(s.documents_suggested,1,'sem documents o selo continua');
 await saveService(db,actor,{...base(s.name),id,version:s.version,documents:s.documents});
 s=await get(id);
 assert.equal(s.documents_suggested,0);
 assert.deepEqual(s.documents,[{name:'APR',description:''}]);
});

test('nome em branco é recusado',async()=>{
 await assert.rejects(saveService(db,actor,{...base('Docs '+(++seq)),documents:[{name:'  ',description:'x'}]}),/Informe o nome de cada documento/);
});

test('documentsVersion muda quando a lista muda e não muda ao salvar igual',async()=>{
 const {id}=await saveService(db,actor,{...base('Docs '+(++seq)),documents:[{name:'APR',description:''}]});
 let s=await get(id);
 const v1=documentsVersion(s.documents);
 assert.match(v1,/^[0-9a-f]{16}$/);
 await saveService(db,actor,{...base(s.name),id,version:s.version,documents:[{name:' APR ',description:''}]});
 s=await get(id);
 assert.equal(documentsVersion(s.documents),v1);
 await saveService(db,actor,{...base(s.name),id,version:s.version,documents:[{name:'APR',description:''},{name:'ART',description:''}]});
 assert.notEqual(documentsVersion((await get(id)).documents),v1);
});

test('listas sugeridas: SQL idempotente e só onde a lista está vazia',async()=>{
 const [emptyName,ownName]=Object.keys(SUGGESTED_DOCUMENTS);
 const empty=(await saveService(db,actor,base(emptyName))).id;
 const own=(await saveService(db,actor,{...base(ownName),documents:[{name:'Documento próprio',description:''}]})).id;
 for(const stmt of suggestedDocumentsSql().split('\n'))await db.run(stmt);
 for(const stmt of suggestedDocumentsSql().split('\n'))await db.run(stmt);
 const e=await get(empty),o=await get(own);
 assert.deepEqual(e.documents,SUGGESTED_DOCUMENTS[emptyName]);
 assert.equal(e.documents_suggested,1);
 assert.deepEqual(o.documents,[{name:'Documento próprio',description:''}]);
 assert.equal(o.documents_suggested,0);
 const keys=Object.keys(SUGGESTED_DOCUMENTS);
 assert.equal(keys.length,24);
 for(const k of keys){
  const list=SUGGESTED_DOCUMENTS[k];
  assert.ok(list.length>=2&&list.length<=4,k);
  assert.deepEqual(normalizeDocuments(list),list,k);
 }
});

test('roteiro sugerido: BEGIN, 24 UPDATEs terminados, COMMIT; roda inteiro como uma consulta simples e é idempotente',async()=>{
 const lines=suggestedDocumentsScript().trimEnd().split('\n');
 assert.equal(lines[0],'BEGIN;');
 assert.equal(lines.at(-1),'COMMIT;');
 const updates=lines.slice(1,-1);
 assert.equal(updates.length,24);
 for(const u of updates){assert.ok(u.startsWith('UPDATE portal_services SET ')&&u.endsWith(';'),u.slice(0,60));}
 const name=Object.keys(SUGGESTED_DOCUMENTS)[5];
 const {id}=await saveService(db,actor,base(name));
 // BEGIN;/COMMIT; exigem uma conexão só (o pool recusa); sem parâmetros o driver manda tudo como consulta simples.
 const dbName=(await db.first<{n:string}>('SELECT current_database() AS n'))!.n;
 const url=new URL(ADMIN_URL);url.pathname='/'+dbName;
 const one=connect(url.toString(),{max:1});
 try{await one.run(suggestedDocumentsScript());}catch(e){await one.end();throw e;}
 const once=await get(id);
 try{await one.run(suggestedDocumentsScript());}finally{await one.end();}
 const twice=await get(id);
 assert.deepEqual(once.documents,SUGGESTED_DOCUMENTS[name]);
 assert.equal(once.documents_suggested,1);
 assert.deepEqual(twice.documents,once.documents);
 assert.equal(twice.version,once.version);
});
