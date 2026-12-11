'use client';
// Comercial › Pedidos: formulário da proposta (enviar ou revisar) por linha. A primeira proposta parte do pedido original do cliente; a revisão parte da
// proposta anterior (lib/commercial-ui `revisionStart` e `proposalDraft`), e mudar o período volta a sugerir a partir do pedido do cliente:
// período com data e hora cheia, quantidade, horas e valor de cada linha, tirar linha, incluir equipamento, tabela de hoje, total editável.
// O servidor recebe TODAS as linhas atuais do pedido (as do cliente e as que o Comercial incluiu antes) e as novas em `added`.
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {AlertTriangle,Info,LoaderCircle,Plus,RotateCcw,Send,Tag,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Choice,Field,fromLocalInput,localIssue,toLocalInput,type R} from './kit';
import {money,reaisToCents,centsToReais} from './commercial-kit';
import {proposalCompare,proposalDraft,revisionStart,revisionTotal,openedTouched,todayPrices,previousProposal,keepEdits,type DraftLine,type BookingDetail} from '@/lib/commercial-ui';
import {periodHoursOf,MAX_UNITS} from '@/lib/booking-lines';

const MAX_CENTS=100_000_000_000;
export const WARN_ACCEPTED='O cliente já aceitou. Revisar manda uma proposta nova e o pedido volta a esperar a resposta dele.';
const MSG_QTY=`Quantidade inválida: de 1 a ${MAX_UNITS}.`,MSG_HOURS='Horas de uso inválidas: de 1 até as horas do período.',MSG_VALUE='Valor da linha inválido.';
const MSG_DUP='Esse tipo já está no pedido: use a linha dele.',MSG_SERVICE='O serviço não sai da proposta.';
const TAX='Impostos conforme a legislação, destacados na nota fiscal.';

/** Linha do formulário: o rascunho mais o que está digitado (texto, para o campo aceitar o vazio no meio da digitação).
 * `ht`/`vt`: o Comercial mexeu nas horas / no valor (o que ele não tocou segue a sugestão ao mudar o período); `hw`: as horas que ele digitou, sem o corte do período. */
type Row={key:string;line:DraftLine;q:string;h:string;v:string;ht:boolean;vt:boolean;hw:number|null};
const rowOf=(line:DraftLine,key:string,keep?:Pick<Row,'ht'|'vt'|'hw'>):Row=>({key,line,q:String(line.quantity),h:String(line.hours),v:centsToReais(line.cents),ht:keep?.ht??false,vt:keep?.vt??false,hw:keep?.hw??null});
/** O que está digitado numa linha, para o formulário reconhecer se há algo a perder. */
const snapshot=(start:string,end:string,rows:Row[],totalText:string|null,carry:number,text:string,note:string)=>JSON.stringify([start,end,rows.map(r=>[r.key,r.line.included,r.q,r.h,r.v]),totalText,carry,text,note]);
const whole=(s:string)=>/^\d{1,9}$/.test(s)?Number(s):null;
const digits=(s:string)=>s.replace(/\D/g,'').slice(0,9);
const signed=(c:number)=>`${c<0?'−':'+'}${money(Math.abs(c))}`;

/** Período digitado (data e hora de Brasília) → instantes; texto do problema se não vale. */
function readPeriod(start:string,end:string):{period:{startsAt:string;endsAt:string}|null;issue:string}{
 const bad=localIssue(start)||localIssue(end);
 if(bad)return {period:null,issue:bad};
 const s=fromLocalInput(start),e=fromLocalInput(end);
 if(!s||!e)return {period:null,issue:'Informe o início e o fim do período.'};
 if(!start.endsWith(':00')||!end.endsWith(':00'))return {period:null,issue:'Use hora cheia: minutos em 00.'};
 if(Date.parse(e)<=Date.parse(s))return {period:null,issue:'O fim precisa ser depois do início.'};
 return {period:{startsAt:s,endsAt:e},issue:''};
}

export default function ProposalForm({b,saving,serverError,onSend,onDirty}:{b:R;saving:boolean;serverError:string;onSend:(body:R)=>void;onDirty:(dirty:boolean)=>void}){
 // Revisão: abre com a proposta anterior (linhas, período proposto ainda pendente e total proposto); primeira proposta: com o pedido do cliente.
 const [init]=useState(()=>{
  const r=revisionStart(b as BookingDetail&{proposed_starts_at:string|null;proposed_ends_at:string|null});
  return {start:toLocalInput(r.period.startsAt),end:toLocalInput(r.period.endsAt),text:(b.proposal_text||'') as string,note:(b.internal_note||'') as string,fromProposal:r.fromProposal,
   rows:proposalDraft(b as BookingDetail,r.period,r.fromProposal?'proposta':'pedido').map(l=>rowOf(l,l.id!,(r.fromProposal&&openedTouched(l,b as BookingDetail))||undefined))};
 });
 // Revisão: sem total digitado, o total é a soma das linhas mais o ajuste da proposta anterior (ao abrir, o total anterior); "Usar a soma das linhas" zera esse ajuste.
 const prev=previousProposal(b as BookingDetail);
 const [carry,setCarry]=useState(prev?.adjustCents??0);
 const [start,setStart]=useState(init.start),[end,setEnd]=useState(init.end);
 const seq=useRef(0);
 const [rows,setRows]=useState<Row[]>(init.rows);
 const [totalText,setTotalText]=useState<string|null>(null);
 const [text,setText]=useState<string>(init.text),[note,setNote]=useState<string>(init.note);
 const [base]=useState(()=>snapshot(init.start,init.end,init.rows,null,carry,init.text,init.note));
 const dirty=snapshot(start,end,rows,totalText,carry,text,note)!==base;
 // O pai precisa saber se há algo digitado: abrir outro pedido pede confirmação.
 useEffect(()=>{onDirty(dirty);return()=>onDirty(false);},[dirty,onDirty]);
 const [pick,setPick]=useState(''),[pickError,setPickError]=useState(''),[todayNote,setTodayNote]=useState(''),[error,setError]=useState('');
 const {period,issue}=readPeriod(start,end);
 const ph=period?periodHoursOf(period.startsAt,period.endsAt):b.hours as number;
 const options:{id:string;name:string;hourly_cents:number}[]=b.equipment_options||[];

 // Linhas como estão digitadas: a soma dos valores e o calculado (quantidade × horas × valor/hora em uso).
 const typed=rows.map(r=>({...r.line,quantity:r.line.kind==='servico'?1:whole(r.q)??0,hours:r.line.kind==='servico'?ph:whole(r.h)??0,cents:reaisToCents(r.v)??0}));
 const sum=proposalCompare(typed,null).sum;
 const total=totalText==null?revisionTotal(typed,carry):reaisToCents(totalText);
 const cmp=proposalCompare(typed,total);

 /** Outro período: refaz a sugestão de cada linha do pedido (partindo do pedido do cliente) e ajusta as horas das linhas novas. */
 function changePeriod(s:string,e:string){
  setStart(s);setEnd(e);setTodayNote('');
  const p=readPeriod(s,e).period;
  if(!p)return;
  const hours=periodHoursOf(p.startsAt,p.endsAt);
  // O valor/hora em uso (o de hoje, se o Comercial usou a tabela de hoje) continua valendo nos recálculos.
  const kept=(r:Row,fresh:DraftLine)=>rowOf({...keepEdits({...fresh,hourlyCents:r.line.hourlyCents},{quantity:whole(r.q),hours:r.hw,cents:reaisToCents(r.v),hoursTouched:r.ht,valueTouched:r.vt},hours),included:r.line.included},r.key,r);
  setRows(old=>[...proposalDraft(b as BookingDetail,p).map(d=>{const r=old.find(x=>x.line.id===d.id);return r?kept(r,d):rowOf(d,d.id!);}),
   ...old.filter(r=>r.line.id==null).map(r=>kept(r,{...r.line,hours,cents:r.line.quantity*hours*r.line.hourlyCents}))]);
 }
 const patch=(key:string,f:(r:Row)=>Row)=>setRows(rs=>rs.map(r=>r.key===key?f(r):r));
 /** Quantidade ou horas mudaram: o valor sugerido da linha acompanha (quantidade × horas × valor/hora gravado); o Comercial ainda ajusta o valor. */
 function edit(key:string,field:'q'|'h',value:string){
  patch(key,r=>{
   const n={...r,[field]:digits(value)};
   const q=whole(n.q),h=whole(n.h);
   const m=field==='h'?{...n,ht:true,hw:h}:n;
   return q!=null&&h!=null?{...m,v:centsToReais(q*h*r.line.hourlyCents),vt:false}:m;
  });
 }
 function include(){
  setPickError('');
  const o=options.find(x=>x.id===pick);
  if(!o)return;
  if(rows.some(r=>r.line.typeId===o.id)){setPickError(MSG_DUP);return;}
  const line:DraftLine={id:null,typeId:o.id,kind:'equipamento',name:o.name,origin:'novo',included:true,quantity:1,hours:ph,cents:ph*o.hourly_cents,hourlyCents:o.hourly_cents,todayCents:o.hourly_cents};
  setRows(rs=>[...rs,rowOf(line,`n${++seq.current}`)]);setPick('');
 }
 function useToday(){
  // Sem preço de hoje a linha fica como está (valor digitado incluído); com preço, o valor é recalculado por ele e ele passa a ser o valor/hora em uso.
  const now=todayPrices(typed,b as BookingDetail);
  setRows(rs=>rs.map((r,i)=>now[i]===typed[i]?r:{...r,line:{...r.line,hourlyCents:now[i].hourlyCents},v:centsToReais(now[i].cents),vt:true}));
  const without=rows.filter(r=>r.line.included&&(r.line.id?b.lines.find((l:R)=>l.id===r.line.id)?.today_hourly_cents:r.line.todayCents)==null).length;
  setTodayNote(without?`${without} ${without===1?'linha ficou':'linhas ficaram'} como estava: sem preço de hoje.`:'');
 }

 function submit(e:FormEvent){
  e.preventDefault();setError('');
  if(!period){setError(issue||'Informe o período.');return;}
  const lines:R[]=[],added:R[]=[];
  for(const r of rows){
   const l=r.line;
   if(!l.included){lines.push({id:l.id,included:false,quantity:l.quantity,hours:l.hours,cents:l.cents});continue;}
   const q=l.kind==='servico'?1:whole(r.q),h=l.kind==='servico'?ph:whole(r.h),c=reaisToCents(r.v);
   if(q==null||q<1||q>MAX_UNITS){setError(MSG_QTY);return;}
   if(h==null||h<1||h>ph){setError(MSG_HOURS);return;}
   if(c==null||c>MAX_CENTS){setError(MSG_VALUE);return;}
   if(l.id)lines.push({id:l.id,included:true,quantity:q,hours:h,cents:c});else added.push({typeId:l.typeId,quantity:q,hours:h,cents:c});
  }
  if(total==null||total>MAX_CENTS){setError('Informe o valor total em reais, por exemplo 6.000,00.');return;}
  onSend({proposedCents:total,proposalText:text,internalNote:note,period,lines,added});
 }

 const who=(l:DraftLine)=>l.origin==='comercial'?'incluído pelo Comercial':l.origin==='novo'?'novo nesta proposta':'';
 const asked=(l:DraftLine)=>{
  const o=b.lines.find((x:R)=>x.id===l.id);
  return o&&o.origin==='cliente'?(o.kind==='servico'?`pedido: ${o.hours} h`:`pedido: ${o.quantity} × ${o.hours} h`):'';
 };
 const todayOf=(l:DraftLine)=>l.id?b.lines.find((x:R)=>x.id===l.id)?.today_hourly_cents:l.todayCents;
 /** Valor/hora gravado no pedido (o de uma linha nova é o de hoje). `l.hourlyCents` é o em uso: muda com "Usar a tabela de hoje". */
 const recordedOf=(l:DraftLine):number=>l.id?b.lines.find((x:R)=>x.id===l.id)?.hourly_cents??l.hourlyCents:l.hourlyCents;
 const label=b.status==='em_validacao'?'Enviar proposta':'Enviar proposta revisada';
 const kept=totalText==null&&carry!==0;
 const erroTotal=totalText!=null&&total==null;

 return <form className="cm-form cm-pform" onSubmit={submit} noValidate>
  {b.status==='aceita'&&<div className="notice warn" role="status"><AlertTriangle size={17}/><span>{WARN_ACCEPTED}</span></div>}
  {init.fromProposal&&<div className="notice" role="note"><Info size={17}/><span>Revisão: o formulário abre com a proposta anterior (linhas, horas, valores, período e total). O que o cliente pediu continua em cada linha.</span></div>}
  <fieldset className="cm-pperiod"><legend>Período da proposta (São Paulo)</legend>
   <div className="form-grid">
    <Field label="Início *"><Input type="datetime-local" step={3600} required value={start} onChange={e=>changePeriod(e.target.value,end)}/></Field>
    <Field label="Fim *" hint={period?`${ph} ${ph===1?'hora':'horas'}${period.startsAt===b.starts_at&&period.endsAt===b.ends_at?' · igual ao período atual':' · muda o período do pedido'}`:undefined}><Input type="datetime-local" step={3600} required value={end} onChange={e=>changePeriod(start,e.target.value)}/></Field>
   </div>
   {issue&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{issue}</div>}
   <small>Mudar o período refaz a sugestão das linhas a partir do que o cliente pediu: serviço = horas do período; equipamento = o menor entre as horas pedidas e as do período.</small>
  </fieldset>

  <div className="cm-plhead"><b>Linhas da proposta</b>
   <Button type="button" variant="outline" onClick={useToday}><Tag size={15}/> Usar a tabela de hoje</Button>
  </div>
  {todayNote&&<small className="cm-muted" role="status">{todayNote}</small>}
  <ul className="cm-plines">{rows.map(r=>{
   const l=r.line,svc=l.kind==='servico',tag=who(l),req=asked(l),t=todayOf(l);
   return <li key={r.key} className={`cm-pline ${l.included?'':'off'}`}>
    <div className="cm-pl-head">
     <div className="cm-pl-name"><b>{l.name}</b>{tag&&<span className="n-badge muted">{tag}</span>}{!l.included&&<span className="n-badge warning">retirado da proposta</span>}</div>
     {svc?<small className="cm-muted">{MSG_SERVICE}</small>
      :l.included?<Button type="button" variant="outline" size="sm" onClick={()=>l.origin==='novo'?setRows(rs=>rs.filter(x=>x.key!==r.key)):patch(r.key,x=>({...x,line:{...x.line,included:false}}))}><X size={15}/> Tirar da proposta</Button>
      :<Button type="button" variant="outline" size="sm" onClick={()=>patch(r.key,x=>({...x,line:{...x.line,included:true}}))}><RotateCcw size={15}/> Voltar à proposta</Button>}
    </div>
    <div className="cm-pl-fields">
     <label><span>Quantidade</span>{svc?<output>1</output>:<Input inputMode="numeric" autoComplete="off" disabled={!l.included} value={r.q} aria-label={`Quantidade de ${l.name}`} aria-invalid={l.included&&(whole(r.q)==null||whole(r.q)!>MAX_UNITS||whole(r.q)===0)} onChange={e=>edit(r.key,'q',e.target.value)}/>}</label>
     <label><span>Horas</span>{svc?<output>{ph}</output>:<Input inputMode="numeric" autoComplete="off" disabled={!l.included} value={r.h} aria-label={`Horas de ${l.name}`} aria-invalid={l.included&&(whole(r.h)==null||whole(r.h)!>ph||whole(r.h)===0)} onChange={e=>edit(r.key,'h',e.target.value)}/>}</label>
     <label><span>Valor (R$)</span><Input inputMode="decimal" autoComplete="off" disabled={!l.included} value={r.v} aria-label={`Valor de ${l.name}`} aria-invalid={l.included&&reaisToCents(r.v)==null} onChange={e=>patch(r.key,x=>({...x,v:e.target.value,vt:true}))}/></label>
    </div>
    <small className="cm-pl-note">{[req,`gravado ${money(recordedOf(l))}/h`,l.hourlyCents!==recordedOf(l)?`em uso: ${money(l.hourlyCents)}/h (hoje)`:t==null?'Hoje: sem preço':t!==recordedOf(l)?`Hoje: ${money(t)}/h`:''].filter(Boolean).join(' · ')}</small>
   </li>;})}</ul>

  <div className="cm-padd">
   <Field label="Incluir equipamento" hint={options.length?'Tipos ativos com preço, com o valor/hora de hoje deste cliente.':'Nenhum tipo de equipamento com preço cadastrado.'}>
    <Choice value={pick} onChange={v=>{setPick(v);setPickError('');}} options={options.map(o=>({value:o.id,label:`${o.name} · ${money(o.hourly_cents)}/h`}))} placeholder="Escolha o tipo" disabled={!options.length}/>
   </Field>
   <Button type="button" variant="outline" disabled={!pick} onClick={include}><Plus size={15}/> Incluir equipamento</Button>
  </div>
  {pickError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{pickError}</div>}

  <div className="cm-totalbox">
   {prev&&<div className="cm-prevprop"><span>Proposta anterior: <b>{money(prev.totalCents)}</b>{prev.adjustCents!==0&&<> (ajuste <b>{signed(prev.adjustCents)}</b>)</>} · o total abaixo parte dela e acompanha as linhas.</span></div>}
   <div className="cm-calc"><span className="cm-eyebrow">Calculado para esta proposta</span><strong>{money(cmp.calculated)}</strong>
    <small>Quantidade × horas × valor/hora das linhas que ficam na proposta.</small>
    {cmp.sumDiffers&&<small>Soma das linhas: <b>{money(cmp.sum)}</b></small>}</div>
   <Field label="Valor total proposto (R$) *" hint={erroTotal?'Informe o valor em reais, por exemplo 6.000,00.':undefined}>
    <Input inputMode="decimal" autoComplete="off" required value={totalText??centsToReais(total)} aria-invalid={erroTotal} onChange={e=>setTotalText(e.target.value)}/>
   </Field>
   {(cmp.vsCalculated||(cmp.adjust!=null&&cmp.adjust!==0))&&<div className="cm-adjust" role="status"><span>
    {cmp.vsCalculated&&<>{cmp.vsCalculated.kind==='desconto'?'Desconto':'Acréscimo'} de <b>{money(cmp.vsCalculated.cents)}</b> sobre o calculado. </>}
    {cmp.adjust!=null&&cmp.adjust!==0&&<>Ajuste sobre as linhas: <b>{signed(cmp.adjust)}</b>; o cliente vê a linha de ajuste.</>}
    {kept&&<> Ajuste da proposta anterior mantido: <b>{signed(carry)}</b>.</>}</span>
    {cmp.adjust!=null&&cmp.adjust!==0&&<Button type="button" variant="outline" size="sm" onClick={()=>{setTotalText(null);setCarry(0);}}>Usar a soma das linhas</Button>}</div>}
  </div>
  <div className="cm-taxnote"><Info size={15}/><span>O cliente vê o valor com o aviso: “{TAX}”</span></div>
  <div className="form-grid">
   <Field label="Texto ao cliente" wide hint="Opcional. Aparece com o valor na proposta."><Textarea maxLength={1000} rows={3} value={text} onChange={e=>setText(e.target.value)}/></Field>
   <Field label="Nota interna" wide hint="Opcional. Só o Comercial vê. Use para justificar o ajuste."><Textarea maxLength={1000} rows={2} value={note} onChange={e=>setNote(e.target.value)}/></Field>
  </div>
  {(error||serverError)&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error||serverError}</div>}
  <div className="cm-form-foot"><Button type="submit" className="primary-action" disabled={saving}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Enviando…</>:<><Send size={15}/> {label}</>}</Button></div>
 </form>;
}
