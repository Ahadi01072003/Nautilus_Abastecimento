// Manutenção: fórmulas dos indicadores (seção 7.2 do desenho) e intervalos do gráfico (7.3). Funções puras, sem banco e
// sem Node: o servidor calcula um Block por equipamento e a tela soma os que estiverem no filtro com sumBlocks.

/** Horas de operação da confiabilidade: a chance de passar este tempo sem falhar. */
export const RELIABILITY_HOURS=12;
/** Menos falhas que isso no período: MTBF, MTTR e confiabilidade são número bruto, sem variação. */
export const SMALL_SAMPLE=3;
/** Tamanho máximo do período, em dias. */
export const MAX_DAYS=366;

/** Números de um equipamento no período. `opH` nulo = sem horímetro; `downPrevH` já exclui o que a corretiva cobre. */
export type Block={jornadaH:number,opH:number|null,opNoAdvance:boolean,opInconsistent:boolean,lastReadingAt:string|null,failures:number,noStop:number,repairH:number,repairN:number,openStops:number,downCorrH:number,downPrevH:number,partsCents:number,laborCents:number,lostCents:number,noCost:number,noHourly:boolean,inCourse:number};

export function emptyBlock():Block{
  return {jornadaH:0,opH:null,opNoAdvance:false,opInconsistent:false,lastReadingAt:null,failures:0,noStop:0,repairH:0,repairN:0,openStops:0,downCorrH:0,downPrevH:0,partsCents:0,laborCents:0,lostCents:0,noCost:0,noHourly:false,inCourse:0};
}

/** Soma de blocos. Os `valid*` só somam equipamento com horímetro e leitura consistente. */
export type Totals={jornadaH:number,opH:number,failures:number,noStop:number,repairH:number,repairN:number,openStops:number,downCorrH:number,downPrevH:number,partsCents:number,laborCents:number,lostCents:number,noCost:number,noHourly:number,inCourse:number,validOpH:number,validFailures:number,validJornadaH:number,validDownH:number,noMeter:number,inconsistent:number};

export function sumBlocks(list:Block[]):Totals{
  const t:Totals={jornadaH:0,opH:0,failures:0,noStop:0,repairH:0,repairN:0,openStops:0,downCorrH:0,downPrevH:0,partsCents:0,laborCents:0,lostCents:0,noCost:0,noHourly:0,inCourse:0,validOpH:0,validFailures:0,validJornadaH:0,validDownH:0,noMeter:0,inconsistent:0};
  for(const b of list){
    t.jornadaH+=b.jornadaH;t.failures+=b.failures;t.noStop+=b.noStop;t.repairH+=b.repairH;t.repairN+=b.repairN;t.openStops+=b.openStops;
    t.downCorrH+=b.downCorrH;t.downPrevH+=b.downPrevH;t.partsCents+=b.partsCents;t.laborCents+=b.laborCents;t.lostCents+=b.lostCents;
    t.noCost+=b.noCost;t.inCourse+=b.inCourse;if(b.noHourly)t.noHourly++;
    if(b.opH!=null)t.opH+=b.opH;
    if(b.opInconsistent)t.inconsistent++;
    if(b.opH==null&&b.failures>0)t.noMeter++;
    if(b.opH!=null&&!b.opInconsistent){t.validOpH+=b.opH;t.validFailures+=b.failures;t.validJornadaH+=b.jornadaH;t.validDownH+=b.downCorrH+b.downPrevH;}
  }
  return t;
}

export type Kpis={availability:number|null,mtbf:number|null,mttr:number|null,reliability:number|null,utilization:number|null,valueCents:number,failures:number,smallSample:boolean};

export function kpisOf(t:Totals):Kpis{
  const mtbf=t.validFailures>0?t.validOpH/t.validFailures:null;
  const avail=t.validJornadaH-t.validDownH;
  return {
    availability:t.jornadaH>0?(t.jornadaH-t.downCorrH-t.downPrevH)/t.jornadaH:null,
    mtbf,
    mttr:t.repairN>0?t.repairH/t.repairN:null,
    reliability:mtbf==null?null:Math.exp(-RELIABILITY_HOURS/mtbf),
    utilization:avail>0?t.validOpH/avail:null,
    valueCents:t.partsCents+t.laborCents+t.lostCents,
    failures:t.failures,
    smallSample:t.validFailures<SMALL_SAMPLE,
  };
}

/** Texto sob a utilização: os casos sem número (jornada que ainda não começou, parado o período todo, leitura inconsistente, sem
 * horímetro, sem operação) e o aviso de acima de 100%. */
export function utilSub(t:Totals,util:number|null):string{
  if(util==null){
    if(t.jornadaH<=0)return 'jornada ainda não começou';
    if(t.validJornadaH>0)return 'parado o período todo';
    return t.inconsistent>0?'leitura inconsistente':'sem horímetro no período';
  }
  if(t.validOpH===0)return 'sem operação no período';
  return util>1?'operou fora da jornada: acima de 100% das horas em que estava disponível':'das horas em que estava disponível na jornada';
}

/** Amostra pequena (spec 9): menos de SMALL_SAMPLE falhas válidas no período atual ou no anterior. Anterior nulo: vale só o atual. */
export function smallSampleOf(cur:Totals,prev:Totals|null):boolean{
  return cur.validFailures<SMALL_SAMPLE||(prev!=null&&prev.validFailures<SMALL_SAMPLE);
}

/** Variação percentual inteira contra o período anterior. Nula sem base (anterior nulo ou 0) ou sem valor atual. A palavra sai do pct arredondado; pct 0 é 'igual'. */
export function variation(cur:number|null,prev:number|null,better:'up'|'down'):{pct:number,word:'melhor'|'pior'|'igual'}|null{
  if(cur==null||prev==null||prev===0)return null;
  const pct=Math.round((cur-prev)/prev*100)+0;// +0 troca -0 por 0
  if(pct===0)return {pct,word:'igual'};
  return {pct,word:(better==='up'?pct>0:pct<0)?'melhor':'pior'};
}

const DAY=86400000,MONTHS=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const ms=(d:string)=>Date.parse(`${d}T00:00:00Z`),iso=(t:number)=>new Date(t).toISOString().slice(0,10);
const dm=(d:string)=>`${d.slice(8,10)}/${d.slice(5,7)}`;

/** Intervalos do gráfico entre dois dias 'YYYY-MM-DD' inclusivos: dia (até 14 dias), semana (até 120, a partir de fromDay) ou mês (do dia 1). */
export function bucketsOf(fromDay:string,toDay:string):{unit:'dia'|'semana'|'mes',starts:string[],labels:string[]}{
  const from=ms(fromDay),to=ms(toDay),days=Math.round((to-from)/DAY)+1,starts:string[]=[];
  if(!(days>=1))return {unit:'dia',starts,labels:[]};
  if(days<=120){
    const step=days<=14?1:7;
    for(let t=from;t<=to;t+=step*DAY)starts.push(iso(t));
    return {unit:step===1?'dia':'semana',starts,labels:starts.map(dm)};
  }
  return {unit:'mes',...monthsOf(fromDay,toDay)};
}

/** Meses do calendário tocados pelo período, do dia 1 do mês de `fromDay` ao mês de `toDay`; o ano entra no rótulo se o período cruza anos. */
export function monthsOf(fromDay:string,toDay:string):{starts:string[],labels:string[]}{
  const from=ms(fromDay),to=ms(toDay),f=new Date(from),starts:string[]=[];
  const y=f.getUTCFullYear();let m=f.getUTCMonth();
  for(let t=Date.UTC(y,m,1);t<=to;t=Date.UTC(y,++m,1))starts.push(iso(t));
  const multiYear=starts[0].slice(0,4)!==starts[starts.length-1].slice(0,4);
  return {starts,labels:starts.map(s=>MONTHS[Number(s.slice(5,7))-1]+(multiYear?`/${s.slice(2,4)}`:''))};
}
