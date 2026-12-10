// Comercial: valores em R$, linha de preço, período de bloqueio e posição na grade de ocupação.
// Sem dependências de servidor: usado nas telas e nos testes. A conversão de horário é a de lib/agenda-time.
import {cellMs,addDays} from './agenda-time';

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
