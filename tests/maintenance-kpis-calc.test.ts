// Manutenção: fórmulas dos indicadores (seção 7.2 do desenho) e intervalos do gráfico. Funções puras, sem banco.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bucketsOf,emptyBlock,kpisOf,smallSampleOf,sumBlocks,utilSub,variation} from '../lib/maintenance-kpis-calc';

const A={...emptyBlock(),jornadaH:360,opH:120,failures:3,repairH:18,repairN:3,downCorrH:15,downPrevH:6,partsCents:100000,laborCents:50000,lostCents:270000};
const B={...emptyBlock(),jornadaH:360,opH:200,failures:1,repairH:4,repairN:1,downCorrH:4};
test('um equipamento',()=>{const k=kpisOf(sumBlocks([A]));assert.equal(k.mtbf,40);assert.equal(k.mttr,6);assert.ok(Math.abs(k.availability!-339/360)<1e-9);assert.ok(Math.abs(k.reliability!-Math.exp(-12/40))<1e-9);assert.ok(Math.abs(k.utilization!-120/339)<1e-9);assert.equal(k.valueCents,420000);assert.equal(k.smallSample,false);});
test('grupo soma horas e falhas, não faz média de MTBF',()=>assert.equal(kpisOf(sumBlocks([A,B])).mtbf,80));
test('amostra pequena abaixo de 3 falhas',()=>assert.equal(kpisOf(sumBlocks([B])).smallSample,true));
test('sem falha: MTBF e confiabilidade nulos',()=>{const k=kpisOf(sumBlocks([{...B,failures:0,repairH:0,repairN:0}]));assert.equal(k.mtbf,null);assert.equal(k.reliability,null);});
test('falha sem horímetro fica fora do MTBF e conta em noMeter',()=>{const t=sumBlocks([A,{...B,opH:null,failures:2}]);assert.equal(t.noMeter,1);assert.equal(kpisOf(t).mtbf,40);});
test('leitura inconsistente sai de MTBF e utilização',()=>{const t=sumBlocks([A,{...B,opInconsistent:true}]);assert.equal(t.inconsistent,1);assert.equal(kpisOf(t).mtbf,40);assert.ok(Math.abs(kpisOf(t).utilization!-120/339)<1e-9);});
test('parado o período todo: utilização nula',()=>assert.equal(kpisOf(sumBlocks([{...B,downCorrH:360}])).utilization,null));
test('sem jornada: disponibilidade nula; lista vazia não quebra',()=>{assert.equal(kpisOf(sumBlocks([])).availability,null);assert.equal(kpisOf(sumBlocks([])).valueCents,0);});
test('falha com operação 0 h: MTBF 0 e confiabilidade 0',()=>{const k=kpisOf(sumBlocks([{...B,opH:0}]));assert.equal(k.mtbf,0);assert.equal(k.reliability,0);});
test('variação',()=>{assert.deepEqual(variation(80,100,'up'),{pct:-20,word:'pior'});assert.deepEqual(variation(5,10,'down'),{pct:-50,word:'melhor'});assert.equal(variation(5,0,'up'),null);assert.equal(variation(null,10,'up'),null);assert.equal(variation(5,null,'up'),null);assert.deepEqual(variation(12,10,'down'),{pct:20,word:'pior'});assert.deepEqual(variation(10,10,'up'),{pct:0,word:'igual'});assert.deepEqual(variation(99.6,100,'up'),{pct:0,word:'igual'});assert.deepEqual(variation(100.4,100,'down'),{pct:0,word:'igual'});});
test('intervalos do gráfico',()=>{assert.equal(bucketsOf('2026-12-01','2026-12-14').unit,'dia');assert.deepEqual(bucketsOf('2026-11-10','2026-12-09').starts,['2026-11-10','2026-11-17','2026-11-24','2026-12-01','2026-12-08']);assert.deepEqual(bucketsOf('2026-06-12','2026-12-09').starts,['2026-06-01','2026-07-01','2026-08-01','2026-09-01','2026-10-01','2026-11-01','2026-12-01']);});
test('rótulos por unidade',()=>{const d=bucketsOf('2026-12-03','2026-12-06');assert.deepEqual(d.starts,['2026-12-03','2026-12-04','2026-12-05','2026-12-06']);assert.deepEqual(d.labels,['03/12','04/12','05/12','06/12']);assert.deepEqual(bucketsOf('2026-11-10','2026-11-25').labels,['10/11','17/11','24/11']);assert.deepEqual(bucketsOf('2026-06-12','2026-12-09').labels,['jun','jul','ago','set','out','nov','dez']);});
test('limites 14/15 dias e 120/121 dias',()=>{assert.equal(bucketsOf('2026-12-01','2026-12-14').unit,'dia');assert.equal(bucketsOf('2026-12-01','2026-12-15').unit,'semana');
  assert.equal(bucketsOf('2026-01-01','2026-04-30').unit,'semana');// 120 dias
  assert.equal(bucketsOf('2026-01-01','2026-05-01').unit,'mes');// 121 dias
  assert.equal(bucketsOf('2026-12-09','2026-12-09').starts.length,1);});
test('mês atravessa o ano',()=>assert.deepEqual(bucketsOf('2026-11-15','2027-03-20').starts,['2026-11-01','2026-12-01','2027-01-01','2027-02-01','2027-03-01']));
test('amostra pequena conta só falhas válidas (3 falhas, 2 sem horímetro)',()=>{const k=kpisOf(sumBlocks([{...B,failures:1},{...B,opH:null,failures:2}]));assert.equal(k.smallSample,true);});
test('smallSampleOf: período atual ou anterior abaixo de 3 falhas válidas',()=>{const t=(n:number)=>sumBlocks([{...B,failures:n}]);assert.equal(smallSampleOf(t(5),t(2)),true);assert.equal(smallSampleOf(t(5),t(4)),false);assert.equal(smallSampleOf(t(2),t(5)),true);assert.equal(smallSampleOf(t(5),null),false);assert.equal(smallSampleOf(t(2),null),true);});
test('rótulos de mês levam o ano quando o período cruza o ano',()=>{const l=bucketsOf('2026-01-15','2027-01-15').labels;assert.equal(l.length,13);assert.equal(l[0],'jan/26');assert.equal(l[11],'dez/26');assert.equal(l[12],'jan/27');assert.deepEqual(bucketsOf('2026-06-12','2026-12-09').labels.slice(-1),['dez']);});

test('utilSub: leitura inconsistente, sem horímetro e jornada que ainda não começou têm texto próprio',()=>{
  const sub=(bl:ReturnType<typeof emptyBlock>[])=>{const t=sumBlocks(bl);return utilSub(t,kpisOf(t).utilization);};
  assert.equal(sub([{...B,opInconsistent:true}]),'leitura inconsistente');
  assert.equal(sub([{...B,opInconsistent:true},{...B,opInconsistent:true}]),'leitura inconsistente');
  assert.equal(sub([{...B,opH:null}]),'sem horímetro no período');
  assert.equal(sub([{...B,jornadaH:0,downCorrH:0}]),'jornada ainda não começou');
  assert.equal(sub([{...B,downCorrH:360}]),'parado o período todo');
  assert.equal(sub([{...B,opH:0}]),'sem operação no período');
  assert.equal(sub([B]),'das horas em que estava disponível na jornada');
  assert.match(sub([{...B,opH:400}]),/acima de 100%/);
});
