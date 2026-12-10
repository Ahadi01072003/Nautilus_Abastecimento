'use client';
// Portal do cliente: única camada de acesso à API (/api/portal/v1/), o cabeçalho com a navegação e os estados comuns.
// Ao receber 401 AUTH_REQUIRED, leva para /portal/entrar.
import Link from 'next/link';
import Bathy from '../bathy';
import {usePathname} from 'next/navigation';
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode,type Ref} from 'react';

const BASE='/api/portal/v1/';
export const ENTRAR='/portal/entrar';

export type Me={user:{name:string;email:string};org:{name:string}};

export class PortalError extends Error{
 constructor(message:string,public status:number,public code?:string){super(message);}
}
type Opts={redirect?:boolean};
const FALLBACK:Record<number,string>={
 403:'Ação não permitida.',
 404:'Não encontrado.',
 429:'Muitas solicitações. Aguarde um minuto e tente novamente.',
};
export const errorText=(e:unknown)=>e instanceof Error&&e.message?e.message:'Não foi possível concluir. Tente novamente.';

async function request<T>(path:string,init:RequestInit,opts:Opts):Promise<T>{
 let res:Response;
 try{res=await fetch(BASE+path,{...init,cache:'no-store'});}
 catch{throw new PortalError('Sem conexão com o portal. Confira a internet e tente novamente.',0);}
 let data:unknown=null;
 try{data=await res.json();}catch{data=null;}
 if(res.ok)return data as T;
 const body=(data&&typeof data==='object'?data:{}) as {error?:string;code?:string};
 if(res.status===401&&body.code==='AUTH_REQUIRED'&&opts.redirect!==false){
  window.location.replace(ENTRAR);
  return new Promise<T>(()=>{}); // a tela continua carregando até a troca de página
 }
 throw new PortalError(body.error||FALLBACK[res.status]||'Não foi possível concluir. Tente novamente.',res.status,body.code);
}

export function portalLoad<T>(path:string,opts:Opts={}):Promise<T>{
 return request<T>(path,{method:'GET'},opts);
}
/** POST JSON na mesma origem (o navegador manda Origin; a rota confere com sameOrigin). */
export function portalPost<T=unknown>(path:string,body?:unknown,opts:Opts={}):Promise<T>{
 return request<T>(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body??{})},opts);
}

type LoadState<T>={data?:T;error?:string;loading:boolean};
/** Carrega uma leitura do portal. reload() mantém os dados na tela enquanto atualiza; após erro, volta a carregar. */
export function usePortalLoad<T>(path:string|null){
 const [state,setState]=useState<LoadState<T>>({loading:!!path});
 const [tick,setTick]=useState(0);
 useEffect(()=>{
  if(!path)return;
  let live=true;
  portalLoad<T>(path).then(
   data=>{if(live)setState({data,loading:false});},
   e=>{if(live)setState(s=>({data:s.data,error:errorText(e),loading:false}));},
  );
  return()=>{live=false;};
 },[path,tick]);
 const reload=useCallback(()=>{setState(s=>s.data?{data:s.data,loading:false}:{loading:true});setTick(t=>t+1);},[]);
 return {...state,reload};
}

/* Estados comuns */
export function Loading({label='Carregando'}:{label?:string}){
 return <div className="p-skel" role="status" aria-live="polite"><span className="p-sr">{label}…</span><i/><i/><i/></div>;
}
export function ErrorState({message,onRetry}:{message:string;onRetry?:()=>void}){
 return <div className="p-state" role="alert">
  <div className="p-alert p-alert-error" style={{width:'100%'}}><b>Não foi possível carregar.</b><span>{message}</span></div>
  {onRetry&&<button type="button" className="p-btn p-btn-line" onClick={onRetry}>Tentar novamente</button>}
 </div>;
}
export function Empty({children,action}:{children:ReactNode;action?:ReactNode}){
 return <div className="p-state"><p>{children}</p>{action}</div>;
}
export function Alert({kind,children,alertRef}:{kind:'error'|'ok'|'note';children:ReactNode;alertRef?:Ref<HTMLDivElement>}){
 return <div ref={alertRef} tabIndex={alertRef?-1:undefined} className={`p-alert p-alert-${kind}`} role={kind==='error'?'alert':'status'}>{children}</div>;
}

/* Valores */
const BRL=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export const money=(cents:number)=>BRL.format(cents/100);

/* Cabeçalho do portal (telas com sessão) */
type PortalCtx={me:Me;reloadMe:()=>void};
const Ctx=createContext<PortalCtx|null>(null);
export function usePortal(){
 const c=useContext(Ctx);
 if(!c)throw new Error('usePortal fora do PortalShell');
 return c;
}
const NAV=[
 {href:'/portal',label:'Novo pedido'},
 {href:'/portal/pedidos',label:'Meus pedidos'},
 {href:'/portal/conta',label:'Conta'},
];

export function PortalShell({title,intro,actions,children}:{title:string;intro?:ReactNode;actions?:ReactNode;children:ReactNode}){
 const pathname=usePathname();
 const me=usePortalLoad<Me>('me');
 const [leaving,setLeaving]=useState(false);
 async function sair(){
  setLeaving(true);
  try{await portalPost('auth/logout',{},{redirect:false});}catch{/* a sessão é apagada no servidor; segue para a entrada */}
  window.location.replace(ENTRAR);
 }
 const user=me.data?.user,org=me.data?.org;
 return <div className="portal">
  <div className="p-bathy p-bathy-page" aria-hidden="true"><Bathy tone="paper" cell={14}/></div>
  <a className="ps-skip" href="#conteudo">Ir para o conteúdo</a>
  <header className="ps-bar">
   <div className="p-bathy" aria-hidden="true"><Bathy tone="navy"/></div>
   <div className="ps-bar-in">
    <Link className="ps-brand" href="/portal">
     {/* eslint-disable-next-line @next/next/no-img-element -- logotipo estático pequeno */}
     <img src="/logo-white.svg" alt="OceanPact" width={61} height={30}/>
     <span>Portal do cliente</span>
    </Link>
    <nav className="ps-nav" aria-label="Portal">
     {NAV.map(n=><Link key={n.href} href={n.href} aria-current={pathname===n.href?'page':undefined}>{n.label}</Link>)}
    </nav>
    <div className="ps-who">
     {user&&org&&<div className="ps-who-text"><b>{org.name}</b><span>{user.name}</span></div>}
     <button type="button" className="ps-out" onClick={sair} disabled={leaving}>{leaving?'Saindo…':'Sair'}</button>
    </div>
   </div>
  </header>
  <main id="conteudo" className="ps-main" tabIndex={-1}>
   <div className="ps-head">
    <div><h1>{title}</h1>{intro&&<p>{intro}</p>}</div>
    {me.data&&actions}
   </div>
   {me.loading&&<div className="p-card"><Loading/></div>}
   {!me.loading&&me.error&&<div className="p-card"><ErrorState message={me.error} onRetry={me.reload}/></div>}
   {me.data&&<Ctx.Provider value={{me:me.data,reloadMe:me.reload}}>{children}</Ctx.Provider>}
  </main>
 </div>;
}

/* Telas de acesso (sem sessão): painel marinho e formulário */
export function AccessFrame({children}:{children:ReactNode}){
 return <div className="portal">
  <div className="e-wrap">
   <aside className="e-side">
    <div className="p-bathy" aria-hidden="true"><Bathy tone="navy"/></div>
    {/* eslint-disable-next-line @next/next/no-img-element -- logotipo estático pequeno */}
    <img src="/logo-white.svg" alt="OceanPact" width={90} height={44}/>
    <div>
     <h1>Portal do cliente</h1>
     <p>Peça o berço para a sua embarcação na Base Açu, veja a agenda livre e acompanhe a proposta.</p>
    </div>
    <small>Dúvidas sobre o acesso: fale com o Comercial da Nautilus.</small>
   </aside>
   <main className="e-main" id="conteudo">
    <div className="e-box">{children}</div>
   </main>
  </div>
 </div>;
}

/** Política de senha do portal, mostrada antes de enviar. */
export const PASSWORD_HINT='Pelo menos 8 caracteres, com letras e números, sem o início do seu e-mail.';
