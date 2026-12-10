import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hourlyReadLine,money,reaisToCents,centsToReais,priceLine,blockPeriod,weekWindow,placeBar,serviceTypeOptions} from '../lib/commercial-ui';

const nb=(s:string)=>s.replace(/\s/g,' ');

test('money: R$ no formato pt-BR',()=>{
 assert.equal(nb(money(150000)),'R$ 1.500,00');
 assert.equal(nb(money(0)),'R$ 0,00');
 assert.equal(money(null),'—');
});

test('reaisToCents: aceita vírgula, ponto de milhar e ponto decimal; recusa o resto',()=>{
 assert.equal(reaisToCents('1.500,00'),150000);
 assert.equal(reaisToCents('1500,5'),150050);
 assert.equal(reaisToCents('1500.50'),150050);
 assert.equal(reaisToCents('1500'),150000);
 assert.equal(reaisToCents('1.500'),150000);
 assert.equal(reaisToCents('R$ 2.345,67'),234567);
 assert.equal(reaisToCents('0,01'),1);
 for(const bad of ['','abc','-10','1,234','10,999','1.50.0'])assert.equal(reaisToCents(bad),null,bad);
 assert.equal(centsToReais(150050),'1500,50');
 assert.equal(reaisToCents(centsToReais(987654)),987654);
});

test('priceLine: horas × valor/hora = total',()=>{
 assert.equal(nb(priceLine(4,150000)),'4 h × R$ 1.500,00 = R$ 6.000,00');
 assert.equal(nb(priceLine(1,45000)),'1 h × R$ 450,00 = R$ 450,00');
});

test('blockPeriod: horas cheias de São Paulo viram ISO em UTC, fim exclusivo',()=>{
 assert.deepEqual(blockPeriod('2026-12-07',8,'2026-12-07',12),{startsAt:'2026-12-07T11:00:00.000Z',endsAt:'2026-12-07T15:00:00.000Z'});
 // 21h de São Paulo já é o dia seguinte em UTC; fim 00:00 do dia seguinte = até 24:00.
 assert.deepEqual(blockPeriod('2026-12-31',21,'2027-01-01',0),{startsAt:'2027-01-01T00:00:00.000Z',endsAt:'2027-01-01T03:00:00.000Z'});
 assert.equal(blockPeriod('2026-12-07',12,'2026-12-07',12),null);
 assert.equal(blockPeriod('2026-12-07',12,'2026-12-07',8),null);
 assert.equal(blockPeriod('',8,'2026-12-07',12),null);
});

test('weekWindow e placeBar: barra recortada na janela de 7 dias, em fração da largura',()=>{
 const w=weekWindow('2026-12-07');
 assert.equal(w.startMs,Date.parse('2026-12-07T03:00:00Z'));
 assert.equal(w.endMs-w.startMs,7*24*3600000);
 assert.equal(w.days.length,7);
 assert.equal(w.days[6],'2026-12-13');
 // 12 h a partir das 00h do 1º dia: começa em 0 e ocupa 12/168.
 const a=placeBar(w,'2026-12-07T03:00:00Z','2026-12-07T15:00:00Z')!;
 assert.equal(a.left,0);assert.ok(Math.abs(a.width-12/168)<1e-9);
 assert.equal(a.clipStart,false);assert.equal(a.clipEnd,false);
 // Começa antes da janela: recortada no início.
 const b=placeBar(w,'2026-12-06T03:00:00Z','2026-12-07T09:00:00Z')!;
 assert.equal(b.left,0);assert.ok(Math.abs(b.width-6/168)<1e-9);assert.equal(b.clipStart,true);
 // Termina depois da janela: recortada no fim.
 const c=placeBar(w,'2026-12-13T21:00:00Z','2026-12-15T03:00:00Z')!;
 assert.ok(Math.abs(c.left+c.width-1)<1e-9);assert.equal(c.clipEnd,true);
 // Fora da janela.
 assert.equal(placeBar(w,'2026-12-20T03:00:00Z','2026-12-20T05:00:00Z'),null);
});

test('serviceTypeOptions: só tipos ativos, mais o tipo inativo atual do serviço marcado (inativo)',()=>{
 const types=[{id:'a',code:'ATR',name:'Atracação',active:1},{id:'b',code:'OLD',name:'Antigo',active:0},{id:'c',code:'X',name:'Outro antigo',active:0}];
 assert.deepEqual(serviceTypeOptions(types,''),[{value:'a',label:'ATR · Atracação'}]);
 assert.deepEqual(serviceTypeOptions(types,'a'),[{value:'a',label:'ATR · Atracação'}]);
 assert.deepEqual(serviceTypeOptions(types,'b'),[{value:'a',label:'ATR · Atracação'},{value:'b',label:'OLD · Antigo (inativo)'}]);
 // Tipo que nem veio na lista: aparece como inativo, sem pré-selecionar uma opção que não existe.
 assert.deepEqual(serviceTypeOptions(types,'z'),[{value:'a',label:'ATR · Atracação'},{value:'z',label:'Tipo inativo'}]);
});

test('hourlyReadLine: o texto de leitura do valor/hora do tipo (Manutenção e Cadastros)',()=>{
 assert.equal(hourlyReadLine(150000),'R$ 1.500,00/h · preço Spot, definido pelo Comercial');
 assert.equal(hourlyReadLine(0),'R$ 0,00/h · preço Spot, definido pelo Comercial');
 assert.equal(hourlyReadLine(null),'Sem preço · definido pelo Comercial');
 assert.equal(hourlyReadLine(undefined),'Sem preço · definido pelo Comercial');
});
