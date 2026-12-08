'use client';
// Operação › OS: faixa de ações da etapa que está sendo apontada (logo abaixo da linha do tempo) e aviso de OS
// pausada por impacto. Enquanto um impacto que pausa a OS estiver aberto, Iniciar e Retomar ficam travados para
// todos (o servidor recusa com a mesma mensagem); só "Finalizar impacto" tira a pausa.
import type {ReactNode} from 'react';
import {AlertTriangle,MessageSquarePlus,Pause,PauseCircle,Play,RotateCcw,Square,Zap} from 'lucide-react';
import type {Marker} from '@/lib/step-marker';
import {fmt,type R} from './kit';

/** Ações da OS aberta, para a faixa (tablet e computador) e para a barra fixa do celular.
 * `orderClosed` vale para OS concluída ou cancelada. `onFinishImpact` sem id finaliza o impacto mais antigo. */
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
  {acts.canPlan&&!acts.orderClosed&&step?.status==='nao_iniciada'&&<button type="button" className="text-action os-strip-dispense" onClick={acts.onDispense}>Dispensar etapa (Planejamento)</button>}
 </section>;
}

/** Aviso no topo da OS: uma linha por impacto que pausa a OS ainda aberto, com "Finalizar impacto".
 * `now` (relógio do servidor) decide se o "desde" mostra só a hora; sem ele, sempre data e hora. */
export function PauseBanner({impacts,canExecute,onFinish,now}:{impacts:R[],canExecute:boolean,onFinish:(id:string)=>void,now?:number}){
 if(!impacts.length)return null;
 return <section className="os-paused" aria-label="OS pausada por impacto">
  <ul>{impacts.map(o=><li key={o.id}>
   <PauseCircle size={18} aria-hidden/>
   <span>OS pausada por impacto · {o.category_name||'sem categoria'} · {pauseSince(o.impact_start||o.occurred_at,now)}</span>
   {canExecute&&<button type="button" className="sn-btn" onClick={()=>onFinish(o.id)}>Finalizar impacto</button>}
  </li>)}</ul>
 </section>;
}
