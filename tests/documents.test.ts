// Documentos dos equipamentos (Entrega 4), parte de banco: catálogo de tipos, quadro da frota e ficha do equipamento.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {documentsBoard,documentsEquipment,documentsMutate,type DocumentType} from '../lib/documents';
import {registryMutate} from '../lib/registry';
import {saoPauloDate} from '../lib/sp-date';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,fueler:Member;
let guindaste:string,empilhadeira:string;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const t0=new Date().toISOString();
const saveType=(b:Row,m:Member=tech)=>documentsMutate('maint/documents/type',b,m) as Promise<{id:string;message:string}>;
const typesOf=async()=>(await documentsBoard(tech)).types;
/** Documento de teste direto no banco (o envio chega na Tarefa 4). */
async function addDoc(equipmentId:string,typeId:string,o:{expiresOn?:string|null;closed?:string;at?:string}={}){
 const docId=crypto.randomUUID(),at=o.at??t0;
 await db.run('INSERT INTO equipment_documents(id,equipment_id,document_type_id,status,created_at,created_by,created_by_name) VALUES(?,?,?,?,?,?,?)',docId,equipmentId,typeId,'ativo',at,tech.id,tech.name);
 const vid=crypto.randomUUID();
 await db.run("INSERT INTO equipment_document_versions(id,document_id,expires_on,notes,file_name,content_type,size_bytes,content,created_at,created_by,created_by_name) VALUES(?,?,?,'','laudo.pdf','application/pdf',5,?,?,?,?)",vid,docId,o.expiresOn===undefined?null:o.expiresOn,Buffer.from('%PDF-'),at,tech.id,tech.name);
 if(o.closed)await db.run("UPDATE equipment_documents SET status='encerrado',closed_at=?,closed_by=?,closed_by_name=?,close_reason=? WHERE id=?",at,tech.id,tech.name,o.closed,docId);
 return {docId,vid};
}
/** Versão extra de um documento, com data própria (para provar a ordem das versões). */
async function addVersion(docId:string,at:string,fileName:string){
 await db.run("INSERT INTO equipment_document_versions(id,document_id,expires_on,notes,file_name,content_type,size_bytes,content,created_at,created_by,created_by_name) VALUES(?,?,NULL,'',?,'application/pdf',5,?,?,?,?)",crypto.randomUUID(),docId,fileName,Buffer.from('%PDF-'),at,tech.id,tech.name);
}

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');
 fueler=await addMember(db,'fueler');
 guindaste=(await registryMutate('registry/equipment-types',{name:'Guindaste',macroType:'guindaste_trelicado'},manager) as Row).id;
 empilhadeira=(await registryMutate('registry/equipment-types',{name:'Empilhadeira'},manager) as Row).id;
 await db.run('UPDATE equipment SET type_id=? WHERE id=?',empilhadeira,'eq1');
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active,type_id) VALUES('gt1','GT-01','Guindaste 90 t','Guindaste',ARRAY['diesel'],1,?)",guindaste);
});
after(async()=>{await ctx.drop();});

test('tipos: cria, edita, nome repetido e exigências',async()=>{
 const {id}=await saveType({name:'Laudo de carga',hasExpiry:true,alertDays:15,active:true,equipmentTypeIds:[guindaste]});
 let t=(await typesOf()).find(x=>x.id===id) as DocumentType;
 assert.deepEqual({name:t.name,hasExpiry:t.hasExpiry,alertDays:t.alertDays,active:t.active,equipmentTypeIds:t.equipmentTypeIds,documents:t.documents},{name:'Laudo de carga',hasExpiry:true,alertDays:15,active:true,equipmentTypeIds:[guindaste],documents:0});
 await rejects(saveType({name:'laudo de carga',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]}),409,/Já existe um tipo com esse nome/);
 await rejects(saveType({name:'  ',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]}),400);
 await rejects(saveType({name:'X',hasExpiry:true,alertDays:366,active:true,equipmentTypeIds:[]}),400);
 await rejects(saveType({name:'X',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:['nao-existe']}),400);
 await saveType({id,name:'Laudo de carga',hasExpiry:true,alertDays:15,active:true,equipmentTypeIds:[empilhadeira]});
 t=(await typesOf()).find(x=>x.id===id) as DocumentType;
 assert.deepEqual(t.equipmentTypeIds,[empilhadeira]);
 assert.equal((await db.first('SELECT count(*)::int n FROM audits WHERE action=? AND entity_id=?','Manutenção: tipo de documento salvo',id))!.n,2);
 // Sem vencimento: o prazo recebido é ignorado; sem valor válido grava 3.
 const m=await saveType({name:'Manual',hasExpiry:false,alertDays:'x',active:true,equipmentTypeIds:[]});
 assert.equal((await typesOf()).find(x=>x.id===m.id)!.alertDays,3);
});

test('tipos: vencimento travado depois do primeiro documento',async()=>{
 const {id}=await saveType({name:'Seguro',hasExpiry:true,alertDays:5,active:true,equipmentTypeIds:[]});
 await addDoc('eq1',id,{expiresOn:'2030-01-01'});
 assert.equal((await typesOf()).find(x=>x.id===id)!.documents,1);
 await rejects(saveType({id,name:'Seguro',hasExpiry:false,alertDays:5,active:true,equipmentTypeIds:[]}),409,/Este tipo já tem documentos: para mudar o vencimento, crie outro tipo\./);
 await saveType({id,name:'Seguro',hasExpiry:true,alertDays:10,active:true,equipmentTypeIds:[]});
 assert.equal((await typesOf()).find(x=>x.id===id)!.alertDays,10);
});

test('quadro: faltando, encerrado e equipamento sem tipo',async()=>{
 const {id}=await saveType({name:'ART',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[guindaste]});
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES('sem1','SEM-01','Sem tipo','x',ARRAY['diesel'],1)");
 let b=await documentsBoard(tech);
 assert.equal(b.today,saoPauloDate());
 const gt=b.equipment.find(e=>e.id==='gt1')!;
 assert.equal(gt.macro,'guindaste_trelicado');assert.equal(gt.typeName,'Guindaste');
 assert.equal(gt.lines.find(l=>l.typeId===id)!.status,'faltando');
 assert.equal(b.equipment.find(e=>e.id==='sem1'),undefined);
 assert.ok(b.equipmentList.some(e=>e.id==='sem1'&&e.tag==='SEM-01'),'o Novo documento enxerga equipamento sem tipo e sem documento');
 assert.ok(b.equipmentTypes.some(t=>t.id===guindaste&&t.macro==='guindaste_trelicado'));
 // Documento sem tipo de equipamento aparece; encerrado vira a linha "encerrado".
 await addDoc('sem1',id,{expiresOn:'2030-01-01',closed:'não se aplica'});
 b=await documentsBoard(tech);
 const sem=b.equipment.find(e=>e.id==='sem1')!;
 assert.equal(sem.typeId,null);assert.equal(sem.macro,null);
 assert.equal(sem.lines[0].status,'encerrado');assert.equal(sem.lines[0].closeReason,'não se aplica');
 // Encerrar o exigido tira o "faltando".
 await addDoc('gt1',id,{expiresOn:'2030-01-01',closed:'dispensado'});
 assert.equal((await documentsBoard(tech)).equipment.find(e=>e.id==='gt1')!.lines.find(l=>l.typeId===id)!.status,'encerrado');
});

test('quadro: tipo de equipamento inativo ainda exigido continua na lista, marcado como inativo',async()=>{
 const inativo=(await registryMutate('registry/equipment-types',{name:'Tipo antigo'},manager) as Row).id;
 const {id}=await saveType({name:'Laudo antigo',hasExpiry:false,active:true,equipmentTypeIds:[inativo]});
 await db.run('UPDATE equipment_types SET active=0 WHERE id=?',inativo);
 let b=await documentsBoard(tech);
 assert.equal(b.equipmentTypes.find(t=>t.id===inativo)?.active,false);
 assert.equal(b.equipmentTypes.find(t=>t.id===guindaste)?.active,true);
 assert.deepEqual(b.types.find(t=>t.id===id)!.equipmentTypeIds,[inativo]);
 // Sem exigência citando o tipo inativo, ele some da lista.
 await saveType({id,name:'Laudo antigo',hasExpiry:false,active:true,equipmentTypeIds:[]});
 b=await documentsBoard(tech);
 assert.equal(b.equipmentTypes.find(t=>t.id===inativo),undefined);
});

test('quadro: equipamento ou tipo desativado sai',async()=>{
 const {id}=await saveType({name:'Inspeção NR-12',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[empilhadeira]});
 await addDoc('eq2',id,{expiresOn:'2030-01-01'});
 assert.ok((await documentsBoard(tech)).equipment.some(e=>e.id==='eq2'));
 await db.run('UPDATE equipment SET active=0 WHERE id=?','eq2');
 assert.ok(!(await documentsBoard(tech)).equipment.some(e=>e.id==='eq2'));
 await db.run('UPDATE equipment SET active=1 WHERE id=?','eq2');
 await saveType({id,name:'Inspeção NR-12',hasExpiry:true,alertDays:3,active:false,equipmentTypeIds:[empilhadeira]});
 const b=await documentsBoard(tech);
 assert.ok(!b.equipment.some(e=>e.lines.some(l=>l.typeId===id)));
 const f=await documentsEquipment(tech,'eq2');
 const line=f.equipment.lines.find(l=>l.typeId===id)!;
 assert.equal(line.typeActive,false);assert.equal(line.status,'em_dia');
 assert.equal(f.history[id].length,1);assert.equal(f.history[id][0].versions[0].fileName,'laudo.pdf');
 assert.ok(!f.availableTypes.some(t=>t.id===id));
 await rejects(documentsEquipment(tech,'nao-existe'),404);
});

test('ficha: histórico do mais novo ao mais antigo e tipos disponíveis',async()=>{
 const {id}=await saveType({name:'CRLV',hasExpiry:false,alertDays:3,active:true,equipmentTypeIds:[]});
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES('eq9','EMP-09','Empilhadeira 9','x',ARRAY['diesel'],1)");
 // Datas distintas: a ordem tem de vir do código, não do empate.
 const old=await addDoc('eq9',id,{closed:'trocou de placa',at:'2026-01-10T12:00:00.000Z'});
 const cur=await addDoc('eq9',id,{at:'2026-06-10T12:00:00.000Z'});
 await addVersion(cur.docId,'2026-06-11T12:00:00.000Z','laudo-v2.pdf');
 await addVersion(cur.docId,'2026-06-12T12:00:00.000Z','laudo-v3.pdf');
 const f=await documentsEquipment(manager,'eq9');
 // Documentos do mais novo ao mais antigo; versões do mais novo ao mais antigo dentro do documento.
 assert.deepEqual(f.history[id].map(d=>d.documentId),[cur.docId,old.docId]);
 assert.deepEqual(f.history[id][0].versions.map(v=>v.fileName),['laudo-v3.pdf','laudo-v2.pdf','laudo.pdf']);
 assert.equal(f.history[id].find(d=>d.documentId===cur.docId)!.status,'ativo');
 assert.ok(!f.availableTypes.some(t=>t.id===id));
 assert.equal(f.equipment.lines.find(l=>l.typeId===id)!.status,'sem_vencimento');
});

test('acesso: sem manutenção não lê nem grava',async()=>{
 await rejects(documentsBoard(fueler),403);
 await rejects(documentsEquipment(fueler,'eq1'),403);
 await rejects(documentsMutate('maint/documents/type',{name:'Y',hasExpiry:true,alertDays:3,active:true,equipmentTypeIds:[]},fueler),403);
 assert.equal((await documentsBoard(manager)).canEdit,true);
});
