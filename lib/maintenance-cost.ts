// Manutenção: horas paradas da corretiva para o lucro cessante. A hora em que duas paradas do mesmo equipamento se
// sobrepõem conta uma vez só e fica com a corretiva que congelou primeiro (a que foi concluída antes); quem congela
// depois desconta a união das já congeladas. Congelando nessa ordem, a soma das corretivas é exatamente a união das
// paradas do equipamento. Puro, sem banco: usado no servidor e na simulação.
import {hoursInJornada,type Interval,type Jornada} from './maintenance-jornada';

/** Parada de uma corretiva: início e fim (nulo enquanto aberta) como instantes ISO. */
export type Span={id:string,start:string,end:string|null};

const HOUR=3600000;

/** Horas de `own` que não estão cobertas pela união de `frozen` (as paradas já congeladas do mesmo equipamento; quem
 * chama escolhe quais entram). Parada aberta vai até `nowIso`. Arredonda em 2 casas. Com `jornada`, só contam as horas
 * dentro da janela diária da frota (hora de São Paulo); sem ela, são as 24 h do dia. */
export function exclusiveHours(own:Span,frozen:Span[],nowIso:string,jornada?:Jornada):number{
 const now=Date.parse(nowIso),start=Date.parse(own.start),end=own.end?Date.parse(own.end):now;
 if(!(end>start))return 0;
 const inside=frozen
  .map(o=>[Math.max(Date.parse(o.start),start),Math.min(o.end?Date.parse(o.end):now,end)] as const)
  .filter(([s,e])=>e>s)
  .sort((x,y)=>x[0]-y[0]);
 if(jornada){
  // Trechos de `own` fora da união das congeladas; a jornada recorta cada trecho por conta própria.
  const free:Interval[]=[];let cursor=start;
  for(const [s,e] of inside){if(s>cursor)free.push([cursor,s]);cursor=Math.max(cursor,e);}
  if(end>cursor)free.push([cursor,end]);
  return hoursInJornada(free,start,end,jornada);
 }
 // União dos trechos cobertos dentro da parada própria.
 let covered=0,from=0,to=0;
 for(const [s,e] of inside){
  if(to>from&&s<=to){to=Math.max(to,e);continue;}
  covered+=to-from;from=s;to=e;
 }
 covered+=to-from;
 return Math.round((end-start-covered)/HOUR*100)/100;
}

/** Lucro cessante em centavos: horas × valor/hora do tipo. Sem valor/hora, fica em branco (null). */
export function lostCents(hours:number,hourlyCents:number|null):number|null{
 return hourlyCents==null?null:Math.round(hours*hourlyCents);
}
