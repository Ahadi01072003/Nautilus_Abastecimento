// Notificações · fila de pop-ups e rótulos de tempo (lógica pura da tela do sino, desenho 7.4 e 7.5).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyQueue,enqueue,advance,skipAll,ageLabel,sinceLabel,badgeLabel,type Queue} from '../lib/alert-queue';
import type {AlertItem} from '../lib/alerts';

const item=(id:string,severity:AlertItem['severity']='info',extra:Partial<AlertItem>={}):AlertItem=>({id,type:'os_lancada',severity,module:'os',title:'t'+id,detail:'',createdAt:'2026-12-09T15:00:00.000Z',read:false,link:{view:'op-os'},...extra});
const ids=(q:Queue)=>[q.current?.id,...q.waiting.map(w=>w.id)];

test('o primeiro entra como cartão da vez; os outros esperam na ordem de chegada', () => {
 const q=enqueue(emptyQueue(),[item('a'),item('b'),item('c')],[]);
 assert.deepEqual(ids(q),['a','b','c']);
 assert.equal(q.shown,1);assert.equal(q.total,3);
});
test('o crítico passa à frente dos que esperam, sem tirar o cartão da vez', () => {
 let q=enqueue(emptyQueue(),[item('a'),item('b'),item('c')],[]);
 q=enqueue(q,[item('x','critico'),item('y','critico')],[]);
 assert.deepEqual(ids(q),['a','x','y','b','c']);
 assert.equal(q.total,5);
});
test('o contador soma o que entrou desde que a fila ficou vazia', () => {
 let q=enqueue(emptyQueue(),[item('a'),item('b')],[]);
 q=advance(q);assert.equal(q.shown,2);assert.equal(q.total,2);
 q=enqueue(q,[item('c')],[]);assert.equal(q.total,3);
 q=advance(advance(q));assert.equal(q.current,null);
 q=enqueue(q,[item('d')],[]);assert.equal(q.shown,1);assert.equal(q.total,1);
});
test('aviso novo repetido pelo poll (sobreposição de 60 s) é descartado, mesmo depois de mostrado', () => {
 let q=enqueue(emptyQueue(),[item('a')],[]);
 q=advance(q);assert.equal(q.current,null);
 q=enqueue(q,[item('a'),item('b')],[]);
 assert.deepEqual(ids(q),['b']);
 assert.equal(q.total,1);
});
test('lembrete só é descartado se já estiver na fila; um já mostrado antes volta', () => {
 let q=enqueue(emptyQueue(),[item('a')],[]);
 q=advance(q);
 q=enqueue(q,[],[item('a','atencao',{reminder:true})]);
 assert.deepEqual(ids(q),['a']);
 q=enqueue(q,[],[item('a','atencao',{reminder:true})]);
 assert.equal(q.total,1);
});
test('lembrete crítico também passa à frente', () => {
 let q=enqueue(emptyQueue(),[item('a'),item('b')],[]);
 q=enqueue(q,[],[item('r','critico',{reminder:true})]);
 assert.deepEqual(ids(q),['a','r','b']);
});
test('o cartão "Você tem N avisos não lidos" fica sempre no fim', () => {
 let q=enqueue(emptyQueue(),[],[item('r','atencao',{reminder:true})],3);
 assert.deepEqual(ids(q),['r','resumo']);
 q=enqueue(q,[item('n1'),item('n2','critico')],[]);
 assert.deepEqual(ids(q),['r','n2','n1','resumo']);
 assert.equal(q.waiting.at(-1)?.kind,'summary');assert.equal(q.waiting.at(-1)?.count,3);
});
test('o cartão "e mais k avisos no sino" fica no fim, depois dos avisos, e não se repete', () => {
 let q=enqueue(emptyQueue(),[item('a'),item('b')],[],0,3);
 assert.deepEqual(ids(q),['a','b','mais']);
 assert.equal(q.waiting.at(-1)?.kind,'more');assert.equal(q.waiting.at(-1)?.count,3);
 q=enqueue(q,[item('c','critico')],[],0,2);
 assert.deepEqual(ids(q),['a','c','b','mais'],'crítico passa à frente do cartão do fim; ele não duplica');
});
test('"Pular" esvazia a fila e zera a rodada; o próximo aviso começa uma rodada nova', () => {
 let q=enqueue(emptyQueue(),[item('a'),item('b'),item('c')],[]);
 q=skipAll(q);
 assert.equal(q.current,null);assert.equal(q.waiting.length,0);assert.equal(q.total,0);
 q=enqueue(q,[item('d')],[]);assert.equal(q.total,1);
 q=enqueue(q,[item('a')],[]);assert.equal(q.total,1,'o que foi pulado não volta como novo');
});
test('avançar numa fila vazia não quebra', () => {
 const q=advance(emptyQueue());assert.equal(q.current,null);assert.equal(q.total,0);
});

const at=(iso:string)=>new Date(iso);
test('rótulos de tempo no horário de Brasília', () => {
 const now=at('2026-12-09T18:00:00.000Z');// 15:00 em Brasília
 assert.equal(ageLabel('2026-12-09T17:59:40.000Z',now),'agora');
 assert.equal(ageLabel('2026-12-09T17:55:00.000Z',now),'há 5 min');
 assert.equal(ageLabel('2026-12-09T16:00:00.000Z',now),'há 2 h');
 assert.equal(ageLabel('2026-12-09T11:00:00.000Z',now),'hoje 08:00');
 assert.equal(ageLabel('2026-12-08T17:20:00.000Z',now),'ontem 14:20');
 assert.equal(ageLabel('2026-12-01T17:20:00.000Z',now),'01/12 14:20');
 assert.equal(ageLabel('2026-12-10T03:30:00.000Z',at('2026-12-11T10:00:00.000Z')),'ontem 00:30');
});
test('"desde" do lembrete: só a hora se for de hoje, senão dia/mês e hora', () => {
 const now=at('2026-12-09T18:00:00.000Z');
 assert.equal(sinceLabel('2026-12-09T17:20:00.000Z',now),'14:20');
 assert.equal(sinceLabel('2026-12-08T17:20:00.000Z',now),'08/12 14:20');
});
test('selo do sino: até 9 o número; acima, "9+"; zero some', () => {
 assert.equal(badgeLabel(0),'');assert.equal(badgeLabel(7),'7');assert.equal(badgeLabel(9),'9');assert.equal(badgeLabel(10),'9+');
});
