// Manutenção: jornada da frota (janela diária em São Paulo) e horas de parada recortadas por ela. Funções puras.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_JORNADA,hoursInJornada,jornadaHours,jornadaOf,union} from '../lib/maintenance-jornada';

const J=DEFAULT_JORNADA,ms=(iso:string)=>Date.parse(iso);
test('dia inteiro em SP tem 12 h de jornada',()=>assert.equal(jornadaHours(ms('2026-12-05T03:00:00Z'),ms('2026-12-06T03:00:00Z'),J),12));
test('jornada 06:00–24:00 dá 18 h num dia inteiro em SP',()=>assert.equal(jornadaHours(ms('2026-12-05T03:00:00Z'),ms('2026-12-06T03:00:00Z'),{start:'06:00',end:'24:00'}),18));
test('sexta 18h → segunda 10h (SP) = 28 h',()=>assert.equal(hoursInJornada([[ms('2026-12-04T21:00:00Z'),ms('2026-12-07T13:00:00Z')]],0,ms('2027-01-01T00:00:00Z'),J),28));
test('parada da noite 22h → 06h = 0 h',()=>assert.equal(hoursInJornada([[ms('2026-12-05T01:00:00Z'),ms('2026-12-05T09:00:00Z')]],0,ms('2027-01-01T00:00:00Z'),J),0));
test('sobreposição conta uma vez',()=>assert.equal(hoursInJornada([[ms('2026-12-05T12:00:00Z'),ms('2026-12-05T16:00:00Z')],[ms('2026-12-05T14:00:00Z'),ms('2026-12-05T18:00:00Z')]],0,ms('2027-01-01T00:00:00Z'),J),6));
test('recorte pelo período',()=>assert.equal(hoursInJornada([[ms('2026-12-04T21:00:00Z'),ms('2026-12-07T13:00:00Z')]],ms('2026-12-05T03:00:00Z'),ms('2026-12-06T03:00:00Z'),J),12));
test('union junta e ordena',()=>assert.deepEqual(union([[20,30],[0,10],[5,15]]),[[0,15],[20,30]]));
test('jornadaOf valida',()=>{assert.deepEqual(jornadaOf({start:'08:00',end:'20:00'}),J);assert.deepEqual(jornadaOf({start:'06:00',end:'24:00'}),{start:'06:00',end:'24:00'});for(const b of [{start:'20:00',end:'08:00'},{start:'8:00',end:'20:00'},{start:'08:00',end:'08:00'},null])assert.throws(()=>jornadaOf(b),/Jornada inválida/);});
