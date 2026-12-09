'use client';
// Operação › OS: campos do apontamento (ocorrência ou impacto), usados no diálogo do tablet e do computador e no
// formulário rápido do celular. Todo apontamento fica ligado a uma etapa (occurrences.os_step_id é obrigatório).
// O impacto pergunta se pausa a OS quando há o que pausar: etapa em execução ou OS já pausada por outro impacto.
import {useRef,useState,type ReactNode} from 'react';
import {History,X} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Sheet,SheetClose,SheetContent,SheetDescription,SheetTitle} from '@/components/ui/sheet';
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

/** O que impede o envio antes de ir ao servidor (as mesmas mensagens dele), ou null: etapa em branco, ou impacto
 * que pausa a OS sem categoria. */
export function noteProblem(f:R):string|null{
 if(!f.stepId)return 'Escolha a etapa do apontamento.';
 if(f.kind==='impacto'&&f.pausesOs===true&&!f.categoryId)return 'Escolha a categoria do impacto que pausa a OS.';
 return null;
}

/** `compact`: formulário rápido do celular (uma coluna, toques de 44 px). Nele, a Descrição (onde o foco cai) vem
 * logo depois de Etapa, para ficar à vista acima do Salvar fixo mesmo numa tela de 320 × 568; a categoria da
 * ocorrência, que é opcional, fica atrás de "Categoria (opcional)" recolhido (aberta se já escolhida); no impacto,
 * categoria, a pergunta da pausa e o fim (quando não pausa) ficam à vista. Com um rascunho de volta
 * (`form.restored`), o topo pede para conferir a etapa e a hora. */
export function NoteFields({form,setForm,steps,categories,askPause,compact=false}:{form:R,setForm:(f:(x:R)=>R)=>void,steps:R[],categories:(kind:string)=>{value:string,label:string}[],askPause:boolean,compact?:boolean}){
 const [catOpen,setCatOpen]=useState(false);
 // Com o Sim já respondido, a pergunta continua na tela mesmo que askPause tenha virado false numa atualização.
 const impact=form.kind==='impacto',pauses=impact&&form.pausesOs===true,ask=impact&&(askPause||pauses);
 const cats=categories(form.kind),catToggle=compact&&!impact&&!form.categoryId;
 const desc=<Field label="Descrição *" wide><Textarea required maxLength={2000} value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))}/></Field>;
 return <div className={`form-grid note-fields${compact?' compact':''}`}>
  {form.restored&&<p className="note-restored wide" role="status"><History size={15} aria-hidden/>Rascunho restaurado: confira a etapa e a hora antes de salvar.</p>}
  <Field label="Tipo *"><Choice value={form.kind} onChange={v=>setForm(f=>({...f,kind:v,categoryId:'',pausesOs:false}))} options={[{value:'ocorrencia',label:'Ocorrência'},{value:'impacto',label:'Impacto'}]}/></Field>
  <Field label="Etapa *"><Choice value={form.stepId} onChange={v=>setForm(f=>({...f,stepId:v}))} options={steps.map(s=>({value:s.id,label:s.plan.name}))} placeholder="Escolha a etapa"/></Field>
  {compact&&desc}
  {ask&&<Field label="Este impacto pausa a OS? *" hint={pauses?'Todas as etapas em execução param a partir de "Quando ocorreu". Finalize o impacto para elas voltarem.':'Não para nenhuma etapa: fica só registrado.'}>
   <Choice value={pauses?'sim':'nao'} onChange={v=>setForm(f=>({...f,pausesOs:v==='sim',impactEnd:v==='sim'?'':f.impactEnd}))} options={[{value:'nao',label:'Não, só registrar'},{value:'sim',label:'Sim, pausa a OS'}]}/></Field>}
  {catToggle&&<button type="button" className="note-more" aria-expanded={catOpen} onClick={()=>setCatOpen(v=>!v)}>Categoria (opcional)</button>}
  {(!catToggle||catOpen)&&<Field label={pauses?'Categoria *':'Categoria'}><Choice value={form.categoryId} onChange={v=>setForm(f=>({...f,categoryId:v}))} options={cats} placeholder={pauses?(cats.length?'Selecione':'Cadastre categorias de impacto em Cadastros gerais'):'Opcional'}/></Field>}
  <Field label="Quando ocorreu (Brasília)" hint="Pode ser anterior ao registro."><Input type="datetime-local" value={form.occurredAt} onChange={e=>setForm(f=>({...f,occurredAt:e.target.value}))}/></Field>
  {impact&&!pauses&&<Field label="Fim do impacto (Brasília)" hint="Opcional. Em branco, o impacto fica em aberto e a solução é registrada depois."><Input type="datetime-local" value={form.impactEnd} onChange={e=>setForm(f=>({...f,impactEnd:e.target.value}))}/></Field>}
  {!compact&&desc}
 </div>;
}

/** Rascunho do apontamento: fechar o formulário sem salvar (Esc, alça, toque fora, Fechar ou Voltar) guarda o que
 * foi escrito. Só há rascunho com texto na Descrição; apagar o texto e fechar descarta. */
export function noteDraft(form:R):R|null{return String(form.description??'').trim()?form:null}

/** Formulário novo de Apontar ou Impacto: tipo, etapa sugerida (`stepId`) e a hora atual. `selId` é a etapa
 * selecionada na linha do tempo (ou null). `base` guarda a seleção e a hora com que ele abriu, para o rascunho saber
 * depois o que a pessoa mudou; a sugestão muda sozinha e não conta como escolha. */
export function freshNote(kind:string,stepId:string,occurredAt:string,selId:string|null=null):R{
 return {kind,stepId,occurredAt,base:{stepId,selId,occurredAt}};
}

/** Formulário que Apontar ou Impacto abre: o novo (`fresh`, de freshNote), ou o rascunho guardado, com o texto e a
 * categoria como ficaram, o tipo do botão tocado e o aviso `restored`. Trocar o tipo limpa categoria e pausa, como
 * no campo Tipo. Etapa: só uma seleção nova na linha do tempo (diferente da do rascunho) vence; sem ela, fica a do
 * rascunho (inclusive a trocada no formulário), mesmo que a sugestão tenha mudado ou sumido. "Quando ocorreu" que ninguém mexeu volta com a hora atual; a hora
 * informada fica. Assim um texto antigo não volta preso a outra etapa nem a uma hora velha sem a pessoa ver. */
export function resumeNote(fresh:R,draft:R|null):R{
 if(!draft)return fresh;
 const was=draft.base??{};
 const picked=fresh.base?.selId&&fresh.base.selId!==was.selId;
 const stepId=picked?fresh.stepId:draft.stepId||fresh.stepId;
 const occurredAt=draft.occurredAt&&draft.occurredAt!==was.occurredAt?draft.occurredAt:fresh.occurredAt;
 return {...draft,kind:fresh.kind,stepId,occurredAt,base:fresh.base,restored:true,...(draft.kind===fresh.kind?{}:{categoryId:'',pausesOs:false})};
}

/** Arrastar a alça do formulário rápido mais do que isto (px) para baixo fecha o formulário. */
export const DRAG_CLOSE=80;
export const dragCloses=(dy:number)=>dy>DRAG_CLOSE;

/** Formulário rápido do celular: sobe de baixo com a alça no topo e fecha com Esc, tocando fora, no Fechar ou
 * arrastando a alça mais de DRAG_CLOSE px para baixo (`onClose`: quem usa guarda o rascunho). Ao abrir, o foco vai
 * para a Descrição; ao fim da animação de abertura, o campo em foco rola para a vista (o `scroll-padding-bottom` do
 * .os-quick desconta o Salvar fixo). O formulário (campos, erro e Salvar) vem de quem envia. `description` é o texto
 * para leitor de tela (o padrão é o do apontamento); o checklist do equipamento também usa este painel. */
export function NoteSheet({open,onClose,eyebrow,title,description='O registro fica ligado à etapa e não pode ser apagado.',children}:{open:boolean,onClose:()=>void,eyebrow:ReactNode,title:string,description?:string,children:ReactNode}){
 const box=useRef<HTMLDivElement>(null),from=useRef<number|null>(null),[dy,setDy]=useState(0);
 const release=(y:number|null)=>{const d=from.current==null||y==null?0:y-from.current;from.current=null;setDy(0);if(dragCloses(d))onClose()};
 return <Sheet open={open} onOpenChange={v=>{if(!v)onClose()}}>
  <SheetContent ref={box} side="bottom" showCloseButton={false} className="os-quick" style={dy?{transform:`translateY(${dy}px)`,transition:'none'}:undefined}
   onOpenAutoFocus={e=>{const d=box.current?.querySelector('textarea');if(d){e.preventDefault();d.focus()}}}
   onAnimationEnd={e=>{const el=e.currentTarget,a=document.activeElement;if(e.target===el&&el.dataset.state==='open'&&a instanceof HTMLElement&&el.contains(a))a.scrollIntoView({block:'nearest'})}}>
   <div className="os-quick-top">
    <div className="os-quick-grip" aria-hidden onPointerDown={e=>{from.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId)}}
     onPointerMove={e=>{if(from.current!=null)setDy(Math.max(0,e.clientY-from.current))}} onPointerUp={e=>release(e.clientY)} onPointerCancel={()=>release(null)}><span/></div>
    <SheetClose asChild><button type="button" className="os-quick-close" aria-label="Fechar"><X size={20}/></button></SheetClose>
   </div>
   <div className="os-quick-head"><span className="modal-eyebrow">{eyebrow}</span><SheetTitle>{title}</SheetTitle>
    <SheetDescription className="sr-only">{description}</SheetDescription></div>
   {children}
  </SheetContent>
 </Sheet>;
}
