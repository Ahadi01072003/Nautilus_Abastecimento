'use client';
// Operação › OS: faixa de ações da etapa que está sendo apontada (logo abaixo da linha do tempo), barra fixa do
// celular e aviso de OS pausada por impacto. Enquanto um impacto que pausa a OS estiver aberto, Iniciar e Retomar
// ficam travados para todos (o servidor recusa com a mesma mensagem); só "Finalizar impacto" tira a pausa.
import {useEffect,useRef,useSyncExternalStore,type ReactNode} from 'react';
import {DropdownMenu} from 'radix-ui';
import {AlertTriangle,Ban,Ellipsis,MessageSquarePlus,Pause,PauseCircle,Play,RotateCcw,Square,Zap} from 'lucide-react';
import type {Marker} from '@/lib/step-marker';
import {fmt,type R} from './kit';
import {ICONS} from './step-timeline';

/** Ações da OS aberta, para a faixa (tablet e computador) e para a barra fixa do celular.
 * `orderClosed` vale para OS concluída ou cancelada. `onFinishImpact` sem id: o único impacto aberto, ou a escolha
 * entre os abertos começando pelo mais antigo (finishTarget). */
export type OsActs={canExecute:boolean,canPlan:boolean,busy:boolean,osPaused:boolean,orderClosed:boolean,onNote:(kind:'ocorrencia'|'impacto')=>void,onStart:()=>void,onPause:()=>void,onResume:()=>void,onFinish:()=>void,onDispense:()=>void,onFinishImpact:(id?:string)=>void};

export const PAUSED_BY_IMPACT='OS pausada por impacto: finalize o impacto para retomar.';
const ACTIVE=['em_execucao','pausada','bloqueada'];

/** Botão de estado da etapa: Iniciar, Pausar ou Retomar (etapa encerrada não tem). */
function stateAction(step:R|null):'start'|'pause'|'resume'|null{
 if(!step)return null;
 if(step.status==='nao_iniciada')return 'start';
 if(step.status==='em_execucao')return 'pause';
 return ['pausada','bloqueada'].includes(step.status)?'resume':null;
}

/** Impactos que pausam a OS e continuam abertos, do mais antigo ao mais novo. */
export function pausingImpacts(occurrences:R[]):R[]{
 const start=(o:R)=>Date.parse(o.impact_start||o.occurred_at);
 return occurrences.filter(o=>Number(o.pauses_os)===1&&o.status==='aberto').sort((a,b)=>start(a)-start(b)||String(a.id).localeCompare(String(b.id)));
}

const parts=(f:Intl.DateTimeFormat,t:number)=>Object.fromEntries(f.formatToParts(t).map(p=>[p.type,p.value]));
const spFmt=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hourCycle:'h23',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
/** "desde 10:42" no mesmo dia de Brasília; em outro dia (ou sem o relógio), "desde 07/12 22:05". */
export function pauseSince(start:string,now?:number):string{
 const p=parts(spFmt,Date.parse(start)),hm=`${p.hour}:${p.minute}`;
 if(now!=null){const n=parts(spFmt,now);if(n.day===p.day&&n.month===p.month&&n.year===p.year)return `desde ${hm}`;}
 return `desde ${p.day}/${p.month} ${hm}`;
}

/** "<categoria> · desde 10:42": o impacto no aviso de OS pausada e na escolha de qual finalizar. */
const impactLine=(o:R,now?:number)=>`${o.category_name||'sem categoria'} · ${pauseSince(o.impact_start||o.occurred_at,now)}`;

/** Impacto que "Finalizar impacto" abre: o do id; sem id, o único aberto direto, ou o mais antigo com a escolha
 * entre todos (`pick`). `impacts` vem de pausingImpacts (do mais antigo ao mais novo). */
export function finishTarget(impacts:R[],id?:string):{item:R,pick:boolean}|null{
 const item=id?impacts.find(o=>o.id===id):impacts[0];
 return item?{item,pick:!id&&impacts.length>1}:null;
}

/** Opções da escolha do impacto a finalizar, na ordem recebida. */
export function impactOptions(impacts:R[],now?:number):{value:string,label:string}[]{
 return impacts.map(o=>({value:String(o.id),label:impactLine(o,now)}));
}

/** Nome no histórico da pausa e da retomada causadas por um impacto que pausa a OS (detail.impact); senão null. */
export function impactEventLabel(e:R):string|null{
 if(!e.detail?.impact)return null;
 return e.kind==='pausa'?'Pausada por impacto':e.kind==='retomada'?'Retomada ao finalizar o impacto':null;
}

/** Linha do impacto que pausa a OS depois de finalizado: quem finalizou e quando, com a solução só se houver
 * (finalizar sem texto grava resolution null; no encerramento da OS vai o texto do sistema). */
export function finishedImpactText(o:R):string{
 return `Finalizado por ${o.resolved_by_name} em ${fmt(o.resolved_at)}${o.resolution?`: ${o.resolution}`:''}`;
}

/** Faixa "Apontando": etapa escolhida (index na ordem do fluxo, a partir de 0), texto do marcador e as ações.
 * `children` são os recursos e os bloqueios abertos da etapa, montados por quem tem os nomes; só com etapa. */
export function ActionStrip({step,index,marker,free,acts,startBlocked,children}:{step:R|null,index:number,marker:Marker|null,free:boolean,acts:OsActs,startBlocked:string[]|null,children?:ReactNode}){
 const state=stateAction(step),locked=acts.osPaused&&(state==='start'||state==='resume');
 const title=step?`Apontando · ${free?'':`Etapa ${index+1} · `}`:'';
 return <section className={`n-panel stl-panel os-strip tone-${step&&marker?marker.tone:'none'}`} aria-label={step?`${title}${step.plan.name}`:'Sem etapa escolhida'}>
  <div className="os-strip-head">
   <h2>{step?<><span className="lab">{title}</span>{step.plan.name}</>:'Sem etapa · escolha na linha do tempo'}</h2>
   {step&&marker&&<span className={`stl-text t-${marker.textTone}`}>{marker.text}</span>}
  </div>
  {step?.plan.description?<p className="stl-desc">{step.plan.description}</p>:null}
  {acts.canExecute&&<div className="stl-acts">
   {acts.orderClosed?<button type="button" className="sn-btn" onClick={()=>acts.onNote('ocorrencia')}><MessageSquarePlus size={15}/>Apontamento tardio</button>:<>
    <button type="button" className="sn-btn go" onClick={()=>acts.onNote('ocorrencia')}><MessageSquarePlus size={15}/>Apontar</button>
    <button type="button" className="sn-btn" onClick={()=>acts.onNote('impacto')}><Zap size={15}/>Impacto</button>
    {state==='start'&&<button type="button" className="sn-btn" disabled={acts.busy||locked||!!startBlocked?.length} onClick={acts.onStart}><Play size={15}/>Iniciar</button>}
    {state==='pause'&&<button type="button" className="sn-btn" disabled={acts.busy} onClick={acts.onPause}><Pause size={15}/>Pausar</button>}
    {state==='resume'&&<button type="button" className="sn-btn" disabled={acts.busy||locked} onClick={acts.onResume}><RotateCcw size={15}/>Retomar</button>}
    {step&&ACTIVE.includes(step.status)&&<button type="button" className="sn-btn" disabled={acts.busy} onClick={acts.onFinish}><Square size={15}/>Finalizar etapa</button>}
    {locked&&<span className="os-strip-locked" role="note"><PauseCircle size={16}/>{PAUSED_BY_IMPACT}</span>}
   </>}
  </div>}
  {step&&state==='start'&&startBlocked&&startBlocked.length>0&&<div className="notice warn"><AlertTriangle size={17}/><div><b>Pré-requisitos para iniciar</b><ul>{startBlocked.map((b,i)=><li key={i}>{b}</li>)}</ul></div></div>}
  {step&&children}
  {/* Com Operação, no celular a dispensa fica no "⋯" da barra fixa (in-bar some da faixa); só Planejamento segue aqui. */}
  {acts.canPlan&&!acts.orderClosed&&step?.status==='nao_iniciada'&&<button type="button" className={`text-action os-strip-dispense${acts.canExecute?' in-bar':''}`} onClick={acts.onDispense}>Dispensar etapa (Planejamento)</button>}
 </section>;
}

/** Linha no topo das listas (apontamentos e histórico) com uma etapa escolhida: de qual etapa elas são e
 * "Mostrar todas", que tira a seleção (o mesmo que tocar de novo no marcador). A aba não leva o nome da etapa, para
 * Apontamentos, Checklists e Histórico caberem na mesma linha em qualquer largura. */
export function StepFilter({label,onClear}:{label:string,onClear:()=>void}){
 return <p className="os-filter"><span>Mostrando só a <b>{label}</b></span><button type="button" className="text-action" onClick={onClear}>Mostrar todas</button></p>;
}

/** Aviso no topo da OS: uma linha por impacto que pausa a OS ainda aberto, com "Finalizar impacto".
 * `now` (relógio do servidor) decide se o "desde" mostra só a hora; sem ele, sempre data e hora. */
export function PauseBanner({impacts,canExecute,onFinish,now}:{impacts:R[],canExecute:boolean,onFinish:(id:string)=>void,now?:number}){
 if(!impacts.length)return null;
 return <section className="os-paused" aria-label="OS pausada por impacto">
  <ul>{impacts.map(o=><li key={o.id}>
   <PauseCircle size={18} aria-hidden/>
   <span>OS pausada por impacto · {impactLine(o,now)}</span>
   {canExecute&&<button type="button" className="sn-btn" onClick={()=>onFinish(o.id)}>Finalizar impacto</button>}
  </li>)}</ul>
 </section>;
}

const PHONE='(max-width:759px)';
const onPhoneChange=(cb:()=>void)=>{const m=window.matchMedia(PHONE);m.addEventListener('change',cb);return()=>m.removeEventListener('change',cb)};
/** Celular (abaixo de 760 px), acompanhando giro e redimensionamento; no servidor, false. */
export function usePhone():boolean{return useSyncExternalStore(onPhoneChange,()=>window.matchMedia(PHONE).matches,()=>false)}

/** Itens do "⋯" da barra do celular: Finalizar etapa (etapa ativa) e Dispensar (Planejamento, etapa não iniciada). */
export function barMenu(step:R|null,acts:OsActs):('finish'|'dispense')[]{
 if(!step||acts.orderClosed)return [];
 const items:('finish'|'dispense')[]=[];
 if(ACTIVE.includes(step.status))items.push('finish');
 if(acts.canPlan&&step.status==='nao_iniciada')items.push('dispense');
 return items;
}

/** Barra fixa do celular (abaixo de 760 px; acima, o CSS esconde), só com canExecute. Linha 1: mini marcador,
 * "Etapa N · Nome" (index a partir de 0, como na faixa; sem fluxo, só o nome), contador e o "⋯". Linha 2: Apontar,
 * Impacto e o botão de estado, que vira "Finalizar impacto" com a OS pausada por impacto (sem id: com vários
 * abertos, quem abre o diálogo oferece a escolha). A altura vai para --os-bar-h no <html>: a página ganha o mesmo
 * espaço embaixo e os avisos flutuantes sobem acima da barra. */
export function MobileBar({step,index,marker,free,acts,pauseImpacts,startBlocked}:{step:R|null,index:number,marker:Marker|null,free:boolean,acts:OsActs,pauseImpacts:R[],startBlocked?:string[]|null}){
 const ref=useRef<HTMLElement>(null);
 useEffect(()=>{
  const el=ref.current;if(!el||typeof ResizeObserver==='undefined')return;
  const root=document.documentElement,ro=new ResizeObserver(()=>root.style.setProperty('--os-bar-h',`${el.offsetHeight}px`));
  ro.observe(el);
  return()=>{ro.disconnect();root.style.removeProperty('--os-bar-h')};
 },[acts.canExecute]);
 if(!acts.canExecute)return null;
 const state=stateAction(step),menu=barMenu(step,acts),Icon=step&&marker?ICONS[marker.icon]:null;
 return <section ref={ref} className="os-bar" data-os-bar="" aria-label="Ações da etapa">
  <div className="os-bar-head">
   {Icon&&marker&&<span className={`os-bar-dot tone-${marker.tone}`} aria-hidden><Icon size={14} strokeWidth={2.6}/></span>}
   <p className="os-bar-name">{step?<>{!free&&<span className="lab">Etapa {index+1} · </span>}{step.plan.name}</>:'Sem etapa · escolha na linha do tempo'}
    {step&&marker&&<span className="sr-only"> · {marker.text}</span>}</p>
   {step&&marker?.counter&&<span className={`os-bar-count c-${marker.counter.tone}`} aria-hidden>{marker.counter.text}</span>}
   {menu.length>0&&<DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild><button type="button" className="os-bar-more" aria-label="Mais ações"><Ellipsis size={20}/></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="os-bar-menu" side="top" align="end" sideOffset={6} collisionPadding={8}>
     {menu.includes('finish')&&<DropdownMenu.Item disabled={acts.busy} onSelect={acts.onFinish}><Square size={16}/>Finalizar etapa</DropdownMenu.Item>}
     {menu.includes('dispense')&&<DropdownMenu.Item onSelect={acts.onDispense}><Ban size={16}/>Dispensar</DropdownMenu.Item>}
    </DropdownMenu.Content></DropdownMenu.Portal>
   </DropdownMenu.Root>}
  </div>
  <div className="os-bar-acts">
   {acts.orderClosed?<button type="button" className="sn-btn" onClick={()=>acts.onNote('ocorrencia')}><MessageSquarePlus size={16}/>Apontamento tardio</button>:<>
    <button type="button" className="sn-btn go" onClick={()=>acts.onNote('ocorrencia')}><MessageSquarePlus size={16}/>Apontar</button>
    <button type="button" className="sn-btn" onClick={()=>acts.onNote('impacto')}><Zap size={16}/>Impacto</button>
    {pauseImpacts.length>0?<button type="button" className="sn-btn os-bar-unpause" onClick={()=>acts.onFinishImpact()}><PauseCircle size={16}/>Finalizar impacto</button>
     :state==='start'?<button type="button" className="sn-btn" disabled={acts.busy||!!startBlocked?.length} onClick={acts.onStart}><Play size={16}/>Iniciar</button>
     :state==='pause'?<button type="button" className="sn-btn" disabled={acts.busy} onClick={acts.onPause}><Pause size={16}/>Pausar</button>
     :state==='resume'?<button type="button" className="sn-btn" disabled={acts.busy} onClick={acts.onResume}><RotateCcw size={16}/>Retomar</button>:null}
   </>}
  </div>
 </section>;
}
