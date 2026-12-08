import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NoteFields,noteStep,noteBody} from '../app/note-fields';
import type {R} from '../app/kit';

const st=(id:string,status:string,name=id):R=>({id,status,plan:{name}});
const STEPS=[st('a','concluida'),st('b','nao_iniciada'),st('c','pausada'),st('d','em_execucao'),st('e','nao_iniciada')];
const cats=(kind:string)=>kind==='impacto'?[{value:'k1',label:'Falta de material'}]:[{value:'k2',label:'Geral'}];
/** Texto visível do HTML (sem tags, com as entidades comuns desfeitas). */
const text=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ');
const render=(form:R,askPause=false)=>text(renderToStaticMarkup(createElement(NoteFields,{form,setForm:()=>{},steps:STEPS,categories:cats,askPause})));
const base={kind:'ocorrencia',stepId:'b',categoryId:'',description:'',occurredAt:'2026-12-08T10:42',impactEnd:'',pausesOs:false};

test('noteStep: etapa escolhida, depois a ativa, depois a primeira não iniciada',()=>{
 assert.equal(noteStep(STEPS,'e'),'e');
 assert.equal(noteStep(STEPS,null),'c','primeira ativa na ordem do fluxo (pausada conta como ativa)');
 assert.equal(noteStep(STEPS,'sumiu'),'c','seleção que não é desta OS não vale');
 assert.equal(noteStep([st('a','concluida'),st('b','nao_iniciada'),st('c','nao_iniciada')],null),'b');
 assert.equal(noteStep([st('a','concluida'),st('b','bloqueada')],null),'b');
});

test('noteStep: sem ativa nem não iniciada, só preenche quando a OS tem uma etapa',()=>{
 assert.equal(noteStep([st('a','concluida')],null),'a');
 assert.equal(noteStep([st('a','concluida'),st('b','dispensada')],null),'');
 assert.equal(noteStep([],null),'');
});

test('NoteFields: ocorrência tem tipo, etapa, categoria, quando ocorreu e descrição, sem pergunta de pausa',()=>{
 const t=render(base,true);
 for(const label of ['Tipo *','Etapa *','Categoria','Quando ocorreu (Brasília)','Descrição *'])assert.ok(t.includes(label),label);
 assert.ok(!t.includes('Este impacto pausa a OS?'));
 assert.ok(!t.includes('Fim do impacto'));
 assert.ok(!/bloqueia/i.test(t),'a pergunta "bloqueia" saiu');
});

test('NoteFields: impacto sem etapa em execução nem OS pausada não pergunta se pausa',()=>{
 const t=render({...base,kind:'impacto'},false);
 assert.ok(!t.includes('Este impacto pausa a OS?'));
 assert.ok(t.includes('Fim do impacto (Brasília)'));
 assert.ok(!/bloqueia/i.test(t));
});

test('NoteFields: impacto que pode pausar pergunta; com Não, categoria opcional e fim visível',()=>{
 const t=render({...base,kind:'impacto'},true);
 assert.ok(t.includes('Este impacto pausa a OS? *'));
 assert.ok(t.includes('Fim do impacto (Brasília)'));
 assert.ok(!t.includes('Categoria *'));
 assert.ok(!/bloqueia/i.test(t));
});

test('NoteFields: com o Sim já respondido, a pergunta fica mesmo se a OS deixou de ter o que pausar',()=>{
 // A tela atualiza a cada 20 s: se a única etapa em execução parou com o diálogo aberto, o Sim não some em silêncio.
 const t=render({...base,kind:'impacto',pausesOs:true},false);
 assert.ok(t.includes('Este impacto pausa a OS? *'));
 assert.ok(t.includes('Categoria *'));
 assert.ok(!t.includes('Fim do impacto'));
});

test('NoteFields: impacto que pausa exige categoria, some o fim e explica a pausa',()=>{
 const t=render({...base,kind:'impacto',pausesOs:true},true);
 assert.ok(t.includes('Categoria *'));
 assert.ok(!t.includes('Fim do impacto'));
 assert.ok(t.includes('Todas as etapas em execução param a partir de "Quando ocorreu". Finalize o impacto para elas voltarem.'));
});

test('noteBody: ocorrência vai para a etapa do campo, sem blocking e sem pausar',()=>{
 const b=noteBody({...base,description:'Chuva forte',categoryId:'k2'},'op-1');
 assert.deepEqual(b,{operationKey:'op-1',stepId:'b',kind:'ocorrencia',categoryId:'k2',description:'Chuva forte',occurredAt:'2026-12-08T13:42:00.000Z',impactEnd:null,pausesOs:false});
 assert.ok(!('blocking' in b));
});

test('noteBody: impacto que pausa manda pausesOs e nunca o fim',()=>{
 const b=noteBody({...base,kind:'impacto',categoryId:'k1',description:'Sem tubos',pausesOs:true,impactEnd:'2026-12-08T11:00'},'op-2');
 assert.equal(b.pausesOs,true);
 assert.equal(b.impactEnd,null);
 assert.equal(b.categoryId,'k1');
 assert.ok(!('blocking' in b));
});

test('noteBody: impacto que não pausa manda o fim informado; ocorrência nunca pausa',()=>{
 assert.equal(noteBody({...base,kind:'impacto',impactEnd:'2026-12-08T11:00'},'k').impactEnd,'2026-12-08T14:00:00.000Z');
 assert.equal(noteBody({...base,kind:'impacto'},'k').pausesOs,false);
 assert.equal(noteBody({...base,pausesOs:true},'k').pausesOs,false,'ocorrência nunca pausa');
 assert.equal(noteBody({...base,categoryId:''},'k').categoryId,null);
});

test('noteBody: o Sim respondido nunca é descartado (o servidor recusa com a mensagem se não houver o que pausar)',()=>{
 const b=noteBody({...base,kind:'impacto',categoryId:'k1',pausesOs:true,impactEnd:'2026-12-08T11:00'},'k');
 assert.equal(b.pausesOs,true);
 assert.equal(b.impactEnd,null);
});
