// Manutenção · Entrega 2: principais não conformidades da tela, soma pura (sem banco).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ncTop,type NcInput} from '../lib/maintenance-kpis-nc';

const row=(equipmentId:string,itemKey:string,nc:number,o:Partial<NcInput>={}):NcInput=>({equipmentId,itemKey,itemText:itemKey.toUpperCase(),critical:false,nc,answered:10,correctives:0,valueCents:0,...o});
const EQ=[{id:'a',tag:'EMP-1',macro:'empilhadeira' as const},{id:'b',tag:'EMP-2',macro:'empilhadeira' as const},{id:'c',tag:'CAM-1',macro:'pta' as const},{id:'d',tag:'X-1',macro:null}];

test('ncTop: só entram os equipamentos do filtro',()=>{
 const ncs=[row('a','pneus',3),row('c','freio',5),row('d','buzina',4)];
 assert.deepEqual(ncTop(ncs,EQ.filter(e=>e.macro==='empilhadeira')).map(n=>n.key.split('\u0000')[1]),['pneus']);
 assert.deepEqual(ncTop(ncs,EQ.filter(e=>e.macro==null)).map(n=>n.key.split('\u0000')[1]),['buzina']);
 assert.equal(ncTop(ncs,[]).length,0);
});

test('ncTop: o mesmo item em macros diferentes não se mistura; no mesmo macro soma',()=>{
 const ncs=[row('a','pneus',2,{valueCents:100}),row('b','pneus',1,{valueCents:50}),row('c','pneus',4)];
 const all=ncTop(ncs,EQ);
 assert.equal(all.length,2);
 assert.deepEqual(all.map(n=>[n.nc,n.tags]),[[4,['CAM-1']],[3,['EMP-1','EMP-2']]]);
 assert.equal(all[1].valueCents,150);assert.equal(all[1].answered,20);
});

test('ncTop: corretiva ligada de equipamento sem NC no período soma no item; grupo sem NC não aparece',()=>{
 const ncs=[row('a','pneus',2),row('b','pneus',0,{correctives:1,valueCents:900}),row('b','freio',0,{correctives:1,valueCents:500})];
 const r=ncTop(ncs,EQ);
 assert.equal(r.length,1);
 assert.equal(r[0].nc,2);assert.equal(r[0].correctives,1);assert.equal(r[0].valueCents,900);assert.deepEqual(r[0].tags,['EMP-1']);
});

test('ncTop: seis itens no máximo, por NC, valor e texto',()=>{
 const ncs=Array.from({length:8},(_,i)=>row('a','item'+i,10-i));
 const r=ncTop(ncs,EQ);
 assert.equal(r.length,6);assert.equal(r[0].nc,10);assert.equal(r[5].nc,5);
});
