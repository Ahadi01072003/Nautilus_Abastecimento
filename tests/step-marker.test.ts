import {test} from 'node:test';
import assert from 'node:assert/strict';
import {markerOf,span} from '../lib/step-marker';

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

test('não iniciada antes do início: cinza, começa em', ()=>{
 const m=markerOf({status:'nao_iniciada',planned_start:at(130),planned_end:at(300)},NOW);
 assert.deepEqual(pick(m,'tone','icon','text','state'),{tone:'gray',icon:'clock',text:'Começa em 2h10',state:'Não iniciada'});
});

test('não iniciada depois do início: vermelho', ()=>{
 const m=markerOf({status:'nao_iniciada',planned_start:at(-40),planned_end:at(100)},NOW);
 assert.deepEqual(pick(m,'tone','icon','text'),{tone:'red',icon:'clock',text:'Deveria ter começado há 40 min'});
});

test('em execução dentro do prazo: amarelo, faltam para atrasar', ()=>{
 const m=markerOf({status:'em_execucao',planned_start:at(-60),planned_end:at(40)},NOW);
 assert.deepEqual(pick(m,'tone','icon','text','state'),{tone:'yellow',icon:'play',text:'Em andamento · faltam 40 min para atrasar',state:'Em andamento'});
});

test('em execução depois do fim: vermelho, atrasada há', ()=>{
 const m=markerOf({status:'em_execucao',planned_start:at(-60),planned_end:at(-15)},NOW);
 assert.deepEqual(pick(m,'tone','icon','text'),{tone:'red',icon:'play',text:'Em andamento · atrasada há 15 min'});
});

test('limite exato do fim planejado ainda é amarelo', ()=>{
 const m=markerOf({status:'em_execucao',planned_start:at(-60),planned_end:at(0)},NOW);
 assert.deepEqual(pick(m,'tone','text'),{tone:'yellow',text:'Em andamento · faltam menos de 1 min para atrasar'});
});

test('bloqueada e pausada: ícone do estado, cor do prazo', ()=>{
 const b=markerOf({status:'bloqueada',planned_start:at(-60),planned_end:at(15),openSince:at(-25)},NOW);
 assert.deepEqual(pick(b,'tone','icon','text','state'),{tone:'yellow',icon:'lock',text:'Bloqueada há 25 min · faltam 15 min para atrasar',state:'Bloqueada'});
 const p=markerOf({status:'pausada',planned_start:at(-60),planned_end:at(-5),openSince:at(-25)},NOW);
 assert.deepEqual(pick(p,'tone','icon','text'),{tone:'red',icon:'pause',text:'Pausada há 25 min · atrasada há 5 min'});
});

test('pausada sem intervalo aberto não quebra', ()=>{
 const p=markerOf({status:'pausada',planned_start:at(-60),planned_end:at(30),openSince:null},NOW);
 assert.equal(p.text,'Pausada · faltam 30 min para atrasar');
});

test('concluída com atraso: verde com texto vermelho', ()=>{
 const m=markerOf({status:'concluida',planned_start:at(-300),planned_end:at(-200),actual_end:at(-120)},NOW);
 assert.deepEqual(pick(m,'tone','icon','textTone','text'),{tone:'green',icon:'check',textTone:'late',text:'Concluída com 1h20 de atraso'});
});

test('concluída adiantada e no prazo: texto verde', ()=>{
 const a=markerOf({status:'concluida',planned_end:at(-100),actual_end:at(-135)},NOW);
 assert.deepEqual(pick(a,'tone','textTone','text'),{tone:'green',textTone:'ok',text:'Concluída 35 min adiantada'});
 const n=markerOf({status:'concluida',planned_end:at(-100),actual_end:new Date(NOW-100*MIN+30_000).toISOString()},NOW);
 assert.deepEqual(pick(n,'textTone','text'),{textTone:'ok',text:'Concluída no prazo'});
});

test('dispensada e cancelada: tracejado', ()=>{
 assert.deepEqual(pick(markerOf({status:'dispensada'},NOW),'tone','icon','text'),{tone:'void',icon:'dash',text:'Dispensada'});
 assert.deepEqual(pick(markerOf({status:'cancelada'},NOW),'tone','text'),{tone:'void',text:'Cancelada'});
});

test('marker sem prazo planejado', ()=>{
 assert.deepEqual(pick(markerOf({status:'nao_iniciada'},NOW),'tone','text'),{tone:'gray',text:'Sem horário planejado'});
 assert.deepEqual(pick(markerOf({status:'em_execucao'},NOW),'tone','text'),{tone:'yellow',text:'Em andamento'});
 assert.deepEqual(pick(markerOf({status:'concluida',planned_end:at(-10)},NOW),'tone','textTone','text'),{tone:'green',textTone:'ok',text:'Concluída'});
});

test('não iniciada com bloqueio aberto: cadeado, cor pelo início planejado', ()=>{
 const late=markerOf({status:'nao_iniciada',planned_start:at(-60),planned_end:at(60),blocked:true},NOW);
 assert.deepEqual(pick(late,'tone','icon','state','text'),{tone:'red',icon:'lock',state:'Bloqueada',text:'Bloqueada · deveria ter começado há 1h00'});
 const soon=markerOf({status:'nao_iniciada',planned_start:at(130),planned_end:at(300),blocked:true},NOW);
 assert.deepEqual(pick(soon,'tone','icon','text'),{tone:'gray',icon:'lock',text:'Bloqueada · começa em 2h10'});
 assert.equal(markerOf({status:'nao_iniciada',blocked:true},NOW).text,'Bloqueada · sem horário planejado');
});
