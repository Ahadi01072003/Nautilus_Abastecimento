// Notificações · avisos diários de documentos de equipamento: vencendo e vencido, agrupados, uma vez por dia.
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {runDailySweep} from '../lib/alert-jobs';
import {targetFor} from '../lib/alert-types';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let n=0;
const D1=new Date('2026-12-10T12:00:00Z'),D2=new Date('2026-12-11T12:00:00Z');
const docAlerts=()=>db.all<Row>("SELECT * FROM alerts WHERE type IN ('doc_vencendo','doc_vencido') ORDER BY type");
const one=async(type:string)=>(await docAlerts()).find(a=>a.type===type);

async function equipment(tag:string,active=1){
 const id='dc-eq'+(++n);
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES(?,?,'Equipamento de teste','Empilhadeira',ARRAY['diesel'],?)",id,tag,active);
 return id;
}
async function docType(name:string,o:{hasExpiry?:boolean;alertDays?:number;active?:number}={}){
 const id='dc-ty'+(++n);
 await db.run("INSERT INTO document_types(id,name,has_expiry,alert_days,active,created_at,updated_at) VALUES(?,?,?,?,?,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')",id,name,o.hasExpiry??true,o.alertDays??3,o.active??1);
 return id;
}
/** Documento com uma versão; `old` grava antes uma versão anterior com outra validade (a mais recente é a que vale). */
async function doc(eq:string,type:string,expiresOn:string|null,o:{status?:'ativo'|'encerrado';old?:string}={}){
 const id='dc-do'+(++n);
 const closed=o.status==='encerrado';
 await db.run("INSERT INTO equipment_documents(id,equipment_id,document_type_id,status,created_at,created_by_name,closed_at,closed_by,closed_by_name,close_reason) VALUES(?,?,?,?,'2026-01-01T00:00:00Z','Teste',?,?,?,?)",
  id,eq,type,o.status??'ativo',closed?'2026-02-01T00:00:00Z':null,closed?manager.id:null,closed?'Teste':null,closed?'Fim':null);
 const v=(vid:string,exp:string|null,at:string)=>db.run("INSERT INTO equipment_document_versions(id,document_id,expires_on,file_name,content_type,size_bytes,content,created_at,created_by_name) VALUES(?,?,?,'a.pdf','application/pdf',1,'\\x00',?,'Teste')",vid,id,exp,at);
 if(o.old)await v('dc-v'+(++n),o.old,'2026-01-01T00:00:00Z');
 await v('dc-v'+(++n),expiresOn,'2026-01-02T00:00:00Z');
 return id;
}
let manager:Awaited<ReturnType<typeof addMember>>;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
});
after(async()=>{await ctx.drop();});
beforeEach(async()=>{
 await db.run('DELETE FROM alert_sweeps');await db.run('DELETE FROM alerts');
 await db.run('ALTER TABLE equipment_documents DISABLE TRIGGER USER');await db.run('ALTER TABLE equipment_document_versions DISABLE TRIGGER USER');
 await db.run('DELETE FROM equipment_document_versions');await db.run('DELETE FROM equipment_documents');
 await db.run('ALTER TABLE equipment_documents ENABLE TRIGGER USER');await db.run('ALTER TABLE equipment_document_versions ENABLE TRIGGER USER');
 await db.run('DELETE FROM document_types');await db.run("DELETE FROM equipment WHERE id LIKE 'dc-eq%'");
});

test('rotina: um aviso de vencendo e um de vencido, agrupados',async()=>{
 const art=await docType('ART'),laudo=await docType('Laudo de carga'),seguro=await docType('Seguro');
 await doc(await equipment('GT-01'),laudo,'2026-12-12');
 await doc(await equipment('EMP-03'),art,'2026-12-10');
 await doc(await equipment('PTA-002'),seguro,'2026-12-08');
 await runDailySweep(D1);
 const a=await docAlerts();assert.equal(a.length,2);
 const v=await one('doc_vencendo'),x=await one('doc_vencido');
 assert.equal(v!.title,'2 documentos vencendo');
 assert.equal(v!.detail,'EMP-03 ART (hoje) e GT-01 Laudo de carga (12/12)');
 assert.equal(v!.dedupe_key,'doc_vencendo:2026-12-10');
 assert.deepEqual(v!.refs,{filtro:'vencendo'});
 assert.equal(x!.title,'1 documento vencido');
 assert.equal(x!.detail,'PTA-002 Seguro (venceu 08/12)');
 assert.equal(x!.dedupe_key,'doc_vencido:2026-12-10');
 assert.deepEqual(x!.refs,{filtro:'vencido'});
 assert.equal(x!.severity,'critico');
 assert.ok((await db.all('SELECT 1 FROM alert_receipts WHERE alert_id=?',x!.id)).length>=1,'Manutenção e Gestão recebem');
});

test('rotina: a versão mais recente é a que vale, e o desempate é por TAG e tipo',async()=>{
 const a=await docType('B tipo'),b=await docType('A tipo');
 await doc(await equipment('ZZ-1'),a,'2026-12-11',{old:'2026-12-01'});
 const aa=await equipment('AA-1');
 await doc(aa,a,'2026-12-11');
 await doc(aa,b,'2026-12-11');
 await runDailySweep(D1);
 assert.equal((await one('doc_vencido')),undefined,'a versão antiga vencida não conta');
 assert.equal((await one('doc_vencendo'))!.detail,'AA-1 A tipo (11/12), AA-1 B tipo (11/12) e ZZ-1 B tipo (11/12)');
});

test('rotina: mais de 3 itens viram "e mais k"',async()=>{
 const t=await docType('ART');
 for(const tag of ['A-1','A-2','A-3','A-4','A-5'])await doc(await equipment(tag),t,'2026-12-11');
 await runDailySweep(D1);
 const v=await one('doc_vencendo');
 assert.equal(v!.title,'5 documentos vencendo');
 assert.ok(v!.detail.endsWith(' e mais 2'),v!.detail);
});

test('rotina: nada a avisar não grava aviso',async()=>{
 const t=await docType('ART');
 await doc(await equipment('A-1'),t,'2026-12-30');
 assert.equal((await runDailySweep(D1)).ran,true);
 assert.equal((await docAlerts()).length,0);
});

test('rotina: uma vez por dia; o vencido avisa de novo no dia seguinte',async()=>{
 const t=await docType('Seguro');
 await doc(await equipment('A-1'),t,'2026-12-08');
 await runDailySweep(D1);
 assert.equal((await runDailySweep(D1)).ran,false);
 assert.equal((await docAlerts()).length,1);
 await runDailySweep(D2);
 const a=await docAlerts();assert.equal(a.length,2);
 assert.deepEqual(a.map(r=>r.dedupe_key).sort(),['doc_vencido:2026-12-10','doc_vencido:2026-12-11']);
 assert.equal(a[1].detail,'A-1 Seguro (venceu 08/12)');
});

test('rotina: o ano aparece quando a validade é de outro ano que o do dia',async()=>{
 const t=await docType('Seguro');
 await doc(await equipment('A-1'),t,'2025-12-08');
 await doc(await equipment('B-2'),t,'2026-12-08');
 await doc(await equipment('C-3'),t,'2027-01-02');
 await runDailySweep(new Date('2026-12-30T12:00:00Z'));
 assert.equal((await one('doc_vencido'))!.detail,'A-1 Seguro (venceu 08/12/2025) e B-2 Seguro (venceu 08/12)');
 assert.equal((await one('doc_vencendo'))!.detail,'C-3 Seguro (02/01/2027)');
});

test('rotina: sem vencimento, encerrado, tipo ou equipamento inativos não avisam',async()=>{
 const sem=await docType('Manual',{hasExpiry:false}),ok=await docType('ART'),off=await docType('Antigo',{active:0});
 await doc(await equipment('A-1'),sem,null);
 await doc(await equipment('A-2'),ok,'2026-12-01',{status:'encerrado'});
 await doc(await equipment('A-3'),off,'2026-12-01');
 await doc(await equipment('A-4',0),ok,'2026-12-01');
 await runDailySweep(D1);
 assert.equal((await docAlerts()).length,0);
});

test('destino: Manutenção recebe com filtro; quem não tem manutenção não recebe',()=>{
 const who=(profile:'maintainer'|'fueler'|'manager')=>({id:'1',name:'x',profile,capabilities:[] as string[]});
 assert.deepEqual(targetFor('doc_vencido',who('maintainer'),{filtro:'vencido'}),{view:'man-documentos',filtro:'vencido'});
 assert.deepEqual(targetFor('doc_vencendo',who('manager'),{filtro:'vencendo'}),{view:'man-documentos',filtro:'vencendo'});
 assert.deepEqual(targetFor('doc_vencido',who('maintainer'),{}),{view:'man-documentos'});
 assert.equal(targetFor('doc_vencido',who('fueler'),{}),null);
});
