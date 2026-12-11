// Telas por pessoa (item 4): a pessoa só perde telas do padrão do perfil; o servidor bloqueia as rotas
// e os dados das telas retiradas; o gestor passa sempre. Inclui a conferência de que toda rota da API
// está no mapa de telas (lib/screen-routes.ts).
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {freshDatabase,addMember,seedOperation,key} from './helpers';
import {mutate,state} from '../lib/service';
import {registryState,registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planningState,planDetail} from '../lib/planning';
import {centralState} from '../lib/central';
import {d1Get} from '../lib/d1';
import {exportPreview,allowedSets,DATASETS} from '../lib/exports';
import {maintenanceMutate} from '../lib/maintenance';
import {dateOf,localDay} from '../lib/maintenance-cycle';
import {createSession,sessionMember} from '../lib/auth';
import {recipientAllowed,destinationFor} from '../lib/notifications';
import {listAlerts} from '../lib/alerts';
import {targetFor} from '../lib/alert-types';
import {type Member,capabilities as allCaps,profiles,modules,loadAccess,requireScreen,hasScreen} from '../lib/permissions';
import {ROUTE_SCREENS,ANY_SCREEN,PAGE_SCREENS,requireRoute,requirePage,routeKey} from '../lib/screen-routes';
import {HIDEABLE_SCREENS,DATASET_SCREENS,SCREEN_GROUPS,defaultScreens,effectiveCaps} from '../lib/screens';
import type {Database,Row} from '../lib/db';
import {AppError} from '../lib/domain';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,orgA:string,loc:string,flow:string;
const ago=(h:number)=>new Date(Date.now()-h*3600000).toISOString();

async function rejects(p:Promise<unknown>,status:number,msg?:RegExp){
 await assert.rejects(p,(e:unknown)=>{assert.ok(e instanceof AppError,String(e));assert.equal(e.status,status,e.message);if(msg)assert.match(e.message,msg);return true;});
}
/** Grava perfil, acessos e telas retiradas pelo POST members (o mesmo caminho da tela). */
async function save(who:Member,profile:string,caps:string[],hiddenScreens?:string[],orgScope:string[]=[]){
 const m=await db.first('SELECT * FROM members WHERE id=?',who.id);
 await mutate('members',{id:who.id,username:m!.username,name:m!.name,email:m!.email,role:profile,capabilities:caps,orgScope,...(hiddenScreens?{hiddenScreens}:{})},manager);
 return loadAccess(who);
}
/** Membro como a sessão o entrega (relê o cadastro a cada pedido). */
async function session(who:Member){const m=await sessionMember(await createSession(who.id));assert.ok(m);return m;}
const route=(who:Member,method:'GET'|'POST',path:string,q='')=>requireRoute(who,method,path,new URLSearchParams(q));

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 orgA=(await reg('orgs',{name:'Cliente A',acronym:'CLA',category:'cliente',color:'#2B5F7A'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 flow=(await flowsMutate('flows/save',{code:'TEL',name:'Atividade telas',steps:[{key:'a-0001',name:'Única'}]},manager) as {id:string}).id;
});
after(async()=>{await ctx.drop();});

// ───────────────────────── Catálogo ─────────────────────────

test('catálogo de telas igual ao menu (app/navigation.tsx): mesmos módulos, telas e ordem',()=>{
 // Lido como texto: o componente do menu puxa CSS e não carrega fora do Next.
 const nav=readFileSync(join(import.meta.dirname,'..','app/navigation.tsx'),'utf8');
 const list=nav.slice(nav.indexOf('export const MODULES'));
 const menu:{module:string;screens:string[]}[]=[];
 for(const line of list.slice(0,list.indexOf('\n];')).split('\n')){
  const mod=line.match(/^ \{id:'([^']+)',label:.*screens:\[/);if(mod){menu.push({module:mod[1],screens:[]});continue;}
  const scr=line.match(/^  \{id:'([^']+)',label:/);if(scr)menu[menu.length-1].screens.push(scr[1]);
 }
 assert.ok(menu.length>=8,'menu não lido');
 assert.deepEqual(SCREEN_GROUPS.map(g=>({module:g.module,screens:[...g.screens]})),menu);
});

// ───────────────────────── Mapa de rotas ─────────────────────────

/** Corpo de uma função exportada (até a próxima declaração de topo). */
function body(file:string,name:string){
 const s=readFileSync(join(import.meta.dirname,'..',file),'utf8');
 const i=s.search(new RegExp(`\\n(export )?(async )?function ${name}\\(`));assert.ok(i>=0,`${file}: ${name} não encontrada`);
 const rest=s.slice(i+1),end=rest.slice(1).search(/\n(export |async function |function |const )/);
 return end<0?rest:rest.slice(0,end+1);
}
const literals=(text:string)=>[...text.matchAll(/path===['"]([^'"]+)['"]|case ['"]([a-z][^'"]*)['"]/g)].map(m=>m[1]||m[2]);
/** Rotas que não passam pela sessão (login, saúde, rotina de avisos). O portal do cliente tem rota própria
 * (app/api/portal/v1), com sessão de cliente e sem `members`: fica fora da trava por tela. */
const PUBLIC=new Set(['health','cron/notifications','auth/login','auth/logout','auth/password']);
/** Chaves de um objeto de rotas do Comercial (lib/portal-admin.ts: `reads` e `actions`). */
function commercialKeys(name:string){
 const s=readFileSync(join(import.meta.dirname,'..','lib','portal-admin.ts'),'utf8'),i=s.indexOf(`const ${name}:`);assert.ok(i>=0,name);
 return [...s.slice(i,s.indexOf('\n};',i)).matchAll(/^ (?:async )?'(commercial\/[^']+)'/gm)].map(m=>m[1]);
}

test('toda rota da API está no mapa de telas (e o mapa não tem rota que não existe)',()=>{
 const src=readFileSync(join(import.meta.dirname,'..','app','api','[...path]','route.ts'),'utf8');
 const cut=src.indexOf('export async function POST');
 const get=new Set(literals(src.slice(0,cut))),post=new Set(literals(src.slice(cut)));
 // Rotas resolvidas dentro das funções de cada módulo (prefixos do route.ts).
 for(const [f,n] of [['lib/tools.ts','toolsGet'],['lib/tools-loans.ts','loansGet'],['lib/d1.ts','d1Get'],['lib/capacity.ts','capacityGet'],['lib/day-indicators.ts','indicatorsGet']])literals(body(f,n)).forEach(p=>get.add(p));
 for(const [f,n] of [['lib/registry.ts','registryMutate'],['lib/flows.ts','flowsMutate'],['lib/maintenance.ts','maintenanceMutate'],['lib/planning.ts','planningMutate'],
  ['lib/revision.ts','revisionMutate'],['lib/operation.ts','operationMutate'],['lib/operation.ts','checklistMutate'],['lib/condition.ts','conditionMutate'],
  ['lib/finance-requests.ts','financeRequestsMutate'],['lib/finance.ts','financeMutate'],['lib/tools.ts','toolsMutate'],['lib/service.ts','mutate'],
  ['lib/d1.ts','d1Mutate'],['lib/capacity.ts','capacityMutate'],['lib/equipment-checklist.ts','equipmentChecklistMutate'],['lib/documents.ts','documentsMutate']])literals(body(f,n)).forEach(p=>post.add(p));
 // Comercial: as rotas são chaves de dois objetos (leituras e ações).
 commercialKeys('reads').forEach(p=>get.add(p));commercialKeys('actions').forEach(p=>post.add(p));
 // Empréstimos: a lista de ações vem num vetor.
 for(const m of body('lib/tools-loans.ts','loansMutate').matchAll(/'(tools\/[a-z/-]+)'/g))post.add(m[1]);
 // Rotas resolvidas por prefixo no route.ts precisam vir das funções acima (senão o mapa ficaria sem elas).
 for(const p of ['planning/d1/consolidated','maint/documents/close','maint/checklist/start','commercial/bookings','commercial/bookings/confirm','tools/loans/cancel'])assert.ok(get.has(p)||post.has(p),p);
 const routes=[...[...get].map(p=>`GET ${p}`),...[...post].map(p=>`POST ${p}`)].filter(r=>!PUBLIC.has(r.split(' ')[1]));
 assert.ok(routes.length>150,`poucas rotas encontradas (${routes.length}): o leitor do route.ts quebrou?`);
 const missing=routes.filter(r=>!ROUTE_SCREENS[r]);
 assert.deepEqual(missing,[],'rotas sem tela no mapa');
 // Toda chave do mapa é uma rota que existe (a variação por parâmetro conta como a rota base).
 const known=new Set(routes);
 const stale=Object.keys(ROUTE_SCREENS).filter(k=>!known.has(k.split('?')[0]));
 assert.deepEqual(stale,[],'rotas no mapa que não existem mais');
 // Toda tela citada existe.
 const screens=new Set([...HIDEABLE_SCREENS,'painel','exportacao',ANY_SCREEN]);
 for(const [k,v] of [...Object.entries(ROUTE_SCREENS),...Object.entries(PAGE_SCREENS)]){assert.ok(v.length,k);for(const s of v)assert.ok(screens.has(s),`${k}: tela ${s} não existe`);}
 assert.equal(routeKey('GET','planning',new URLSearchParams('mode=realizada')),'GET planning?mode=realizada');
 // Exportação: cada conjunto tem tela de origem.
 assert.deepEqual(Object.keys(DATASET_SCREENS).sort(),Object.keys(DATASETS).sort());
});

test('sem telas retiradas, o menu é o mesmo de antes para todo perfil, combinação de acessos e escopo',()=>{
 // Regra anterior (cópia fiel de modules() do teste antes das telas por pessoa, lib/access.ts), para garantir que nada muda sem retirada.
 const old=(profile:string,caps:string[],scope:unknown)=>{
  const m=profile==='manager',has=(c:string)=>m||caps.includes(c),list=['painel'];
  const internal=!m&&has('acompanhamento')&&!has('operacao')&&Array.isArray(scope)&&scope.length===0;
  if(has('abastecimento'))list.push(...(m?['visao','solicitacoes','abastecimentos','estoque','alertas']:profile==='fueler'?['solicitacoes','abastecimentos']:['solicitacoes']));
  if(has('planejamento'))list.push('plan-fluxos','plan-atividade','plan-os','plan-d1');
  if(has('operacao'))list.push('op-painel','op-os','op-registro','op-checklist');else if(has('acompanhamento'))list.push('op-painel','op-os');
  if(has('manutencao'))list.push('man-kpis','man-painel','man-criterios','man-checklists','man-ncs','man-corretivas','man-documentos','man-leituras');
  else if(internal)list.push('man-checklists');
  if(has('financeiro'))list.push('fin-painel','fin-solicitacoes','fin-tarifas','fin-config');
  if(has('ferramentaria'))list.push('fer-painel','fer-inventario','fer-movimentar','fer-emprestimos','fer-cadastros');
  if(has('comercial'))list.push('com-pedidos','com-bercos','com-servicos','com-equipamentos','com-clientes');
  if(has('cadastros'))list.push('cad-solicitantes','cad-locais','cad-equipamentos','cad-colaboradores','cad-checklists','cad-categorias');
  if(m||has('planejamento')||has('acompanhamento')||has('operacao')||has('financeiro'))list.push('exportacao');
  return list;
 };
 let n=0;
 for(const scope of [undefined,null,[],['org-a']])for(const profile of profiles)for(let mask=0;mask<1<<allCaps.length;mask++){
  const caps=effectiveCaps(profile,allCaps.filter((_,i)=>mask&1<<i));
  const who={id:'x',name:'x',profile,capabilities:caps,...(scope!==undefined?{org_scope:scope}:{})};
  assert.deepEqual(modules(who),old(profile,caps,scope),`${profile} ${caps} ${JSON.stringify(scope)}`);
  assert.deepEqual(modules({...who,hidden_screens:[]}),old(profile,caps,scope));n++;
 }
 assert.equal(n,4*profiles.length*(1<<allCaps.length));
 // O gestor ignora qualquer retirada.
 assert.deepEqual(modules({id:'x',name:'x',profile:'manager',capabilities:[],hidden_screens:['visao','plan-os']}),old('manager',[],[]));
});

// ───────────────────────── Abastecimento ─────────────────────────

test('abastecedor sem "Abastecimentos": 403 nas ações e nada de registros no estado; com a tela, tudo como antes',async()=>{
 const fueler=await addMember(db,'fueler');
 await db.run("UPDATE fuels SET stock_milli=500000,provisional=0 WHERE id='diesel'");
 await mutate('supplies',{operationKey:key(),fuelId:'diesel',equipmentId:'eq1',operatorId:'op1',quantity:10,occurredAt:new Date().toISOString(),notes:'Registro do gestor'},manager);
 // Com a tela (padrão): registra e vê os próprios registros e os operadores.
 let s=await state(await session(fueler));
 assert.ok(s.actor.modules.includes('abastecimentos')&&s.actor.canFuel);
 assert.ok(s.operators.length>0);
 await route(fueler,'POST','supplies');
 // Sem a tela: some do menu, 403 na rota e nada de registros/operadores no estado compartilhado.
 const a=await save(fueler,'fueler',[],['abastecimentos']);
 assert.deepEqual(a.hidden_screens,['abastecimentos']);
 s=await state(await session(fueler));
 assert.ok(!s.actor.modules.includes('abastecimentos')&&s.actor.modules.includes('solicitacoes'));
 assert.equal(s.actor.canFuel,false);
 assert.deepEqual(s.supplies,[]);assert.deepEqual(s.operators,[]);assert.equal(s.pagination.supplies,0);
 await rejects(route(fueler,'POST','supplies'),403,/tela/);
 await rejects(route(fueler,'POST','supplies/cancel'),403);
 await route(fueler,'POST','appointments');await route(fueler,'GET','state');
 // Sem nenhuma tela do Abastecimento: o estado não traz nada do módulo (mas o menu continua vindo).
 await save(fueler,'fueler',[],['abastecimentos','solicitacoes']);
 s=await state(await session(fueler));
 assert.deepEqual(s.actor.modules,['painel']);
 assert.deepEqual(s.fuels,[]);assert.deepEqual(s.equipment,[]);assert.deepEqual(s.appointments,[]);
 await rejects(route(fueler,'POST','appointments'),403);
 // Voltar ao padrão: tudo como antes, na hora (sem nova sessão).
 await save(fueler,'fueler',[],[]);
 s=await state(await session(fueler));
 assert.ok(s.actor.canFuel&&s.operators.length>0&&s.fuels.length>0);
 // Gestor: passa em qualquer rota.
 for(const k of Object.keys(ROUTE_SCREENS)){const [m,p]=k.split(' ');await requireRoute(manager,m as 'GET'|'POST',p.split('?')[0],new URLSearchParams(p.split('?')[1]||''));}
});

test('planejador sem "Solicitações" não agenda nem recebe o aviso de nova solicitação',async()=>{
 const planner=await save(await addMember(db,'planner'),'planner',['abastecimento']);
 const requester=await save(await addMember(db,'operator'),'operator',['abastecimento']);
 const fueler=await addMember(db,'fueler');await save(fueler,'fueler',[],['solicitacoes']);
 const ask=async()=>(await mutate('appointments',{operationKey:key(),equipmentId:'eq1',fuelId:'diesel',hourmeter:0},requester) as {id:string}).id;
 const notified=async(id:string,who:Member,kind:string)=>!!await db.first('SELECT 1 FROM notifications n JOIN notification_events e ON e.id=n.event_id WHERE e.entity_id=? AND e.kind=? AND n.member_id=?',id,kind,who.id);
 const first=await ask();
 assert.ok(await notified(first,planner,'requested'),'com a tela, recebe');
 assert.equal((await state(await session(planner))).actor.canPlan,true);
 await save(planner,'planner',['abastecimento'],['solicitacoes']);
 const second=await ask();
 assert.equal(await notified(second,planner,'requested'),false,'sem a tela, não recebe');
 const s=await state(await session(planner));
 assert.equal(s.actor.canPlan,false);assert.deepEqual(s.executors,[]);assert.deepEqual(s.appointments,[]);
 await rejects(route(planner,'POST','appointments/schedule'),403);
 // Abastecedor sem "Solicitações" continua recebendo o agendamento (registra em Abastecimentos) e o link
 // do e-mail leva a Abastecimentos.
 await mutate('appointments/schedule',{id:first,version:0,scheduledAt:new Date(Date.now()+86400000).toISOString()},manager);
 assert.ok(await notified(first,fueler,'scheduled'));
 const row=await db.first('SELECT * FROM members WHERE id=?',fueler.id);
 assert.equal(destinationFor(row as never,'scheduled','solicitacoes'),'abastecimentos');
 assert.ok(recipientAllowed(row as never,'scheduled'));
 assert.equal(recipientAllowed({...row,hidden_screens:['solicitacoes','abastecimentos']} as never,'scheduled'),false);
 const plannerRow=await db.first('SELECT * FROM members WHERE id=?',planner.id);
 assert.equal(recipientAllowed(plannerRow as never,'requested'),false);
 assert.equal(recipientAllowed({...plannerRow,hidden_screens:[]} as never,'requested'),true);
});

// ───────────────────────── Cadastros, Planejamento, Manutenção ─────────────────────────

test('cadastros: lista compartilhada só manda as partes das telas que a pessoa vê',async()=>{
 const clerk=await addMember(db,'operator');
 await save(clerk,'operator',['cadastros']);
 let r=await registryState(clerk);
 assert.ok(r.orgs.length&&r.locations.length&&r.equipment.length&&r.operators.length);
 await save(clerk,'operator',['cadastros'],['cad-solicitantes','cad-colaboradores','cad-equipamentos','cad-checklists']);
 r=await registryState(clerk);
 assert.deepEqual(r.orgs,[]);assert.deepEqual(r.people,[]);assert.deepEqual(r.sectors,[]);
 assert.deepEqual(r.operators,[]);assert.deepEqual(r.functions,[]);assert.deepEqual(r.materials,[]);assert.deepEqual(r.checklists,[]);
 assert.ok(r.locations.length,'Locais continua');assert.ok(r.equipment.length,'equipamentos da contagem por local');
 await rejects(route(clerk,'POST','registry/orgs'),403);await rejects(route(clerk,'POST','registry/equipment'),403);
 await rejects(route(clerk,'POST','condition/open'),403);await rejects(route(clerk,'GET','registry/checklist-versions'),403);
 await route(clerk,'POST','registry/locations');await route(clerk,'GET','registry');
 // Sem nenhuma tela de Cadastros: nem a lista.
 await save(clerk,'operator',['cadastros'],['cad-solicitantes','cad-locais','cad-equipamentos','cad-colaboradores','cad-checklists','cad-categorias']);
 await rejects(route(clerk,'GET','registry'),403);
});

test('planejamento e manutenção: rotas de tela retirada dão 403; rotas compartilhadas seguem com a outra tela',async()=>{
 const planner=await addMember(db,'planner');
 await save(planner,'planner',[]);
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 assert.ok((await planningState(planner)).drafts.some((d:Row)=>d.id===id));
 await save(planner,'planner',[],['plan-atividade']);
 assert.deepEqual((await planningState(planner)).drafts,[],'Lista de OS não recebe os rascunhos');
 await rejects(route(planner,'POST','planning/create'),403);await rejects(route(planner,'POST','planning/save'),403);
 await route(planner,'GET','planning');await route(planner,'GET','planning/plan');await route(planner,'GET','orders');
 await rejects(route(planner,'GET','planning','mode=realizada'),403);
 assert.ok(hasScreen(await loadAccess(planner),'plan-os'));
 await rejects(requireScreen(planner,['plan-atividade']),403);
 // Painel central: sem "Planejamento de atividade", sem o bloco de rascunhos.
 assert.equal((await centralState(planner)).sections.planejamento,undefined);
 void planDetail;

 const tech=await addMember(db,'maintainer');await save(tech,'maintainer',[]);
 await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:'eq2',startedAt:ago(5),responsibleName:'Oficina',stopped:true,failure:'Pneu'},tech);
 await save(tech,'maintainer',[],['man-corretivas']);
 await rejects(route(tech,'GET','maint/records'),403);await rejects(route(tech,'POST','maint/corrective'),403);
 await route(tech,'GET','maint/record');await route(tech,'GET','condition');
 const c=await centralState(tech);
 // Sem a tela Corretivas, o número e o aviso continuam, sem link (o aviso não abre tela em branco).
 assert.equal(c.sections.manutencao.openCorrectives,1);
 const corr=c.alerts.find((x:Row)=>x.id.startsWith('corr:'));assert.ok(corr);assert.equal(corr.link,null);
 // Bloqueio do equipamento: vai para a Condição técnica (Cadastros › Equipamentos), não para Corretivas.
 assert.ok(c.alerts.filter((x:Row)=>x.id.startsWith('imp:')).every((x:Row)=>x.link.view==='cad-equipamentos'));
});

// ───────────────────────── Painel central ─────────────────────────

test('painel central: blocos e links só para telas que a pessoa vê (nada abre em branco)',async()=>{
 const planner=await addMember(db,'planner');await save(planner,'planner',[]);
 const tech=await addMember(db,'maintainer');await save(tech,'maintainer',[]);
 // OS lançada com início vencido e preventiva atrasada.
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan,start=ago(30),end=new Date(Date.now()+3600000).toISOString();
 await planningMutate('planning/save',{id,version:p.version,orgId:orgA,locationId:loc,plannedStart:start,plannedEnd:end,steps:[{key:'a-0001',included:true,plannedStart:start,plannedEnd:end,needs:[],equipmentIds:[],operatorIds:[]}]},planner);
 const launched=await planningMutate('planning/launch',{id,version:(await planDetail(planner,id)).plan.version,launchKey:key()},planner) as Row;
 await maintenanceMutate('maint/plan',{equipmentId:'eq1',name:'Mensal',method:'dias',interval:30,tolerance:2,anchorDate:dateOf(localDay(Date.now())-40),tasks:['Lubrificar']},tech);

 const linksOk=(c:Row)=>{for(const x of c.alerts as Row[])if(x.link)assert.ok((c.views as string[]).includes(x.link.view),`${x.id} → ${x.link.view} fora das telas`);};
 // Planejador (sem Operação): antes o aviso da OS abria Apontamentos (em branco); agora vai à Lista de OS.
 let c=await centralState(planner);linksOk(c);
 const late=(c.alerts as Row[]).find(x=>x.id==='late:'+launched.workOrderId);
 assert.ok(late);assert.deepEqual(late.link,{view:'plan-os'});
 assert.ok(c.sections.operacao&&c.sections.planejamento);
 // Sem tela da Manutenção, o planejador segue vendo o bloco e o aviso de preventiva (como no main), sem link.
 assert.ok(c.sections.manutencao);
 const prev=(c.alerts as Row[]).find(x=>x.id.startsWith('prev:'));assert.ok(prev);assert.equal(prev.link,null);
 // Sem a Lista de OS: some o bloco da Operação e os avisos de OS.
 await save(planner,'planner',[],['plan-os']);
 c=await centralState(planner);linksOk(c);
 assert.equal(c.sections.operacao,undefined);assert.ok(!(c.alerts as Row[]).some(x=>x.module==='operacao'));
 // Mantenedor: com o Painel de preventivas o aviso leva a ele; sem ele, o aviso fica, sem link.
 c=await centralState(tech);linksOk(c);
 assert.ok(c.sections.manutencao);assert.ok((c.alerts as Row[]).some(x=>x.id.startsWith('prev:')&&x.link.view==='man-painel'));
 await save(tech,'maintainer',[],['man-painel']);
 c=await centralState(tech);linksOk(c);
 assert.ok(c.sections.manutencao);assert.equal((c.alerts as Row[]).find(x=>x.id.startsWith('prev:'))?.link,null);
 // Acompanhamento (cliente): link da OS segue em Apontamentos; gestor vê tudo.
 const client=await addMember(db,'fueler');await save(client,'fueler',['acompanhamento']);
 c=await centralState(client);linksOk(c);
 assert.deepEqual((c.alerts as Row[]).find(x=>x.id==='late:'+launched.workOrderId)?.link,{view:'op-os',os:launched.workOrderId});
 c=await centralState(manager);linksOk(c);assert.ok(c.sections.manutencao&&c.sections.operacao&&c.sections.planejamento&&c.sections.abastecimento);
});

// ───────────────────────── Exportação e páginas ─────────────────────────

test('exportação: cada conjunto exige a tela de origem; sem conjunto, sem a tela de Exportação',async()=>{
 const planner=await addMember(db,'planner');await save(planner,'planner',[]);
 // Antes: o planejador via a Exportação vazia. Agora vê os conjuntos de OS (o servidor já os liberava).
 let a=await loadAccess(planner);
 assert.ok(modules(a).includes('exportacao'));assert.ok(allowedSets(a).includes('os'));
 const q=(sets:string)=>new URL('http://x/api/export/preview?sets='+sets);
 assert.ok((await exportPreview(planner,q('os'))).counts.os>=0);
 await save(planner,'planner',[],['plan-os']);
 a=await loadAccess(planner);
 assert.deepEqual(allowedSets(a),[]);assert.ok(!modules(a).includes('exportacao'));
 await rejects(route(planner,'GET','export'),403);await rejects(exportPreview(planner,q('os')),403);
 // Financeiro: sem "Solicitação de recobráveis", sem o conjunto de atividades; os demais seguem.
 const fin=await addMember(db,'operator');await save(fin,'operator',['financeiro'],['fin-solicitacoes']);
 a=await loadAccess(fin);
 assert.ok(allowedSets(a).includes('recobraveis_diarias'));assert.ok(!allowedSets(a).includes('recobraveis_atividades'));
 await rejects(exportPreview(fin,q('recobraveis_atividades')),403);
 // Abastecimento continua só do gestor (a tela "Abastecimentos" do abastecedor não dá o conjunto).
 const fueler=await addMember(db,'fueler');
 assert.ok(!allowedSets(await loadAccess(fueler)).includes('supplies'));
 assert.ok(allowedSets(await loadAccess(manager)).includes('supplies'));
});

test('Financeiro sem Apontamentos corrige o uso pelo Painel de recobráveis (como antes)',async()=>{
 // Painel de recobráveis › Corrigir usa POST finance/uses/correct; quem só tem o Financeiro não tem "Apontamentos".
 const fin=await addMember(db,'fueler');await save(fin,'fueler',['financeiro']);
 assert.ok(!modules(await loadAccess(fin)).includes('op-os'));
 await route(fin,'POST','finance/uses/correct');await route(fin,'POST','finance/uses/confirm');
 await save(fin,'fueler',['financeiro'],['fin-painel']);
 await rejects(route(fin,'POST','finance/uses/correct'),403);
});

test('páginas fora do menu seguem a tela de onde são abertas',async()=>{
 const op=await addMember(db,'operator');await save(op,'operator',[]);
 await requirePage(op,'/relatorio');await requirePage(op,'/agenda');await requirePage(op,'/programacao');await requirePage(op,'/separacao');
 await save(op,'operator',[],['op-os']);
 await rejects(requirePage(op,'/relatorio'),403);
 await requirePage(op,'/agenda');
 await save(op,'operator',[],['op-os','op-painel','op-registro']);
 assert.ok(modules(await loadAccess(op)).includes('op-checklist'),'segue com o Checklist do equipamento');
 await rejects(requirePage(op,'/programacao'),403);await rejects(requirePage(op,'/programacao/relatorio'),403);await rejects(requirePage(op,'/agenda/recursos'),403);
 await requirePage(manager,'/recobravel');
});

test('Cancelar OS em Apontamentos segue o perfil, mesmo sem a Lista de OS',async()=>{
 // Apontamentos › Cancelar OS usa POST planning/cancel (só Planejador e Gestão, conferido em lib/cancel.ts).
 const planner=await addMember(db,'planner');await save(planner,'planner',['acompanhamento'],['plan-os']);
 await route(planner,'POST','planning/cancel');
 await save(planner,'planner',['acompanhamento'],['plan-os','op-os']);
 await rejects(route(planner,'POST','planning/cancel'),403);
});

// ───────────────────────── Cadastro do usuário ─────────────────────────

test('POST members: valida as telas retiradas, gestor grava vazio e a auditoria guarda antes e depois',async()=>{
 const who=await addMember(db,'fueler');
 const m=await db.first('SELECT * FROM members WHERE id=?',who.id);
 const send=(role:string,capabilities:string[],hiddenScreens?:unknown)=>mutate('members',{id:who.id,username:m!.username,name:m!.name,role,capabilities,orgScope:[],...(hiddenScreens!==undefined?{hiddenScreens}:{})},manager);
 await rejects(send('fueler',[],['nao-existe']),400,/inexistente/);
 await rejects(send('fueler',[],['fin-painel']),400,/não faz parte/);
 await rejects(send('fueler',[],['visao']),400,/não faz parte/);  // Visão geral não é do padrão do abastecedor: nunca acrescenta
 await rejects(send('fueler',[],'abastecimentos'),400);
 await rejects(send('fueler',[],[1]),400);
 await send('fueler',['financeiro'],['fin-painel','abastecimentos','fin-painel']);
 let row=await db.first('SELECT hidden_screens FROM members WHERE id=?',who.id);
 assert.deepEqual(row!.hidden_screens,['abastecimentos','fin-painel'],'sem repetição, na ordem do catálogo');
 const audit=await db.first("SELECT detail FROM audits WHERE action='Acesso atualizado' AND entity_id=? ORDER BY created_at DESC LIMIT 1",who.id);
 const d=JSON.parse(audit!.detail);
 assert.deepEqual(d.before.hiddenScreens,[]);assert.deepEqual(d.after.hiddenScreens,['abastecimentos','fin-painel']);
 // Sem o campo: mantém o que ainda vale; tirar o acesso Financeiro leva junto a tela retirada dele.
 await send('fueler',[]);
 row=await db.first('SELECT hidden_screens FROM members WHERE id=?',who.id);
 assert.deepEqual(row!.hidden_screens,['abastecimentos']);
 // Sessão continua (vale na hora, sem derrubar).
 const token=await createSession(who.id);
 await send('fueler',[],[]);
 assert.ok(await sessionMember(token));
 // Gestor: sempre vazio, mesmo se a tela mandar algo.
 await send('manager',[],['visao']);
 row=await db.first('SELECT hidden_screens,profile FROM members WHERE id=?',who.id);
 assert.equal(row!.profile,'manager');assert.deepEqual(row!.hidden_screens,[]);
 // Usuário novo com telas retiradas.
 const created=await mutate('members',{username:'novo.telas',name:'Novo Telas',role:'operator',capabilities:['acompanhamento'],orgScope:[],hiddenScreens:['op-registro']},manager) as {id:string};
 assert.deepEqual((await db.first('SELECT hidden_screens FROM members WHERE id=?',created.id))!.hidden_screens,['op-registro']);
 // A lista de usuários traz as telas retiradas para a tela indicar.
 const list=(await registryState(manager)).members as Row[];
 assert.deepEqual(list.find(x=>x.id===created.id)!.hidden_screens,['op-registro']);
 // O padrão do perfil é o mesmo na tela e no servidor (lib/screens.ts).
 assert.deepEqual(defaultScreens('operator',effectiveCaps('operator',['acompanhamento'])),['op-painel','op-os','op-registro','op-checklist']);
});

test('sino: o aviso só chega e só aparece para quem vê a tela de destino (como o e-mail)',async()=>{
 const planner=await save(await addMember(db,'planner'),'planner',['abastecimento']);
 const requester=await save(await addMember(db,'operator'),'operator',['abastecimento']);
 const ask=async()=>(await mutate('appointments',{operationKey:key(),equipmentId:'eq1',fuelId:'diesel',hourmeter:0},requester) as {id:string}).id;
 const receipt=async(appointment:string)=>!!await db.first("SELECT 1 FROM alert_receipts r JOIN alerts a ON a.id=r.alert_id WHERE a.type='abast_solicitacao' AND a.refs->>'appointment'=? AND r.member_id=?",appointment,planner.id);
 const first=await ask();
 assert.ok(await receipt(first),'com a tela, recebe no sino');
 const before=await listAlerts(await session(planner));
 const item=before.items.find(i=>i.type==='abast_solicitacao');
 assert.ok(item);assert.equal(item.link.view,'solicitacoes');
 await save(planner,'planner',['abastecimento'],['solicitacoes']);
 const second=await ask();
 assert.equal(await receipt(second),false,'sem a tela, não recebe');
 // O recibo antigo fica, mas o sino não mostra aviso de tela retirada (nada abre em branco).
 assert.equal((await listAlerts(await session(planner))).items.some(i=>i.type==='abast_solicitacao'),false);
 assert.equal(targetFor('abast_solicitacao',await session(planner),{appointment:first}),null);
 // Devolvida a tela, o aviso volta a aparecer.
 await save(planner,'planner',['abastecimento'],[]);
 assert.ok((await listAlerts(await session(planner))).items.some(i=>i.type==='abast_solicitacao'));
});

test('acompanhamento interno: Checklists da Manutenção só com escopo vazio; retirada dá 403',async()=>{
 const viewer=await addMember(db,'planner');
 let a=await save(viewer,'planner',['planejamento','acompanhamento']);
 assert.ok(modules(a).includes('man-checklists'));
 await route(await session(viewer),'GET','maint/checklists');
 assert.deepEqual(defaultScreens('planner',['planejamento','acompanhamento'],[]).filter(s=>s.startsWith('man-')),['man-checklists']);
 assert.deepEqual(defaultScreens('planner',['planejamento','acompanhamento'],null).filter(s=>s.startsWith('man-')),[]);
 a=await save(viewer,'planner',['planejamento','acompanhamento'],['man-checklists']);
 assert.equal(modules(a).includes('man-checklists'),false);
 await rejects(route(await session(viewer),'GET','maint/checklists'),403);
 // Com escopo de organização (cliente), não é acompanhamento interno: sem a tela, como antes.
 a=await save(viewer,'planner',['planejamento','acompanhamento'],[],[orgA]);
 assert.equal(modules(a).includes('man-checklists'),false);
 await rejects(route(await session(viewer),'GET','maint/checklists'),403);
 // Retirar uma tela que o padrão não dá é recusado.
 await rejects(save(viewer,'planner',['planejamento','acompanhamento'],['man-checklists'],[orgA]),400);
});

test('comercial: Pedidos retirada dá 403 nas rotas de pedidos; contadores seguem com Clientes',async()=>{
 const who=await addMember(db,'operator');
 await save(who,'operator',['comercial']);
 await route(await session(who),'GET','commercial/bookings');
 await save(who,'operator',['comercial'],['com-pedidos']);
 const s=await session(who);
 await rejects(route(s,'GET','commercial/bookings'),403);
 await rejects(route(s,'POST','commercial/bookings/confirm'),403);
 await route(s,'GET','commercial/counts');
 await route(s,'GET','commercial/clients');
 assert.equal((await state(s)).actor.modules.includes('com-pedidos'),false);
 await save(who,'operator',['comercial'],['com-pedidos','com-clientes']);
 await rejects(route(await session(who),'GET','commercial/counts'),403);
});

test('Programação do dia retirada: ações da Programação dão 403; leitura do editor e a TV seguem com outras telas',async()=>{
 const planner=await addMember(db,'planner');
 await save(planner,'planner',['planejamento']);
 await route(await session(planner),'POST','planning/d1/order');
 await save(planner,'planner',['planejamento'],['plan-d1']);
 const s=await session(planner);
 for(const p of ['planning/d1/order','planning/d1/staff','planning/d1/postpone','planning/d1/consolidate','planning/bars/save'])await rejects(route(s,'POST',p),403);
 await rejects(route(s,'GET','planning/d1/preview'),403);
 await route(s,'GET','planning/d1');
 // O editor lê o dia só para a barra de HH: sem a Programação do dia, o quadro vem reduzido ao HH (sem a programação em si).
 const reduced=await d1Get('planning/d1',new URL('http://x/?bar=equinor'),s) as Row;
 assert.deepEqual(Object.keys(reduced).sort(),['cards','generatedAt','staff']);
 assert.deepEqual(Object.keys(reduced.staff),['hh']);
 for(const c of reduced.cards as Row[])assert.deepEqual(Object.keys(c).sort(),['hh','planId']);
 await save(planner,'planner',['planejamento'],[]);
 const full=await d1Get('planning/d1',new URL('http://x/?bar=equinor'),await session(planner)) as Row;
 assert.ok('bar' in full&&'resources' in full&&'consolidation' in full,'com a tela, o quadro vem inteiro');
 // Programação do dia retirada: a TV, a separação, o relatório e a consolidação também saem (decisão de 11/12),
 // mesmo com a Lista de OS; o botão "Programação na TV" some do Painel central.
 assert.equal((await centralState(planner)).tv,true);
 await save(planner,'planner',['planejamento'],['plan-d1']);
 await rejects(route(s,'GET','planning/d1/consolidated'),403);
 for(const page of ['/programacao','/programacao/relatorio','/separacao'] as const)await rejects(requirePage(s,page),403);
 assert.equal((await centralState(planner)).tv,false);
 await save(planner,'planner',['planejamento'],['plan-d1','plan-os']);
 await route(await session(planner),'GET','planning/d1');
 await rejects(requirePage(await session(planner),'/programacao'),403);
});
