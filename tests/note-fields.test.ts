import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NoteFields,noteStep,noteBody,dragCloses,noteDraft,resumeNote} from '../app/note-fields';
import type {R} from '../app/kit';

const st=(id:string,status:string,name=id):R=>({id,status,plan:{name}});
const STEPS=[st('a','concluida'),st('b','nao_iniciada'),st('c','pausada'),st('d','em_execucao'),st('e','nao_iniciada')];
const cats=(kind:string)=>kind==='impacto'?[{value:'k1',label:'Falta de material'}]:[{value:'k2',label:'Geral'}];
/** Texto visível do HTML (sem tags, com as entidades comuns desfeitas). */
const text=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ');
const html=(form:R,askPause=false,compact=false)=>renderToStaticMarkup(createElement(NoteFields,{form,setForm:()=>{},steps:STEPS,categories:cats,askPause,compact}));
const render=(form:R,askPause=false,compact=false)=>text(html(form,askPause,compact));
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

/** O campo Categoria (o Choice recebe o rótulo do Field como aria-label). */
const categoryField=(h:string)=>/aria-label="Categoria \*?"|aria-label="Categoria"/.test(h);

test('NoteFields compacto: na ocorrência, a categoria fica atrás de "Categoria (opcional)" recolhido',()=>{
 const h=html(base,true,true);
 assert.match(h,/<button[^>]*aria-expanded="false"[^>]*>Categoria \(opcional\)<\/button>/);
 assert.ok(!categoryField(h),'o campo só aparece ao abrir');
 for(const label of ['Tipo *','Etapa *','Quando ocorreu (Brasília)','Descrição *'])assert.ok(text(h).includes(label),label);
 assert.match(h,/class="[^"]*note-fields compact/);
});

test('NoteFields compacto: categoria já escolhida não fica escondida',()=>{
 assert.ok(categoryField(html({...base,categoryId:'k2'},true,true)));
});

test('NoteFields compacto: no impacto, categoria, a pergunta da pausa e o fim (quando não pausa) ficam visíveis',()=>{
 const h=html({...base,kind:'impacto'},true,true);
 assert.ok(categoryField(h));
 assert.ok(!text(h).includes('Categoria (opcional)'));
 assert.ok(text(h).includes('Este impacto pausa a OS? *'));
 assert.ok(text(h).includes('Fim do impacto (Brasília)'));
 const p=html({...base,kind:'impacto',pausesOs:true},true,true);
 assert.ok(text(p).includes('Categoria *'));
 assert.ok(!text(p).includes('Fim do impacto'));
});

test('NoteFields fora do compacto: a categoria da ocorrência continua aberta',()=>{
 const h=html(base,true,false);
 assert.ok(categoryField(h));
 assert.ok(!text(h).includes('Categoria (opcional)'));
});

test('dragCloses: arrastar a alça mais de 80 px para baixo fecha o formulário rápido',()=>{
 assert.equal(dragCloses(80),false);
 assert.equal(dragCloses(81),true);
 assert.equal(dragCloses(-200),false);
});

/** Posição de cada rótulo no texto renderizado (ordem dos campos na tela). */
const order=(t:string,labels:string[])=>labels.map(l=>{const i=t.indexOf(l);assert.ok(i>=0,`falta ${l}`);return i;});
const ascending=(xs:number[])=>xs.every((x,i)=>i===0||xs[i-1]<x);

test('NoteFields compacto: Descrição logo depois de Etapa (fica à vista acima do Salvar ao abrir)',()=>{
 assert.ok(ascending(order(render(base,true,true),['Tipo *','Etapa *','Descrição *','Categoria (opcional)','Quando ocorreu (Brasília)'])),'ocorrência');
 const imp={...base,kind:'impacto'};
 assert.ok(ascending(order(render(imp,true,true),['Tipo *','Etapa *','Descrição *','Este impacto pausa a OS? *','Categoria','Quando ocorreu (Brasília)','Fim do impacto (Brasília)'])),'impacto');
});

test('NoteFields fora do compacto: Descrição continua por último',()=>{
 assert.ok(ascending(order(render(base,true,false),['Tipo *','Etapa *','Categoria','Quando ocorreu (Brasília)','Descrição *'])),'ocorrência');
 assert.ok(ascending(order(render({...base,kind:'impacto'},true,false),['Este impacto pausa a OS? *','Fim do impacto (Brasília)','Descrição *'])),'impacto');
});

test('noteDraft: fechar sem salvar guarda o formulário quando a Descrição tem texto; sem texto, não há rascunho',()=>{
 const typed={...base,description:'Guindaste parado esperando o cliente',categoryId:'k2'};
 assert.deepEqual(noteDraft(typed),typed);
 assert.equal(noteDraft(base),null);
 assert.equal(noteDraft({...base,description:'   \n '}),null,'só espaços não é rascunho');
 assert.equal(noteDraft({...base,description:undefined}),null);
});

test('resumeNote: sem rascunho, o formulário novo; com rascunho, ele volta com o tipo do botão tocado',()=>{
 const fresh={kind:'ocorrencia',stepId:'c'};
 assert.deepEqual(resumeNote(fresh,null),fresh);
 const draft={...base,stepId:'e',categoryId:'k2',description:'Texto digitado',occurredAt:'2026-12-08T09:15'};
 assert.deepEqual(resumeNote(fresh,draft),draft,'mesmo tipo: tudo como ficou (etapa, categoria, hora e texto)');
 const asImpact=resumeNote({kind:'impacto',stepId:'c'},{...draft,pausesOs:false});
 assert.equal(asImpact.kind,'impacto');
 assert.equal(asImpact.description,'Texto digitado','o texto nunca se perde');
 assert.equal(asImpact.stepId,'e');
 assert.equal(asImpact.categoryId,'','trocar o tipo limpa a categoria, como no campo Tipo');
 assert.equal(asImpact.pausesOs,false);
 assert.equal(resumeNote({kind:'ocorrencia',stepId:'c'},{...draft,kind:'impacto',pausesOs:true}).pausesOs,false);
 assert.equal(resumeNote(fresh,{...draft,stepId:''}).stepId,'c','rascunho sem etapa recebe a do formulário novo');
});
