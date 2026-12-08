// Manutenção: horas paradas exclusivas da corretiva (a hora em comum com uma parada anterior do mesmo equipamento
// fica com a anterior) e lucro cessante = horas × valor/hora do tipo. Funções puras, sem banco.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exclusiveHours,lostCents} from '../lib/maintenance-cost';

const at=(hhmm:string)=>`2026-12-01T${hhmm}:00.000Z`;
const own={id:'b',start:at('10:00'),end:at('14:00')};
const NOW=at('20:00');

test('sem outras paradas: 10:00→14:00 = 4 h',()=>{
 assert.equal(exclusiveHours(own,[],NOW),4);
});

test('parada anterior 09:00→12:00 cobre 2 h: sobram 2 h',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('09:00'),end:at('12:00')}],NOW),2);
});

test('parada que começa depois não reduz',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('11:00'),end:at('13:00')}],NOW),4);
});

test('mesmo início: a de id menor é a anterior',()=>{
 const same=(id:string)=>({id,start:at('10:00'),end:at('12:00')});
 assert.equal(exclusiveHours(own,[same('a')],NOW),2,'"a" < "b": a outra é a anterior e fica com 10:00→12:00');
 assert.equal(exclusiveHours(own,[same('c')],NOW),4,'"c" > "b": a própria é a anterior');
 assert.equal(exclusiveHours(same('a'),[own],NOW),2,'a anterior não perde nada para a posterior');
});

test('parada anterior aberta vai até agora',()=>{
 assert.equal(exclusiveHours(own,[{id:'a',start:at('08:00'),end:null}],at('12:00')),2);
});

test('lostCents: 2,5 h × R$ 180,00 = 45000; sem valor/hora = null',()=>{
 assert.equal(lostCents(2.5,18000),45000);
 assert.equal(lostCents(2.5,null),null);
 assert.equal(lostCents(0,18000),0);
});

test('paradas anteriores sobrepostas entre si contam uma vez',()=>{
 const others=[{id:'a',start:at('08:00'),end:at('11:00')},{id:'c',start:at('09:30'),end:at('10:30')},{id:'d',start:at('09:00'),end:at('12:00')}];
 assert.equal(exclusiveHours(own,others,NOW),2,'a união 08:00→12:00 cobre 10:00→12:00');
 assert.equal(exclusiveHours(own,[{id:'a',start:at('08:00'),end:at('10:30')},{id:'c',start:at('09:00'),end:at('11:00')},{id:'d',start:at('09:30'),end:at('13:00')}],NOW),1);
 assert.equal(exclusiveHours(own,[{id:'a',start:at('06:00'),end:at('09:00')}],NOW),4,'parada anterior que acabou antes não cobre nada');
});

test('parada própria aberta conta até agora, arredondada em 2 casas',()=>{
 assert.equal(exclusiveHours({id:'b',start:at('10:00'),end:null},[],'2026-12-01T11:20:00.000Z'),1.33);
 assert.equal(exclusiveHours({id:'b',start:at('10:00'),end:null},[],at('09:00')),0,'início no futuro não dá horas negativas');
});
