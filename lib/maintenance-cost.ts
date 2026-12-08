// Manutenção: horas paradas da corretiva para o lucro cessante. A hora em que duas paradas do mesmo equipamento se
// sobrepõem conta uma vez só e fica com a parada anterior; assim a soma das corretivas bate com o total do
// equipamento. Puro, sem banco: usado no servidor e na simulação.

/** Parada de uma corretiva: início e fim (nulo enquanto aberta) como instantes ISO. */
export type Span={id:string,start:string,end:string|null};

const HOUR=3600000;

/** Horas de `own` que não estão cobertas pela união das paradas anteriores em `others`. Uma parada é anterior
 * quando começa antes, ou no mesmo instante com id menor. Parada aberta vai até `nowIso`. Arredonda em 2 casas. */
export function exclusiveHours(own:Span,others:Span[],nowIso:string):number{
 const now=Date.parse(nowIso),start=Date.parse(own.start),end=own.end?Date.parse(own.end):now;
 if(!(end>start))return 0;
 const prior=others
  .filter(o=>{const s=Date.parse(o.start);return o.id!==own.id&&(s<start||(s===start&&o.id<own.id));})
  .map(o=>[Math.max(Date.parse(o.start),start),Math.min(o.end?Date.parse(o.end):now,end)] as const)
  .filter(([s,e])=>e>s)
  .sort((x,y)=>x[0]-y[0]);
 // União dos trechos cobertos dentro da parada própria.
 let covered=0,from=0,to=0;
 for(const [s,e] of prior){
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
