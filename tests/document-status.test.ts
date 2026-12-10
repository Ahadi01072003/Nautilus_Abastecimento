import {test} from 'node:test';
import assert from 'node:assert/strict';
import {civilDays,expiryStatus,equipmentLines,counts,STATUS_ORDER,type DocTypeInfo,type DocRecord} from '../lib/document-status';
import {saoPauloDate} from '../lib/sp-date';

const v3={hasExpiry:true,alertDays:3,expiresOn:'2026-12-12'};
const st=(today:string,v=v3)=>{const r=expiryStatus(v,today);return `${r.status}:${r.daysLeft}`};

test('situação: prazo 3, validade 12/12',()=>{
 assert.equal(st('2026-12-08'),'em_dia:4');
 assert.equal(st('2026-12-09'),'vencendo:3');
 assert.equal(st('2026-12-12'),'vencendo:0');
 assert.equal(st('2026-12-13'),'vencido:-1');
});

test('situação: prazo 0 avisa só no dia',()=>{
 const v={...v3,alertDays:0};
 assert.equal(st('2026-12-11',v),'em_dia:1');
 assert.equal(st('2026-12-12',v),'vencendo:0');
});

test('situação: sem vencimento',()=>{
 assert.deepEqual(expiryStatus({...v3,hasExpiry:false},'2026-12-13'),{status:'sem_vencimento',daysLeft:null});
});

test('situação: virada do dia em Brasília',()=>{
 // 01:30 UTC de 13/12 ainda é 22:30 de 12/12 em Brasília: o documento vale até o fim do dia.
 const r=expiryStatus(v3,saoPauloDate(new Date('2026-12-13T01:30:00Z')));
 assert.deepEqual(r,{status:'vencendo',daysLeft:0});
});

test('civilDays atravessa meses e anos',()=>{
 assert.equal(civilDays('2026-12-30','2027-01-02'),3);
 assert.equal(civilDays('2027-03-01','2027-02-27'),-2);
});

const T=(id:string,name:string,o:Partial<DocTypeInfo>={}):DocTypeInfo=>({id,name,hasExpiry:true,alertDays:3,active:true,...o});
const D=(typeId:string,o:Partial<DocRecord>&{exp?:string|null}={}):DocRecord=>({
 documentId:`d-${typeId}-${o.createdAt??'0'}`,typeId,status:'ativo',createdAt:'2026-01-01T10:00:00Z',closedAt:null,closeReason:null,
 version:{id:`v-${typeId}`,expiresOn:o.exp===undefined?'2027-06-01':o.exp,fileName:'a.pdf',createdAt:'2026-01-01T10:00:00Z',createdByName:'Ana',notes:'n'},...o});
const mk=(types:DocTypeInfo[],req:string[],docs:DocRecord[],today='2026-12-10')=>
 equipmentLines({types:new Map(types.map(t=>[t.id,t])),requiredTypeIds:new Set(req),docs},today);

test('linhas: faltando, encerrado e tipo inativo',()=>{
 const types=[T('a','Seguro'),T('b','CRLV'),T('c','Antigo',{active:false}),T('d','Manual',{hasExpiry:false}),T('e','Outro')];
 const lines=mk(types,['a','b','c'],[
  D('b',{status:'encerrado',closedAt:'2026-12-02T10:00:00Z',closeReason:'não circula'}),
  D('d'),
  D('c',{exp:'2026-12-01'}),
 ]);
 const by=Object.fromEntries(lines.map(l=>[l.typeId,l]));
 assert.equal(by.a.status,'faltando');assert.equal(by.a.required,true);assert.equal(by.a.documentId,null);
 assert.equal(by.b.status,'encerrado');assert.equal(by.b.closeReason,'não circula');
 assert.equal(by.d.status,'sem_vencimento');assert.equal(by.d.required,false);
 assert.equal(by.e,undefined,'não exigido e sem documento: sem linha');
 assert.equal(by.c.typeActive,false);assert.equal(by.c.status,'vencido');
 const c=counts(lines);
 assert.equal(c.vencido,0,'tipo inativo não conta');assert.equal(c.faltando,1);assert.equal(c.encerrado,1);
 assert.deepEqual(Object.keys(c).sort(),[...STATUS_ORDER].sort());
 // Tipo exigido e inativo sem documento: sem linha.
 assert.deepEqual(mk([T('c','Antigo',{active:false})],['c'],[]),[]);
 assert.deepEqual(counts([]),{vencido:0,vencendo:0,faltando:0,em_dia:0,sem_vencimento:0,encerrado:0});
});

test('linhas: documento ativo decide; encerrado mais recente quando não há ativo',()=>{
 const t=[T('a','Seguro')];
 let [l]=mk(t,['a'],[D('a',{status:'encerrado',createdAt:'2026-01-01T00:00:00Z',closedAt:'2026-03-01T00:00:00Z',closeReason:'velho'}),D('a',{createdAt:'2026-05-01T00:00:00Z',exp:'2026-12-11'})]);
 assert.equal(l.status,'vencendo');assert.equal(l.daysLeft,1);assert.equal(l.required,true);assert.equal(l.closedAt,null);
 [l]=mk(t,['a'],[
  D('a',{status:'encerrado',createdAt:'2026-01-01T00:00:00Z',closedAt:'2026-03-01T00:00:00Z',closeReason:'velho'}),
  D('a',{status:'encerrado',createdAt:'2026-02-01T00:00:00Z',closedAt:'2026-04-01T00:00:00Z',closeReason:'novo'})]);
 assert.equal(l.status,'encerrado');assert.equal(l.closeReason,'novo');
 // Ativo sem versão (defensivo): tipo com vencimento e sem data é tratado como vencido.
 [l]=mk(t,[],[D('a',{version:null})]);
 assert.equal(l.status,'vencido');assert.equal(l.daysLeft,null);assert.equal(l.fileName,null);
});

test('linhas: ordem',()=>{
 const types=[T('a','Zeta'),T('b','Beta'),T('c','Gama'),T('d','Alfa'),T('e','Ep')];
 const lines=mk(types,['a','b','c','e'],[
  D('a',{exp:'2027-06-01'}),               // exigido em dia
  D('b',{exp:'2026-12-12'}),               // exigido vencendo
  D('d',{exp:'2026-12-01'}),               // não exigido vencido
  D('e',{exp:'2026-12-01'}),               // exigido vencido
 ]);
 // c: exigido faltando
 assert.deepEqual(lines.map(l=>l.typeId),['e','b','c','a','d']);
});
