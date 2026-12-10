import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Var,toneOf} from '../app/maintenance-kpis-parts';
import {OceanPactMark} from '../app/kpi-visuals';
import {variation} from '../lib/maintenance-kpis-calc';

const html=(cur:number,prev:number,better:'up'|'down')=>renderToStaticMarkup(createElement(Var,{v:variation(cur,prev,better)}));
const text=(h:string)=>h.replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim();

test('Var: melhorou é sempre ▲ verde com o quanto melhorou, mesmo quando o número caiu',()=>{
 const mttrCaiu=html(5,10,'down');// MTTR caiu 50%: melhor
 assert.equal(text(mttrCaiu),'▲ 50% melhor');
 assert.match(mttrCaiu,/kpi-var is-good/);
 const mtbfSubiu=html(120,100,'up');
 assert.equal(text(mtbfSubiu),'▲ 20% melhor');
 assert.match(mtbfSubiu,/is-good/);
});

test('Var: piorou é sempre ▼ vermelho com o quanto piorou, mesmo quando o número subiu',()=>{
 const valorSubiu=html(189,100,'down');// valor das corretivas subiu 89%: pior
 assert.equal(text(valorSubiu),'▼ 89% pior');
 assert.match(valorSubiu,/kpi-var is-bad/);
 const dispCaiu=html(80,100,'up');
 assert.equal(text(dispCaiu),'▼ 20% pior');
 assert.match(dispCaiu,/is-bad/);
});

test('Var: sem sinal de mais ou menos; igual sem seta e sem cor; sem base não mostra nada',()=>{
 for(const h of [html(5,10,'down'),html(12,10,'down'),html(120,100,'up'),html(80,100,'up')])assert.doesNotMatch(text(h),/[+−-]/);
 assert.equal(text(html(10,10,'up')),'igual');
 assert.doesNotMatch(html(10,10,'up'),/is-good|is-bad|▲|▼/);
 assert.equal(renderToStaticMarkup(createElement(Var,{v:variation(5,0,'up')})),'');
});

test('OceanPactMark: só o símbolo (9 contornos), decorativo, na caixa 160×110',()=>{
 const h=renderToStaticMarkup(createElement(OceanPactMark,{size:168,ink:'#fff'}));
 assert.match(h,/aria-hidden="true"/);
 assert.match(h,/width="168" height="116"/);
 const d=/ d="([^"]+)"/.exec(h)![1];
 assert.equal((d.match(/M/g)??[]).length,9);
});

test('toneOf: a frase que acompanha tem a mesma cor da seta',()=>{
 assert.equal(toneOf(variation(5,10,'down')),'kpi-tone is-good');
 assert.equal(toneOf(variation(189,100,'down')),'kpi-tone is-bad');
 assert.equal(toneOf(variation(10,10,'up')),'kpi-tone');
 assert.equal(toneOf(null),'kpi-tone');
});
