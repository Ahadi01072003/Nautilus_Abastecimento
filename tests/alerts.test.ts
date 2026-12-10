import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember} from './helpers';
import {emitAlert,pollAlerts,listAlerts,markAlertsRead} from '../lib/alerts';
import type {Member} from '../lib/permissions';
import type {Database} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let gestao:Member,mant:Member,oper:Member,operA:Member,plan:Member,almox:Member;
const orgA='org-a',orgB='org-b';
let n=0;
const emit=(type:Parameters<typeof emitAlert>[1]['type'],extra:Partial<Parameters<typeof emitAlert>[1]>={})=>db.tx(tx=>emitAlert(tx,{type,dedupeKey:'k'+(++n)+Math.random(),title:'Aviso '+n,...extra}));
const count=async(m:Member)=>(await db.first<{n:number}>('SELECT count(*) n FROM alert_receipts WHERE member_id=?',m.id))!.n;
const clean=async()=>{await db.run('DELETE FROM alerts');await db.run('UPDATE members SET alert_types=NULL');};

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 gestao=await addMember(db,'manager');mant=await addMember(db,'maintainer');oper=await addMember(db,'operator');
 operA=await addMember(db,'operator');plan=await addMember(db,'planner');almox=await addMember(db,'almoxarife');
 await db.run("UPDATE members SET org_scope='{org-a}' WHERE id=?",operA.id);
});
after(async()=>{await ctx.drop();});

test('emitAlert: só quem tem o tipo e pode abrir a tela recebe',async()=>{
 await clean();await emit('corretiva_aberta');
 assert.equal(await count(gestao),1);assert.equal(await count(mant),1);
 for(const m of [oper,plan,almox])assert.equal(await count(m),0);
});
test('emitAlert: quem fez a ação não recebe',async()=>{
 await clean();await emit('os_cancelada',{actorId:oper.id});
 assert.equal(await count(oper),0);assert.equal(await count(gestao),1);
});
test('emitAlert: o autor que resolve a causa só ganha o recibo já lido e mostrado, sem pop-up nem item no sino',async()=>{
 await clean();const id=await emit('corretiva_aberta',{actorId:mant.id});
 const r=(await db.first<{created_at:string;read_at:string;shown_at:string}>('SELECT created_at,read_at,shown_at FROM alert_receipts WHERE alert_id=? AND member_id=?',id,mant.id))!;
 assert.equal(r.read_at,r.created_at);assert.equal(r.shown_at,r.created_at);
 assert.equal((await db.first<{hidden:boolean}>('SELECT hidden FROM alert_receipts WHERE alert_id=? AND member_id=?',id,mant.id))!.hidden,true,'recibo oculto do autor');
 assert.equal((await pollAlerts(mant,'')).items.length,0);
 const feed=await listAlerts(mant);assert.equal(feed.items.length,0);assert.equal(feed.unread,0);
 assert.equal((await pollAlerts(gestao,'')).items.length,1);
 // Quem resolve outro tipo, não: o Operador que cancela a OS não tem recibo.
 await clean();await emit('os_cancelada',{actorId:oper.id});assert.equal(await count(oper),0);
});
test('emitAlert: escopo de organizações',async()=>{
 await clean();await emit('os_cancelada',{orgId:orgB});
 assert.equal(await count(operA),0);assert.equal(await count(oper),1);
 await emit('os_cancelada',{orgId:orgA});assert.equal(await count(operA),1);
});
test('emitAlert: mesma chave = um aviso só',async()=>{
 await clean();
 const a=await db.tx(tx=>emitAlert(tx,{type:'corretiva_aberta',dedupeKey:'igual',title:'x'}));
 const b=await db.tx(tx=>emitAlert(tx,{type:'corretiva_aberta',dedupeKey:'igual',title:'x'}));
 assert.ok(a);assert.equal(b,null);
 assert.equal((await db.first<{n:number}>('SELECT count(*) n FROM alerts'))!.n,1);
 assert.equal(await count(gestao),1);assert.equal(await count(mant),1);
});
test('emitAlert: transação desfeita não deixa aviso',async()=>{
 await clean();
 await assert.rejects(db.tx(async tx=>{await emitAlert(tx,{type:'corretiva_aberta',dedupeKey:'desfeita',title:'x'});throw new Error('falha');}));
 assert.equal((await db.first<{n:number}>('SELECT count(*) n FROM alerts'))!.n,0);
 assert.equal((await db.first<{n:number}>('SELECT count(*) n FROM alert_receipts'))!.n,0);
});
test('emitAlert: título e detalhe cortados',async()=>{
 await clean();const id=await emit('corretiva_aberta',{title:'t'.repeat(300),detail:'d'.repeat(300)});
 const a=await db.first('SELECT title,detail,severity FROM alerts WHERE id=?',id);
 assert.equal(a!.title.length,160);assert.ok(a!.title.endsWith('…'));assert.equal(a!.detail.length,240);assert.equal(a!.severity,'atencao');
});
test('personalização: desmarcar no cadastro tira o tipo',async()=>{
 await clean();await db.run("UPDATE members SET alert_types='{}' WHERE id=?",mant.id);
 await emit('corretiva_aberta');assert.equal(await count(mant),0);
 await db.run('UPDATE members SET alert_types=NULL WHERE id=?',mant.id);
 await emit('corretiva_aberta');assert.equal(await count(mant),1);
});
test('leitura: acesso revogado some da lista e da contagem',async()=>{
 await clean();const o=await addMember(db,'operator');
 await emit('os_lancada',{refs:{os:'w1'}});
 assert.equal((await listAlerts(o)).items.length,1);assert.equal((await pollAlerts(o,null)).unread,1);
 await db.run("UPDATE members SET profile='almoxarife',capabilities='{}' WHERE id=?",o.id);
 assert.equal((await listAlerts(o)).items.length,0);assert.equal((await listAlerts(o)).unread,0);assert.equal((await pollAlerts(o,null)).unread,0);
});
test('leitura: escopo mudado esconde aviso de outra organização',async()=>{
 await clean();const o=await addMember(db,'operator');
 await emit('os_lancada',{orgId:orgB,refs:{os:'w1'}});
 assert.equal((await listAlerts(o)).unread,1);
 await db.run("UPDATE members SET org_scope='{org-a}' WHERE id=?",o.id);
 const f=await listAlerts(o);assert.equal(f.items.length,0);assert.equal(f.unread,0);
});
test('poll: cursor com sobreposição de 60 s, os 10 mais novos e o `more` do resto',async()=>{
 await clean();
 const t=(i:number)=>new Date(Date.now()+i*1000).toISOString();
 await emit('corretiva_aberta',{at:t(-100)});
 const first=await pollAlerts(mant,null);
 assert.equal(first.items.length,0);assert.equal(first.unread,1);assert.ok(first.cursor.includes('|'));
 for(let i=0;i<12;i++)await emit('corretiva_aberta',{at:t(i),title:'N'+i});
 const p1=await pollAlerts(mant,first.cursor);
 assert.deepEqual(p1.items.map(i=>i.title),Array.from({length:10},(_,i)=>'N'+(i+2)));
 assert.equal(p1.cursor,(await pollAlerts(mant,null)).cursor);assert.equal(p1.unread,13);
 assert.equal(p1.more,2,'os 2 mais antigos ficaram fora do corte: a tela avisa "e mais 2"');
 await emit('corretiva_aberta',{at:t(13),title:'N12'});
 const p2=await pollAlerts(mant,p1.cursor);
 assert.ok(p2.items.length<=10);assert.equal(p2.items[p2.items.length-1].title,'N12');
 assert.ok(p2.items.some(i=>i.title==='N11'),'repete os itens dos últimos 60 s');
 assert.equal(p2.more,undefined,'a sobreposição de 60 s não conta como aviso a mais');
 const p3=await pollAlerts(mant,p2.cursor);assert.equal(p3.items[p3.items.length-1].title,'N12');
 // Aviso mais antigo que o cursor, mas dentro dos 60 s (transação que confirmou tarde), ainda aparece.
 await emit('corretiva_aberta',{at:t(5),title:'tardio'});
 assert.ok((await pollAlerts(mant,p3.cursor)).items.some(i=>i.title==='tardio'));
 assert.equal((await pollAlerts(almox,null)).cursor,'');
});
test('poll: cursor vazio trata tudo como novo (primeiro aviso vira pop-up)',async()=>{
 await clean();const f=await addMember(db,'fueler');
 const first=await pollAlerts(f,null);assert.equal(first.cursor,'');
 await emit('abast_agendado');
 const p=await pollAlerts(f,first.cursor);
 assert.equal(p.items.length,1);assert.ok(p.cursor.includes('|'));
 assert.equal((await pollAlerts(f,p.cursor)).items.length,1);
});
test('listAlerts: 50 mais recentes, do mais novo ao mais antigo',async()=>{
 await clean();
 for(let i=0;i<55;i++)await emit('corretiva_aberta',{at:new Date(Date.now()+i*1000).toISOString(),title:'L'+i});
 const l=await listAlerts(mant);assert.equal(l.items.length,50);assert.equal(l.items[0].title,'L54');assert.equal(l.unread,55);assert.equal(l.items[0].read,false);
});
test('leitura: recibos com mais de 90 dias ficam de fora',async()=>{
 await clean();await emit('corretiva_aberta',{at:new Date(Date.now()-91*86400000).toISOString()});
 assert.equal((await listAlerts(mant)).items.length,0);
});
test('markAlertsRead: só os da própria pessoa',async()=>{
 await clean();const id=(await emit('os_cancelada'))!;
 const r=await markAlertsRead(oper,{ids:[id]});assert.equal(r.unread,0);
 await markAlertsRead(plan,{ids:['nao-existe']});
 const g=await db.first('SELECT read_at FROM alert_receipts WHERE alert_id=? AND member_id=?',id,gestao.id);assert.equal(g!.read_at,null);
 // id de outra pessoa não marca
 const m=await markAlertsRead(oper,{ids:[id]});assert.equal(m.ok,true);
 const o2=await addMember(db,'operator');await emit('os_cancelada');
 await markAlertsRead(o2,{all:true});assert.equal((await pollAlerts(o2,null)).unread,0);
 assert.equal((await pollAlerts(gestao,null)).unread,2);
 await assert.rejects(markAlertsRead(oper,{ids:'x'}));
});
test('link: NC crítica aponta a corretiva do impedimento',async()=>{
 await clean();
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES('eqL','EQL','x','x','{}',1)");
 await db.run("INSERT INTO equipment_impediments(id,equipment_id,kind,reason,opened_at,opened_by,opened_by_name) VALUES('i1','eqL','nc_critica','x',?,?,'x')",new Date().toISOString(),gestao.id);
 await db.run("INSERT INTO maintenance_records(id,kind,equipment_id,started_at,responsible_name,operation_key,created_at,created_by,created_by_name,impediment_id) VALUES('r1','corretiva','eqL',?,'x','op1',?,?,'x','i1')",new Date().toISOString(),new Date().toISOString(),gestao.id);
 await emit('nc_critica',{refs:{impediment:'i1',equipment:'eqL'}});
 const l=await listAlerts(mant);assert.equal(l.items[0].link.view,'man-corretivas');assert.equal(l.items[0].link.registro,'r1');
});
