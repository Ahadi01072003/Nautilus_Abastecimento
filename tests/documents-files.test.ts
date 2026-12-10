// Documentos dos equipamentos (Entrega 4), arquivos: anexar, atualizar, encerrar e baixar.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {documentsEquipment,documentsMutate,uploadDocument,downloadDocument} from '../lib/documents';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,fueler:Member;
let laudo:string,manual:string;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const pdf=(extra='')=>new TextEncoder().encode(`%PDF-1.4\n${extra}%%EOF`);
const png=()=>Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3]);
const send=(o:{equipment?:string;type?:string;expires?:string;name?:string;notes?:string},body:Uint8Array=pdf(),m:Member=tech)=>{
 const p=new URLSearchParams({equipment:o.equipment??'eq1',type:o.type??laudo,name:o.name??'laudo.pdf'});
 if(o.expires!==undefined)p.set('expires',o.expires);if(o.notes)p.set('notes',o.notes);
 return uploadDocument(m,p,body);
};

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');
 fueler=await addMember(db,'fueler');
 laudo=((await documentsMutate('maint/documents/type',{name:'Laudo',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]},tech)) as {id:string}).id;
 manual=((await documentsMutate('maint/documents/type',{name:'Manual',hasExpiry:false,alertDays:3,active:true,equipmentTypeIds:[]},tech)) as {id:string}).id;
});
after(async()=>{await ctx.drop();});

test('envio: cria, depois atualiza com versão nova',async()=>{
 const a=await send({expires:'2027-01-10'});
 assert.equal(a.created,true);assert.match(a.message,/^Documento anexado a .+\.$/);
 const b=await send({expires:'2028-02-20',notes:'renovado'},png());
 assert.equal(b.created,false);assert.equal(b.documentId,a.documentId);assert.match(b.message,/^Documento de .+ atualizado\.$/);
 const f=await documentsEquipment(tech,'eq1');
 const line=f.equipment.lines.find(l=>l.typeId===laudo)!;
 assert.equal(line.expiresOn,'2028-02-20');
 assert.equal(f.history[laudo][0].versions.length,2);
 const acts=(await db.all('SELECT action FROM audits WHERE entity_id=? ORDER BY action',a.documentId)).map(r=>r.action);
 assert.deepEqual(acts,['Manutenção: documento anexado','Manutenção: documento atualizado']);
});

test('envio: toque duplo termina com um documento ativo',async()=>{
 await db.run('UPDATE equipment SET active=1 WHERE id=?','eq1');
 const [a,b]=await Promise.all([send({equipment:'eq1',type:manual,expires:'',name:'a.pdf'}),send({equipment:'eq1',type:manual,name:'b.pdf'})]);
 assert.equal([a,b].filter(x=>x.created).length,1);
 const rows=await db.all('SELECT id FROM equipment_documents WHERE equipment_id=? AND document_type_id=? AND status=?','eq1',manual,'ativo');
 assert.equal(rows.length,1);
 assert.equal((await db.first('SELECT count(*)::int n FROM equipment_document_versions WHERE document_id=?',rows[0].id))!.n,2);
});

test('envio: arquivo disfarçado e nome perigoso',async()=>{
 await rejects(send({expires:'2027-01-10'},new TextEncoder().encode('MZ\x90\x00fake')),415,/PDF, JPG ou PNG/);
 const r=await send({equipment:'eq1',type:manual,name:'..\\pasta\\"x".pdf'});
 const v=await db.first<Row>('SELECT file_name FROM equipment_document_versions WHERE id=?',r.versionId);
 assert.equal(v!.file_name,'_x_.pdf');
});

test('envio: validade obrigatória só com vencimento, tamanho e parâmetros',async()=>{
 await rejects(send({}),400,/Informe a validade/);
 await rejects(send({expires:'2026-02-30'}),400,/Validade inválida/);
 await rejects(send({expires:'10/01/2027'}),400,/Validade inválida/);
 const r=await send({equipment:'eq1',type:manual,expires:'2027-01-10'});
 assert.equal((await db.first<Row>('SELECT expires_on FROM equipment_document_versions WHERE id=?',r.versionId))!.expires_on,null);
 await rejects(send({expires:'2027-01-10'},new Uint8Array(4_194_305)),413,/4 MB/);
 await rejects(send({expires:'2027-01-10'},new Uint8Array(0)),400,/vazio/);
 await rejects(send({equipment:'nao-existe',expires:'2027-01-10'}),404,/Equipamento não encontrado ou inativo/);
 await rejects(send({type:'nao-existe',expires:'2027-01-10'}),404);
 await rejects(send({expires:'2027-01-10'},pdf(),fueler),403);
});

test('envio: equipamento inativo e tipo inativo',async()=>{
 await db.run('UPDATE equipment SET active=0 WHERE id=?','eq1');
 await rejects(send({expires:'2027-01-10'}),404,/inativo/);
 await db.run('UPDATE equipment SET active=1 WHERE id=?','eq1');
 const t=((await documentsMutate('maint/documents/type',{name:'ART',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]},tech)) as {id:string}).id;
 const first=await send({type:t,expires:'2027-01-10'});
 await documentsMutate('maint/documents/type',{id:t,name:'ART',hasExpiry:true,alertDays:3,active:false,equipmentTypeIds:[]},tech);
 assert.equal((await send({type:t,expires:'2027-05-10'})).created,false);
 assert.equal((await send({type:t,expires:'2027-05-10'})).documentId,first.documentId);
 await documentsMutate('maint/documents/close',{documentId:first.documentId,reason:'Não se aplica'},tech);
 await rejects(send({type:t,expires:'2027-05-10'}),400,/Tipo de documento inativo/);
});

test('encerrar: só ativo, motivo obrigatório, anexar de novo cria outro',async()=>{
 const t=((await documentsMutate('maint/documents/type',{name:'Seguro',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]},tech)) as {id:string}).id;
 const a=await send({type:t,expires:'2027-01-10'});
 await rejects(documentsMutate('maint/documents/close',{documentId:a.documentId,reason:'  '},tech),400);
 await rejects(documentsMutate('maint/documents/close',{documentId:'x',reason:'ok'},tech),404);
 await rejects(documentsMutate('maint/documents/close',{documentId:a.documentId,reason:'ok'},fueler),403);
 assert.deepEqual(await documentsMutate('maint/documents/close',{documentId:a.documentId,reason:'Vendido'},tech),{ok:true,message:'Documento encerrado.'});
 await rejects(documentsMutate('maint/documents/close',{documentId:a.documentId,reason:'de novo'},tech),409);
 const b=await send({type:t,expires:'2028-01-10'});
 assert.equal(b.created,true);assert.notEqual(b.documentId,a.documentId);
 const f=await documentsEquipment(tech,'eq1');
 assert.deepEqual(f.history[t].map(d=>d.status),['ativo','encerrado']);
 assert.equal(f.history[t][1].closeReason,'Vendido');
 assert.equal((await db.first('SELECT count(*)::int n FROM audits WHERE action=? AND entity_id=?','Manutenção: documento encerrado',a.documentId))!.n,1);
});

test('envio: encerrar no meio do envio faz o envio criar outro documento',async()=>{
 const t=((await documentsMutate('maint/documents/type',{name:'Alvará',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]},tech)) as {id:string}).id;
 const a=await send({type:t,expires:'2027-01-10'});
 let release!:()=>void,locked!:()=>void;
 const gate=new Promise<void>(r=>{release=r;}),held=new Promise<void>(r=>{locked=r;});
 // Uma transação encerra o documento e fica aberta; o envio espera na linha do documento.
 const closing=db.tx(async tx=>{
  await tx.run("UPDATE equipment_documents SET status='encerrado',closed_at=?,closed_by=?,closed_by_name='Teste',close_reason='Fim' WHERE id=?",new Date().toISOString(),tech.id,a.documentId);
  locked();await gate;
 });
 await held;
 const sending=send({type:t,expires:'2028-01-10'});
 for(let i=0;i<100;i++){
  if((await db.first<Row>("SELECT 1 w FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%FROM equipment_documents%FOR UPDATE%'"))?.w)break;
  await new Promise(r=>setTimeout(r,50));
 }
 release();await closing;
 const b=await sending;
 assert.equal(b.created,true);assert.notEqual(b.documentId,a.documentId);
 assert.equal((await db.first<Row>('SELECT count(*)::int n FROM equipment_document_versions WHERE document_id=?',a.documentId))!.n,1);
 assert.equal((await db.first<Row>("SELECT count(*)::int n FROM equipment_documents WHERE equipment_id='eq1' AND document_type_id=? AND status='ativo'",t))!.n,1);
});

test('download: arquivo e cabeçalhos',async()=>{
 const body=pdf('conteúdo');
 const r=await send({equipment:'eq1',type:laudo,expires:'2029-01-01',name:'Laudo ção.pdf'},body);
 const res=await downloadDocument(tech,r.versionId);
 assert.equal(res.headers.get('Content-Type'),'application/pdf');
 assert.match(res.headers.get('Content-Disposition')!,/filename\*=UTF-8''Laudo%20%C3%A7%C3%A3o\.pdf/);
 assert.deepEqual(new Uint8Array(await res.arrayBuffer()),body);
 assert.equal((await db.first('SELECT count(*)::int n FROM audits WHERE action=? AND entity_id=?','Exportação: documento de equipamento',r.documentId))!.n,1);
 assert.equal((await downloadDocument(manager,r.versionId)).status,200);
 await rejects(downloadDocument(fueler,r.versionId),403);
 await rejects(downloadDocument(tech,'nao-existe'),404);
});
