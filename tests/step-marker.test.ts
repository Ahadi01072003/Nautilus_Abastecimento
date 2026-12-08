import {test} from 'node:test';
import assert from 'node:assert/strict';
import {markerOf,freeMarkers,span} from '../lib/step-marker';

const MIN=60_000;
const NOW=Date.UTC(2033,4,10,12);
const at=(min:number)=>new Date(NOW+min*MIN).toISOString();
const pick=(m:ReturnType<typeof markerOf>,...k:(keyof typeof m)[])=>Object.fromEntries(k.map(x=>[x,m[x]]));

test('durações legíveis', ()=>{
 assert.equal(span(30_000),'menos de 1 min');
 assert.equal(span(40*MIN),'40 min');
 assert.equal(span(60*MIN),'1h00');
 assert.equal(span(130*MIN),'2h10');
 assert.equal(span(27*60*MIN),'1d 3h');
});

const full=(m:ReturnType<typeof markerOf>)=>pick(m,'tone','icon','text','textTone','counter');

test('não iniciada antes do início: cinza, contador "em"', ()=>{
 const m=markerOf({status:'nao_iniciada',planned_start:at(300),planned_end:at(600)},NOW);
 assert.deepEqual(pick(m,'tone','icon','state','text','textTone','counter'),{tone:'gray',icon:'clock',state:'Não iniciada',text:'Começa em 5h00',textTone:'muted',counter:{text:'em 5h00',tone:'gray'}});
});

test('não iniciada atrasada: marcador cinza, texto e contador vermelhos', ()=>{
 const m=markerOf({status:'nao_iniciada',planned_start:at(-40),planned_end:at(100)},NOW);
 assert.deepEqual(full(m),{tone:'gray',icon:'clock',text:'Deveria ter começado há 40 min',textTone:'late',counter:{text:'+40 min',tone:'red'}});
});

test('em execução no prazo: amarelo, contador negativo', ()=>{
 const m=markerOf({status:'em_execucao',planned_start:at(-60),planned_end:at(220)},NOW);
 assert.deepEqual(pick(m,'tone','icon','state','text','textTone','counter'),{tone:'yellow',icon:'play',state:'Em andamento',text:'Em andamento · faltam 3h40 para atrasar',textTone:'run',counter:{text:'\u22123h40',tone:'yellow'}});
});

test('em execução atrasada continua amarela', ()=>{
 const m=markerOf({status:'em_execucao',planned_start:at(-300),planned_end:at(-130)},NOW);
 assert.deepEqual(full(m),{tone:'yellow',icon:'play',text:'Em andamento · atrasada há 2h10',textTone:'late',counter:{text:'+2h10',tone:'red'}});
});

test('limite exato do fim planejado ainda conta como no prazo', ()=>{
 const m=markerOf({status:'em_execucao',planned_start:at(-60),planned_end:at(0)},NOW);
 assert.deepEqual(pick(m,'tone','text'),{tone:'yellow',text:'Em andamento · faltam menos de 1 min para atrasar'});
});

test('bloqueada: ícone do estado, cor amarela, contador no prazo', ()=>{
 const b=markerOf({status:'bloqueada',planned_start:at(-60),planned_end:at(15),openSince:at(-25)},NOW);
 assert.deepEqual(pick(b,'tone','icon','text','state','counter'),{tone:'yellow',icon:'lock',text:'Bloqueada há 25 min · faltam 15 min para atrasar',state:'Bloqueada',counter:{text:'\u221215 min',tone:'yellow'}});
});

test('pausada atrasada: amarela com pausa', ()=>{
 const p=markerOf({status:'pausada',planned_start:at(-60),planned_end:at(-5),openSince:at(-25)},NOW);
 assert.deepEqual(full(p),{tone:'yellow',icon:'pause',text:'Pausada há 25 min · atrasada há 5 min',textTone:'late',counter:{text:'+5 min',tone:'red'}});
});

test('pausada sem intervalo aberto não quebra', ()=>{
 const p=markerOf({status:'pausada',planned_start:at(-60),planned_end:at(30),openSince:null},NOW);
 assert.equal(p.text,'Pausada · faltam 30 min para atrasar');
});

test('concluída adiantada: verde, seta para cima', ()=>{
 const m=markerOf({status:'concluida',planned_end:at(0),actual_end:at(-35)},NOW);
 assert.deepEqual(full(m),{tone:'green',icon:'check',text:'Concluída 35 min adiantada',textTone:'ok',counter:{text:'35 min \u2191',tone:'green'}});
});

test('concluída no prazo', ()=>{
 const m=markerOf({status:'concluida',planned_end:at(-100),actual_end:new Date(NOW-100*MIN+30_000).toISOString()},NOW);
 assert.deepEqual(pick(m,'tone','textTone','text','counter'),{tone:'green',textTone:'ok',text:'Concluída no prazo',counter:{text:'no prazo',tone:'green'}});
});

test('concluída com atraso: marcador vermelho', ()=>{
 const m=markerOf({status:'concluida',planned_end:at(-80),actual_end:at(0)},NOW);
 assert.deepEqual(full(m),{tone:'red',icon:'check',text:'Concluída com 1h20 de atraso',textTone:'late',counter:{text:'+1h20',tone:'red'}});
});

test('dispensada e cancelada: tracejado com traço', ()=>{
 assert.deepEqual(pick(markerOf({status:'dispensada'},NOW),'tone','icon','text','counter'),{tone:'void',icon:'dash',text:'Dispensada',counter:{text:'\u2014',tone:'gray'}});
 assert.deepEqual(pick(markerOf({status:'cancelada'},NOW),'tone','text'),{tone:'void',text:'Cancelada'});
});

test('sem horário planejado: sem contador', ()=>{
 assert.deepEqual(pick(markerOf({status:'nao_iniciada'},NOW),'tone','text','counter'),{tone:'gray',text:'Sem horário planejado',counter:null});
 assert.deepEqual(pick(markerOf({status:'em_execucao'},NOW),'tone','text','counter'),{tone:'yellow',text:'Em andamento',counter:null});
 assert.deepEqual(pick(markerOf({status:'concluida',planned_end:at(-10)},NOW),'tone','textTone','text','counter'),{tone:'green',textTone:'ok',text:'Concluída',counter:null});
});

test('não iniciada com bloqueio aberto: cadeado, cor pelo início planejado', ()=>{
 const late=markerOf({status:'nao_iniciada',planned_start:at(-60),planned_end:at(60),blocked:true},NOW);
 assert.deepEqual(pick(late,'tone','icon','state','text'),{tone:'gray',icon:'lock',state:'Bloqueada',text:'Bloqueada · deveria ter começado há 1h00'});
 const soon=markerOf({status:'nao_iniciada',planned_start:at(130),planned_end:at(300),blocked:true},NOW);
 assert.deepEqual(pick(soon,'tone','icon','text'),{tone:'gray',icon:'lock',text:'Bloqueada · começa em 2h10'});
 assert.equal(markerOf({status:'nao_iniciada',blocked:true},NOW).text,'Bloqueada · sem horário planejado');
});

const DL='2033-12-11T03:00:00.000Z';
const ft=(m:ReturnType<typeof markerOf>)=>pick(m,'tone','icon','text','counter');

test('sem fluxo, não iniciada: 3 pontos', ()=>{
 const s={status:'nao_iniciada',planned_start:at(300),planned_end:DL,effective_ms:0};
 const f=freeMarkers(s,DL,NOW);
 assert.deepEqual(f.inicio,markerOf(s,NOW));
 assert.deepEqual(ft(f.execucao),{tone:'gray',icon:'clock',text:'Aguardando início',counter:null});
 assert.deepEqual(ft(f.fim),{tone:'gray',icon:'clock',text:'Prazo 11/12 00:00',counter:null});
});

test('sem fluxo, em execução', ()=>{
 const s={status:'em_execucao',planned_start:at(-60),planned_end:DL,actual_start:'2033-05-10T11:12:00.000Z',effective_ms:0};
 const f=freeMarkers(s,DL,NOW);
 assert.deepEqual(ft(f.inicio),{tone:'green',icon:'check',text:'Iniciada 08:12',counter:null});
 assert.deepEqual(f.execucao,markerOf({status:'em_execucao',planned_start:at(-60),planned_end:DL},NOW));
 assert.equal(f.fim.text,'Prazo 11/12 00:00');
});

test('sem fluxo, concluída com atraso', ()=>{
 const end=new Date(Date.parse(DL)+80*MIN).toISOString();
 const s={status:'concluida',planned_end:DL,actual_start:'2033-05-10T11:12:00.000Z',actual_end:end,effective_ms:380*MIN};
 const f=freeMarkers(s,DL,NOW);
 assert.deepEqual(pick(f.execucao,'tone','icon','text'),{tone:'green',icon:'check',text:'Executada em 6h20'});
 assert.equal(f.fim.tone,'red');
 assert.equal(f.fim.text,'Concluída com 1h20 de atraso');
});

test('sem fluxo, cancelada antes de começar', ()=>{
 const f=freeMarkers({status:'cancelada',effective_ms:0},DL,NOW);
 assert.deepEqual([f.inicio.tone,f.execucao.tone,f.fim.tone],['void','void','void']);
});
