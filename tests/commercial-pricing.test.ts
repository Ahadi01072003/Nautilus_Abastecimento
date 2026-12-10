import test from 'node:test';
import assert from 'node:assert/strict';
import {cnpjCheckDigits,cnpjDigits,cnpjRoot,formatCnpj,isValidCnpj} from '../lib/cnpj';
import {CLASS_LABEL,CLASS_RANK,CLIENT_CLASSES,classPrice,derivedPrices,isClientClass,priceTriple} from '../lib/commercial-pricing';

test('cnpjDigits: aceita máscara, espaços e texto colado e guarda só os 14 dígitos',()=>{
 assert.equal(cnpjDigits('11.222.333/0001-81'),'11222333000181');
 assert.equal(cnpjDigits(' 11.222.333/0001-81 '),'11222333000181');
 assert.equal(cnpjDigits('CNPJ: 11 222 333 0001 81'),'11222333000181');
 assert.equal(cnpjDigits('11222333000181'),'11222333000181');
});

test('cnpjDigits: recusa repetidos, verificador errado, tamanho errado e vazio',()=>{
 for(const v of ['11111111111111','00000000000000','11222333000180','11222333000191','1122233300018','112223330001811','',null,undefined,12345])
  assert.throws(()=>cnpjDigits(v),{message:'CNPJ inválido.'},String(v));
 assert.equal(isValidCnpj('11222333000181'),true);
 assert.equal(isValidCnpj('11222333000180'),false);
 assert.equal(isValidCnpj('1122233300018a'),false);
});

test('cnpjRoot e formatCnpj',()=>{
 assert.equal(cnpjRoot('11222333000181'),'11222333');
 assert.equal(formatCnpj('11222333000181'),'11.222.333/0001-81');
});

test('cnpj: alfanumérico válido',()=>{
 // Exemplo oficial da Receita (CNPJ alfanumérico).
 assert.equal(isValidCnpj('12ABC34501DE35'),true);
 assert.equal(cnpjDigits('12.ABC.345/01DE-35'),'12ABC34501DE35');
 assert.equal(cnpjDigits(' 12abc34501de35 '),'12ABC34501DE35');
 assert.equal(cnpjDigits('CNPJ: 12.abc.345/01de-35'),'12ABC34501DE35');
 assert.equal(cnpjCheckDigits('12ABC34501DE'),'35');
 for(const v of ['12ABC34501DE36','12ABC34501DEA5','12ABC34501DE3A','AAAAAAAAAAAAAA','11111111111111','12ABC34501D-35','12ABC3450$DE35','12ÁBC34501DE35'])
  assert.throws(()=>cnpjDigits(v),{message:'CNPJ inválido.'},v);
 assert.equal(isValidCnpj('12abc34501de35'),false,'isValidCnpj espera o formato já normalizado');
});

test('cnpj: numéricos antigos continuam iguais',()=>{
 assert.equal(cnpjCheckDigits('112223330001'),'81');
 assert.equal(cnpjDigits('11.222.333/0001-81'),'11222333000181');
 assert.equal(isValidCnpj('11222333000181'),true);
 assert.equal(isValidCnpj('11222333000180'),false);
 assert.equal(isValidCnpj('00000000000000'),false);
});

test('cnpj: raiz e formatação',()=>{
 assert.equal(cnpjRoot('12ABC34501DE35'),'12ABC345');
 assert.equal(formatCnpj('12ABC34501DE35'),'12.ABC.345/01DE-35');
 assert.equal(formatCnpj('11222333000181'),'11.222.333/0001-81');
});

test('derivedPrices: dezena de reais, meio para cima',()=>{
 assert.deepEqual(derivedPrices(65000),{recorrenteCents:59000,fixoCents:52000});
 assert.deepEqual(derivedPrices(150000),{recorrenteCents:135000,fixoCents:120000});
 assert.deepEqual(derivedPrices(15000),{recorrenteCents:14000,fixoCents:12000});
 assert.deepEqual(derivedPrices(25000),{recorrenteCents:23000,fixoCents:20000});
 assert.deepEqual(derivedPrices(0),{recorrenteCents:0,fixoCents:0});
 // meio exato sobe: 55000*0,9=49500 → 50000; 5000*0,9=4500 → 5000
 assert.equal(derivedPrices(55000).recorrenteCents,50000);
 assert.equal(derivedPrices(5000).recorrenteCents,5000);
});

test('classes: ordem, rótulos, prioridade e preço por classe',()=>{
 assert.deepEqual(CLIENT_CLASSES,['spot','recorrente','fixo']);
 assert.deepEqual(CLASS_LABEL,{spot:'Spot',recorrente:'Recorrente',fixo:'Fixo'});
 assert.deepEqual(CLASS_RANK,{fixo:0,recorrente:1,spot:2});
 assert.equal(isClientClass('fixo'),true);
 assert.equal(isClientClass('Fixo'),false);
 assert.equal(isClientClass(null),false);
 const t={spotCents:100,recorrenteCents:90,fixoCents:80};
 assert.equal(classPrice(t,'fixo'),80);
 assert.equal(classPrice(t,'recorrente'),90);
 assert.equal(classPrice(t,'spot'),100);
});

test('priceTriple: centavos inteiros de 0 a 100.000.000',()=>{
 assert.deepEqual(priceTriple({spotCents:100,recorrenteCents:90,fixoCents:80}),{spotCents:100,recorrenteCents:90,fixoCents:80});
 assert.deepEqual(priceTriple({spotCents:0,recorrenteCents:0,fixoCents:100000000}),{spotCents:0,recorrenteCents:0,fixoCents:100000000});
 for(const bad of [-1,1.5,100000001,'100',null,NaN,undefined])
  assert.throws(()=>priceTriple({spotCents:bad,recorrenteCents:90,fixoCents:80}),{message:'Valor por hora inválido.'},String(bad));
 assert.throws(()=>priceTriple({spotCents:1,recorrenteCents:-1,fixoCents:1}),{message:'Valor por hora inválido.'});
 assert.throws(()=>priceTriple({spotCents:1,recorrenteCents:1,fixoCents:'x'}),{message:'Valor por hora inválido.'});
});
