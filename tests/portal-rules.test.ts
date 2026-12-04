import {test} from 'node:test';
import assert from 'node:assert/strict';
import {imo,mmsi,meters,totpSecret,totpCode,totpVerify,sealSecret,openSecret,newCode,hashCode,maskEmail,normalizeEmail} from '../lib/portal-rules';
import {saoPauloDate} from '../lib/sp-date';

test('IMO valida o dígito verificador',()=>{
 assert.equal(imo('9074729'),'9074729');
 assert.equal(imo('IMO 9074729'),'9074729');
 assert.throws(()=>imo('9074728'),/IMO inválido/);
 assert.throws(()=>imo('12345'),/IMO inválido/);
});
test('MMSI e medidas',()=>{
 assert.equal(mmsi(''),null);assert.equal(mmsi('710000000'),'710000000');assert.throws(()=>mmsi('7100'),/9 dígitos/);
 assert.equal(meters(85.5,'LOA',500),85.5);assert.throws(()=>meters(0,'LOA',500));assert.throws(()=>meters(501,'LOA',500));assert.throws(()=>meters(1.234,'Calado',30));
});
test('TOTP confere o vetor da RFC 6238',()=>{
 const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
 assert.equal(totpCode(secret,1),'287082');           // T=59 s
 assert.equal(totpCode(secret,37037036),'081804');    // T=1111111109 s
});
test('TOTP aceita a janela vizinha e recusa repetição',()=>{
 const s=totpSecret(),t=1_700_000_000_000,step=Math.floor(t/30000);
 assert.equal(totpVerify(s,totpCode(s,step-1),t,null),step-1);
 assert.equal(totpVerify(s,totpCode(s,step),t,step),null,'mesmo passo já usado');
 assert.equal(totpVerify(s,totpCode(s,step-2),t,null),null);
});
test('segredo cifrado volta igual e não aparece em claro',()=>{
 const sealed=sealSecret('ABCDEF');assert.match(sealed,/^v1\./);assert.ok(!sealed.includes('ABCDEF'));assert.equal(openSecret(sealed),'ABCDEF');
 assert.throws(()=>openSecret(sealed.slice(0,-2)+'xx'));
});
test('código, máscara e e-mail',()=>{
 assert.match(newCode(),/^\d{6}$/);
 assert.notEqual(hashCode('123456','a'),hashCode('123456','b'));
 assert.equal(maskEmail('ana.souza@cliente.com'),'an***@cliente.com');
 assert.equal(normalizeEmail(' Ana@Cliente.COM '),'ana@cliente.com');
});
test('segredo com etiqueta curta (truncada) é recusado',()=>{
 const sealed=sealSecret('ABCDEF');
 const [v,iv,tag,ct]=sealed.split('.');
 const short=Buffer.from(tag,'base64url').subarray(0,12).toString('base64url');
 assert.throws(()=>openSecret([v,iv,short,ct].join('.')));
});
test('data de hoje no calendário de São Paulo',()=>{
 assert.equal(saoPauloDate(new Date('2026-12-05T01:30:00Z')),'2026-12-04'); // 22h30 de 04/12 em Brasília
 assert.equal(saoPauloDate(new Date('2026-12-05T02:59:59Z')),'2026-12-04');
 assert.equal(saoPauloDate(new Date('2026-12-05T03:00:00Z')),'2026-12-05');
 assert.equal(saoPauloDate(new Date('2027-01-01T02:00:00Z')),'2026-12-31');
 assert.match(saoPauloDate(),/^\d{4}-\d{2}-\d{2}$/);
});
