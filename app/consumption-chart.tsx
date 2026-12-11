'use client';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useCallback} from 'react';
import {Fuel,ZoomIn,ZoomOut,Table2,ChevronRight} from 'lucide-react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Linhas agregadas vindas do servidor.
type R=Record<string,any>;
type Level='year'|'month'|'day';
type Range={start:string,end:string};
type Preset='7d'|'30d'|'90d'|'month'|'12m'|'year'|'all'|'custom';
// values/counts: um item por combustível exibido (um só, ou dois no modo "Ambos").
type Bucket={key:string,start:string,end:string,short:string,long:string,values:number[],counts:number[],count:number};

const MONTHS=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const MONTHS_LONG=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const WEEKDAYS=['dom','seg','ter','qua','qui','sex','sáb'];
const LEVEL_NAMES:Record<Level,string>={year:'Ano',month:'Mês',day:'Dia'};
const PRESETS:{value:Preset,label:string}[]=[{value:'7d',label:'Últimos 7 dias'},{value:'30d',label:'Últimos 30 dias'},{value:'90d',label:'Últimos 90 dias'},{value:'month',label:'Este mês'},{value:'12m',label:'Últimos 12 meses'},{value:'year',label:'Este ano'},{value:'all',label:'Todo o período'},{value:'custom',label:'Personalizado'}];

const number=(n:number)=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3}).format(n);
const todayKey=(at:number)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
const toDate=(key:string)=>{const [y,m,d]=key.split('-').map(Number);return new Date(Date.UTC(y,m-1,d));};
const toKey=(date:Date)=>date.toISOString().slice(0,10);
const addDays=(key:string,days:number)=>{const d=toDate(key);d.setUTCDate(d.getUTCDate()+days);return toKey(d);};
const addMonths=(key:string,months:number)=>{const d=toDate(key);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);return toKey(d);};
const lastOfMonth=(key:string)=>{const d=toDate(key);return toKey(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)));};
const span=(r:Range)=>Math.round((toDate(r.end).valueOf()-toDate(r.start).valueOf())/86400000)+1;
const min=(a:string,b:string)=>a<b?a:b,max=(a:string,b:string)=>a>b?a:b;
const pretty=(key:string)=>key.split('-').reverse().join('/');

function bucketsFor(level:Level,range:Range):Omit<Bucket,'values'|'counts'|'count'>[]{
 const out:Omit<Bucket,'values'|'counts'|'count'>[]=[];
 const multiYear=range.start.slice(0,4)!==range.end.slice(0,4);
 if(level==='year'){
  for(let y=+range.start.slice(0,4);y<=+range.end.slice(0,4);y++)out.push({key:String(y),start:max(range.start,`${y}-01-01`),end:min(range.end,`${y}-12-31`),short:String(y),long:String(y)});
 }else if(level==='month'){
  for(let m=range.start.slice(0,7)+'-01';m<=range.end;m=addMonths(m,1)){
   const [y,mm]=m.split('-').map(Number);
   out.push({key:m.slice(0,7),start:max(range.start,m),end:min(range.end,lastOfMonth(m)),short:MONTHS[mm-1]+(multiYear?`/${String(y).slice(2)}`:''),long:`${MONTHS_LONG[mm-1]} de ${y}`});
  }
 }else{
  for(let d=range.start;d<=range.end;d=addDays(d,1)){
   const date=toDate(d);
   out.push({key:d,start:d,end:d,short:`${d.slice(8)}/${d.slice(5,7)}`,long:`${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} de ${MONTHS_LONG[date.getUTCMonth()]} de ${date.getUTCFullYear()}`});
  }
 }
 return out;
}
const autoLevel=(r:Range):Level=>span(r)<=62?'day':span(r)<=366*3?'month':'year';
const niceMax=(v:number)=>{if(v<=0)return 1;const p=10**Math.floor(Math.log10(v)),n=v/p;return (n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*p;};
// Cores por combustível: gás em azul (6,6:1) e diesel em verde (4,1:1) sobre o fundo do painel, com
// luminosidades diferentes para ainda se distinguirem em tons de cinza);
// outros combustíveis recebem uma cor da paleta pela posição.
const GREEN='#2b8a3e',BLUE='#1d58a6',PALETTE=[GREEN,BLUE,'#a0610a','#7a4fb0'];
const plain=(v:unknown)=>String(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function fuelColor(f:R|undefined,index:number){
 const s=plain(f?.id)+' '+plain(f?.name);
 if(/\bgas\b|\bglp\b|\bgnv\b/.test(s))return BLUE;
 if(/diesel|\boleo\b/.test(s))return GREEN;
 return PALETTE[index%PALETTE.length];
}
// Largura mínima de cada período no modo "Ambos": abaixo disso as duas barras ficam finas demais
// para distinguir as cores, e o gráfico passa a rolar na horizontal.
// Na tela larga, 8 px bastam e evitam rolar no computador; no celular, 12 px.
const pairMin=(width:number)=>width>=600?8:12;
// Texto (escalas e unidades) em verde mais escuro que a barra, para passar de 4,5:1 em letra pequena.
const textTone=(c:string)=>c===GREEN?'#237a35':c;

export default function ConsumptionChart({daily,fuels,now}:{daily:R[],fuels:R[],now:number}){
 const today=todayKey(now);
 const activeFuels=useMemo(()=>fuels.filter(f=>f.active),[fuels]);
 const [fuelId,setFuelId]=useState('');
 // "Ambos": os dois primeiros combustíveis ativos, o primeiro na escala da esquerda e o segundo na da direita.
 const both=fuelId==='both'&&activeFuels.length>1;
 const fuel=activeFuels.find(f=>f.id===fuelId)||activeFuels[0];
 // "Ambos" junta diesel e gás pelo nome, não pela ordem da lista (um terceiro combustível não muda o par).
 const pair=useMemo(()=>{const byColor=(c:string)=>activeFuels.find((f,i)=>fuelColor(f,i)===c);const g=byColor(GREEN),b=byColor(BLUE);return g&&b?[g,b]:activeFuels.slice(0,2);},[activeFuels]);
 const series=useMemo(()=>{
  const list=(both?pair:fuel?[fuel]:[]).map(f=>({fuel:f,color:fuelColor(f,activeFuels.indexOf(f))}));
  // Dois combustíveis que caíssem na mesma cor ficariam indistinguíveis lado a lado.
  if(list.length===2&&list[0].color===list[1].color)list[1].color=list[0].color===BLUE?GREEN:BLUE;
  return list;
 },[both,activeFuels,fuel,pair]);
 const bothLabel=activeFuels.length===2?'Ambos':activeFuels.length>2?`${pair[0].name} e ${pair[1].name}`:'';
 const rows=useMemo(()=>{const ids=series.map(x=>x.fuel.id);return daily.filter(x=>ids.includes(x.fuel_id));},[daily,series]);
 const firstDay=useMemo(()=>daily.reduce((m:string,x:R)=>x.day<m?x.day:m,today),[daily,today]);
 const presetRange=useCallback((p:Preset):{range:Range,level:Level}=>{
  const year=today.slice(0,4);
  if(p==='7d')return {range:{start:addDays(today,-6),end:today},level:'day'};
  if(p==='30d')return {range:{start:addDays(today,-29),end:today},level:'day'};
  if(p==='90d')return {range:{start:addDays(today,-89),end:today},level:'day'};
  if(p==='month')return {range:{start:today.slice(0,8)+'01',end:today},level:'day'};
  if(p==='12m')return {range:{start:addMonths(today,-11),end:today},level:'month'};
  if(p==='year')return {range:{start:`${year}-01-01`,end:today},level:'month'};
  const start=`${firstDay.slice(0,4)}-01-01`;
  return {range:{start,end:today},level:start.slice(0,4)===year?'month':'year'};
 },[today,firstDay]);
 const [view,setView]=useState<{preset:Preset,range:Range,level:Level}>(()=>({preset:'year',...presetRange('year')}));
 const [hover,setHover]=useState<number|null>(null),[table,setTable]=useState(false),[width,setWidth]=useState(640),[pulse,setPulse]=useState('');
 const [tipX,setTipX]=useState<number|null>(null),[scrolled,setScrolled]=useState(0);
 const plotRef=useRef<HTMLDivElement>(null),chartRef=useRef<HTMLDivElement>(null);

 const buckets:Bucket[]=useMemo(()=>{
  const ids=series.map(x=>x.fuel.id);
  const list=bucketsFor(view.level,view.range).map(b=>({...b,values:ids.map(()=>0),counts:ids.map(()=>0),count:0}));
  const index=new Map(list.map((b,i)=>[b.key,i]));
  for(const x of rows){
   if(x.day<view.range.start||x.day>view.range.end)continue;
   const key=view.level==='year'?x.day.slice(0,4):view.level==='month'?x.day.slice(0,7):x.day;
   const i=index.get(key),s=ids.indexOf(x.fuel_id);if(i===undefined||s<0)continue;
   const n=Number(x.count||0);
   list[i].values[s]+=Number(x.quantity_milli)/1000;list[i].counts[s]+=n;list[i].count+=n;
  }
  return list;
 },[rows,view,series]);
 const count=buckets.reduce((s,b)=>s+b.count,0);
 // Totais, maior consumo e topo da escala de cada combustível exibido.
 const stats=series.map((x,s)=>{
  const total=buckets.reduce((t,b)=>t+b.values[s],0);
  const peak=buckets.reduce<Bucket|null>((p,b)=>!p||b.values[s]>p.values[s]?b:p,null);
  return {...x,total,peak:peak&&peak.values[s]>0?peak:null,top:(()=>{const t=niceMax(peak?.values[s]||0);return x.fuel.integral?Math.ceil(t/2)*2:t;})(),unit:String(x.fuel.unit||'')};
 });
 // Período de maior consumo (para o botão Aproximar): com dois combustíveis, o que mais pesa somando
 // a proporção de cada um em relação à própria escala.
 const weight=(b:Bucket)=>stats.reduce((t,x,s)=>t+b.values[s]/x.top,0);
 const peakIndex=buckets.reduce((p,b,i)=>weight(b)>(p<0?0:weight(buckets[p]))?i:p,-1);
 const step=Math.max(1,Math.ceil(buckets.length/Math.max(3,Math.floor(width/58))));
 const unit=stats[0]?.unit||'';
 // "1 cilindro" no singular; unidades abreviadas (L, kg) não mudam.
 const qty=(v:number,u=unit)=>`${number(v)} ${v===1&&/s$/.test(u)&&u.length>3?u.slice(0,-1):u}`;
 const ticks=(x:typeof stats[number])=>[number(x.top),x.fuel.integral&&x.top%2?'':number(x.top/2),'0'];
 const plural=(n:number)=>`${n} ${n===1?'abastecimento':'abastecimentos'}`;

 const zoomIn=useCallback((i:number)=>{
  setView(v=>{
   if(v.level==='day')return v;
   const b=bucketsFor(v.level,v.range)[i];if(!b)return v;
   return {preset:'custom',level:v.level==='year'?'month':'day',range:{start:b.start,end:min(b.end,today)}};
  });
  setHover(null);
 },[today]);
 const zoomOut=useCallback(()=>{
  setView(v=>{
   if(v.level==='day'){const y=v.range.start.slice(0,4);return {preset:'custom',level:'month',range:{start:`${y}-01-01`,end:min(`${y}-12-31`,today)}};}
   if(v.level==='month'){const all=presetRange('all');return {preset:'all',level:'year',range:{start:min(all.range.start,`${v.range.start.slice(0,4)}-01-01`),end:today}};}
   return v;
  });
  setHover(null);
 },[presetRange,today]);

 // Roda do mouse: para cima aproxima (ano › mês › dia) no ponto do cursor; para baixo afasta.
 const stateRef=useRef({level:view.level,n:buckets.length,zoomIn,zoomOut,acc:0,last:0});
 useEffect(()=>{Object.assign(stateRef.current,{level:view.level,n:buckets.length,zoomIn,zoomOut});},[view.level,buckets.length,zoomIn,zoomOut]);
 useEffect(()=>{
  const el=plotRef.current;if(!el)return;
  const onWheel=(e:WheelEvent)=>{
   const s=stateRef.current,inward=e.deltaY<0;
   // Gesto horizontal (trackpad, Shift+roda) rola o gráfico do modo Ambos; não aproxima nem afasta.
   if(e.deltaY===0||Math.abs(e.deltaX)>Math.abs(e.deltaY)||(inward&&s.level==='day')||(!inward&&s.level==='year'))return;
   e.preventDefault();
   const t=Date.now();if(t-s.last<380)return;
   s.acc+=e.deltaY;if(Math.abs(s.acc)<40)return;
   s.acc=0;s.last=t;
   if(inward){const rect=el.getBoundingClientRect();s.zoomIn(Math.min(s.n-1,Math.max(0,Math.floor((e.clientX-rect.left)/rect.width*s.n))));setPulse('in');}
   else{s.zoomOut();setPulse('out');}
  };
  el.addEventListener('wheel',onWheel,{passive:false});
  const ro=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width));ro.observe(el);
  return()=>{el.removeEventListener('wheel',onWheel);ro.disconnect();};
 },[]);
 useEffect(()=>{if(!pulse)return;const id=setTimeout(()=>setPulse(''),350);return()=>clearTimeout(id);},[pulse]);

 const choosePreset=(p:Preset)=>{if(p==='custom'){setView(v=>({...v,preset:'custom'}));return;}setView({preset:p,...presetRange(p)});setHover(null);};
 const chooseLevel=(level:Level)=>setView(v=>{
  let range=v.range;
  if(level==='day'&&span(range)>366)range={start:addDays(range.end,-365),end:range.end};
  return {preset:range===v.range?v.preset:'custom',level,range};
 });
 const setDate=(field:'start'|'end',value:string)=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return;
  setView(v=>{
   const range={...v.range,[field]:value>today?today:value};
   if(range.start>range.end)return v;
   return {preset:'custom',range,level:autoLevel(range)};
  });
 };

 // Trilha: Todo o período › 2026 › março
 const crumbs:{label:string,action?:()=>void}[]=[{label:'Todo o período',action:()=>choosePreset('all')}];
 const sameYear=view.range.start.slice(0,4)===view.range.end.slice(0,4),sameMonth=view.range.start.slice(0,7)===view.range.end.slice(0,7);
 if(view.level!=='year'&&sameYear){const y=view.range.start.slice(0,4);crumbs.push({label:y,action:()=>{setView({preset:'custom',level:'month',range:{start:`${y}-01-01`,end:min(`${y}-12-31`,today)}});setHover(null);}});}
 if(view.level==='day'&&sameMonth)crumbs.push({label:MONTHS_LONG[+view.range.start.slice(5,7)-1]});
 const hovered=hover===null?null:buckets[hover]??null;
 // Dica posicionada fora da área rolável (senão seria cortada), centrada na barra sob o cursor.
 useLayoutEffect(()=>{
  const chart=chartRef.current,bar=hover===null?null:plotRef.current?.children[hover] as HTMLElement|undefined;
  if(!chart||!bar){setTipX(null);return;}
  const c=chart.getBoundingClientRect(),r=bar.getBoundingClientRect(),half=both?95:75;
  setTipX(Math.min(c.width-half,Math.max(half,r.left+r.width/2-c.left)));
 },[hover,both,buckets,width,scrolled]);
 // Com mais períodos do que cabem, o gráfico abre mostrando os mais recentes (à direita).
 const scrollRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{const el=scrollRef.current;if(el)el.scrollLeft=el.scrollWidth;},[view,both]);
 const dense=width/Math.max(1,buckets.length)<34;
 // Tabela no modo Ambos: data curta (a completa fica na dica e no rótulo da barra) para caber no celular.
 const tableLabel=(b:Bucket)=>{
  if(!both||view.level!=='day')return b.long;
  return `${WEEKDAYS[toDate(b.key).getUTCDay()]}, ${pretty(b.key).slice(0,view.range.start.slice(0,4)===view.range.end.slice(0,4)?5:10)}`;
 };
 const subtitle=both?stats.map(x=>`${x.fuel.name} (${x.unit})`).join(' e '):fuel?`${unit} de ${fuel.name}`:'Sem combustível ativo';
 const fuelNames=stats.map(x=>x.fuel.name).join(both?' ou ':'');

 return <section className="n-panel consumption zc">
  <div className="panel-heading"><div><h2>Ritmo de abastecimento</h2><p>{subtitle} · {pretty(view.range.start)} a {pretty(view.range.end)} · por {LEVEL_NAMES[view.level].toLowerCase()}</p></div>
   <div className="zc-zoom"><button type="button" onClick={zoomOut} disabled={view.level==='year'} aria-label="Afastar (menos detalhe)" title="Afastar"><ZoomOut size={16}/></button><button type="button" onClick={()=>zoomIn(peakIndex>=0?peakIndex:buckets.length-1)} disabled={view.level==='day'} aria-label="Aproximar no período de maior consumo" title="Aproximar"><ZoomIn size={16}/></button></div>
  </div>
  <div className="zc-filters" role="group" aria-label="Filtros do gráfico">
   {activeFuels.length>1&&<label className="zc-field"><span>Combustível</span><select value={both?'both':fuel?.id||''} onChange={e=>{setFuelId(e.target.value);setHover(null);}}>{activeFuels.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}<option value="both">{bothLabel}</option></select></label>}
   <label className="zc-field"><span>Período</span><select value={view.preset} onChange={e=>choosePreset(e.target.value as Preset)}>{PRESETS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
   <label className="zc-field"><span>De</span><input type="date" value={view.range.start} max={view.range.end} onChange={e=>setDate('start',e.target.value)}/></label>
   <label className="zc-field"><span>Até</span><input type="date" value={view.range.end} min={view.range.start} max={today} onChange={e=>setDate('end',e.target.value)}/></label>
   <div className="zc-field"><span>Agrupar por</span><div className="zc-segment">{(['year','month','day'] as Level[]).map(l=><button type="button" key={l} className={view.level===l?'active':''} aria-pressed={view.level===l} onClick={()=>chooseLevel(l)}>{LEVEL_NAMES[l]}</button>)}</div></div>
  </div>
  <div className="zc-crumbs"><nav aria-label="Nível do gráfico">{crumbs.map((c,i)=><span key={c.label}>{i>0&&<ChevronRight size={13}/>}{c.action&&i<crumbs.length-1?<button type="button" onClick={c.action}>{c.label}</button>:<b>{c.label}</b>}</span>)}</nav><small>Role o mouse sobre o gráfico para aproximar (ano › mês › dia) ou afastar. Clique numa barra para detalhar.</small></div>
  {both?<div className="zc-summary">{stats.map(x=><span key={x.fuel.id}><i className="zc-swatch" style={{background:x.color}}/><b>{number(x.total)}</b> {x.unit} de {x.fuel.name}</span>)}<span><b>{count}</b> {count===1?'abastecimento':'abastecimentos'}</span>{stats.some(x=>x.peak)&&<span>Maior consumo: {stats.filter(x=>x.peak).map((x,k)=><span key={x.fuel.id}>{k>0&&' · '}{x.fuel.name} em <b>{x.peak!.long}</b> ({qty(x.peak!.values[stats.indexOf(x)],x.unit)})</span>)}</span>}</div>
  :<div className="zc-summary"><span><b>{number(stats[0]?.total||0)}</b> {unit} no período</span><span><b>{count}</b> {count===1?'abastecimento':'abastecimentos'}</span>{stats[0]?.peak&&<span>Maior consumo: <b>{stats[0].peak.long}</b> ({qty(stats[0].peak.values[0])})</span>}</div>}
  {both&&<div className="zc-legend" aria-label="Legenda do gráfico">{stats.map((x,s)=><span key={x.fuel.id}><i className="zc-swatch" style={{background:x.color}}/>{x.fuel.name} ({x.unit}) <small>· escala da {s===0?'esquerda':'direita'}</small></span>)}</div>}
  <div className={`zc-chart ${both?'zc-both':''}`} ref={chartRef}>
   {both&&<div className="zc-units" aria-hidden="true">{stats.map(x=><span key={x.fuel.id} style={{color:textTone(x.color)}}>{x.unit}</span>)}</div>}
   {stats[0]&&<div className="zc-y" aria-hidden="true" style={both?{color:textTone(stats[0].color)}:undefined}>{ticks(stats[0]).map((t,k)=><span key={k}>{t}</span>)}</div>}
   <div className={`zc-scroll ${dense?'zc-dense':''}`} ref={scrollRef} onScroll={()=>{
    // Foco pelo teclado rola a barra para a vista: mantém a dica e só a reposiciona.
    if(hover!==null&&plotRef.current?.children[hover]===document.activeElement)setScrolled(n=>n+1);else setHover(null);
   }}>
    <div className={`zc-plot ${pulse?'zc-pulse-'+pulse:''}`} ref={plotRef} onMouseLeave={()=>setHover(null)} style={{gridTemplateColumns:`repeat(${buckets.length},minmax(0,1fr))`,minWidth:both&&count?buckets.length*pairMin(width):undefined}}>
     {buckets.map((b,i)=><button type="button" key={b.key} className={`zc-bar ${hover===i?'hover':''}`} onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onBlur={()=>setHover(null)} onClick={()=>zoomIn(i)} aria-label={`${b.long}: ${both?stats.map((x,s)=>`${x.fuel.name} ${qty(b.values[s],x.unit)}`).join(', ')+',':qty(b.values[0]??0)} em ${plural(b.count)}${view.level!=='day'?'. Clique para detalhar.':''}`} style={{cursor:view.level==='day'?'default':'zoom-in'}}>
      {both?<span className="zc-pair">{stats.map((x,s)=><span key={x.fuel.id} style={{height:`${b.values[s]/x.top*100}%`,background:x.color}} className={b.values[s]>0?'has':''}/>)}</span>
      :<span style={{height:`${(b.values[0]??0)/(stats[0]?.top||1)*100}%`,background:stats[0]?.color}} className={b.values[0]>0?'has':''}/>}
      {i%step===0&&<small>{b.short}</small>}
     </button>)}
     {!count&&<div className="chart-empty"><Fuel size={22}/><span>Sem abastecimentos {fuelNames?`de ${fuelNames} `:''}neste período</span></div>}
    </div>
   </div>
   {both&&stats[1]&&<div className="zc-y zc-y-right" aria-hidden="true" style={{color:textTone(stats[1].color)}}>{ticks(stats[1]).map((t,k)=><span key={k}>{t}</span>)}</div>}
   {hovered&&tipX!==null&&<div className="zc-tip" style={{left:tipX}} role="status">{both?<>{stats.map((x,s)=><b key={x.fuel.id} className="zc-tip-line"><i className="zc-swatch" style={{background:x.color}}/>{qty(hovered.values[s],x.unit)} <em>{x.fuel.name}</em></b>)}</>:<b>{qty(hovered.values[0]??0)}</b>}<span>{hovered.long}</span><small>{plural(hovered.count)}</small></div>}
  </div>
  <div className="zc-footer"><button type="button" className="text-action" onClick={()=>setTable(t=>!t)} aria-expanded={table}><Table2 size={14}/> {table?'Ocultar tabela':'Ver em tabela'}</button></div>
  {table&&<div className="table-scroll zc-table"><table><thead><tr><th>{LEVEL_NAMES[view.level]}</th>{both?stats.map(x=><th key={x.fuel.id} className="text-right">{x.fuel.name} ({x.unit})</th>):<th className="text-right">Quantidade ({unit})</th>}<th className="text-right">{both?<><span className="zc-long">Abastecimentos</span><abbr className="zc-short" title="Abastecimentos">Abast.</abbr></>:'Abastecimentos'}</th></tr></thead><tbody>{buckets.filter(b=>b.count>0).map(b=><tr key={b.key}><td className={both?'zc-nowrap':undefined}>{tableLabel(b)}</td>{stats.map((x,s)=><td key={x.fuel.id} className="text-right numeric">{number(b.values[s])}</td>)}<td className="text-right numeric">{b.count}</td></tr>)}{!count&&<tr><td colSpan={2+stats.length}>Nenhum abastecimento no período.</td></tr>}</tbody>{both&&count>0&&<tfoot><tr><th>Total</th>{stats.map(x=><th key={x.fuel.id} className="text-right numeric">{number(x.total)}</th>)}<th className="text-right numeric">{count}</th></tr></tfoot>}</table></div>}
 </section>;
}
