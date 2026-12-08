import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ActionStrip,MobileBar,PauseBanner,StepFilter,barMenu,finishTarget,impactOptions,pausingImpacts,pauseSince,impactEventLabel,finishedImpactText,type OsActs} from '../app/os-actions';
import type {R} from '../app/kit';
import type {Marker} from '../lib/step-marker';

const text=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/&quot;/g,'"').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
/** Botões do HTML: texto visível e se está desabilitado. */
const buttons=(html:string)=>[...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(m=>({label:text(m[2]),disabled:/\sdisabled=""/.test(m[1])}));
const labels=(html:string)=>buttons(html).map(b=>b.label);
const find=(html:string,label:string)=>buttons(html).find(b=>b.label===label);

const noop=()=>{};
const acts=(o:Partial<OsActs>={}):OsActs=>({canExecute:true,canPlan:false,busy:false,osPaused:false,orderClosed:false,onNote:noop,onStart:noop,onPause:noop,onResume:noop,onFinish:noop,onDispense:noop,onFinishImpact:noop,...o});
const marker:Marker={tone:'yellow',icon:'play',state:'Em andamento',text:'Em andamento · faltam 3h40 para atrasar',textTone:'run',counter:{text:'−3h40',tone:'yellow'}};
const step=(status:string,o:R={}):R=>({id:'s1',status,plan:{name:'Montagem',description:'',...o}});
const strip=(p:{step?:R|null,index?:number,free?:boolean,acts?:OsActs,startBlocked?:string[]|null,children?:ReactNode})=>renderToStaticMarkup(createElement(ActionStrip,{
 step:p.step===undefined?step('em_execucao'):p.step,index:p.index??2,marker:p.step===null?null:marker,free:p.free??false,acts:p.acts??acts(),startBlocked:p.startBlocked??null},p.children));

test('ActionStrip: cabeçalho com etapa N e nome, e o texto do marcador ao lado',()=>{
 const t=text(strip({}));
 assert.ok(t.includes('Apontando · Etapa 3 · Montagem'),t);
 assert.ok(t.includes('Em andamento · faltam 3h40 para atrasar'));
});

test('ActionStrip: OS sem fluxo não numera a etapa',()=>{
 const t=text(strip({free:true,step:step('em_execucao',{name:'Execução livre'})}));
 assert.ok(t.includes('Apontando · Execução livre'),t);
 assert.ok(!t.includes('Etapa '));
});

test('ActionStrip: sem etapa escolhida, Apontar e Impacto continuam',()=>{
 const h=strip({step:null});
 assert.ok(text(h).includes('Sem etapa · escolha na linha do tempo'));
 assert.deepEqual(labels(h),['Apontar','Impacto']);
});

test('ActionStrip: botão de estado segue a etapa',()=>{
 assert.deepEqual(labels(strip({step:step('nao_iniciada')})),['Apontar','Impacto','Iniciar']);
 assert.deepEqual(labels(strip({step:step('em_execucao')})),['Apontar','Impacto','Pausar','Finalizar etapa']);
 assert.deepEqual(labels(strip({step:step('pausada')})),['Apontar','Impacto','Retomar','Finalizar etapa']);
 assert.deepEqual(labels(strip({step:step('bloqueada')})),['Apontar','Impacto','Retomar','Finalizar etapa']);
 assert.deepEqual(labels(strip({step:step('concluida')})),['Apontar','Impacto']);
 assert.deepEqual(labels(strip({step:step('dispensada')})),['Apontar','Impacto']);
 assert.equal(find(strip({step:step('nao_iniciada')}),'Iniciar')?.disabled,false);
 assert.equal(find(strip({step:step('pausada')}),'Retomar')?.disabled,false);
});

test('ActionStrip: OS pausada por impacto desabilita Iniciar e Retomar e diz por quê',()=>{
 const msg='OS pausada por impacto: finalize o impacto para retomar.';
 for(const [status,label] of [['pausada','Retomar'],['bloqueada','Retomar'],['nao_iniciada','Iniciar']] as const){
  const h=strip({step:step(status),acts:acts({osPaused:true})});
  assert.equal(find(h,label)?.disabled,true,`${label} desabilitado em ${status}`);
  assert.ok(text(h).includes(msg),status);
 }
 // Finalizar uma etapa pausada por impacto continua permitido; Apontar e Impacto também.
 const h=strip({step:step('pausada'),acts:acts({osPaused:true})});
 assert.equal(find(h,'Finalizar etapa')?.disabled,false);
 assert.equal(find(h,'Apontar')?.disabled,false);
 assert.equal(find(h,'Impacto')?.disabled,false);
 assert.ok(!text(strip({step:step('pausada')})).includes(msg),'sem pausa por impacto, sem o aviso');
});

test('ActionStrip: OS concluída ou cancelada só aceita apontamento tardio',()=>{
 for(const status of ['concluida','cancelada'])assert.deepEqual(labels(strip({step:step(status),acts:acts({orderClosed:true,canPlan:true})})),['Apontamento tardio']);
 assert.deepEqual(labels(strip({step:null,acts:acts({orderClosed:true})})),['Apontamento tardio']);
});

test('ActionStrip: sem permissão de executar, sem botões',()=>{
 for(const status of ['nao_iniciada','em_execucao','pausada'])assert.deepEqual(labels(strip({step:step(status),acts:acts({canExecute:false})})),[],status);
 assert.deepEqual(labels(strip({step:null,acts:acts({canExecute:false})})),[]);
});

test('ActionStrip: Dispensar etapa é do Planejamento e só na etapa não iniciada',()=>{
 const link='Dispensar etapa (Planejamento)';
 assert.ok(labels(strip({step:step('nao_iniciada'),acts:acts({canPlan:true})})).includes(link));
 assert.ok(!labels(strip({step:step('nao_iniciada')})).includes(link));
 assert.ok(!labels(strip({step:step('em_execucao'),acts:acts({canPlan:true})})).includes(link));
 assert.deepEqual(labels(strip({step:step('nao_iniciada'),acts:acts({canPlan:true,canExecute:false})})),[link],'Planejamento sem Operação ainda dispensa');
});

test('ActionStrip: pré-requisitos travam o Iniciar e aparecem abaixo; avisos só com etapa',()=>{
 const h=strip({step:step('nao_iniciada'),startBlocked:['Checklist obrigatório pendente: APR.'],children:'recursos e bloqueios'});
 assert.equal(find(h,'Iniciar')?.disabled,true);
 assert.ok(text(h).includes('Pré-requisitos para iniciar'));
 assert.ok(text(h).includes('Checklist obrigatório pendente: APR.'));
 assert.ok(text(h).includes('recursos e bloqueios'));
 assert.ok(!text(strip({step:null,children:'recursos e bloqueios'})).includes('recursos e bloqueios'));
});

test('ActionStrip: a descrição da etapa continua aparecendo',()=>{
 assert.ok(text(strip({step:step('em_execucao',{description:'Içar com o guindaste 2.'})})).includes('Içar com o guindaste 2.'));
});

const imp=(id:string,start:string,o:R={}):R=>({id,kind:'impacto',pauses_os:1,status:'aberto',category_name:'Falta de material',impact_start:start,occurred_at:start,...o});

test('pausingImpacts: só impactos que pausam a OS e estão abertos, do mais antigo ao mais novo',()=>{
 const list=[imp('b','2026-12-08T14:00:00.000Z'),imp('x','2026-12-08T12:00:00.000Z',{pauses_os:0}),imp('r','2026-12-08T11:00:00.000Z',{status:'resolvido'}),imp('a','2026-12-08T13:00:00.000Z'),{id:'o',kind:'ocorrencia',pauses_os:0,status:'aberto'}];
 assert.deepEqual(pausingImpacts(list).map(o=>o.id),['a','b']);
});

test('pauseSince: hora no mesmo dia de Brasília, data e hora em outro dia',()=>{
 const now=Date.parse('2026-12-08T20:00:00.000Z');// 08/12 17:00 em Brasília
 assert.equal(pauseSince('2026-12-08T13:42:00.000Z',now),'desde 10:42');
 assert.equal(pauseSince('2026-12-08T01:05:00.000Z',now),'desde 07/12 22:05','já é 08/12 em UTC, mas ainda 07/12 em Brasília');
 assert.equal(pauseSince('2026-12-08T02:30:00.000Z',Date.parse('2026-12-08T03:30:00.000Z')),'desde 07/12 23:30','virou o dia em Brasília');
 assert.equal(pauseSince('2026-12-08T13:42:00.000Z'),'desde 08/12 10:42','sem o relógio, sempre com a data');
});

test('impactEventLabel: pausa e retomada do impacto têm nome próprio no histórico',()=>{
 assert.equal(impactEventLabel({kind:'pausa',detail:{reason:'Impacto: Falta de material',impact:'o1'}}),'Pausada por impacto');
 assert.equal(impactEventLabel({kind:'retomada',detail:{impact:'o1'}}),'Retomada ao finalizar o impacto');
 assert.equal(impactEventLabel({kind:'pausa',detail:{reason:'Almoço'}}),null);
 assert.equal(impactEventLabel({kind:'retomada',detail:null}),null);
 assert.equal(impactEventLabel({kind:'inicio',detail:{impact:'o1'}}),null);
});

test('finishedImpactText: impacto que pausa finalizado diz quem e quando, com a solução se houver',()=>{
 const o={pauses_os:1,status:'resolvido',resolved_by_name:'Ana',resolved_at:'2026-12-08T15:29:00.000Z'};
 assert.equal(finishedImpactText({...o,resolution:null}),'Finalizado por Ana em 08/12/2026 12:29');
 assert.equal(finishedImpactText({...o,resolution:'Peça chegou'}),'Finalizado por Ana em 08/12/2026 12:29: Peça chegou');
});

const banner=(impacts:R[],canExecute=true,now?:number)=>renderToStaticMarkup(createElement(PauseBanner,{impacts,canExecute,onFinish:noop,now}));

test('PauseBanner: uma linha por impacto, com Finalizar impacto',()=>{
 const now=Date.parse('2026-12-08T20:00:00.000Z');
 const h=banner([imp('a','2026-12-08T13:42:00.000Z'),imp('b','2026-12-07T22:10:00.000Z',{category_name:'Chuva'})],true,now);
 const t=text(h);
 assert.ok(t.includes('OS pausada por impacto · Falta de material · desde 10:42'),t);
 assert.ok(t.includes('OS pausada por impacto · Chuva · desde 07/12 19:10'),t);
 assert.deepEqual(labels(h),['Finalizar impacto','Finalizar impacto']);
});

test('PauseBanner: sem impacto aberto não aparece; sem permissão, sem botão',()=>{
 assert.equal(banner([]),'');
 const h=banner([imp('a','2026-12-08T13:42:00.000Z')],false);
 assert.ok(text(h).includes('OS pausada por impacto · Falta de material'));
 assert.deepEqual(labels(h),[]);
});

test('ActionStrip: com a barra do celular (Operação), o link de dispensa leva a marca para sair da faixa no celular',()=>{
 // No celular, Dispensar fica no "⋯" da barra fixa; quem só tem Planejamento não tem a barra e segue com o link.
 assert.match(strip({step:step('nao_iniciada'),acts:acts({canPlan:true})}),/class="[^"]*os-strip-dispense in-bar/);
 assert.doesNotMatch(strip({step:step('nao_iniciada'),acts:acts({canPlan:true,canExecute:false})}),/in-bar/);
});

const bar=(p:{step?:R|null,index?:number,free?:boolean,acts?:OsActs,pauseImpacts?:R[],startBlocked?:string[]|null})=>renderToStaticMarkup(createElement(MobileBar,{
 step:p.step===undefined?step('em_execucao'):p.step,index:p.index??2,marker:p.step===null?null:marker,free:p.free??false,acts:p.acts??acts(),pauseImpacts:p.pauseImpacts??[],startBlocked:p.startBlocked??null}));
/** Botões de ação da barra (o "⋯" só tem ícone e é conferido pelo aria-label). */
const barLabels=(html:string)=>labels(html).filter(Boolean);
const more=(html:string)=>/<button[^>]*aria-label="Mais ações"/.test(html);

test('MobileBar: raiz com data-os-bar; linha 1 com Etapa N · Nome e o contador',()=>{
 const h=bar({});
 assert.match(h,/^<[a-z]+[^>]*\sdata-os-bar=""/);
 const t=text(h);
 assert.ok(t.includes('Etapa 3 · Montagem'),t);
 assert.ok(t.includes('−3h40'),t);
});

test('MobileBar: OS sem fluxo mostra só o nome; sem etapa, o convite para escolher na linha do tempo',()=>{
 const t=text(bar({free:true,step:step('em_execucao',{name:'Execução livre'})}));
 assert.ok(t.includes('Execução livre'),t);
 assert.ok(!t.includes('Etapa '),t);
 const h=bar({step:null});
 assert.ok(text(h).includes('Sem etapa · escolha na linha do tempo'));
 assert.deepEqual(barLabels(h),['Apontar','Impacto']);
 assert.ok(!more(h),'sem etapa, nada no ⋯');
});

test('MobileBar: Apontar, Impacto e o botão de estado; Finalizar etapa e Dispensar ficam no ⋯',()=>{
 assert.deepEqual(barLabels(bar({step:step('nao_iniciada')})),['Apontar','Impacto','Iniciar']);
 assert.ok(!more(bar({step:step('nao_iniciada')})),'sem Planejamento, não iniciada não tem item no ⋯');
 assert.ok(more(bar({step:step('nao_iniciada'),acts:acts({canPlan:true})})),'Dispensar');
 for(const [status,label] of [['em_execucao','Pausar'],['pausada','Retomar'],['bloqueada','Retomar']] as const){
  const h=bar({step:step(status)});
  assert.deepEqual(barLabels(h),['Apontar','Impacto',label],status);
  assert.ok(more(h),`${status}: Finalizar etapa no ⋯`);
 }
 for(const status of ['concluida','dispensada']){
  const h=bar({step:step(status),acts:acts({canPlan:true})});
  assert.deepEqual(barLabels(h),['Apontar','Impacto'],status);
  assert.ok(!more(h),`${status}: sem item válido, o ⋯ some`);
 }
});

test('MobileBar: com a OS pausada por impacto, o botão de estado vira Finalizar impacto',()=>{
 const one=[imp('a','2026-12-08T13:42:00.000Z')];
 for(const s of [step('pausada'),step('nao_iniciada'),step('concluida'),null]){
  const h=bar({step:s,pauseImpacts:one,acts:acts({osPaused:true})});
  assert.deepEqual(barLabels(h),['Apontar','Impacto','Finalizar impacto'],s?.status??'sem etapa');
  assert.equal(find(h,'Finalizar impacto')?.disabled,false);
 }
 assert.ok(more(bar({step:step('pausada'),pauseImpacts:one,acts:acts({osPaused:true})})),'finalizar a etapa pausada continua permitido');
});

test('MobileBar: Iniciar travado pelos pré-requisitos; os botões de estado travam durante o envio',()=>{
 assert.equal(find(bar({step:step('nao_iniciada'),startBlocked:['Checklist obrigatório pendente: APR.']}),'Iniciar')?.disabled,true);
 assert.equal(find(bar({step:step('nao_iniciada'),startBlocked:[]}),'Iniciar')?.disabled,false);
 for(const [status,label] of [['nao_iniciada','Iniciar'],['em_execucao','Pausar'],['pausada','Retomar']] as const)
  assert.equal(find(bar({step:step(status),acts:acts({busy:true})}),label)?.disabled,true,label);
 assert.equal(find(bar({acts:acts({busy:true})}),'Apontar')?.disabled,false);
});

test('MobileBar: OS concluída ou cancelada só tem Apontamento tardio; sem permissão de executar, não aparece',()=>{
 for(const s of [step('concluida'),step('nao_iniciada'),null]){
  const h=bar({step:s,acts:acts({orderClosed:true,canPlan:true})});
  assert.deepEqual(barLabels(h),['Apontamento tardio'],s?.status??'sem etapa');
  assert.ok(!more(h));
 }
 assert.equal(bar({acts:acts({canExecute:false})}),'');
});

test('barMenu: Finalizar etapa com a etapa ativa; Dispensar só com Planejamento e etapa não iniciada',()=>{
 assert.deepEqual(barMenu(step('em_execucao'),acts()),['finish']);
 assert.deepEqual(barMenu(step('pausada'),acts({canPlan:true})),['finish']);
 assert.deepEqual(barMenu(step('bloqueada'),acts()),['finish']);
 assert.deepEqual(barMenu(step('nao_iniciada'),acts({canPlan:true})),['dispense']);
 assert.deepEqual(barMenu(step('nao_iniciada'),acts()),[]);
 assert.deepEqual(barMenu(step('concluida'),acts({canPlan:true})),[]);
 assert.deepEqual(barMenu(null,acts({canPlan:true})),[]);
 assert.deepEqual(barMenu(step('em_execucao'),acts({orderClosed:true,canPlan:true})),[]);
});

test('finishTarget: com id, aquele impacto; sem id, o único direto ou a escolha começando pelo mais antigo',()=>{
 const a=imp('a','2026-12-08T13:00:00.000Z'),b=imp('b','2026-12-08T14:00:00.000Z');
 assert.deepEqual(finishTarget([a,b],'b'),{item:b,pick:false});
 assert.deepEqual(finishTarget([a],undefined),{item:a,pick:false});
 assert.deepEqual(finishTarget([a,b]),{item:a,pick:true});
 assert.equal(finishTarget([],undefined),null);
 assert.equal(finishTarget([a,b],'sumiu'),null);
});

test('impactOptions: um item por impacto, na ordem recebida, com a categoria e o desde',()=>{
 const now=Date.parse('2026-12-08T20:00:00.000Z');
 assert.deepEqual(impactOptions([imp('a','2026-12-08T13:42:00.000Z'),imp('b','2026-12-08T15:05:00.000Z',{category_name:null})],now),
  [{value:'a',label:'Falta de material · desde 10:42'},{value:'b',label:'sem categoria · desde 12:05'}]);
});

test('StepFilter: diz de qual etapa é a lista e oferece "Mostrar todas"',()=>{
 const h=renderToStaticMarkup(createElement(StepFilter,{label:'Etapa 3 · Montagem',onClear:noop}));
 assert.ok(text(h).startsWith('Mostrando só a Etapa 3 · Montagem'),text(h));
 assert.deepEqual(labels(h),['Mostrar todas']);
});
