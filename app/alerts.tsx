'use client';
// Notificações: sino com a lista dos avisos (7.5) e pop-ups em fila no canto superior direito (7.4 e 7.9).
// A fila e os rótulos de tempo são lógica pura em `lib/alert-queue.ts`; aqui ficam consulta, tempo e tela.
import {useState,useEffect,useCallback,useRef,useSyncExternalStore,type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Bell,Wrench,ClipboardList,Fuel,Anchor,X} from 'lucide-react';
import {load,post} from './kit';
import './alerts.css';
import {MODULE_LABEL,type AlertLink,type AlertModule} from '@/lib/alert-types';
import {emptyQueue,enqueue,advance,skipAll,ageLabel,sinceLabel,badgeLabel,type Queue,type QCard} from '@/lib/alert-queue';
import type {AlertItem} from '@/lib/alerts';

type Feed={unread:number;items:AlertItem[];cursor:string;remind?:AlertItem[];more?:number;session?:string};
const POLL_MS=30000,SHOW_MS=5000,LEAVE_MS=180,LOAD_MS=15000;
const ICON:Record<AlertModule,typeof Wrench>={manutencao:Wrench,os:ClipboardList,abastecimento:Fuel,comercial:Anchor};
const SEEN_KEY='al-resumo';// localStorage: marca do login em que o resumo já apareceu (vale para todas as abas)
/** Diálogo da tela (ou a gaveta do menu no celular) aberto: ele recebe o Esc e cobre o cartão, que fica sob ele. */
const dialogOpen=()=>!!document.querySelector('[role=dialog][data-state=open]');
/** `dialogOpen` que reage à abertura e ao fechamento: observa só `data-state` e a entrada e saída de nós, sem polling. */
function subscribeDialogs(notify:()=>void){
 const o=new MutationObserver(notify);o.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-state']});
 return()=>o.disconnect();
}
const useDialogOpen=()=>useSyncExternalStore(subscribeDialogs,dialogOpen,()=>false);
/** Consulta com tempo limite folgado: um `fetch` pendurado não pode travar a tela (abortar não é erro para a pessoa). */
async function loadLimited<T>(path:string):Promise<T>{
 const c=new AbortController(),t=window.setTimeout(()=>c.abort(),LOAD_MS);
 try{return await load<T>(path,c.signal)}finally{window.clearTimeout(t)}
}

/** Um cartão da fila: sai sozinho em 5 s; o tempo pausa com mouse, foco ou dedo em cima (e com o sino aberto ou a aba escondida). */
function Popup({card,count,hold,leaving,onOpen,onClose,onSkip,onExpire}:{card:QCard;count:string;hold:boolean;leaving:boolean;onOpen:()=>void;onClose:()=>void;onSkip?:()=>void;onExpire:()=>void}){
 const [hover,setHover]=useState(false),[focus,setFocus]=useState(false),[touch,setTouch]=useState(false);
 const paused=hover||focus||touch||hold,left=useRef(SHOW_MS),expire=useRef(onExpire);
 useEffect(()=>{expire.current=onExpire});
 useEffect(()=>{
  if(paused||leaving)return;
  const started=Date.now(),t=window.setTimeout(()=>expire.current(),left.current);
  return()=>{window.clearTimeout(t);left.current=Math.max(0,left.current-(Date.now()-started))};
 },[paused,leaving]);
 const it=card.item,summary=card.kind==='summary';
 const tail=card.kind!=='alert',more=card.kind==='more';
 const meta=more?'AVISOS · no sino':summary?'AVISOS · não lidos':`${MODULE_LABEL[it!.module].toUpperCase()} · ${it!.reminder?`lembrete · desde ${sinceLabel(it!.createdAt)}`:ageLabel(it!.createdAt)}`;
 const title=more?`e mais ${card.count} ${card.count===1?'aviso':'avisos'} no sino`:summary?`Você tem ${card.count} ${card.count===1?'aviso não lido':'avisos não lidos'}`:it!.title;
 const detail=tail?'Toque para abrir a lista de avisos.':it!.detail;
 return <div className={`al-card al-${card.severity}${leaving?' al-out':''}`} role={card.severity==='critico'?'alert':undefined}
  onPointerEnter={e=>{if(e.pointerType==='mouse')setHover(true)}} onPointerLeave={e=>{if(e.pointerType==='mouse')setHover(false)}}
  onTouchStart={()=>setTouch(true)} onTouchEnd={()=>setTouch(false)} onTouchCancel={()=>setTouch(false)}
  onFocus={()=>setFocus(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocus(false)}}>
  <div className="al-head"><span className="al-meta">{meta}</span>{count&&<span className="al-count">{count}</span>}<button type="button" className="al-x" onClick={onClose} aria-label="Fechar aviso"><X size={18}/></button></div>
  <button type="button" className="al-body" onClick={onOpen}><b className="al-title">{title}</b>{detail&&<span className="al-detail">{detail}</span>}</button>
  {onSkip&&<div className="al-foot"><button type="button" className="al-skip" onClick={onSkip} aria-label="Pular os avisos que faltam">Pular ›</button></div>}
  <i className="al-bar" style={{animationDuration:SHOW_MS+'ms',animationPlayState:paused?'paused':'running'}}/>
 </div>;
}

export default function Alerts({onGo}:{onGo:(link:AlertLink)=>void}){
 const [queue,setQueue]=useState<Queue>(emptyQueue),[leaving,setLeaving]=useState(false),[unread,setUnread]=useState(0),[hiddenTab,setHiddenTab]=useState(false);
 const [open,setOpen]=useState(false),[items,setItems]=useState<AlertItem[]|null>(null),[listError,setListError]=useState(false);
 const cursor=useRef<string|null>(null),busy=useRef(false),alive=useRef(true),openRef=useRef(false),leavingRef=useRef(false);
 const mounted=useSyncExternalStore(()=>()=>{},()=>true,()=>false);// painel e fila saem da barra do topo (o desfoque dela prende o `position:fixed`)
 const bell=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null),dialog=useDialogOpen();

 const loadList=useCallback(async()=>{try{const f=await loadLimited<Feed>('alerts');if(!alive.current)return;setItems(f.items);setUnread(f.unread);setListError(false)}catch{if(alive.current)setListError(true)}},[]);
 const poll=useCallback(async()=>{
  if(busy.current)return;busy.current=true;
  try{
   const first=cursor.current===null;
   const f=await loadLimited<Feed>('alerts/poll'+(first?'':'?after='+encodeURIComponent(cursor.current!)));
   if(!alive.current)return;
   cursor.current=f.cursor;setUnread(f.unread);
   const remind=f.remind||[];let rest=0;
   // Abrir o sistema: o que não repete e está não lido vira um único cartão "Você tem N avisos não lidos", uma vez por login (não por aba).
   if(first){try{if(localStorage.getItem(SEEN_KEY)!==f.session){rest=f.unread-remind.filter(r=>!r.read).length;if(rest>0&&f.session)localStorage.setItem(SEEN_KEY,f.session)}}catch{/* sem localStorage: o cartão só não é lembrado entre abas */}}
   if(f.items.length||remind.length||rest>0||f.more)setQueue(q=>enqueue(q,f.items,remind,Math.max(0,rest),f.more||0));
   if(openRef.current&&f.items.length)void loadList();
  }catch{/* rede ou limite (429): tenta na próxima volta, sem aviso de erro */}finally{busy.current=false}
 },[loadList]);
 useEffect(()=>{
  alive.current=true;
  const tick=()=>{if(!document.hidden)void poll()},vis=()=>{setHiddenTab(document.hidden);if(!document.hidden)void poll()};
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Primeira consulta ao montar; o estado vem da resposta assíncrona.
  void poll();setHiddenTab(document.hidden);
  const t=setInterval(tick,POLL_MS);document.addEventListener('visibilitychange',vis);
  return()=>{alive.current=false;clearInterval(t);document.removeEventListener('visibilitychange',vis)};
 },[poll]);

 const closePanel=useCallback((refocus=true)=>{openRef.current=false;setOpen(false);if(refocus)bell.current?.focus()},[]);
 const togglePanel=()=>{if(open){closePanel();return}openRef.current=true;setOpen(true);setItems(null);void loadList()};
 useEffect(()=>{if(open)panel.current?.focus()},[open]);

 /** Sai com a animação de 180 ms e então aplica a mudança na fila (o próximo entra logo depois). */
 const leave=useCallback((change:(q:Queue)=>Queue)=>{
  if(leavingRef.current)return;leavingRef.current=true;setLeaving(true);
  window.setTimeout(()=>{leavingRef.current=false;setLeaving(false);setQueue(change)},LEAVE_MS);
 },[]);
 const dismiss=useCallback(()=>leave(advance),[leave]);
 const skip=useCallback(()=>leave(skipAll),[leave]);
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{
   if(e.key!=='Escape')return;
   if(openRef.current){closePanel();return}
   if(queue.current&&!dialogOpen())dismiss();
  };
  document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);
 },[queue,closePanel,dismiss]);

 /** Leva ao item na hora e marca como lido em segundo plano: com sinal ruim a navegação não espera; se marcar falhar, o aviso segue não lido no sino. */
 function go(id:string,link:AlertLink){
  onGo(link);
  post('alerts/read',{ids:[id]}).then(r=>{if(alive.current&&typeof r.unread==='number')setUnread(r.unread)},()=>{});
 }
 function openCard(c:QCard){
  if(c.kind!=='alert'){dismiss();if(!openRef.current)togglePanel();return}
  dismiss();go(c.id,c.item!.link);
 }
 function openRow(it:AlertItem){
  setItems(l=>l&&l.map(x=>x.id===it.id?{...x,read:true}:x));
  closePanel(false);go(it.id,it.link);
 }
 async function readAll(){
  try{await post('alerts/read',{all:true});setItems(l=>l&&l.map(x=>({...x,read:true})));setUnread(0)}catch{void loadList()}
 }

 /** Tab não sai do painel aberto: do último controle volta ao primeiro, e vice-versa. */
 function trap(e:ReactKeyboardEvent<HTMLElement>){
  if(e.key!=='Tab'||!panel.current)return;
  const f=[...panel.current.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter(x=>x.offsetParent!==null);
  if(!f.length)return;
  const first=f[0],last=f[f.length-1];
  if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){e.preventDefault();last.focus()}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
 }
 const cur=queue.current,counter=cur&&queue.total>1?`${queue.shown} de ${queue.total}`:'';
 const badge=badgeLabel(unread);
 return <>
  <div className="al-wrap">
   <button ref={bell} type="button" className="top-icon al-bell" onClick={togglePanel} aria-haspopup="dialog" aria-expanded={open} aria-label={unread>0?`Avisos, ${unread} não ${unread===1?'lido':'lidos'}`:'Avisos'}>
    <Bell size={19}/>{badge&&<b className="al-badge" aria-hidden="true">{badge}</b>}
   </button>
  </div>
  {mounted&&createPortal(<>
  {open&&<>
    <div className="al-backdrop" onClick={()=>closePanel()}/>
    <section ref={panel} className="al-panel" role="dialog" aria-label="Avisos" tabIndex={-1} onKeyDown={trap}>
     <header className="al-panel-head"><h2>Avisos</h2><button type="button" className="al-all" onClick={()=>void readAll()} disabled={!unread}>Marcar todas como lidas</button><button type="button" className="al-panel-x" onClick={()=>closePanel()} aria-label="Fechar a lista de avisos"><X size={18}/></button></header>
     <div className="al-list">
      {listError?<p className="al-note">Não foi possível carregar os avisos. <button type="button" className="al-all" onClick={()=>{setListError(false);void loadList()}}>Tentar novamente</button></p>
       :!items?<p className="al-note">Carregando…</p>
       :!items.length?<p className="al-note">Nenhum aviso por enquanto. Você recebe aqui o que o seu perfil acompanha.</p>
       :<ul>{items.map(it=>{const Icon=ICON[it.module];return <li key={it.id}><button type="button" className={`al-row al-${it.severity}${it.read?'':' al-unread'}`} onClick={()=>openRow(it)}>
         <span className="al-ico"><Icon size={16}/></span>
         <span className="al-txt"><b>{it.title}</b><span>{MODULE_LABEL[it.module]}{it.detail?' · '+it.detail:''}</span></span>
         <span className="al-time">{ageLabel(it.createdAt)}</span>
         {!it.read&&<i className="al-dot" aria-label="Não lido"/>}
        </button></li>})}</ul>}
     </div>
    </section>
   </>}
  <div className="al-stack" aria-live="polite" aria-label="Avisos novos">
   {cur&&<Popup key={cur.id+'|'+queue.shown} card={cur} count={counter} hold={open||hiddenTab||dialog} leaving={leaving} onOpen={()=>openCard(cur)} onClose={dismiss} onSkip={queue.waiting.length?skip:undefined} onExpire={dismiss}/>}
  </div>
 </>,document.body)}
 </>;
}
