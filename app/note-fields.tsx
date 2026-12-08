'use client';
// Operação › OS: campos do apontamento (ocorrência ou impacto), usados no diálogo do tablet e do computador e no
// formulário rápido do celular. Todo apontamento fica ligado a uma etapa (occurrences.os_step_id é obrigatório).
// O impacto pergunta se pausa a OS quando há o que pausar: etapa em execução ou OS já pausada por outro impacto.
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Choice,Field,fromLocalInput,type R} from './kit';

const ACTIVE=['em_execucao','pausada','bloqueada'];

/** Etapa que o apontamento novo recebe: a escolhida, a primeira ativa ou a primeira não iniciada, nessa ordem.
 * Sem nenhuma delas, a única etapa da OS; com várias, '' (quem aponta escolhe). */
export function noteStep(steps:R[],selected:string|null):string{
 const pick=(selected?steps.find(s=>s.id===selected):null)||steps.find(s=>ACTIVE.includes(s.status))||steps.find(s=>s.status==='nao_iniciada');
 return pick?.id??(steps.length===1?steps[0].id:'');
}

/** Corpo do `ops/note`. O Sim de "pausa a OS?" vai sempre como respondido, mesmo que a OS tenha deixado de ter o
 * que pausar com o formulário aberto: o servidor recusa com a mensagem, em vez de gravar um impacto que não pausa.
 * O que pausa não tem fim informado (termina em "Finalizar impacto"). Impacto não bloqueia: não há `blocking`. */
export function noteBody(f:R,operationKey:string):R{
 const impact=f.kind==='impacto',pausesOs=impact&&f.pausesOs===true;
 return {operationKey,stepId:f.stepId,kind:f.kind,categoryId:f.categoryId||null,description:f.description,occurredAt:fromLocalInput(f.occurredAt),
  impactEnd:impact&&!pausesOs?fromLocalInput(f.impactEnd):null,pausesOs};
}

export function NoteFields({form,setForm,steps,categories,askPause,compact=false}:{form:R,setForm:(f:(x:R)=>R)=>void,steps:R[],categories:(kind:string)=>{value:string,label:string}[],askPause:boolean,compact?:boolean}){
 // Com o Sim já respondido, a pergunta continua na tela mesmo que askPause tenha virado false numa atualização.
 const impact=form.kind==='impacto',pauses=impact&&form.pausesOs===true,ask=impact&&(askPause||pauses);
 const cats=categories(form.kind);
 return <div className={`form-grid note-fields${compact?' compact':''}`}>
  <Field label="Tipo *"><Choice value={form.kind} onChange={v=>setForm(f=>({...f,kind:v,categoryId:'',pausesOs:false}))} options={[{value:'ocorrencia',label:'Ocorrência'},{value:'impacto',label:'Impacto'}]}/></Field>
  <Field label="Etapa *"><Choice value={form.stepId} onChange={v=>setForm(f=>({...f,stepId:v}))} options={steps.map(s=>({value:s.id,label:s.plan.name}))} placeholder="Escolha a etapa"/></Field>
  {ask&&<Field label="Este impacto pausa a OS? *" hint={pauses?'Todas as etapas em execução param a partir de "Quando ocorreu". Finalize o impacto para elas voltarem.':'Não para nenhuma etapa: fica só registrado.'}>
   <Choice value={pauses?'sim':'nao'} onChange={v=>setForm(f=>({...f,pausesOs:v==='sim',impactEnd:v==='sim'?'':f.impactEnd}))} options={[{value:'nao',label:'Não, só registrar'},{value:'sim',label:'Sim, pausa a OS'}]}/></Field>}
  <Field label={pauses?'Categoria *':'Categoria'}><Choice value={form.categoryId} onChange={v=>setForm(f=>({...f,categoryId:v}))} options={cats} placeholder={pauses?(cats.length?'Selecione':'Cadastre categorias de impacto em Cadastros gerais'):'Opcional'}/></Field>
  <Field label="Quando ocorreu (Brasília)" hint="Pode ser anterior ao registro."><Input type="datetime-local" value={form.occurredAt} onChange={e=>setForm(f=>({...f,occurredAt:e.target.value}))}/></Field>
  {impact&&!pauses&&<Field label="Fim do impacto (Brasília)" hint="Opcional. Em branco, o impacto fica em aberto e a solução é registrada depois."><Input type="datetime-local" value={form.impactEnd} onChange={e=>setForm(f=>({...f,impactEnd:e.target.value}))}/></Field>}
  <Field label="Descrição *" wide><Textarea required maxLength={2000} value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))}/></Field>
 </div>;
}
