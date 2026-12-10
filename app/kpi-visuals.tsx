'use client';
// Manutenção · Indicadores: peças visuais da tela (ilustração por tipo macro, símbolo da OceanPact, anel, barras, contagem).
// Tudo em SVG e CSS, sem biblioteca. Estilos em kpis.css (escopo .kpi); a tela importa o CSS.
import {useEffect,useState,useSyncExternalStore} from 'react';
import type {MacroType} from '@/lib/maintenance-macro';

/* ───────────── movimento ───────────── */

const RM='(prefers-reduced-motion: reduce)';
const subRM=(cb:()=>void)=>{const m=window.matchMedia(RM);m.addEventListener('change',cb);return()=>m.removeEventListener('change',cb);};

/** true quando o aparelho pede para reduzir movimento. No servidor devolve false (a CSS cobre o primeiro desenho). */
export function useReducedMotion():boolean{
 return useSyncExternalStore(subRM,()=>window.matchMedia(RM).matches,()=>false);
}

/** Conta de 0 ao alvo em `ms` (padrão 1,1 s). Recomeça quando `runKey` muda; com "reduzir movimento" devolve o alvo direto. */
export function useCountUp(target:number,runKey:string,ms=1100):number{
 const reduced=useReducedMotion();
 const id=`${runKey}|${target}`;
 const [st,setSt]=useState<{id:string,v:number}>({id,v:0});
 useEffect(()=>{
  if(reduced||!Number.isFinite(target))return;
  let raf=0;const t0=performance.now();
  const tick=(now:number)=>{
   const p=Math.min(1,(now-t0)/ms);
   setSt({id,v:target*(1-Math.pow(1-p,3))});
   if(p<1)raf=requestAnimationFrame(tick);
  };
  raf=requestAnimationFrame(tick);
  return()=>cancelAnimationFrame(raf);
 },[target,id,ms,reduced]);
 if(reduced||!Number.isFinite(target))return target;
 return st.id===id?st.v:0;
}

/* ───────────── ilustrações ───────────── */

type ArtProps={macro:MacroType|null,size:number,ink:string,body:string,accent:string};

/** Desenho do tipo macro (viewBox 160×110, do mockup) ou o genérico de "Outros" quando `macro` é null. Decorativo. */
export function MacroArt({macro,size,ink,body,accent}:ArtProps){
 const w=size,h=Math.round(size*110/160),sw=w<60?7:3;
 const ground=<path d="M6 101 H154"/>;
 let g:React.ReactNode;
 switch(macro){
  case 'empilhadeira':g=<>
   {ground}
   <rect x="20" y="56" width="10" height="38" rx="2" fill={body}/>
   <path d="M26 20 V94"/><path d="M8 94 H30"/>
   <path d="M36 88 V60 H100 L114 70 V88 Z" fill={body}/>
   <path d="M52 60 V30 H88 L96 60"/>
   <rect x="110" y="54" width="18" height="34" rx="4" fill={accent}/>
   <circle cx="52" cy="90" r="10" fill={body}/>
   <circle cx="104" cy="88" r="12" fill={body}/></>;break;
  case 'guindaste_trelicado':g=<>
   {ground}
   <path d="M54 61 L139 9"/>
   <polyline points="66,64 88,55 94,42 116,34 122,19 144,12"/>
   <path d="M66 64 L136 8 M74 66 L144 12"/>
   <path d="M141 10 V68"/><path d="M141 68 v6 a5 5 0 1 1 -6 4"/>
   <rect x="18" y="82" width="82" height="18" rx="9" fill={body}/>
   <rect x="34" y="58" width="50" height="24" rx="3" fill={accent}/>
   <rect x="39" y="63" width="13" height="10" rx="1" fill={body}/></>;break;
  case 'guindaste_apoio':g=<>
   {ground}
   <polygon points="46,62 55,69 98,39 91,32" fill={accent}/>
   <polygon points="91,32 98,39 125,20 120,14" fill={body}/>
   <path d="M122 17 V50"/><path d="M122 50 v5 a5 5 0 1 1 -6 4"/>
   <rect x="38" y="62" width="28" height="12" rx="2" fill={accent}/>
   <rect x="12" y="74" width="120" height="13" rx="3" fill={body}/>
   <path d="M112 74 V50 H128 L138 63 V74 Z" fill={body}/>
   <path d="M18 87 V97 H10 M126 87 V97 H134"/>
   <circle cx="34" cy="91" r="8" fill={body}/>
   <circle cx="56" cy="91" r="8" fill={body}/>
   <circle cx="116" cy="91" r="8" fill={body}/></>;break;
  case 'ponte_rolante':g=<>
   {ground}
   <rect x="14" y="26" width="10" height="75" fill={body}/>
   <rect x="136" y="26" width="10" height="75" fill={body}/>
   <rect x="8" y="16" width="144" height="12" rx="2" fill={accent}/>
   <rect x="64" y="28" width="32" height="10" rx="2" fill={body}/>
   <path d="M74 38 L77 66 M86 38 L83 66"/>
   <rect x="72" y="66" width="16" height="8" rx="2" fill={body}/>
   <path d="M80 74 v6 a5 5 0 1 1 -6 4"/></>;break;
  case 'pemt':g=<>
   {ground}
   <path d="M46 82 L114 62 M46 62 L114 82 M46 62 L114 44 M46 44 L114 62"/>
   <rect x="34" y="82" width="92" height="11" rx="3" fill={body}/>
   <rect x="32" y="36" width="96" height="8" rx="2" fill={accent}/>
   <path d="M36 36 V18 H124 V36 M36 26 H124"/>
   <circle cx="48" cy="97" r="5" fill={body}/>
   <circle cx="112" cy="97" r="5" fill={body}/></>;break;
  case 'pta':g=<>
   {ground}
   <polygon points="47,66 55,71 99,44 94,37" fill={body}/>
   <polygon points="94,37 99,44 132,22 127,15" fill={accent}/>
   <rect x="124" y="6" width="28" height="14" rx="2" fill={body}/>
   <rect x="32" y="64" width="32" height="14" rx="2" fill={accent}/>
   <rect x="18" y="78" width="64" height="12" rx="3" fill={body}/>
   <circle cx="31" cy="94" r="7" fill={body}/>
   <circle cx="69" cy="94" r="7" fill={body}/></>;break;
  default:g=<>{/* Outros: caixa de carga sobre paletes, genérica */}
   {ground}
   <rect x="40" y="38" width="80" height="50" rx="3" fill={body}/>
   <path d="M40 56 H120 M80 38 V56"/>
   <rect x="68" y="38" width="24" height="18" fill={accent}/>
   <path d="M34 88 H126 V98 H34 Z" fill={body}/>
   <path d="M52 88 V98 M80 88 V98 M108 88 V98"/></>;
 }
 return <svg viewBox="0 0 160 110" width={w} height={h} aria-hidden="true" focusable="false" fill="none" stroke={ink} style={{strokeWidth:sw,strokeLinecap:'round',strokeLinejoin:'round'}}>{g}</svg>;
}

/* ───────────── símbolo da OceanPact ───────────── */

// As ondas do logo da OceanPact (public/logo-color.svg), sem o nome: os 9 contornos do símbolo, nas coordenadas do arquivo original.
const OCEANPACT_MARK='M391.2,749.6C405.8,747.0 426.2,736.0 439.8,723.5C444.8,718.9 455.3,704.3 459.4,696.1C460.4,694.3 463.0,690.0 465.3,686.5C467.6,683.1 470.9,677.9 472.5,675.0C480.9,660.2 483.2,656.4 485.3,653.6C486.6,651.9 489.0,648.0 490.6,645.0C493.7,639.4 496.9,634.1 505.0,621.0C512.9,608.2 516.2,602.7 519.3,597.2C520.9,594.3 523.7,589.7 525.5,587.1C529.9,580.5 536.8,562.3 538.1,553.7C538.7,549.8 539.0,541.6 538.8,535.4C538.5,525.4 538.2,523.8 536.3,521.9C532.0,517.5 525.6,521.9 518.9,534.0C499.6,568.9 488.4,585.5 475.0,599.0C465.8,608.3 463.3,610.2 455.0,614.3C444.5,619.5 437.7,621.0 415.5,623.1C402.0,624.3 396.8,624.2 345.0,621.4C308.8,619.4 264.8,619.9 255.5,622.4C233.2,628.2 219.2,639.0 196.5,667.7C192.2,673.0 177.5,694.9 171.4,705.0C169.9,707.5 167.4,711.2 165.8,713.2C162.2,717.8 160.6,722.3 161.4,725.5C163.0,731.7 190.5,746.8 205.0,749.5C216.0,751.5 380.0,751.5 391.2,749.6ZM115.9,646.1C116.7,645.6 119.2,642.1 121.6,638.3C149.7,593.5 162.1,576.6 177.8,562.0C189.1,551.5 203.8,543.9 218.2,541.3C230.9,539.0 270.3,539.1 313.5,541.4C349.9,543.4 376.7,543.1 393.5,540.6C401.7,539.3 405.2,538.2 412.9,534.3C423.5,528.9 433.9,520.4 441.7,510.7C449.4,501.0 468.7,471.3 470.4,466.5C470.8,465.4 473.1,461.6 475.4,458.0C477.8,454.4 481.6,448.2 484.0,444.2C489.0,435.7 489.0,433.3 483.8,424.9C482.0,421.9 479.6,417.8 478.6,415.8C476.2,411.1 470.3,405.1 467.3,404.4C464.2,403.6 462.7,405.0 458.6,412.4C440.9,444.7 430.9,459.3 418.5,470.7C408.2,480.2 393.2,487.4 379.0,489.7C366.4,491.6 330.9,491.9 272.5,490.6C218.0,489.4 207.2,490.6 186.6,500.5C168.5,509.2 152.3,528.1 124.5,573.0C115.2,587.9 109.2,597.5 106.1,602.0C93.3,621.0 93.0,622.3 99.5,634.4C105.4,645.3 110.9,649.2 115.9,646.1ZM78.3,582.6C79.5,581.3 82.2,577.8 84.3,574.9C91.0,565.3 95.9,557.6 107.4,538.3C122.7,512.7 141.1,488.4 153.3,478.0C161.6,470.8 175.3,463.0 183.0,461.2C198.8,457.4 220.7,456.9 298.0,458.4C332.1,459.0 346.8,459.0 353.1,458.1C361.1,457.1 381.5,450.9 387.1,448.0C391.1,445.8 402.2,436.6 406.5,431.9C414.4,423.1 428.0,403.7 430.1,398.3C430.6,397.0 432.3,394.0 433.9,391.7C439.1,384.0 445.0,371.2 445.0,367.4C445.0,362.5 439.8,356.4 429.1,348.7C419.0,341.5 399.4,332.6 390.0,331.0C385.5,330.2 356.6,330.0 294.0,330.2C194.3,330.6 204.6,329.8 186.2,337.9C169.3,345.4 152.8,359.2 144.2,373.1C136.2,386.0 129.2,397.5 125.0,404.5C122.5,408.7 118.4,415.5 115.8,419.6C113.1,423.7 109.9,429.2 108.4,431.8C105.7,436.9 100.8,445.0 96.3,451.9C93.3,456.6 87.3,466.6 82.5,475.0C80.8,477.9 77.7,483.0 75.5,486.4C67.9,497.9 61.1,512.9 59.8,521.0C58.3,530.5 58.3,550.3 59.9,560.0C61.2,568.8 65.8,578.8 70.1,582.4C73.9,585.6 75.5,585.7 78.3,582.6ZM739.0,439.9C747.6,437.5 763.5,428.4 770.6,421.8C776.4,416.3 785.4,404.2 789.5,396.1C790.4,394.3 793.0,390.0 795.3,386.5C797.6,383.1 800.9,377.9 802.5,375.0C807.3,366.6 813.3,356.6 816.3,351.9C821.0,344.6 825.7,336.8 828.6,331.5C830.0,328.8 832.7,324.5 834.4,322.0C839.0,315.6 846.7,299.0 848.0,292.6C848.6,289.6 849.1,283.1 849.2,278.1C849.3,268.1 847.7,264.0 843.8,264.0C840.9,264.0 834.6,271.1 830.1,279.5C825.4,288.4 821.2,295.2 813.7,306.5C799.6,327.4 786.6,337.5 769.5,340.5C755.0,343.0 738.2,343.3 705.8,341.6C670.7,339.8 648.5,339.6 635.5,341.0C628.0,341.8 625.0,342.8 617.2,346.6C601.0,354.5 588.8,367.4 570.0,396.5C568.1,399.4 564.7,404.4 562.6,407.4C559.5,411.8 558.6,414.1 558.2,418.5C557.8,423.8 557.9,424.2 561.2,427.3C566.8,432.5 580.4,438.8 589.5,440.4C601.4,442.6 730.9,442.1 739.0,439.9ZM522.2,357.1C524.0,355.5 527.1,351.6 529.0,348.3C540.3,329.2 559.3,303.6 568.1,295.4C573.4,290.5 585.6,282.9 590.6,281.4C603.3,277.6 628.1,277.2 685.2,280.1C702.8,280.9 712.5,280.9 723.2,280.1C740.5,278.8 743.2,278.1 753.9,272.1C765.8,265.5 777.5,252.7 787.9,234.6C789.2,232.4 792.5,227.1 795.1,222.9C797.8,218.8 800.0,215.0 800.0,214.6C800.0,214.1 801.9,211.0 804.2,207.6C807.1,203.3 808.5,200.2 808.7,197.0C809.1,193.0 808.6,191.7 804.2,184.8C797.7,174.6 797.2,174.0 794.3,174.0C790.9,174.0 786.1,179.5 781.4,188.4C775.2,200.2 766.9,212.1 758.8,220.5C752.5,227.1 749.5,229.3 741.8,233.2C735.3,236.5 730.0,238.3 724.9,239.1C716.7,240.5 691.2,240.7 636.5,240.0C594.0,239.5 590.8,239.8 577.1,246.8C560.1,255.4 548.7,268.6 524.5,308.1C521.8,312.6 517.2,319.7 514.4,323.9C507.5,334.1 505.0,339.3 505.0,343.0C505.0,349.1 512.4,360.0 516.6,360.0C517.9,360.0 520.4,358.7 522.2,357.1ZM492.2,309.2C494.9,307.6 497.2,304.4 510.0,283.5C512.5,279.4 516.2,273.3 518.3,269.9C530.7,249.7 548.8,228.7 559.1,222.7C561.5,221.3 568.9,218.6 575.5,216.8L587.5,213.6L613.5,213.5C627.8,213.5 649.0,214.1 660.5,214.8C683.9,216.2 696.2,215.5 714.0,211.9C719.8,210.7 726.5,208.7 729.0,207.4C743.2,200.1 755.3,185.5 771.2,156.7C777.3,145.5 777.4,142.9 771.9,136.6C768.1,132.4 758.1,125.1 751.3,121.7C749.8,120.9 744.0,119.0 738.5,117.4L728.5,114.5L662.0,114.5L595.5,114.5L584.5,117.8C575.9,120.4 571.5,122.5 564.3,127.2C551.3,135.7 544.3,144.0 532.3,165.4C530.7,168.1 527.6,173.1 525.3,176.6C523.0,180.0 520.2,184.6 519.2,186.7C518.1,188.8 515.7,192.8 513.9,195.6C512.0,198.4 509.3,202.9 507.7,205.6C506.2,208.3 502.7,214.1 500.0,218.5C497.3,222.9 493.8,228.7 492.3,231.3C490.8,234.0 487.6,239.2 485.3,242.9C475.6,258.3 473.5,283.9 480.1,304.7C482.0,310.6 486.8,312.4 492.2,309.2ZM392.0,290.0C401.3,288.8 403.5,287.9 413.5,281.5C423.2,275.2 430.3,266.3 442.5,245.0C447.6,236.1 453.4,226.4 456.3,221.9C474.7,193.6 481.5,175.4 476.4,168.2C474.4,165.3 473.2,165.4 468.3,169.0C465.7,171.0 463.0,174.4 460.6,179.0C455.2,189.1 446.9,200.9 441.3,206.1C438.7,208.6 433.4,212.3 429.7,214.4C419.9,219.9 410.0,220.8 375.1,219.2C341.8,217.7 330.5,217.7 320.9,219.4C311.9,221.0 309.0,222.4 301.1,229.0C289.1,239.0 269.0,267.3 269.0,274.2C269.0,280.3 281.6,288.3 293.5,289.9C303.1,291.1 382.7,291.2 392.0,290.0ZM242.5,228.6C244.5,227.7 247.0,225.4 248.6,222.8C267.9,192.3 276.5,182.9 290.2,177.2C303.6,171.6 313.9,170.9 346.1,173.6C379.1,176.3 399.8,174.4 411.3,167.7C418.5,163.5 432.4,145.8 439.8,131.5C441.0,129.3 443.3,125.5 444.9,123.0C449.7,115.9 448.7,108.1 442.4,103.1C437.4,99.2 432.2,101.1 429.3,108.0C426.9,113.9 416.8,127.9 411.3,133.1C406.8,137.4 403.7,139.4 397.4,141.8C384.2,146.9 378.7,147.4 350.0,146.4C307.7,144.9 292.4,146.0 281.4,151.1C273.4,154.9 261.7,167.7 251.6,183.8C245.3,193.8 239.3,203.1 232.8,212.9C229.5,217.8 231.0,226.7 235.4,228.8C238.2,230.2 238.6,230.2 242.5,228.6ZM223.8,192.3C225.1,191.5 226.9,189.5 227.8,187.8C228.8,186.1 231.3,182.0 233.4,178.6C235.6,175.3 238.7,170.2 240.4,167.3C246.3,157.4 254.8,146.4 260.6,141.1C275.3,127.7 276.4,127.5 330.5,127.8C358.4,128.0 374.1,127.8 377.4,127.0C385.0,125.3 396.3,119.6 401.3,115.1C410.2,106.9 423.9,83.9 424.0,77.1C424.0,74.1 415.1,65.1 409.3,62.2C399.0,57.0 395.5,56.7 347.8,56.3C289.2,55.8 282.8,56.8 268.4,68.7C262.1,74.0 256.0,81.8 251.4,90.5C249.9,93.2 246.9,98.3 244.6,101.6C242.3,105.0 239.2,110.1 237.5,113.0C235.8,115.9 232.8,121.2 230.7,124.8C228.7,128.4 225.9,132.7 224.7,134.4C222.6,137.2 219.2,143.1 212.6,155.5C210.8,159.0 210.5,161.2 210.5,173.0C210.5,187.6 211.6,192.5 215.4,194.0C217.8,195.0 220.5,194.4 223.8,192.3Z';

/** Símbolo da OceanPact no lugar da máquina quando o filtro é "Todos". Mesma caixa 160×110 do MacroArt, ondas centradas
 *  com a mesma altura das máquinas. Decorativo. */
export function OceanPactMark({size,ink}:{size:number,ink:string}){
 return <svg viewBox="-80 37 1066 733" width={size} height={Math.round(size*110/160)} aria-hidden="true" focusable="false"><path fill={ink} fillRule="evenodd" d={OCEANPACT_MARK}/></svg>;
}

/* ───────────── anel ───────────── */

/** Anel de percentual (0 a 100). `null` mostra o anel vazio e "—". Completa-se com animação (desligada em reduzir movimento).
 *  Anima só ao montar: o pai reinicia a animação mudando a `key` (os cartões não devem remontar). */
export function Ring({value,size,label}:{value:number|null,size:number,label:string}){
 const sw=Math.max(6,Math.round(size*.1));
 const r=(size-sw)/2,c=2*Math.PI*r;
 const pct=value==null||!Number.isFinite(value)?null:Math.max(0,Math.min(100,value));
 const off=c*(1-(pct??0)/100);
 const txt=pct==null?'—':`${Math.round(pct).toLocaleString('pt-BR')}%`;
 return <svg className="kpi-ring" role="img" aria-label={`${label}: ${pct==null?'sem leitura':txt}`} viewBox={`0 0 ${size} ${size}`} width={size} height={size}
  style={{['--c' as string]:c,['--off' as string]:off}}>
  <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--sunk)" strokeWidth={sw}/>
  {pct!=null&&pct>0&&<circle className="kpi-ring-arc" cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--accent-ink)" strokeWidth={sw} strokeLinecap="round"
   strokeDasharray={c} strokeDashoffset={off} transform={`rotate(-90 ${size/2} ${size/2})`}/>}
  <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fill="var(--ink)" style={{fontFamily:'var(--f-mono)',fontWeight:700,fontSize:Math.round(size*.24)}}>{txt}</text>
 </svg>;
}

/* ───────────── barras ───────────── */

export type BarItem={label:string,value:number|null,highlight?:boolean,top?:string};

/** Barras verticais, escala pela maior. `value:null` mostra "sem leitura" (não uma barra zerada). Com mais de 8 itens, ou área
 *  estreita (< 480 px, na CSS), o valor do topo só aparece nas barras destacadas e o rótulo do eixo aparece um sim, outro não.
 *  O valor completo de todas as barras fica no aria-label. Anima só ao montar: o pai reinicia mudando a `key` (os cartões não devem remontar). */
export function Bars({items,height,label}:{items:BarItem[],height:number,label:string}){
 const max=Math.max(0,...items.map(i=>i.value??0));
 const summary=items.map(i=>`${i.label}: ${i.value==null?'sem leitura':(i.top??i.value.toLocaleString('pt-BR'))}`).join('; ');
 return <div className={`kpi-bars${items.length>8?' is-many':''}`} role="img" aria-label={`${label}. ${summary}`} style={{['--h' as string]:`${height}px`}}>
  {items.map((it,n)=>{
   const none=it.value==null;
   const pct=none||max<=0?0:Math.max(2,Math.round((it.value as number)/max*100));
   return <div key={n} className={`kpi-bar${it.highlight?' is-hi':''}`} style={{['--i' as string]:n}}>
    <span className="kpi-bar-top">{it.top??(none?'':(it.value as number).toLocaleString('pt-BR'))}</span>
    <span className="kpi-bar-col">
     {none?<span className="kpi-bar-none">sem leitura</span>
      :<span className={`kpi-bar-fill${it.highlight?' is-hi':''}`} style={{height:`${pct}%`}}/>}
    </span>
    <span className="kpi-bar-lab">{it.label}</span>
   </div>;
  })}
 </div>;
}
