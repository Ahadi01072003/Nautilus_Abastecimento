// Agenda de OS para imprimir ou salvar em PDF (A4 paisagem). Cabeçalho com o resumo para o gestor
// (quantidades, solicitantes, horas, recursos e alertas) e o cronograma: cada linha é uma OS inteira
// (eixo vertical) e as datas do período ficam no eixo horizontal; ou, na visualização em Lista, uma
// tabela com as mesmas OS. Organização (execução, setor ou status) igual à da Lista de OS e da
// Apresentação (lib/os-order). Sempre a mesma quantidade de linhas por folha.
import type {Metadata} from 'next';
import type {CSSProperties} from 'react';
import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {SESSION_COOKIE,sessionMember} from '@/lib/auth';
import {requirePage} from '@/lib/screen-routes';
import {agendaData} from '@/lib/agenda';
import {osNumber} from '@/lib/planning';
import {db,type Row} from '@/lib/db';
import {audit} from '@/lib/registry';
import {rateLimit} from '@/lib/security';
import {AppError} from '@/lib/domain';
import AgendaPrint from './print';
import {arrangeOrders,viewFromParams,DEFAULT_ARRANGE,EMPTY_FILTER,type Flags,type OsItem} from '@/lib/os-order';
import {dayRangeShort} from '@/lib/days';
export const dynamic='force-dynamic';

type Search=Promise<Record<string,string|string[]|undefined>>;
const one=(v:string|string[]|undefined)=>Array.isArray(v)?v[0]:v||'';
const br=(iso:string)=>iso.split('-').reverse().join('/');
export async function generateMetadata({searchParams}:{searchParams:Search}):Promise<Metadata>{
 const s=await searchParams,a=one(s.inicio),b=one(s.fim),c=one(s.setor);
 // O título vira o nome sugerido do arquivo ao salvar como PDF.
 return {title:`Agenda de OS ${a?br(a):''}${b&&b!==a?' a '+br(b):''}${c?' · '+c:''} · NAUTILUS`,robots:{index:false,follow:false}};
}

const TZ='America/Sao_Paulo',H=3600_000,DAY=24*H,OFF=3*H;
const PER_PAGE=10;
// Folhas "Recursos por OS": uma linha por OS com equipamentos (onde e quando), equipe e materiais.
const RES_PER_PAGE=10,RES_ITEMS=4;
// Espaço útil das linhas (mm): 1ª folha com o resumo completo; as demais com cabeçalho curto.
const AVAIL_FIRST=82,AVAIL_NEXT=146,ROW_MIN=7,ROW_MAX=14;
// Largura da coluna de identificação da OS e da área de datas (A4 paisagem, 277 mm úteis).
const LABEL_W=74,TIME_W=277-LABEL_W;
const f=new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
const hm=new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,hour:'2-digit',minute:'2-digit'});
const dmy=new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,day:'2-digit',month:'2-digit',year:'numeric'});
const wd=new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,weekday:'short'});
const dm=new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,day:'2-digit',month:'2-digit'});
const num=(n:number,d=0)=>n.toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d});
const hours=(h:number)=>h>=10?`${num(h)} h`:`${num(h,1)} h`;
const STATUS:Record<string,string>={programada:'Programada',em_andamento:'Em andamento',encerramento_pendente:'Encerramento pendente',concluida:'Concluída'};

const css=`
html,body{background:#dfe5e3!important;color:#0b1d25}
body{font:9pt/1.35 var(--f-body);margin:0}
.noprint{position:fixed;right:18px;top:18px;display:grid;gap:6px;justify-items:end;z-index:5}
.noprint button{background:#c8f25a;color:#0b1d25;border:0;border-radius:4px;padding:10px 16px;font-weight:700;cursor:pointer;box-shadow:0 4px 18px rgba(3,22,31,.18)}
.noprint small{font-size:11px;color:#4b5f66;background:#fff;padding:3px 6px;border-radius:3px}
.err{max-width:640px;margin:60px auto;background:#fff;padding:24px;border-radius:6px}
.page{width:297mm;height:210mm;box-sizing:border-box;padding:8mm 10mm 7mm;margin:10mm auto;background:#fff;box-shadow:0 6px 28px rgba(3,22,31,.16);display:flex;flex-direction:column;gap:3.2mm;overflow:hidden;position:relative;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.top{display:grid;grid-template-columns:38mm 1fr auto;align-items:end;gap:6mm;border-bottom:.9mm solid #03161f;padding-bottom:2mm}
.top img{width:30mm;height:auto}
.top .eye{font:600 6.8pt/1.2 var(--f-mono);letter-spacing:.16em;text-transform:uppercase;color:#087f77}
.top h1{margin:.4mm 0 0;font:850 17pt/1 var(--f-display);font-variation-settings:"wdth" 112;letter-spacing:-.02em}
.top h1 i{font-style:normal;color:#087f77}
.top .sec{margin-top:.8mm;font-size:9pt;color:#4b5f66}.top .sec b{color:#0b1d25}
.top .meta{text-align:right;font:500 7pt/1.5 var(--f-mono);color:#4b5f66}
.mini{display:flex;justify-content:space-between;align-items:baseline;border-bottom:.6mm solid #03161f;padding-bottom:1.6mm;font:600 7.4pt/1.2 var(--f-mono);letter-spacing:.08em;text-transform:uppercase;color:#4b5f66}
.mini b{font:800 11pt/1 var(--f-display);letter-spacing:-.01em;text-transform:none;color:#0b1d25;margin-right:3mm}
.kpis{display:grid;grid-template-columns:1.25fr repeat(5,1fr);border:.3mm solid #c7d0ce}
.kpis div{padding:1.3mm 2.4mm;border-right:.3mm solid #c7d0ce}.kpis div:last-child{border-right:0}
.kpis dt{font:600 6.2pt/1.2 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:#6c7c82}
.kpis dd{margin:.4mm 0 0;font:800 13pt/1 var(--f-mono);color:#0b1d25}.kpis dd small{font:500 7pt/1.3 var(--f-body);color:#4b5f66;display:block;margin-top:.6mm}
.kpis .lead dd{font-size:18pt;color:#087f77}
.cols{display:grid;grid-template-columns:.95fr 1.9fr 1.5fr .9fr;gap:3mm;min-height:0}
.card h2 small{font:500 6pt/1 var(--f-mono);letter-spacing:.06em;text-transform:none;color:#6c7c82;margin-left:1.4mm}
.uses li{grid-template-columns:auto minmax(0,1fr) auto}
.uses.wrap li>span{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.uses li>span:nth-child(2){color:#33474e}.uses li>span:nth-child(2) b{font:700 6.8pt var(--f-mono);color:#0b1d25}
.see{margin:.8mm 0 0;font:500 6pt/1.3 var(--f-mono);color:#6c7c82}
/* Recursos por OS */
.rtab{flex:1;min-height:0;display:flex;flex-direction:column;border:.3mm solid #9fb0ad}
.rtab .rh,.rtab .rr{display:grid;grid-template-columns:36mm 62mm 76mm 52mm 1fr}
.rtab .rh{background:#eef1f0;border-bottom:.4mm solid #9fb0ad}
.rtab .rh span{font:700 6.2pt/1 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:#4b5f66;padding:2.2mm 2.4mm;border-right:.3mm solid #c7d0ce}
.rtab .rr{flex:1 1 0;min-height:0;border-bottom:.3mm solid #c7d0ce;overflow:hidden}
.rtab .rr:last-of-type{border-bottom:0}.rtab .rr:nth-of-type(even){background:#f7f9f8}
.rtab .rr>div{padding:1.4mm 2.4mm;border-right:.3mm solid #dde3e1;overflow:hidden;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:.5mm;font-size:6.8pt;line-height:1.25;color:#33474e}
.rtab .rr>div:first-child{border-left:1.4mm solid var(--c)}
.rtab .rr.blank>div:first-child{border-left:0}
.rtab .rr b{color:#0b1d25}.rtab .rr .k{font:700 7pt var(--f-mono);color:#0b1d25}
.rtab .rr .ln{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rtab .rr .mut{color:#6c7c82}
.card{border:.3mm solid #c7d0ce;padding:1.6mm 2.4mm;min-width:0;overflow:hidden}
.card h2{margin:0 0 1.4mm;font:700 6.6pt/1.2 var(--f-mono);letter-spacing:.14em;text-transform:uppercase;color:#087f77}
.stack{display:flex;height:3.2mm;border-radius:.6mm;overflow:hidden;margin-bottom:1.6mm;border:.2mm solid #c7d0ce}
.stack i{display:block;height:100%}
.rows{display:grid;gap:.7mm;margin:0;padding:0;list-style:none}
.rows li{display:grid;grid-template-columns:auto 1fr auto;gap:2mm;align-items:center;font-size:7.2pt;line-height:1.25;min-width:0}
.rows li span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rows li b{font:700 7.6pt var(--f-mono)}
.sw{width:2.6mm;height:2.6mm;border-radius:.4mm;border:.2mm solid rgba(0,0,0,.25)}
.tag{font:700 6.8pt/1 var(--f-mono);padding:.6mm 1mm;border-radius:.5mm;background:#eef1f0;border:.2mm solid #c7d0ce;white-space:nowrap}
.res{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.alert li{grid-template-columns:auto 1fr;color:#7a2a12;align-items:start}.alert li span:last-child{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}.ok{font-size:7.6pt;color:#3f7d0e}
.muted{color:#6c7c82;font-size:7.4pt}
.gantt{flex:1;min-height:0;display:flex;flex-direction:column;border:.3mm solid #9fb0ad;position:relative}
.gh{display:grid;grid-template-columns:${LABEL_W}mm 1fr;border-bottom:.4mm solid #9fb0ad;background:#eef1f0}
.gh .lbl{font:700 6.4pt/1 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:#4b5f66;padding:0 2.4mm;display:flex;align-items:center;border-right:.3mm solid #9fb0ad}
.days{position:relative;height:8.4mm}
.days span{position:absolute;top:0;bottom:0;display:flex;flex-direction:column;align-items:center;justify-content:center;border-left:.2mm solid #d3dbd9;font:600 5.8pt/1.15 var(--f-mono);color:#4b5f66;text-transform:uppercase;overflow:hidden}
.days span b{font:800 7.6pt/1.1 var(--f-mono);color:#0b1d25;text-transform:none}
.days span.we{background:#e2e8e6}.days span.mo{border-left:.5mm solid #4b5f66}.days span.today{background:#0b1d25;color:#fff}.days span.today b{color:#c8f25a}.days span.todayh b{box-shadow:inset 0 -.6mm 0 #d92d20}
.hours{position:absolute;left:0;right:0;bottom:0;height:3mm}
.hours i{position:absolute;bottom:0;font:500 5.4pt/1 var(--f-mono);font-style:normal;color:#6c7c82;translate:-50% 0}
/* Sempre ${PER_PAGE} linhas por folha, dividindo a altura toda: a moldura do cronograma vai até o rodapé mesmo com poucas OS. */
.orow{display:grid;grid-template-columns:${LABEL_W}mm 1fr;border-bottom:.3mm solid #c7d0ce;overflow:hidden;flex:1 1 0;min-height:0}
.orow.blank .oinfo{border-left:0;padding:0}
.orow:last-of-type{border-bottom:0}
.orow:nth-child(even){background:#f7f9f8}
.oinfo{display:flex;flex-direction:column;justify-content:center;gap:.3mm;padding:0 2.4mm 0 3mm;border-right:.3mm solid #9fb0ad;border-left:1.4mm solid var(--c);overflow:hidden;min-width:0}
.oinfo .l1{display:flex;justify-content:space-between;gap:2mm;font:700 6.4pt/1.15 var(--f-mono);color:#0b1d25;white-space:nowrap}
.oinfo .l1 span{font-weight:500;color:#33474e;overflow:hidden;text-overflow:ellipsis}
.oinfo .l1 b{flex:none}.oinfo .l1 .sc{display:inline-block;margin-left:1mm;padding:.2mm .8mm;border:.2mm solid #9fb0ad;border-radius:.5mm;background:#fff;font:700 6pt/1 var(--f-mono);color:#0b1d25}
.oinfo .l1 .sc.none{font-weight:500;color:#6c7c82;border-style:dashed}
.oinfo .l2{font:700 7.8pt/1.15 var(--f-body);color:#0b1d25;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:var(--lines);overflow:hidden;overflow-wrap:anywhere}
.oinfo .l3{font:500 6.3pt/1.2 var(--f-body);color:#33474e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.otime{position:relative;background-image:var(--grid)}
.otime .we{position:absolute;top:0;bottom:0;background:rgba(75,95,102,.07)}
.otime .now{position:absolute;top:0;bottom:0;width:.5mm;background:#d92d20;translate:-50% 0;z-index:3}
.bar{position:absolute;top:22%;bottom:22%;box-sizing:border-box;border:.3mm solid var(--line);border-left:1.2mm solid var(--c);background:var(--bg);border-radius:.8mm;display:flex;align-items:center;padding:0 1.2mm;overflow:hidden;z-index:2;font:600 6.2pt/1 var(--f-mono);color:#0b1d25;white-space:nowrap}
.bar.done{background:repeating-linear-gradient(135deg,#fff 0 1.2mm,#eef1f0 1.2mm 2.4mm);border-left-style:double}
.bar.live{box-shadow:inset 0 0 0 .35mm var(--c)}
.bar.contl{border-top-left-radius:0;border-bottom-left-radius:0;border-left-style:dashed}
.bar.contr{border-top-right-radius:0;border-bottom-right-radius:0;border-right:.6mm dashed var(--c)}
.empty{position:absolute;left:${LABEL_W}mm;right:0;top:45%;margin:0;text-align:center;color:#4b5f66;font-size:10pt;z-index:4}
.legend{display:flex;flex-wrap:wrap;gap:4mm;font-size:6.8pt;color:#4b5f66;align-items:center}
.legend i{display:inline-block;width:6mm;height:2.6mm;margin-right:1.2mm;vertical-align:-.4mm;border:.3mm solid #6c7c82;border-left:1.2mm solid #0b1d25;background:#fff}
.legend i.t{width:.5mm;border:0;background:#d92d20}
.legend i.d{background:repeating-linear-gradient(135deg,#fff 0 1mm,#e5eae8 1mm 2mm);border-left-style:double}
.legend i.l{box-shadow:inset 0 0 0 .3mm #0b1d25}
.legend i.c{border-right:.6mm dashed #0b1d25;border-left-style:dashed}
.foot{display:flex;justify-content:space-between;gap:4mm;font:500 6.6pt/1.2 var(--f-mono);letter-spacing:.06em;color:#6c7c82}
/* Cabeçalho de grupo (setor ou status) ocupa uma linha, igual na Lista e no Gantt. */
.orow.grp{background:#e8eeec!important;flex:0 0 6mm}
.orow.grp .oinfo{border-left:0;flex-direction:row;align-items:center;justify-content:flex-start;gap:2mm;font:800 7.6pt/1 var(--f-body);color:#0b1d25}
.orow.grp .oinfo small{font:600 6.4pt/1 var(--f-mono);color:#087f77}
.orow.grp .otime{background-image:none}
.ltab{flex:1;min-height:0;display:flex;flex-direction:column;border:.3mm solid #9fb0ad}
.ltab .lh,.ltab .lr{display:grid;grid-template-columns:30mm 30mm 1fr 30mm 56mm 52mm}
.ltab .lh{background:#eef1f0;border-bottom:.4mm solid #9fb0ad}
.ltab .lh span{font:700 6.2pt/1 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:#4b5f66;padding:2.2mm 2.4mm;border-right:.3mm solid #c7d0ce}
.ltab .lr{flex:1 1 0;min-height:0;border-bottom:.3mm solid #c7d0ce;overflow:hidden}
.ltab .lr:last-of-type{border-bottom:0}.ltab .lr:nth-of-type(even){background:#f7f9f8}
.ltab .lr>div{padding:1.2mm 2.4mm;border-right:.3mm solid #dde3e1;overflow:hidden;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:.4mm;font-size:7pt;line-height:1.25;color:#33474e}
.ltab .lr>div:first-child{border-left:1.4mm solid var(--c)}
.ltab .lr b{color:#0b1d25}.ltab .lr .k{font:700 7pt var(--f-mono);color:#0b1d25}
.ltab .lr .ln{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ltab .lr .mut{color:#6c7c82}.ltab .lr .warn{color:#b42318;font-weight:700}
.ltab .lr.grp{flex:0 0 6mm;background:#e8eeec!important}
.ltab .lr.grp>div{grid-column:1/-1;flex-direction:row;align-items:center;justify-content:flex-start;gap:2mm;border-left:0;font:800 7.6pt/1 var(--f-body);color:#0b1d25}
.ltab .lr.grp small{font:600 6.4pt/1 var(--f-mono);color:#087f77}
.ltab .lr.blank>div:first-child{border-left:0}
@media print{html,body{background:#fff!important}.noprint{display:none}.page{margin:0;box-shadow:none;break-after:page}.page:last-child{break-after:auto}@page{size:A4 landscape;margin:0}}
`;

export default async function Agenda({searchParams}:{searchParams:Search}){
 const s=await searchParams;
 const token=(await cookies()).get(SESSION_COOKIE)?.value;
 const member=await sessionMember(token).catch(()=>null);
 if(!member||member.must_change_password)redirect('/');
 let r:Awaited<ReturnType<typeof agendaData>>;
 try{await requirePage(member,'/agenda');await rateLimit(member.id,'export');r=await agendaData(member,{from:one(s.inicio),to:one(s.fim),sector:one(s.setor)});}
 catch(e){if(!(e instanceof AppError))throw e;return <main><style>{css}</style><div className="err"><h1>Agenda indisponível</h1><p>{e.message}</p></div></main>;}
 await db().tx(tx=>audit(tx,member,'Exportação: agenda de OS',`agenda:${one(s.inicio)}:${one(s.fim)}:${one(s.setor)||'todos'}`,{from:one(s.inicio),to:one(s.fim),sector:one(s.setor)||null,orders:r.orders.length}));
 const t0=Date.parse(r.period.from),t1=Date.parse(r.period.to),sum=r.summary;
 // Visualização (Gantt ou Lista) e organização escolhidas ao exportar; sem escolha, Gantt por ordem de execução.
 const q=new URLSearchParams(Object.entries(s).map(([k,v])=>[k,one(v)]));
 const chosen=viewFromParams(q),arrange=chosen.arrange||DEFAULT_ARRANGE,asList=one(s.vis)==='lista';
 const groups=arrangeOrders(r.orders as (OsItem&Row)[],arrange,EMPTY_FILTER,Date.parse(r.generatedAt),c=>{const o=(r.orders as Row[]).find(x=>x.sector_code===c);return o?.sector_name?`${c} · ${o.sector_name}`:c;});
 // Linhas da folha: cabeçalho de grupo e OS ocupam uma linha cada; o grupo que continua na folha
 // seguinte repete o cabeçalho ("continuação").
 type Slot={kind:'grp',label:string,count:number,cont?:boolean}|{kind:'os',o:Row,flags:Flags,n:number};
 const pages:Slot[][]=[];let cur:Slot[]=[],n=0;
 for(const g of groups){g.rows.forEach((x,i)=>{
  if(g.label&&i===0&&cur.length>=PER_PAGE-1){pages.push(cur);cur=[];}
  if(cur.length>=PER_PAGE){pages.push(cur);cur=[];}
  if(g.label&&(i===0||cur.length===0))cur.push({kind:'grp',label:g.label,count:g.rows.length,cont:i>0});
  cur.push({kind:'os',o:x.item,flags:x.flags,n:++n});});}
 if(cur.length||!pages.length)pages.push(cur);
 const modeLabel=arrange.mode==='setor'?`por setor (${arrange.sectorDir==='asc'?'A→Z':'Z→A'})`:arrange.mode==='status'?'por status (prioridade operacional)':`ordem de execução (${arrange.dir==='asc'?'crescente':'decrescente'})`;
 // Eixo horizontal: os dias do período (com horas quando o período é curto).
 const days=r.period.days,span=t1-t0,colW=TIME_W/days;
 const pct=(t:number)=>Math.max(0,Math.min(100,(t-t0)/span*100));
 const dayList=Array.from({length:days},(_,i)=>t0+i*DAY);
 const wdNum=(t:number)=>new Date(t).getUTCDay(); // t0 é 00:00 de Brasília (03:00 UTC): mesmo dia
 const hourStep=days<=1?2:days<=3?6:days<=7?12:0;
 const hourTicks=hourStep?dayList.flatMap(d=>Array.from({length:24/hourStep-1},(_,k)=>d+(k+1)*hourStep*H)):[];
 const now=Date.parse(r.generatedAt),nowIn=now>=t0&&now<t1; // momento da emissão (gerado no servidor)
 const grid=`repeating-linear-gradient(90deg,#d8dfdd 0 .2mm,transparent .2mm ${100/days}%)`;
 const range=`${dmy.format(t0)}${r.period.days>1?' a '+dmy.format(t1-1):''}`;
 const sectorLabel=r.sector?<><b>Setor {r.sector.code}</b> · {r.sector.name}</>:<b>Todos os setores</b>;
 const issued=`Emitida em ${f.format(new Date(r.generatedAt)).replace(',','')} por ${member.name}`;
 const totalLabel=(n:number)=>`${n} OS`;
 const st=sum.byStatus as Record<string,number>;
 const orgTotal=Math.max(1,sum.total);

 // Período curto: "26/10 07:00–17:00" no mesmo dia; com data nas duas pontas quando passa de um dia.
 const per=(a:string,b:string)=>{const days=dayRangeShort(a,b);if(days)return days;const x=Date.parse(a),y=Date.parse(b);return dm.format(x)===dm.format(y)?`${dm.format(x)} ${hm.format(x)}–${hm.format(y)}`:`${dm.format(x)} ${hm.format(x)} → ${dm.format(y)} ${hm.format(y)}`;};
 const osShort=(n:number)=>osNumber(n).replace('OS ','');
 // Recursos por OS na mesma ordem da organização escolhida.
 const ordered=groups.flatMap(g=>g.rows.map(x=>x.item as Row));
 const resPages:Row[][]=[];for(let i=0;i<ordered.length;i+=RES_PER_PAGE)resPages.push(ordered.slice(i,i+RES_PER_PAGE));
 const sheets=pages.length+resPages.length;
 const header=<>
  <div className="top">
   {/* eslint-disable-next-line @next/next/no-img-element -- Logo estático, mesmo arquivo na impressão. */}
   <img src="/logo-color.svg" alt="OceanPact LOG" width={240} height={118}/>
   <div><div className="eye">NAUTILUS · agenda de OS programadas · {asList?'lista':'Gantt'}</div><h1>{range}<i>.</i></h1><div className="sec">{sectorLabel} · {r.period.days} dia(s) · {modeLabel} · horários de Brasília</div></div>
   <div className="meta">{issued}<br/>{sum.realized?`${sum.realized} realizada(s) sem planejamento incluída(s)`:'Somente OS lançadas (sem canceladas)'}</div>
  </div>
  <dl className="kpis">
   <div className="lead"><dt>Total de OS</dt><dd>{sum.total}<small>{st.programada||0} programada(s) · {(st.em_andamento||0)+(st.encerramento_pendente||0)} em andamento · {st.concluida||0} concluída(s)</small></dd></div>
   <div><dt>Horas planejadas</dt><dd>{hours(sum.hours)}<small>no período da agenda</small></dd></div>
   <div><dt>Solicitantes</dt><dd>{sum.orgs.length}<small>{sum.orgs[0]?`maior: ${sum.orgs[0].acronym} (${sum.orgs[0].count})`:'—'}</small></dd></div>
   <div><dt>Equipamentos</dt><dd>{sum.equipment.length}<small>reservados nas OS</small></dd></div>
   <div><dt>Pessoas alocadas</dt><dd>{sum.people}<small>colaboradores distintos</small></dd></div>
   <div><dt>Dia mais cheio</dt><dd>{sum.busiest?br(sum.busiest.day).slice(0,5):'—'}<small>{sum.busiest?`${sum.busiest.count} OS · ${sum.days} dia(s) com OS`:'sem OS'}</small></dd></div>
  </dl>
  <div className="cols">
   <section className="card"><h2>OS por solicitante</h2>
    <div className="stack">{sum.orgs.map((o:Row)=><i key={o.acronym} style={{width:`${o.count/orgTotal*100}%`,background:o.color}}/>)}</div>
    <ul className="rows">{sum.orgs.slice(0,5).map((o:Row)=><li key={o.acronym}><i className="sw" style={{background:o.color}}/><span><b>{o.acronym}</b> · {o.name}</span><b>{o.count} · {num(o.count/orgTotal*100)}% · {hours(o.hours)}</b></li>)}
     {sum.orgs.length>5&&<li><i/><span className="muted">+ {sum.orgs.length-5} solicitante(s)</span><i/></li>}{!sum.orgs.length&&<li><i/><span className="muted">Nenhuma OS no período.</span><i/></li>}</ul>
   </section>
   <section className="card"><h2>Equipamentos reservados<small>OS · local · horário · horas</small></h2>
    {/* Uma linha por equipamento: com uma só OS, diz onde e quando; com várias, quais OS (detalhe na folha de recursos). */}
    <ul className="rows uses">{(sum.equipment as Row[]).slice(0,5).map(e=>{const u=e.uses as Row[];
     return <li key={e.tag} title={`${e.tag}${e.type?' · '+e.type:''}: ${u.map(x=>`${osNumber(x.number)} ${per(x.start,x.end)}`).join(' | ')}`}><span className="tag">{e.tag}</span>
      {u.length===1?<span><b>OS {osShort(u[0].number)}</b>{u[0].location?` · ${u[0].location}`:''} · {per(u[0].start,u[0].end)}</span>
       :<span><b>{u.length} OS</b> · {u.slice(0,3).map(x=>osShort(x.number)).join(', ')}{u.length>3?` +${u.length-3}`:''} · {dm.format(Date.parse(u[0].start))} a {dm.format(Date.parse(u[u.length-1].end))}</span>}
      <b>{hours(e.hours)}</b></li>;})}
     {!sum.equipment.length&&<li><i/><span className="muted">Nenhum equipamento reservado.</span><i/></li>}</ul>
    {sum.equipment.length>0&&<p className="see">{sum.equipment.length>5?`+ ${sum.equipment.length-5} equipamento(s) · `:''}Cada reserva em “Recursos por OS” (folha {pages.length+1})</p>}
   </section>
   <section className="card"><h2>Materiais previstos<small>total · OS</small></h2>
    <ul className="rows uses wrap">{sum.materials.slice(0,5).map((m:Row)=><li key={m.name+m.unit}><b>{num(m.amount,m.amount%1?1:0)} {m.unit}</b><span>{m.name} → <b>{(m.uses as Row[]).length>2?`${(m.uses as Row[]).length} OS`:(m.uses as Row[]).map((u,i)=>`${i?'':'OS '}${osShort(u.number)}${(m.uses as Row[]).length>1?` (${num(u.amount,u.amount%1?1:0)})`:''}`).join(', ')}</b></span><i/></li>)}
     {!sum.materials.length&&<li><i/><span className="muted">Nenhum material previsto.</span><i/></li>}</ul>
    {sum.materials.length>0&&<p className="see">{sum.materials.length>5?`+ ${sum.materials.length-5} material(is) · `:''}Quantidade por OS em “Recursos por OS” (folha {pages.length+1})</p>}
   </section>
   <section className="card"><h2>Atenção</h2>
    {sum.alerts.length?<ul className="rows alert">{sum.alerts.slice(0,4).map((a:Row,i:number)=><li key={i}><span className="tag">{a.tag}</span><span>{a.text}</span></li>)}{sum.alerts.length>4&&<li><i/><span className="muted">+ {sum.alerts.length-4} alerta(s)</span></li>}</ul>
     :<p className="ok">Nenhum equipamento da agenda bloqueado ou com preventiva vencida.</p>}
    {r.truncated&&<p className="muted">A agenda foi limitada a 600 OS: reduza o período.</p>}
   </section>
  </div>
 </>;

 return <main><style>{css}</style><AgendaPrint auto={one(s.imprimir)==='1'}/>
  {pages.map((slots,p)=>{
   // Altura estimada da linha (a 1ª folha tem o resumo completo): decide quanto texto cabe no bloco.
   const row=Math.max(ROW_MIN,Math.min(ROW_MAX,(p===0?AVAIL_FIRST:AVAIL_NEXT)/PER_PAGE));
   const lines=row>=10?2:1,meta=row>=(lines===2?13.5:10.5);
   const nums=slots.flatMap(x=>x.kind==='os'?[x.n]:[]),first=nums[0],last=nums[nums.length-1];
   const groupRow=(x:Slot&{kind:'grp'},i:number,cls:string)=><div key={'g'+i} className={cls}><div className="oinfo">{x.label}{x.cont?' (continuação)':''}<small>{x.count} OS</small></div>{cls.startsWith('orow')&&<div className="otime"/>}</div>;
   return <section key={p} className="page">
    {p===0?header:<div className="mini"><span><b>Agenda de OS · {range}</b>{r.sector?`Setor ${r.sector.code}`:'Todos os setores'} · {modeLabel}</span><span>Folha {p+1} de {sheets}</span></div>}
    {asList?<div className="ltab">
     <div className="lh"><span>OS · setor</span><span>Situação</span><span>Atividade · local</span><span>Solicitante</span><span>Planejado</span><span>Real</span></div>
     {slots.map((x,i)=>x.kind==='grp'?<div key={'g'+i} className="lr grp"><div>{x.label}{x.cont?' (continuação)':''}<small>{x.count} OS</small></div></div>:(()=>{const o=x.o;
      return <div key={o.id} className="lr" style={{['--c' as string]:o.org_color} as CSSProperties}>
       <div><span className="k">{osNumber(o.number)}</span><span>{o.sector_code||<span className="mut">sem setor</span>}</span></div>
       <div><span>{STATUS[o.status]||o.status}</span>{x.flags.late&&<span className="warn">início vencido</span>}{x.flags.overdue&&<span className="warn">prazo vencido</span>}</div>
       <div><b className="ln">{o.activity_name}</b><span className="ln">{o.location_name||'Local não informado'}</span></div>
       <div><b>{o.org_acronym}</b><span className="ln mut">{o.requester_name||o.org_name}</span></div>
       <div><span className="ln">{per(o.planned_start,o.planned_end)}</span></div>
       <div><span className="ln">{o.actual_start?(o.actual_end?per(o.actual_start,o.actual_end):`${dm.format(Date.parse(o.actual_start))} ${hm.format(Date.parse(o.actual_start))} → em curso`):<span className="mut">não iniciada</span>}</span></div>
      </div>;})())}
     {Array.from({length:Math.max(0,PER_PAGE-slots.length)},(_,i)=><div key={'lb'+i} className="lr blank" aria-hidden="true"><div/><div/><div/><div/><div/><div/></div>)}
     {!slots.length&&<p className="empty" style={{left:0}}>Nenhuma OS programada {r.sector?`para o setor ${r.sector.code} `:''}entre {range}.</p>}
    </div>:<div className="gantt">
     <div className="gh"><div className="lbl">OS · atividade</div>
      <div className="days">{dayList.map((d,i)=>{const w=wdNum(d),m=new Date(d+OFF).getUTCDate()===1;
       return <span key={d} className={[w===0||w===6?'we':'',m&&i>0?'mo':'',nowIn&&now>=d&&now<d+DAY?(hourStep?'todayh':'today'):''].filter(Boolean).join(' ')} style={{left:`${i/days*100}%`,width:`${100/days}%`,justifyContent:hourStep?'flex-start':'center',paddingTop:hourStep?'.8mm':0}}>
        {colW>=7?wd.format(d+OFF).replace('.',''):wd.format(d+OFF).slice(0,1)}<b>{colW>=9?dm.format(d+OFF):new Date(d+OFF).getUTCDate()}</b></span>;})}
       {hourStep>0&&<div className="hours">{hourTicks.map(t=><i key={t} style={{left:`${pct(t)}%`}}>{String(new Date(t-OFF).getUTCHours()).padStart(2,'0')}h</i>)}</div>}</div></div>
     {slots.map((x,i)=>{if(x.kind==='grp')return groupRow(x,i,'orow grp');const o=x.o;const s0=Date.parse(o.planned_start),e0=Date.parse(o.planned_end),l=pct(s0),wPct=Math.max(.6,pct(e0)-l),wMm=wPct*TIME_W/100;
      const contL=s0<t0,contR=e0>t1,live=['em_andamento','encerramento_pendente'].includes(o.status);
      const sameDay=dm.format(s0)===dm.format(e0),dayRng=dayRangeShort(s0,e0);
      const when=dayRng??(sameDay?`${dm.format(s0)} ${hm.format(s0)}–${hm.format(e0)}`:`${dm.format(s0)} ${hm.format(s0)} → ${dm.format(e0)} ${hm.format(e0)}`);
      // Texto da barra: OS de vários dias leva a data no início e no fim (nunca "09:00–09:00"). Por dia: só os dias.
      const barText=(mm:number)=>{const a=contL?'◂ ':'',b=contR?' ▸':'';
       if(dayRng)return mm>=(dayRng.length>5?24:10)?`${a}${dayRng}${b}`:'';
       if(sameDay)return mm>=17?`${a}${hm.format(s0)}–${hm.format(e0)}${b}`:mm>=9?hm.format(s0):'';
       return mm>=36?`${a}${dm.format(s0)} ${hm.format(s0)} → ${dm.format(e0)} ${hm.format(e0)}${b}`:mm>=26?`${a}${hm.format(s0)} → ${dm.format(e0)} ${hm.format(e0)}${b}`:mm>=14?`${a}${dm.format(s0)} ${hm.format(s0)}`:'';};
      const eq=(o.equipment as Row[]).map(e=>e.tag).join(', ');
      const info=[o.org_acronym,o.location_name,eq,(o.people as string[]).length?`${(o.people as string[]).length} pessoa(s)`:''].filter(Boolean).join(' · ');
      const cls=['bar',o.status==='concluida'?'done':'',live?'live':'',contL?'contl':'',contR?'contr':''].filter(Boolean).join(' ');
      const vars={['--c' as string]:o.org_color,['--bg' as string]:`color-mix(in srgb,${o.org_color} 16%,#fff)`,['--line' as string]:`color-mix(in srgb,${o.org_color} 50%,#fff)`,['--lines' as string]:lines} as CSSProperties;
      return <div key={o.id} className="orow" style={vars}>
       <div className="oinfo" title={`${osNumber(o.number)} · ${o.activity_name} · ${STATUS[o.status]||o.status}`}>
        <div className="l1"><b>{osNumber(o.number)}{o.sector_code?<span className="sc" title={o.sector_name||undefined}>{o.sector_code}</span>:<span className="sc none">sem setor</span>}{o.origin==='realizada'?' · R':''}{o.status==='concluida'?' ✓':live?' ●':''}</b><span>{when}</span></div>
        <div className="l2">{o.activity_name}</div>
        {meta&&<div className="l3">{info}</div>}
       </div>
       <div className="otime" style={{['--grid' as string]:grid} as CSSProperties}>
        {dayList.filter(d=>{const w=wdNum(d);return w===0||w===6;}).map(d=><i key={d} className="we" style={{left:`${pct(d)}%`,width:`${100/days}%`}}/>)}
        <div className={cls} style={{left:`${l}%`,width:`${wPct}%`}}>{barText(wMm)}</div>
        {nowIn&&<i className="now" style={{left:`${pct(now)}%`}}/>}
       </div>
      </div>;})}
     {Array.from({length:Math.max(0,PER_PAGE-slots.length)},(_,i)=><div key={'blank'+i} className="orow blank" aria-hidden="true">
      <div className="oinfo"/>
      <div className="otime" style={{['--grid' as string]:grid} as CSSProperties}>
       {dayList.filter(d=>{const w=wdNum(d);return w===0||w===6;}).map(d=><i key={d} className="we" style={{left:`${pct(d)}%`,width:`${100/days}%`}}/>)}
       {nowIn&&<i className="now" style={{left:`${pct(now)}%`}}/>}
      </div>
     </div>)}
     {!slots.length&&<p className="empty">Nenhuma OS programada {r.sector?`para o setor ${r.sector.code} `:''}entre {range}.</p>}
    </div>}
    {asList?<div className="legend"><span>Lista na organização escolhida ({modeLabel}) · cor = solicitante · horários de Brasília</span></div>:<div className="legend"><span>Cor = solicitante · barra = período planejado da OS inteira</span><span><i/>Programada</span><span><i className="l"/>● Em andamento</span><span><i className="d"/>✓ Concluída</span><span><i className="c"/>◂ ▸ Começa ou termina fora do período</span><span><i className="t"/>Hoje</span><span>R = realizada sem planejamento</span></div>}
    <div className="foot"><span>Folha {p+1} de {sheets} · {nums.length?`OS ${first}–${last} de ${totalLabel(sum.total)}`:'sem OS'} · {PER_PAGE} linhas por folha</span><span>Horários de Brasília · NAUTILUS</span></div>
   </section>;})}
  {resPages.map((list,q)=>{const sheet=pages.length+q+1;
   return <section key={'res'+q} className="page">
    <div className="mini"><span><b>Recursos por OS · {range}</b>{r.sector?`Setor ${r.sector.code}`:'Todos os setores'}</span><span>Folha {sheet} de {sheets}</span></div>
    <div className="rtab">
     <div className="rh"><span>OS · setor</span><span>Atividade · local · período</span><span>Equipamentos · reserva (horas)</span><span>Equipe</span><span>Materiais</span></div>
     {list.map(o=>{const eqs=o.equipment as Row[],people=o.people as string[],fns=o.functions as Row[],mats=o.materials as Row[];
      return <div key={o.id} className="rr" style={{['--c' as string]:o.org_color} as CSSProperties}>
       <div><span className="k">{osNumber(o.number)}</span><span>{o.sector_code||<span className="mut">sem setor</span>} · {o.org_acronym}</span><span className="mut">{STATUS[o.status]||o.status}</span></div>
       <div><b className="ln">{o.activity_name}</b><span className="ln">{o.location_name||'Local não informado'}</span><span className="ln">{per(o.planned_start,o.planned_end)}</span></div>
       <div>{eqs.length?<>{eqs.slice(0,RES_ITEMS).map(e=><span key={e.id} className="ln" title={`${e.tag} · ${e.type||''} · ${e.steps.join(', ')}`}><b>{e.tag}</b>{e.type?` ${e.type}`:''} · {per(e.start,e.end)} ({hours(e.hours)}){e.location&&e.location!==o.location_name?` · ${e.location}`:''}</span>)}
        {eqs.length>RES_ITEMS&&<span className="mut">+ {eqs.length-RES_ITEMS} equipamento(s)</span>}</>:<span className="mut">Sem equipamento reservado</span>}</div>
       <div>{people.length?<span>{people.slice(0,6).join(', ')}{people.length>6?` +${people.length-6}`:''}</span>:<span className="mut">Ninguém alocado</span>}
        {fns.length>0&&<span className="mut ln">{fns.map(f=>`${f.quantity}× ${f.name}`).join(' · ')}</span>}</div>
       <div>{mats.length?<>{mats.slice(0,RES_ITEMS).map((m,i)=><span key={i} className="ln"><b>{num(Number(m.amount),Number(m.amount)%1?1:0)} {m.unit}</b> {m.name}</span>)}
        {mats.length>RES_ITEMS&&<span className="mut">+ {mats.length-RES_ITEMS} material(is)</span>}</>:<span className="mut">Sem material previsto</span>}</div>
      </div>;})}
     {Array.from({length:RES_PER_PAGE-list.length},(_,i)=><div key={'rb'+i} className="rr blank" aria-hidden="true"><div/><div/><div/><div/><div/></div>)}
    </div>
    <div className="legend"><span>Equipamentos: horário e horas da reserva na OS (recortadas ao período da agenda); local da etapa quando difere do local da OS. Materiais e funções somam as etapas incluídas.</span></div>
    <div className="foot"><span>Folha {sheet} de {sheets} · OS {q*RES_PER_PAGE+1}–{q*RES_PER_PAGE+list.length} de {totalLabel(sum.total)}</span><span>Horários de Brasília · NAUTILUS</span></div>
   </section>;})}
 </main>;
}
