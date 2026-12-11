// Avisos do Comercial no sino: cadastro em análise, pedido novo e resposta do cliente (Comercial v2, Entrega 1, Tarefa 5).
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addLocation,addPortalClient,addPortalUser,servicePrices,asIsLines,ONBOARD} from './helpers';
import {emitAlert,listAlerts,pollAlerts} from '../lib/alerts';
import {dueReminders} from '../lib/alert-jobs';
import {submitSignup,approveSignup,refuseSignup} from '../lib/portal-signup';
import {submitBooking,proposeBooking,answerProposal,confirmBooking} from '../lib/bookings';
import {osNumber as osNumberLabel} from '../lib/os-number';
import {saveBerth} from '../lib/berths';
import {saveService} from '../lib/portal-services';
import {flowsMutate} from '../lib/flows';
import {setPortalMailer} from '../lib/portal-mail';
import type {AlertType} from '../lib/alert-types';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';
import type {PortalSession} from '../lib/portal-auth';

const NOVOS:AlertType[]=['portal_cadastro','portal_pedido','portal_resposta'];
const NOW=Date.parse('2030-01-10T12:00:00Z');
let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,seq=0;
let gestao:Member,com:Member,planCom:Member,operSem:Member,planSem:Member;
let session:PortalSession,service:string,loc:string,actor:Member;

before(async()=>{
 process.env.APP_URL='https://portal.test';
 setPortalMailer({available:()=>false,send:async()=>{}});
 ctx=await freshDatabase();db=ctx.database;
 gestao=await addMember(db,'manager');
 com=await addMember(db,'operator');planCom=await addMember(db,'planner');operSem=await addMember(db,'operator');planSem=await addMember(db,'planner');
 await db.run("UPDATE members SET capabilities=ARRAY['comercial']::text[] WHERE id=?",com.id);
 await db.run("UPDATE members SET capabilities=ARRAY['planejamento','comercial']::text[] WHERE id=?",planCom.id);
 com={...com,capabilities:['comercial']};planCom={...planCom,capabilities:['planejamento','comercial']};
 actor=gestao;loc=await addLocation(db);
 const flow=(await flowsMutate('flows/save',{code:'ATR',name:'Atracação',steps:[{key:'atra-0001',name:'Atracação'},{key:'desa-0001',name:'Desatracação',dependsOn:['atra-0001']}]},actor) as {id:string}).id;
 service=(await saveService(db,actor,{name:'Atracação',...servicePrices(150000),activityTypeId:flow,active:true})).id;
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 session={user:{id:u.id,org_id:orgId,name:'Pessoa',email:u.email},sessionId:crypto.randomUUID()};
});
after(async()=>{setPortalMailer(null);delete process.env.APP_URL;await ctx.drop();});

const clean=async()=>{await db.run('DELETE FROM alerts');await db.run('UPDATE members SET alert_types=NULL');};
const emit=(type:AlertType)=>db.tx(tx=>emitAlert(tx,{type,dedupeKey:type+':'+(++seq),title:'Aviso '+type}));
const gets=async(m:Member,id:string|null)=>!!id&&!!(await db.first('SELECT 1 FROM alert_receipts WHERE alert_id=? AND member_id=?',id,m.id));
const alertsOf=(type:AlertType)=>db.all<Row>('SELECT * FROM alerts WHERE type=? ORDER BY created_at,id',type);
const H=3600000;

function cnpjOf(base12:string):string{
 const dv=(b:string)=>{const w=[6,5,4,3,2,9,8,7,6,5,4,3,2].slice(13-b.length);const s=[...b].reduce((a,c,i)=>a+Number(c)*w[i],0)%11;return s<2?0:11-s;};
 const a=dv(base12),b=dv(base12+a);return base12+a+b;
}
const signupBody=(over:Row={}):Row=>{const n=++seq;return {cnpj:cnpjOf(String(30000000+n*7)+'0001'),legalName:'Empresa Marítima '+n+' Ltda',tradeName:'Marítima',companyPhone:'(21) 3333-4444',city:'Macaé',uf:'RJ',personName:'Fulana de Tal',jobTitle:'Compradora',personPhone:'+55 21 99999-0000',email:`pessoa${n}@cliente${n}.com`,acceptTerms:true,...over};};
const submit=(startsAt:string,endsAt:string)=>submitBooking(db,session,{serviceId:service,onboard:ONBOARD,vessel:{name:'Barco '+(++seq)},startsAt,endsAt},NOW);
const row=(id:string)=>db.first('SELECT * FROM berth_bookings WHERE id=?',id) as Promise<Row>;
const berth=async()=>{await db.run('UPDATE berths SET active=0');return (await saveBerth(db,actor,{name:'Berço '+(++seq),locationId:loc,active:true})).id;};

test('padrão: Gestão e quem tem acesso comercial recebem os três; operador sem o acesso não recebe',async()=>{
 await clean();
 for(const t of NOVOS){
  const id=await emit(t);
  assert.ok(await gets(gestao,id),'Gestão '+t);
  assert.ok(await gets(com,id),'operador com comercial '+t);
  assert.ok(await gets(planCom,id),'planejador com comercial '+t);
  assert.ok(!await gets(operSem,id),'operador sem o acesso '+t);
  assert.ok(!await gets(planSem,id),'planejador sem o acesso '+t);
 }
});

test('lista personalizada vence o padrão por acesso',async()=>{
 await clean();
 await db.run("UPDATE members SET alert_types=ARRAY['nc_critica']::text[] WHERE id IN (?,?)",com.id,gestao.id);
 await db.run("UPDATE members SET alert_types=ARRAY['portal_pedido']::text[] WHERE id=?",planCom.id);
 // Quem tem lista só com o que escolheu; sem o acesso, escolher o tipo não basta (o destino é nulo).
 await db.run("UPDATE members SET alert_types=ARRAY['portal_cadastro','portal_pedido','portal_resposta']::text[] WHERE id=?",operSem.id);
 const cad=await emit('portal_cadastro'),ped=await emit('portal_pedido');
 assert.ok(!await gets(com,cad)&&!await gets(com,ped),'lista sem os três = não recebe');
 assert.ok(!await gets(gestao,cad)&&!await gets(gestao,ped),'a Gestão também');
 assert.ok(!await gets(planCom,cad)&&await gets(planCom,ped),'só o que a lista traz');
 assert.ok(!await gets(operSem,cad)&&!await gets(operSem,ped),'sem acesso comercial não recebe, mesmo com o tipo na lista');
 await clean();
});

test('cadastro enviado gera aviso com destino na aba Cadastros; aprovar resolve a causa e para o lembrete',async()=>{
 await clean();
 const body=signupBody();
 await submitSignup(db,body);
 const [a]=await alertsOf('portal_cadastro');
 assert.ok(a);
 assert.equal(a.title,'Cadastro do portal em análise');
 assert.equal(a.detail,`${body.legalName} · Fulana de Tal`);
 assert.equal(a.org_id,null);assert.equal(a.actor_id,null);
 const sg=(await db.first<Row>('SELECT id FROM portal_signups WHERE email=?',body.email))!;
 assert.equal(a.dedupe_key,'portal_cadastro:'+sg.id);
 assert.deepEqual(a.refs,{signup:sg.id});
 const feed=await listAlerts(com);
 assert.deepEqual(feed.items.map(i=>[i.type,i.link]),[['portal_cadastro',{view:'com-clientes',filtro:'cadastros'}]]);
 assert.equal((await pollAlerts(gestao,'')).items.length,1);
 assert.equal((await pollAlerts(operSem,'')).items.length,0);
 // Causa aberta: lembra depois de 1 h. Aprovado: a causa se resolve e o lembrete para.
 await pollAlerts(com,'');
 const t0=new Date();
 assert.deepEqual((await dueReminders(com,new Date(t0.getTime()+61*60000))).map(i=>i.type),['portal_cadastro']);
 await approveSignup(db,com,{id:sg.id,version:0,mode:'nova',newOrg:{name:'Org '+sg.id,acronym:'AP'+(++seq)},clientClass:'spot'});
 assert.deepEqual(await dueReminders(planCom,new Date(t0.getTime()+3*H)),[]);
 assert.ok((await alertsOf('portal_cadastro'))[0].resolved_at,'resolved_at gravado');
 // Recusado também deixa de ser causa aberta.
 await clean();
 const b2=signupBody();await submitSignup(db,b2);
 const s2=(await db.first<Row>('SELECT id FROM portal_signups WHERE email=?',b2.email))!;
 await pollAlerts(com,'');
 await refuseSignup(db,com,{id:s2.id,version:0,reason:'Dados incompletos.'});
 assert.deepEqual(await dueReminders(com,new Date(Date.now()+3*H)),[]);
});

test('pedido novo gera aviso; proposta enviada resolve',async()=>{
 await clean();await berth();
 const {id,osNumber}=await submit('2030-01-16T01:00:00Z','2030-01-16T05:00:00Z');
 assert.ok(osNumber>0);
 const [a]=await alertsOf('portal_pedido');
 assert.ok(a);
 assert.equal(a.title,'Novo pedido do portal');
 const acr=(await db.first<{acronym:string}>('SELECT acronym FROM requester_orgs WHERE id=?',session.user.org_id))!.acronym;
 assert.equal(a.detail,`${acr} · Atracação · 15/01 22:00 a 16/01 02:00`);
 assert.doesNotMatch(a.detail+a.title,/R\$|\d{4,}00\b/,'o aviso nunca carrega preço');
 assert.equal(a.dedupe_key,'portal_pedido:'+id);assert.deepEqual(a.refs,{booking:id});assert.equal(a.org_id,null);assert.equal(a.actor_id,null);
 const feed=await listAlerts(com);
 assert.deepEqual(feed.items.map(i=>[i.type,i.link]),[['portal_pedido',{view:'com-pedidos'}]]);
 await pollAlerts(com,'');
 const t0=new Date();
 assert.deepEqual((await dueReminders(com,new Date(t0.getTime()+61*60000))).map(i=>i.type),['portal_pedido'],'enquanto em validação, lembra');
 const b=await row(id);
 await proposeBooking(db,com,{id,proposedCents:600000,proposalText:'Valor do período.',version:b.version,lines:await asIsLines(db,id)});
 assert.deepEqual(await dueReminders(com,new Date(t0.getTime()+3*H)),[],'proposta enviada resolve');
 assert.ok((await alertsOf('portal_pedido'))[0].resolved_at);
});

test('proposta aceita gera aviso que lembra até confirmar; recusada pelo cliente não lembra',async()=>{
 await clean();const bid=await berth();
 const {id,osNumber}=await submit('2030-01-17T01:00:00Z','2030-01-17T05:00:00Z');
 await proposeBooking(db,com,{id,proposedCents:600000,proposalText:'Valor.',version:(await row(id)).version,lines:await asIsLines(db,id)});
 await db.run('DELETE FROM alerts');// só o aviso da resposta interessa aqui
 await answerProposal(db,session,{id,accept:true,proposalVersion:(await row(id)).proposal_version});
 const [a]=await alertsOf('portal_resposta');
 assert.ok(a);
 assert.equal(a.title,'Proposta aceita pelo cliente');
 const acr=(await db.first<{acronym:string}>('SELECT acronym FROM requester_orgs WHERE id=?',session.user.org_id))!.acronym;
 assert.equal(a.detail,`${acr} · ${osNumberLabel(osNumber)}`);
 assert.equal(a.dedupe_key,`portal_resposta:${id}:1`);assert.deepEqual(a.refs,{booking:id});
 assert.deepEqual((await listAlerts(com)).items.map(i=>[i.type,i.link]),[['portal_resposta',{view:'com-pedidos'}]]);
 await pollAlerts(com,'');
 const t0=new Date();
 assert.deepEqual((await dueReminders(com,new Date(t0.getTime()+61*60000))).map(i=>i.type),['portal_resposta'],'lembra enquanto aguarda confirmação');
 await confirmBooking(db,com,{id,berthId:bid,version:(await row(id)).version});
 assert.deepEqual(await dueReminders(com,new Date(t0.getTime()+3*H)),[],'confirmada resolve');
 assert.ok((await alertsOf('portal_resposta'))[0].resolved_at);

 // Recusada pelo cliente: avisa, mas não lembra.
 await clean();await berth();
 const r=await submit('2030-01-18T01:00:00Z','2030-01-18T05:00:00Z');
 await proposeBooking(db,com,{id:r.id,proposedCents:600000,proposalText:'Valor.',version:(await row(r.id)).version,lines:await asIsLines(db,r.id)});
 await db.run('DELETE FROM alerts');
 await answerProposal(db,session,{id:r.id,accept:false,proposalVersion:(await row(r.id)).proposal_version,reason:'Caro.'});
 const [d]=await alertsOf('portal_resposta');
 assert.equal(d.title,'Proposta recusada pelo cliente');
 assert.equal((await pollAlerts(com,'')).items.length,1,'o aviso chega');
 assert.deepEqual(await dueReminders(com,new Date(Date.now()+61*60000)),[],'mas não lembra');
 assert.ok((await alertsOf('portal_resposta'))[0].resolved_at);
});

test('resposta com 409 (proposta que mudou) não gera aviso',async()=>{
 await clean();await berth();
 const {id}=await submit('2030-01-19T01:00:00Z','2030-01-19T05:00:00Z');
 await proposeBooking(db,com,{id,proposedCents:600000,proposalText:'Valor.',version:(await row(id)).version,lines:await asIsLines(db,id)});
 await db.run('DELETE FROM alerts');
 await assert.rejects(answerProposal(db,session,{id,accept:true,proposalVersion:99}),(e:{status?:number})=>e.status===409);
 assert.equal((await alertsOf('portal_resposta')).length,0);
});

test('aviso nunca derruba o cadastro ou o pedido',async()=>{
 await clean();await berth();
 const log=console.error;const logged:string[]=[];console.error=(...a:unknown[])=>{logged.push(a.join(' '));};
 // Tabela de recibos fora do ar: o INSERT do aviso falha dentro do ponto de salvamento e a ação conclui.
 await db.run('ALTER TABLE alert_receipts RENAME TO alert_receipts_off');
 try{
  const body=signupBody();
  await submitSignup(db,body);
  assert.ok(await db.first('SELECT 1 FROM portal_signups WHERE email=?',body.email),'cadastro gravado');
  const {id}=await submit('2030-01-20T01:00:00Z','2030-01-20T05:00:00Z');
  assert.ok(await row(id),'pedido gravado');
  await proposeBooking(db,com,{id,proposedCents:600000,proposalText:'Valor.',version:(await row(id)).version,lines:await asIsLines(db,id)});
  await answerProposal(db,session,{id,accept:true,proposalVersion:(await row(id)).proposal_version});
  assert.equal((await row(id)).status,'aceita','resposta gravada');
 }finally{
  await db.run('ALTER TABLE alert_receipts_off RENAME TO alert_receipts');
  console.error=log;
 }
 assert.ok(logged.filter(l=>l.includes('[alertas] aviso não gravado:')).length>=3,'falhas registradas');
 // O ponto de salvamento desfez o aviso inteiro (sem aviso órfão sem destinatários).
 assert.equal((await db.all('SELECT 1 FROM alerts')).length,0);
});
