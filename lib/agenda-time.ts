// Agenda do portal: conversão entre as células da grade (data civil e hora de São Paulo) e instantes ISO (UTC),
// na mesma conta do servidor (lib/berths.ts): a hora h da data D começa em D h:00 de São Paulo.
// Sem dependências de servidor: usada nas telas e nos testes.
import {SP_OFFSET_HOURS} from './sp-date';

const HOUR=3600000,DAY=24*HOUR;
/** Horizonte da agenda: hoje e os 89 dias seguintes (90 dias). */
export const HORIZON_DAYS=90;

/** Uma hora da grade: data civil de São Paulo (AAAA-MM-DD) e hora de 0 a 23. */
export type Cell={date:string;hour:number};
/** Período em instantes ISO (UTC), hora cheia, fim exclusivo. */
export type Period={startsAt:string;endsAt:string};
/** Disponibilidade de um dia, como a API devolve: free[h] para a hora h de São Paulo. */
export type DayFree={date:string;free:boolean[]};

const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
function ymd(date:string):[number,number,number]{
 if(!DATE_RE.test(date))throw new Error('Data inválida: '+date);
 const [y,m,d]=date.split('-').map(Number);
 return [y,m,d];
}
const isoOf=(ms:number)=>new Date(ms).toISOString();

/** Instante (ms) do início da hora `hour` da data `date` em São Paulo. hour=24 é a 00h do dia seguinte. */
export function cellMs(date:string,hour:number):number{
 const [y,m,d]=ymd(date);
 return Date.UTC(y,m-1,d,hour+SP_OFFSET_HOURS);
}
/** Início da célula em ISO (UTC). */
export const cellStart=(c:Cell)=>isoOf(cellMs(c.date,c.hour));
/** Data e hora de São Paulo de um instante (ISO ou ms). */
export function spCell(at:string|number):Cell{
 const ms=typeof at==='number'?at:Date.parse(at);
 const t=new Date(ms-SP_OFFSET_HOURS*HOUR);
 return {date:t.toISOString().slice(0,10),hour:t.getUTCHours()};
}
export function addDays(date:string,n:number):string{
 const [y,m,d]=ymd(date);
 return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10);
}
export function daysBetween(a:string,b:string):number{
 const [y1,m1,d1]=ymd(a),[y2,m2,d2]=ymd(b);
 return Math.round((Date.UTC(y2,m2-1,d2)-Date.UTC(y1,m1-1,d1))/DAY);
}

/** Período de duas células clicadas, em qualquer ordem, as duas inclusive:
 *  início às HH:00 da primeira e fim às HH:00 da hora seguinte à última (pode cair no dia seguinte). */
export function periodOf(a:Cell,b:Cell):Period{
 let s=cellMs(a.date,a.hour),e=cellMs(b.date,b.hour);
 if(e<s)[s,e]=[e,s];
 return {startsAt:isoOf(s),endsAt:isoOf(e+HOUR)};
}
export function inPeriod(c:Cell,p:Period|null):boolean{
 if(!p)return false;
 const t=cellMs(c.date,c.hour);
 return t>=Date.parse(p.startsAt)&&t<Date.parse(p.endsAt);
}
export const periodHours=(p:Period)=>Math.round((Date.parse(p.endsAt)-Date.parse(p.startsAt))/HOUR);
/** As células (horas) de um período, em ordem. */
export function periodCells(p:Period):Cell[]{
 const out:Cell[]=[],end=Date.parse(p.endsAt);
 for(let t=Date.parse(p.startsAt);t<end;t+=HOUR)out.push(spCell(t));
 return out;
}

/** Situação de um período diante da disponibilidade conhecida:
 *  'livre' (toda hora verde), 'ocupado' (alguma hora fora do prazo: passada, em andamento ou além do horizonte) ou 'pendente' (algum dia ainda não carregado). */
export function periodStatus(p:Period,days:readonly DayFree[]):'livre'|'ocupado'|'pendente'{
 const byDate=new Map(days.map(d=>[d.date,d.free]));
 let pending=false;
 for(const c of periodCells(p)){
  const free=byDate.get(c.date);
  if(!free){pending=true;continue;}
  if(free[c.hour]!==true)return 'ocupado';
 }
 return pending?'pendente':'livre';
}
/** Datas do período ausentes da disponibilidade conhecida. */
export function missingDates(p:Period,days:readonly DayFree[]):string[]{
 const known=new Set(days.map(d=>d.date)),out:string[]=[];
 for(const c of periodCells(p))if(!known.has(c.date)&&!out.includes(c.date))out.push(c.date);
 return out;
}

/** Primeiro dia de um bloco de `columns` dias, dentro do horizonte: de hoje até hoje+89 no último dia do bloco. */
export function clampFrom(from:string,columns:number,today:string):string{
 const last=addDays(today,HORIZON_DAYS-Math.max(1,columns));
 if(daysBetween(today,from)<0)return today;
 if(daysBetween(last,from)>0)return daysBetween(today,last)<0?today:last;
 return from;
}

const WEEKDAYS=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
export function weekday(date:string):string{
 const [y,m,d]=ymd(date);
 return WEEKDAYS[new Date(Date.UTC(y,m-1,d)).getUTCDay()];
}
/** "07/12" */
export const shortDate=(date:string)=>`${date.slice(8,10)}/${date.slice(5,7)}`;
/** "Seg 07/12" */
export const dayLabel=(date:string)=>`${weekday(date)} ${shortDate(date)}`;
/** "08:00" */
export const hourLabel=(h:number)=>String(h).padStart(2,'0')+':00';

/** Período em São Paulo, fim exclusivo: "Seg 07/12, das 08:00 às 12:00", "Seg 07/12, das 20:00 às 24:00"
 *  ou "Seg 07/12, 22:00 até Ter 08/12, 06:00". */
export function periodLabel(p:Period):string{
 const s=spCell(p.startsAt),e=spCell(p.endsAt);
 if(e.date===s.date)return `${dayLabel(s.date)}, das ${hourLabel(s.hour)} às ${hourLabel(e.hour)}`;
 if(e.hour===0&&e.date===addDays(s.date,1))return `${dayLabel(s.date)}, das ${hourLabel(s.hour)} às 24:00`;
 return `${dayLabel(s.date)}, ${hourLabel(s.hour)} até ${dayLabel(e.date)}, ${hourLabel(e.hour)}`;
}
/** Número da OS como no resto do sistema: "OS 001234". */
export const osLabel=(n:number)=>'OS '+String(n).padStart(6,'0');
