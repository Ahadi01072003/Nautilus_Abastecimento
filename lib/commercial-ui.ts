// Comercial: valores em R$, linha de preço, período de bloqueio e posição na grade de ocupação.
// Sem dependências de servidor: usado nas telas e nos testes. A conversão de horário é a de lib/agenda-time.
import {cellMs,addDays,spCell,shortDate} from './agenda-time';
import {periodHoursOf} from './booking-lines';
import type {Stretch} from './booking-conflicts';

const HOUR=3600000,DAY=24*HOUR;
const BRL=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});

/** "R$ 1.500,00" (valores sem impostos); null vira "—". */
export const money=(cents:number|null|undefined)=>cents==null?'—':BRL.format(cents/100);

/** Valor em reais digitado ("1.500,00", "1500,5", "1500.50", "1.500" ou "1500") → centavos; null se inválido. */
export function reaisToCents(input:string):number|null{
 let s=input.replace(/\s|R\$/g,'');
 if(!s)return null;
 if(s.includes(','))s=s.replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.');
 else if(/^\d{1,3}(\.\d{3})+$/.test(s))s=s.replace(/\./g,'');
 if(!/^\d+(\.\d{1,2})?$/.test(s))return null;
 const cents=Math.round(Number(s)*100);
 return Number.isSafeInteger(cents)?cents:null;
}
/** Valor/hora do tipo de equipamento como a Manutenção e os Cadastros mostram (só leitura): o preço Spot, definido no Comercial.
 * Espaços comuns (sem o espaço fixo do Intl), para o texto bater com o dos avisos. */
export const hourlyReadLine=(cents:number|null|undefined)=>cents==null?'Sem preço · definido pelo Comercial':`${money(cents).replace(/\s/g,' ')}/h · preço Spot, definido pelo Comercial`;

/** Centavos → texto do campo em reais ("1500,50"). */
export const centsToReais=(cents:number|null|undefined)=>cents==null?'':(cents/100).toFixed(2).replace('.',',');

/** "4 h × R$ 1.500,00 = R$ 6.000,00" (horas inteiras × valor/hora gravado no envio). */
export const priceLine=(hours:number,hourlyCents:number)=>`${hours} h × ${money(hourlyCents)} = ${money(hours*hourlyCents)}`;

/** Bloqueio: início e fim em horas cheias de São Paulo (fim exclusivo) → instantes ISO; null se vazio ou fim ≤ início. */
export function blockPeriod(startDate:string,startHour:number,endDate:string,endHour:number):{startsAt:string;endsAt:string}|null{
 const re=/^\d{4}-\d{2}-\d{2}$/;
 if(!re.test(startDate)||!re.test(endDate))return null;
 const s=cellMs(startDate,startHour),e=cellMs(endDate,endHour);
 if(!Number.isFinite(s)||!Number.isFinite(e)||e<=s)return null;
 return {startsAt:new Date(s).toISOString(),endsAt:new Date(e).toISOString()};
}

/** Janela de 7 dias da grade de ocupação, da 00h de São Paulo de `from`. */
export type Week={from:string;startMs:number;endMs:number;days:string[]};
export function weekWindow(from:string,days=7):Week{
 const startMs=cellMs(from,0);
 return {from,startMs,endMs:startMs+days*DAY,days:Array.from({length:days},(_,i)=>addDays(from,i))};
}
/** Posição de um período na janela, em fração da largura (0 a 1); null se fica fora. */
export function placeBar(w:Week,startsAt:string,endsAt:string):{left:number;width:number;clipStart:boolean;clipEnd:boolean}|null{
 const s=Date.parse(startsAt),e=Date.parse(endsAt),span=w.endMs-w.startMs;
 if(!(e>w.startMs&&s<w.endMs))return null;
 const a=Math.max(s,w.startMs),b=Math.min(e,w.endMs);
 return {left:(a-w.startMs)/span,width:(b-a)/span,clipStart:s<w.startMs,clipEnd:e>w.endMs};
}
export const HOURS_PER_WEEK=7*24;

/** Opções do tipo de atividade no formulário do serviço: os tipos ativos e, se o tipo atual do serviço estiver
 *  inativo (ou nem vier na lista), ele também, marcado como inativo, para o seletor não ficar sem a opção escolhida. */
export type ServiceType={id:string;code:string;name:string;active:number};
export function serviceTypeOptions(types:ServiceType[],currentId:string):{value:string;label:string}[]{
 const label=(t:ServiceType)=>`${t.code} · ${t.name}`;
 const options=types.filter(t=>t.active===1).map(t=>({value:t.id,label:label(t)}));
 if(currentId&&!options.some(o=>o.value===currentId)){
  const t=types.find(x=>x.id===currentId);
  options.push({value:currentId,label:t?`${label(t)} (inativo)`:'Tipo inativo'});
 }
 return options;
}

// ---------------------------------------------------------------- Proposta por linha (Comercial › Pedidos)

/** Linha do rascunho da proposta. `origin`: do pedido do cliente, incluída pelo Comercial numa proposta anterior ou nova (ainda sem id).
 * `hourlyCents` é o valor/hora gravado (o da linha); `todayCents` o valor/hora de hoje do cliente (nulo: sem preço de hoje). */
export type DraftLine={id:string|null;typeId:string|null;kind:'servico'|'equipamento';name:string;origin:'cliente'|'comercial'|'novo';included:boolean;
 quantity:number;hours:number;cents:number;hourlyCents:number;todayCents:number|null};
export type BookingDetail={starts_at:string;ends_at:string;proposal_version?:number;proposed_cents?:number|null;computed_cents?:number;lines:{id:string;kind:'servico'|'equipamento';origin:'cliente'|'comercial';equipment_type_id:string|null;type_name:string|null;
 quantity:number;hours:number;hourly_cents:number;computed_cents:number;in_proposal:number;today_hourly_cents:number|null;proposed_quantity:number|null;proposed_hours:number|null;proposed_cents:number|null}[]};

const lineValue=(quantity:number,hours:number,hourlyCents:number)=>quantity*hours*hourlyCents;

/** Rascunho por linha para o período (spec §6.5). Base `pedido` (padrão: primeira proposta e mudança de período): sempre a partir do pedido original do cliente;
 * serviço = horas do período; equipamento = o menor entre as horas que o cliente pediu e as do período; valor = quantidade × horas × valor/hora gravado.
 * Toda linha do cliente entra na proposta. A linha que o Comercial incluiu antes não tem original: parte da própria proposta e mantém o valor proposto
 * enquanto quantidade e horas não mudam. Base `proposta` (revisão, `proposal_version>0`): cada linha como estava na proposta anterior (in_proposal,
 * quantidade, horas e valor propostos); a do cliente que ficou de fora volta desmarcada, com o que o cliente pediu. A ordem é a do pedido. */
export function proposalDraft(detail:BookingDetail,period:{startsAt:string;endsAt:string},base:'pedido'|'proposta'='pedido'):DraftLine[]{
 const ph=periodHoursOf(period.startsAt,period.endsAt);
 const fromProposal=base==='proposta'&&(detail.proposal_version??0)>0;
 return detail.lines.map(l=>{
  const comercial=l.origin==='comercial';
  const out=fromProposal&&l.in_proposal!==1;   // fora da proposta anterior: mostra o pedido do cliente, desmarcada
  const useProposal=(comercial||fromProposal)&&!out;
  const quantity=l.kind==='servico'?1:useProposal?(l.proposed_quantity??l.quantity):l.quantity;
  const asked=useProposal?(l.proposed_hours??l.hours):l.hours;
  const hours=l.kind==='servico'?ph:Math.max(1,Math.min(asked,ph));
  const cents=useProposal&&l.proposed_cents!=null&&hours===asked&&quantity===(l.proposed_quantity??l.quantity)?l.proposed_cents:lineValue(quantity,hours,l.hourly_cents);
  return {id:l.id,typeId:l.equipment_type_id,kind:l.kind,name:l.kind==='servico'?'Serviço':l.type_name||'Equipamento',origin:l.origin,included:!out,quantity,hours,cents,hourlyCents:l.hourly_cents,todayCents:l.today_hourly_cents};
 });
}

/** Com o que a tela da proposta abre: revisão (já teve proposta) parte do período proposto ainda pendente (senão o atual), da proposta anterior e do total
 * proposto; a primeira proposta parte do pedido original, sem total. */
export function revisionStart(detail:Pick<BookingDetail,'starts_at'|'ends_at'|'proposal_version'|'proposed_cents'>&{proposed_starts_at?:string|null;proposed_ends_at?:string|null}):
 {period:{startsAt:string;endsAt:string};fromProposal:boolean;totalCents:number|null}{
 const fromProposal=(detail.proposal_version??0)>0;
 const moved=fromProposal&&detail.proposed_starts_at&&detail.proposed_ends_at;
 return {period:moved?{startsAt:detail.proposed_starts_at!,endsAt:detail.proposed_ends_at!}:{startsAt:detail.starts_at,endsAt:detail.ends_at},fromProposal,
  totalCents:fromProposal&&detail.proposed_cents!=null?detail.proposed_cents:null};
}

/** Troca o valor das linhas pelo de hoje (quantidade × horas × valor/hora de hoje) onde há preço de hoje; o valor/hora em uso passa a ser o de hoje.
 * Sem preço de hoje a linha fica exatamente como está (inclusive o valor digitado). */
export function todayPrices(lines:DraftLine[],detail:Pick<BookingDetail,'lines'>):DraftLine[]{
 const today=new Map(detail.lines.map(l=>[l.id,l.today_hourly_cents]));
 return lines.map(l=>{
  const t=l.id!=null&&today.has(l.id)?today.get(l.id)!:l.todayCents;
  return t==null?l:{...l,cents:lineValue(l.quantity,l.hours,t),hourlyCents:t};
 });
}

/** Soma das linhas que ficam na proposta. */
export const draftTotal=(lines:DraftLine[])=>lines.reduce((a,l)=>l.included?a+l.cents:a,0);
/** "Calculado para esta proposta" (§6.5): Σ quantidade × horas × valor/hora em uso das linhas que ficam na proposta. */
export const calculatedTotal=(lines:DraftLine[])=>lines.reduce((a,l)=>l.included?a+lineValue(l.quantity,l.hours,l.hourlyCents):a,0);
/** O total proposto contra o calculado (desconto se abaixo, acréscimo se acima) e contra a soma dos valores das linhas (o ajuste que o cliente vê).
 * `total` nulo: campo inválido, sem comparação. */
export function proposalCompare(lines:DraftLine[],total:number|null):{calculated:number;sum:number;sumDiffers:boolean;total:number|null;vsCalculated:{kind:'desconto'|'acréscimo';cents:number}|null;adjust:number|null}{
 const calculated=calculatedTotal(lines),sum=draftTotal(lines);
 const d=total==null?0:total-calculated;
 return {calculated,sum,sumDiffers:sum!==calculated,total,vsCalculated:d===0?null:{kind:d<0?'desconto':'acréscimo',cents:Math.abs(d)},adjust:total==null?null:total-sum};
}

/** Período curto: "15/12 13h–17h" (fim à meia-noite é 24h; fim em outro dia mostra a data). */
export function shortPeriod(p:{startsAt:string;endsAt:string}):string{
 const s=spCell(p.startsAt),e=spCell(p.endsAt),h=(n:number)=>String(n).padStart(2,'0')+'h';
 const midnight=e.hour===0&&e.date===addDays(s.date,1);
 return `${shortDate(s.date)} ${h(s.hour)}–${e.date===s.date?h(e.hour):midnight?'24h':`${shortDate(e.date)} ${h(e.hour)}`}`;
}

/** Aviso do horário pedido pelo cliente quando o atual é outro (depois do aceite de um horário proposto): "Horário pedido: de X para Y." Vazio se igual ou ausente. */
export function requestedPeriodNote(asked:{startsAt:string|null;endsAt:string|null},now:{startsAt:string;endsAt:string}):string{
 if(!asked.startsAt||!asked.endsAt||(asked.startsAt===now.startsAt&&asked.endsAt===now.endsAt))return '';
 return `Horário pedido: de ${shortPeriod({startsAt:asked.startsAt,endsAt:asked.endsAt})} para ${shortPeriod(now)}.`;
}

/** Trecho do conflito em texto: "15/12 13h–15h · 3 pedidos para 1 berço livre (1 de 2 já ocupado)". Berços livres = capacidade − ocupados. */
export function conflictSummary(worst:Stretch,state:'conflito'|'simultaneo'):string{
 const when=shortPeriod({startsAt:new Date(worst.startsMs).toISOString(),endsAt:new Date(worst.endsMs).toISOString()});
 const free=Math.max(0,worst.capacity-worst.occupied),r=worst.requests;
 const berths=free===0?'nenhum berço livre':`${free} ${free===1?'berço livre':'berços livres'}`;
 const busy=worst.occupied>0?` (${worst.occupied} de ${worst.capacity} já ${worst.occupied===1?'ocupado':'ocupados'})`:'';
 return state==='conflito'
  ?`${when} · ${r} ${r===1?'pedido':'pedidos'} para ${berths}${busy}`
  :`${when} · ${r} pedidos no mesmo horário, cabem em ${berths}${busy}`;
}

/** Proposta anterior de uma revisão: o total proposto e o ajuste sobre as linhas (total proposto − soma das linhas que estavam na proposta;
 * sem linhas, o calculado do pedido). Nulo se o pedido ainda não teve proposta. */
export function previousProposal(detail:Pick<BookingDetail,'lines'|'proposal_version'|'proposed_cents'|'computed_cents'>):{totalCents:number;adjustCents:number}|null{
 if(!(detail.proposal_version&&detail.proposal_version>0)||detail.proposed_cents==null)return null;
 const base=detail.lines.length?detail.lines.filter(l=>l.in_proposal===1).reduce((a,l)=>a+(l.proposed_cents??0),0):detail.computed_cents??0;
 return {totalCents:detail.proposed_cents,adjustCents:detail.proposed_cents-base};
}

/** Total da revisão enquanto o Comercial não digitou um: a soma das linhas que ficam na proposta mais o ajuste da proposta anterior mantido
 * (`previousProposal().adjustCents`). Ao abrir é o total anterior; tirar uma linha baixa o preço pelo valor dela e mantém o desconto.
 * "Usar a soma das linhas" zera o ajuste mantido (total = soma). Primeira proposta: ajuste 0, total = soma. */
export const revisionTotal=(lines:DraftLine[],carriedAdjust:number)=>draftTotal(lines)+carriedAdjust;

/** Linha do cliente que a proposta anterior já mexeu (quantidade, horas ou valor diferentes do pedido) abre como mexida: mudar o período mantém a quantidade
 * e o valor e só corta as horas, como nas linhas que o Comercial incluiu. Nulo: a linha segue a sugestão (sem diferença, fora da proposta ou não é do cliente). */
export function openedTouched(line:DraftLine,detail:Pick<BookingDetail,'lines'>):{ht:boolean;vt:boolean;hw:number|null}|null{
 const o=detail.lines.find(x=>x.id===line.id);
 if(!o||o.origin!=='cliente'||!line.included)return null;
 const ht=line.kind==='equipamento'&&line.hours!==o.hours;
 const vt=line.cents!==lineValue(o.quantity,o.hours,o.hourly_cents);
 return ht||vt?{ht,vt,hw:ht?line.hours:null}:null;
}

/** O que o Comercial digitou numa linha antes de mudar o período: `hours` é o que ele quer (sem o corte do período). */
export type LineEdit={quantity:number|null;hours:number|null;cents:number|null;hoursTouched:boolean;valueTouched:boolean};
/** Linha depois de mudar o período. `fresh` é a sugestão da linha para o novo período (de `proposalDraft`, ou a linha nova com as horas do período).
 * Quantidade e valor digitados ficam; as horas digitadas só são cortadas no máximo do novo período; o que o Comercial não tocou segue a sugestão
 * (horas e valor, este recalculado quando quantidade ou horas mudam). Serviço não tem quantidade nem horas editáveis. */
export function keepEdits(fresh:DraftLine,edit:LineEdit|undefined,periodHours:number):DraftLine{
 if(!edit||fresh.kind==='servico')return edit?.valueTouched&&edit.cents!=null?{...fresh,cents:edit.cents}:fresh;
 const quantity=edit.quantity!=null&&edit.quantity>=1?edit.quantity:fresh.quantity;
 const hours=edit.hoursTouched&&edit.hours!=null&&edit.hours>=1?Math.min(edit.hours,periodHours):fresh.hours;
 const cents=edit.valueTouched&&edit.cents!=null?edit.cents:quantity===fresh.quantity&&hours===fresh.hours?fresh.cents:lineValue(quantity,hours,fresh.hourlyCents);
 return {...fresh,quantity,hours,cents};
}
