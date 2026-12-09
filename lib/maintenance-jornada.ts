// Manutenção: jornada da frota (janela diária em horário de São Paulo, todos os dias) e horas de parada recortadas por
// ela. A parada fora da janela (noite, madrugada) não gera lucro cessante. Puro, sem banco: servidor e simulação.
import {AppError} from './domain';
import {SP_OFFSET_HOURS} from './sp-date';

/** Janela diária em 'HH:MM' (São Paulo). `end` sempre depois de `start` (sem janela que vira a noite); aceita '24:00'. */
export type Jornada={start:string,end:string};
/** Intervalo em ms UTC, fim exclusivo. */
export type Interval=[number,number];

export const DEFAULT_JORNADA:Jornada={start:'08:00',end:'20:00'};

const HOUR=3600000,DAY=24*HOUR,MIN=60000;
const HHMM=/^(?:([01]\d|2[0-3]):([0-5]\d)|(24):(00))$/;

function minutesOf(v:unknown):number|null{
 const m=typeof v==='string'?HHMM.exec(v):null;
 return m?(m[3]?24*60:Number(m[1])*60+Number(m[2])):null;
}

/** Valida a jornada vinda de fora (config, corpo de requisição). */
export function jornadaOf(v:unknown):Jornada{
 const o=(typeof v==='object'&&v!==null?v:{}) as Record<string,unknown>;
 const s=minutesOf(o.start),e=minutesOf(o.end);
 if(s==null||e==null)throw new AppError('Jornada inválida: informe início e fim no formato HH:MM.');
 if(e<=s)throw new AppError('Jornada inválida: o fim deve ser depois do início.');
 return {start:o.start as string,end:o.end as string};
}

/** Ordena e junta intervalos que se tocam ou se sobrepõem. Não altera a entrada. */
export function union(list:Interval[]):Interval[]{
 const out:Interval[]=[];
 for(const [s,e] of [...list].filter(([s,e])=>e>s).sort((a,b)=>a[0]-b[0])){
  const last=out[out.length-1];
  if(last&&s<=last[1])last[1]=Math.max(last[1],e);else out.push([s,e]);
 }
 return out;
}

/** Janelas da jornada, uma por dia civil de São Paulo, recortadas por [fromMs,toMs). */
export function jornadaWindows(fromMs:number,toMs:number,j:Jornada):Interval[]{
 const s=minutesOf(j.start)!*MIN,e=minutesOf(j.end)!*MIN,off=SP_OFFSET_HOURS*HOUR,out:Interval[]=[];
 if(!(toMs>fromMs))return out;
 for(let day=Math.floor((fromMs-off)/DAY);day*DAY+off<toMs;day++){
  const a=Math.max(day*DAY+off+s,fromMs),b=Math.min(day*DAY+off+e,toMs);
  if(b>a)out.push([a,b]);
 }
 return out;
}

const round2=(ms:number)=>Math.round(ms/HOUR*100)/100;

/** Horas de jornada dentro de [fromMs,toMs). */
export function jornadaHours(fromMs:number,toMs:number,j:Jornada):number{
 return round2(jornadaWindows(fromMs,toMs,j).reduce((t,[a,b])=>t+b-a,0));
}

/** Horas da união de `list` que caem no período e dentro da jornada. Sobreposição conta uma vez. */
export function hoursInJornada(list:Interval[],fromMs:number,toMs:number,j:Jornada):number{
 let total=0;
 // Recorta cada intervalo pelo período antes de abrir as janelas: o custo cresce com a parada, não com o período.
 for(const [s,e] of union(list.map(([a,b])=>[Math.max(a,fromMs),Math.min(b,toMs)] as Interval)))
  for(const [a,b] of jornadaWindows(s,e,j))total+=b-a;
 return round2(total);
}
