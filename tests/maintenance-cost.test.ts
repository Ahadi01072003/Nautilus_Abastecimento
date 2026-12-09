// Manutenção: horas paradas exclusivas da corretiva (a hora em comum com uma parada do mesmo equipamento já congelada
// fica com a congelada) e lucro cessante = horas × valor/hora do tipo. Funções puras, sem banco.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exclusiveHours,lostCents} from '../lib/maintenance-cost';
import {DEFAULT_JORNADA} from '../lib/maintenance-jornada';

const at=(hhmm:string)=>`2026-12-01T${hhmm}:00.000Z`;
const own={id:'b',start:at('10:00'),end:at('14:00')};
const NOW=at('20:00');

test('sem outras paradas: 10:00→14:00 = 4 h',()=>{
 assert.equal(exclusiveHours(own,[],NOW),4);
});

test('parada já congelada 09:00→12:00 cobre 2 h: sobram 2 h',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('09:00'),end:at('12:00')}],NOW),2);
});

test('parada já congelada que começa depois também desconta',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('11:00'),end:at('13:00')}],NOW),2);
 assert.equal(exclusiveHours(own,[{id:'a',start:at('12:00'),end:at('18:00')}],NOW),2);
});

test('parada já congelada que cobre tudo: 0 h',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('08:00'),end:at('15:00')}],NOW),0);
 assert.equal(exclusiveHours(own,[{id:'a',start:at('10:00'),end:at('14:00')}],NOW),0,'mesmo intervalo');
});

test('parada aberta passada vai até agora',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('08:00'),end:null}],at('12:00')),2);
});

test('a ordem vem de quem chama: congelar em sequência soma a união',()=>{
 const a={id:'a',start:at('09:00'),end:at('12:00')};
 // A congela primeiro e fica com 3 h; B, depois, desconta A. E na ordem inversa, a soma também bate com a união (5 h).
 assert.equal(exclusiveHours(a,[],NOW)+exclusiveHours(own,[a],NOW),5);
 assert.equal(exclusiveHours(own,[],NOW)+exclusiveHours(a,[own],NOW),5);
 assert.equal(exclusiveHours(own,[],NOW),4,'sem parada passada, nada a descontar, mesmo que outra tenha começado antes');
});

test('lostCents: 2,5 h × R$ 180,00 = 45000; sem valor/hora = null',()=>{
 assert.equal(lostCents(2.5,18000),45000);
 assert.equal(lostCents(2.5,null),null);
 assert.equal(lostCents(0,18000),0);
});

test('paradas já congeladas sobrepostas entre si contam uma vez',()=>{
 const others=[{id:'a',start:at('08:00'),end:at('11:00')},{id:'c',start:at('09:30'),end:at('10:30')},{id:'d',start:at('09:00'),end:at('12:00')}];
 assert.equal(exclusiveHours(own,others,NOW),2,'a união 08:00→12:00 cobre 10:00→12:00');
 assert.equal(exclusiveHours(own,[{id:'a',start:at('08:00'),end:at('10:30')},{id:'c',start:at('09:00'),end:at('11:00')},{id:'d',start:at('09:30'),end:at('13:00')}],NOW),1);
 assert.equal(exclusiveHours(own,[{id:'a',start:at('06:00'),end:at('09:00')},{id:'c',start:at('15:00'),end:at('16:00')}],NOW),4,'paradas fora do intervalo não cobrem nada');
});

test('parada própria aberta conta até agora, arredondada em 2 casas',()=>{
 assert.equal(exclusiveHours({id:'b',start:at('10:00'),end:null},[],'2026-12-01T11:20:00.000Z'),1.33);
 assert.equal(exclusiveHours({id:'b',start:at('10:00'),end:null},[],at('09:00')),0,'início no futuro não dá horas negativas');
});

const fri18={id:'x',start:'2026-12-04T21:00:00.000Z',end:'2026-12-07T13:00:00.000Z'};
test('com jornada: sexta 18h → segunda 10h = 28 h',()=>assert.equal(exclusiveHours(fri18,[],'2026-12-08T00:00:00.000Z',DEFAULT_JORNADA),28));
test('com jornada: congelada no sábado inteiro (SP) desconta 12 h',()=>assert.equal(exclusiveHours(fri18,[{id:'a',start:'2026-12-05T03:00:00.000Z',end:'2026-12-06T03:00:00.000Z'}],'2026-12-08T00:00:00.000Z',DEFAULT_JORNADA),16));

test('jornada padrão com parada aberta conta até agora: sexta 18h → sábado 10h (SP) = 4 h',()=>{
 const open={id:'o',start:'2026-12-04T21:00:00Z',end:null};
 assert.equal(exclusiveHours(open,[],'2026-12-05T13:00:00Z',DEFAULT_JORNADA),4);
});
