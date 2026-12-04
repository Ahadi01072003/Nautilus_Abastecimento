import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cellMs,spCell,addDays,periodOf,inPeriod,periodHours,periodCells,periodStatus,missingDates,clampFrom,dayLabel,periodLabel,osLabel} from '../lib/agenda-time';
import {hourRange} from '../lib/berths';

test('célula de São Paulo vira instante UTC (UTC−3)',()=>{
 assert.equal(new Date(cellMs('2026-12-07',8)).toISOString(),'2026-12-07T11:00:00.000Z');
 assert.equal(new Date(cellMs('2026-12-07',0)).toISOString(),'2026-12-07T03:00:00.000Z');
 // 21h em São Paulo já é o dia seguinte em UTC
 assert.equal(new Date(cellMs('2026-12-07',21)).toISOString(),'2026-12-08T00:00:00.000Z');
 assert.equal(new Date(cellMs('2026-12-31',23)).toISOString(),'2027-01-01T02:00:00.000Z');
});

test('instante UTC volta para data e hora de São Paulo',()=>{
 assert.deepEqual(spCell('2026-12-08T00:00:00.000Z'),{date:'2026-12-07',hour:21});
 assert.deepEqual(spCell('2026-12-07T02:59:59.000Z'),{date:'2026-12-06',hour:23});
 for(let h=0;h<24;h++)assert.deepEqual(spCell(cellMs('2027-02-28',h)),{date:'2027-02-28',hour:h});
});

test('periodOf: início na primeira hora, fim exclusivo na hora seguinte à última, em qualquer ordem',()=>{
 const p=periodOf({date:'2026-12-07',hour:8},{date:'2026-12-07',hour:11});
 assert.deepEqual(p,{startsAt:'2026-12-07T11:00:00.000Z',endsAt:'2026-12-07T15:00:00.000Z'});
 assert.deepEqual(periodOf({date:'2026-12-07',hour:11},{date:'2026-12-07',hour:8}),p);
 assert.equal(periodHours(p),4);
 // a mesma célula duas vezes = 1 hora
 assert.equal(periodHours(periodOf({date:'2026-12-07',hour:5},{date:'2026-12-07',hour:5})),1);
 // a última hora do dia termina às 00h do dia seguinte (03:00Z)
 assert.deepEqual(periodOf({date:'2026-12-07',hour:22},{date:'2026-12-07',hour:23}),{startsAt:'2026-12-08T01:00:00.000Z',endsAt:'2026-12-08T03:00:00.000Z'});
 // atravessa dias
 const q=periodOf({date:'2026-12-07',hour:20},{date:'2026-12-09',hour:3});
 assert.equal(periodHours(q),32);
 // o servidor aceita: hora cheia e fim depois do início
 assert.equal(hourRange(q.startsAt,q.endsAt).hours,32);
});

test('inPeriod e periodCells seguem o fim exclusivo',()=>{
 const p=periodOf({date:'2026-12-07',hour:22},{date:'2026-12-08',hour:1});
 assert.deepEqual(periodCells(p),[{date:'2026-12-07',hour:22},{date:'2026-12-07',hour:23},{date:'2026-12-08',hour:0},{date:'2026-12-08',hour:1}]);
 assert.equal(inPeriod({date:'2026-12-07',hour:21},p),false);
 assert.equal(inPeriod({date:'2026-12-07',hour:22},p),true);
 assert.equal(inPeriod({date:'2026-12-08',hour:1},p),true);
 assert.equal(inPeriod({date:'2026-12-08',hour:2},p),false);
 assert.equal(inPeriod({date:'2026-12-08',hour:2},null),false);
});

test('periodStatus: livre, ocupado com hora vermelha, pendente com dia não carregado',()=>{
 const green=Array(24).fill(true),withRed=green.map((v,h)=>h!==10);
 const days=[{date:'2026-12-07',free:green},{date:'2026-12-08',free:withRed}];
 assert.equal(periodStatus(periodOf({date:'2026-12-07',hour:20},{date:'2026-12-08',hour:9}),days),'livre');
 assert.equal(periodStatus(periodOf({date:'2026-12-07',hour:20},{date:'2026-12-08',hour:10}),days),'ocupado');
 const p=periodOf({date:'2026-12-08',hour:20},{date:'2026-12-09',hour:2});
 assert.equal(periodStatus(p,days),'pendente');
 assert.deepEqual(missingDates(p,days),['2026-12-09']);
 // vermelho conhecido vale mais que dia pendente
 assert.equal(periodStatus(periodOf({date:'2026-12-08',hour:10},{date:'2026-12-09',hour:2}),days),'ocupado');
});

test('clampFrom mantém o bloco entre hoje e hoje+89',()=>{
 const today='2026-12-04';
 assert.equal(clampFrom('2026-12-01',14,today),today);
 assert.equal(clampFrom('2026-12-18',14,today),'2026-12-18');
 // último bloco de 14 termina em hoje+89 (2027-03-03)
 assert.equal(addDays(today,89),'2027-03-03');
 assert.equal(clampFrom('2027-03-01',14,today),'2027-02-18');
 assert.equal(clampFrom('2027-03-03',3,today),'2027-03-01');
});

test('rótulos em português',()=>{
 assert.equal(dayLabel('2026-12-07'),'Seg 07/12');
 assert.equal(dayLabel('2026-12-13'),'Dom 13/12');
 assert.equal(periodLabel(periodOf({date:'2026-12-07',hour:8},{date:'2026-12-07',hour:11})),'Seg 07/12, das 08:00 às 12:00');
 assert.equal(periodLabel(periodOf({date:'2026-12-07',hour:20},{date:'2026-12-07',hour:23})),'Seg 07/12, das 20:00 às 24:00');
 assert.equal(periodLabel(periodOf({date:'2026-12-07',hour:22},{date:'2026-12-08',hour:5})),'Seg 07/12, 22:00 até Ter 08/12, 06:00');
 assert.equal(osLabel(1234),'OS 001234');
});
