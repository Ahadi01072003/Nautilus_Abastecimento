import test from 'node:test';
import assert from 'node:assert/strict';
import {lineCents,periodHoursOf,suggestedHours,normalizeDocuments,MAX_UNITS,MAX_DOCS,sendHint,DOCS_CHANGED,submitFailure} from '../lib/booking-lines';

const J={start:'08:00',end:'20:00'};

test('limites: 10 unidades e 20 documentos',()=>{
 assert.equal(MAX_UNITS,10);
 assert.equal(MAX_DOCS,20);
});

test('lineCents: quantidade × horas × valor/hora, com teto',()=>{
 assert.equal(lineCents(2,4,150000),1200000);
 assert.equal(lineCents(1,3,0),0);
 assert.throws(()=>lineCents(10,2160,100000000),/Valor muito alto/);
 assert.throws(()=>lineCents(10,101,100000000),/Valor muito alto/);
 assert.equal(lineCents(10,100,100000000),100000000000,'no limite exato não lança');
});

test('periodHoursOf: horas cheias entre início e fim',()=>{
 assert.equal(periodHoursOf('2030-01-16T01:00:00Z','2030-01-16T05:00:00Z'),4);
 assert.equal(periodHoursOf('2030-01-15T00:00:00Z','2030-01-18T00:00:00Z'),72);
});

test('suggestedHours: horas do período dentro da jornada; zero cai no período; mínimo 1',()=>{
 assert.equal(suggestedHours('2030-01-15T13:00:00Z','2030-01-15T18:00:00Z',J),5);
 assert.equal(suggestedHours('2030-01-15T03:00:00Z','2030-01-18T03:00:00Z',J),36);
 assert.equal(suggestedHours('2030-01-16T01:00:00Z','2030-01-16T05:00:00Z',J),4);
 assert.equal(suggestedHours('2030-01-15T22:00:00Z','2030-01-16T00:00:00Z',J),1);
});

test('normalizeDocuments: tira espaços, valida formato, quantidade e tamanho',()=>{
 assert.deepEqual(normalizeDocuments([{name:'  APR do cliente ',description:''}]),[{name:'APR do cliente',description:''}]);
 assert.deepEqual(normalizeDocuments([{name:'a'}]),[{name:'a',description:''}]);
 assert.deepEqual(normalizeDocuments([]),[]);
 assert.throws(()=>normalizeDocuments([{name:'  ',description:'x'}]),/Informe o nome/);
 assert.throws(()=>normalizeDocuments(Array.from({length:21},(_,i)=>({name:'d'+i,description:''}))),/Até 20/);
 assert.equal(normalizeDocuments(Array.from({length:20},(_,i)=>({name:'d'+i,description:''}))).length,20);
 assert.throws(()=>normalizeDocuments('x'),/Documentos inválidos/);
 assert.throws(()=>normalizeDocuments(['x']),/Documentos inválidos/);
 assert.throws(()=>normalizeDocuments([{name:'a'.repeat(121)}]),/longo demais/);
 assert.throws(()=>normalizeDocuments([{name:'a',description:'b'.repeat(301)}]),/longo demais/);
 assert.equal(normalizeDocuments([{name:'a'.repeat(120),description:'b'.repeat(300)}]).length,1);
});

test('sendHint usa o verbo certo e lista só o que falta',()=>{
  assert.equal(sendHint({choose:[],onboard:false,ack:false}),'');
  assert.equal(sendHint({choose:[],onboard:true,ack:false}),'Para enviar, informe o responsável a bordo.');
  assert.equal(sendHint({choose:['o serviço'],onboard:false,ack:true}),'Para enviar, escolha o serviço e marque o ciente da documentação.');
  assert.equal(sendHint({choose:['o serviço','a embarcação','o período'],onboard:true,ack:true}),
    'Para enviar, escolha o serviço, a embarcação e o período, informe o responsável a bordo e marque o ciente da documentação.');
});

test('submitFailure: só o 409 da documentação pede o ciente de novo; outro 409 (embarcação repetida) e os demais erros vão para o erro do envio',()=>{
  assert.equal(DOCS_CHANGED,'A documentação deste serviço mudou. Confira e marque de novo.');
  assert.equal(submitFailure(409,DOCS_CHANGED),'docs');
  assert.equal(submitFailure(409,'Já existe uma embarcação com este nome para este cliente.'),'error');
  assert.equal(submitFailure(409,'Já existe uma embarcação com este IMO para este cliente.'),'error');
  assert.equal(submitFailure(400,DOCS_CHANGED),'error');
  assert.equal(submitFailure(null,'Sem conexão.'),'error');
});
