// Notificações: fila dos pop-ups (um cartão por vez, desenho 7.4) e rótulos de tempo do cartão e do sino (7.5).
// Lógica pura, sem React e sem servidor: usada pela tela (`app/alerts.tsx`) e testada em `tests/alert-queue.test.ts`.
import type {AlertItem} from './alerts';

/** Cartão da fila: um aviso, o resumo "Você tem N avisos não lidos" ou o "e mais k avisos no sino" (os dois últimos abrem o sino). */
export type QCard={id:string;kind:'alert'|'summary'|'more';severity:AlertItem['severity'];item?:AlertItem;count?:number};
/** `shown`/`total`: "k de n" da rodada, ou seja, o que entrou desde que a fila ficou vazia. `seen`: ids de avisos novos já enfileirados (o poll repete até 60 s). */
export type Queue={current:QCard|null;waiting:QCard[];shown:number;total:number;seen:string[]};

export const emptyQueue=():Queue=>({current:null,waiting:[],shown:0,total:0,seen:[]});
export const SUMMARY_ID='resumo',MORE_ID='mais';

const card=(item:AlertItem):QCard=>({id:item.id,kind:'alert',severity:item.severity,item});
/** Cartões do fim da fila (resumo e "e mais k"): nunca passam à frente de um aviso. */
const isSummary=(c:QCard)=>c.kind!=='alert';

/** Põe um cartão na espera: o crítico vai depois dos críticos que já esperam e antes dos demais; os outros, no fim, mas antes do resumo. */
function place(waiting:QCard[],c:QCard):QCard[]{
 const list=[...waiting];
 if(isSummary(c)){if(!list.some(w=>w.id===c.id))list.push(c);return list;}
 const firstOther=list.findIndex(w=>w.severity!=='critico'||isSummary(w));
 const summary=list.findIndex(isSummary);
 const at=c.severity==='critico'?(firstOther<0?list.length:firstOther):(summary<0?list.length:summary);
 list.splice(at,0,c);
 return list;
}

/**
 * Avisos novos (deduplicados por id contra tudo o que já entrou) e lembretes (deduplicados só contra a fila de agora: um lembrete
 * já mostrado antes volta); `unreadRest` > 0 acrescenta o resumo no fim; `more` > 0 (avisos novos que o poll cortou) acrescenta "e mais k avisos no sino" no fim.
 * O primeiro cartão com a fila vazia vira o da vez.
 */
export function enqueue(q:Queue,news:AlertItem[],remind:AlertItem[],unreadRest=0,more=0):Queue{
 let cur=q.current,waiting=q.waiting,total=q.total,shown=q.shown;
 const seen=new Set(q.seen),inQueue=()=>new Set([cur?.id,...waiting.map(w=>w.id)]);
 if(!cur&&!waiting.length){total=0;shown=0;}
 const add=(c:QCard)=>{
  if(!cur){cur=c;shown+=1;}else waiting=place(waiting,c);
  total+=1;
 };
 for(const it of news){if(seen.has(it.id))continue;seen.add(it.id);add(card(it));}
 for(const it of remind){if(inQueue().has(it.id))continue;seen.add(it.id);add(card(it));}
 if(unreadRest>0&&!inQueue().has(SUMMARY_ID))add({id:SUMMARY_ID,kind:'summary',severity:'info',count:unreadRest});
 if(more>0&&!inQueue().has(MORE_ID))add({id:MORE_ID,kind:'more',severity:'info',count:more});
 return {current:cur,waiting,shown,total,seen:[...seen]};
}

/** Fecha o cartão da vez e traz o próximo; sem próximo, a rodada termina (o contador volta a zero). */
export function advance(q:Queue):Queue{
 const [next,...rest]=q.waiting;
 if(!next)return {...q,current:null,waiting:[],shown:0,total:0};
 return {...q,current:next,waiting:rest,shown:q.shown+1};
}

/** "Pular": dispensa o cartão da vez e o resto da fila (os avisos continuam no sino). */
export const skipAll=(q:Queue):Queue=>({...q,current:null,waiting:[],shown:0,total:0});

const TZ='America/Sao_Paulo';
const part=(d:Date,o:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,hourCycle:'h23',...o}).format(d);
const day=(d:Date)=>part(d,{year:'numeric',month:'2-digit',day:'2-digit'});
const hm=(d:Date)=>part(d,{hour:'2-digit',minute:'2-digit'});
const dm=(d:Date)=>part(d,{day:'2-digit',month:'2-digit'});

/** "agora", "há 5 min", "há 2 h" (até 3 h), "hoje 08:00", "ontem 14:20", "09/12 14:20" (horário de Brasília). */
export function ageLabel(iso:string,now=new Date()):string{
 const d=new Date(iso),min=Math.floor((now.getTime()-d.getTime())/60000);
 if(min<1)return 'agora';
 if(min<60)return `há ${min} min`;
 if(min<180)return `há ${Math.floor(min/60)} h`;
 if(day(d)===day(now))return 'hoje '+hm(d);
 if(day(d)===day(new Date(now.getTime()-86400000)))return 'ontem '+hm(d);
 return dm(d)+' '+hm(d);
}
/** O "desde" do lembrete: só a hora se o aviso é de hoje; senão dia/mês e hora. */
export const sinceLabel=(iso:string,now=new Date()):string=>{const d=new Date(iso);return day(d)===day(now)?hm(d):dm(d)+' '+hm(d);};
/** Selo do sino: "" sem não lidos, o número até 9 e "9+" acima. */
export const badgeLabel=(n:number):string=>n<=0?'':n>9?'9+':String(n);
