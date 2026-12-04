'use client';
// Portal do cliente: única camada de acesso à API (/api/portal/v1/), o cabeçalho com a navegação e os estados comuns.
// Ao receber 401 AUTH_REQUIRED ou MFA_REQUIRED, leva para /portal/entrar.
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react';

const BASE='/api/portal/v1/';
export const ENTRAR='/portal/entrar';
const AUTH_CODES=new Set(['AUTH_REQUIRED','MFA_REQUIRED']);

export type Role='solicitante'|'aprovador'|'financeiro'|'leitor';
export type Me={
 user:{name:string;email:string;role:Role;mfaMethod:'email'|'totp'};
 client:{name:string;acronym:string;status:string;termsAccepted:boolean;termsVersion:number|null};
};
export const ROLE_LABEL:Record<Role,string>={solicitante:'Solicitante',aprovador:'Aprovador',financeiro:'Financeiro',leitor:'Leitor'};
/** Cadastrar e alterar embarcação, enviar e remover documento. */
export const canEditRegistry=(role:Role)=>role==='solicitante'||role==='aprovador';

export class PortalError extends Error{
 constructor(message:string,public status:number,public code?:string){super(message);}
}
type Opts={redirect?:boolean};
const FALLBACK:Record<number,string>={
 403:'Seu perfil no portal não permite esta ação.',
 404:'Não encontrado.',
 413:'Arquivo acima de 4 MB.',
 429:'Muitas solicitações. Aguarde um minuto e tente novamente.',
};
export const errorText=(e:unknown)=>e instanceof Error&&e.message?e.message:'Não foi possível concluir. Tente novamente.';
/** Endereço de um recurso do portal para um link comum (ex.: baixar documento). */
export const portalHref=(path:string)=>BASE+path;

async function request<T>(path:string,init:RequestInit,opts:Opts):Promise<T>{
 let res:Response;
 try{res=await fetch(BASE+path,{...init,cache:'no-store'});}
 catch{throw new PortalError('Sem conexão com o portal. Confira a internet e tente novamente.',0);}
 let data:unknown=null;
 try{data=await res.json();}catch{data=null;}
 if(res.ok)return data as T;
 const body=(data&&typeof data==='object'?data:{}) as {error?:string;code?:string};
 if(res.status===401&&body.code&&AUTH_CODES.has(body.code)&&opts.redirect!==false){
  window.location.replace(ENTRAR);
  return new Promise<T>(()=>{}); // a tela continua carregando até a troca de página
 }
 throw new PortalError(body.error||FALLBACK[res.status]||'Não foi possível concluir. Tente novamente.',res.status,body.code);
}

export function portalLoad<T>(path:string,opts:Opts={}):Promise<T>{
 return request<T>(path,{method:'GET'},opts);
}
/** POST na mesma origem. Blob/File vai como corpo binário; o resto, como JSON. */
export function portalPost<T=unknown>(path:string,body?:unknown,opts:Opts={}):Promise<T>{
 const binary=typeof Blob!=='undefined'&&body instanceof Blob;
 return request<T>(path,{
  method:'POST',
  headers:{'Content-Type':binary?'application/octet-stream':'application/json'},
  body:binary?body:JSON.stringify(body??{}),
 },opts);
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
export function Alert({kind,children}:{kind:'error'|'ok'|'note';children:ReactNode}){
 return <div className={`p-alert p-alert-${kind}`} role={kind==='error'?'alert':'status'}>{children}</div>;
}

/* Datas */
export function brDate(iso:string|null|undefined){
 if(!iso)return '';
 const [y,m,d]=iso.slice(0,10).split('-');
 return `${d}/${m}/${y}`;
}
export function brDateTime(iso:string){
 const d=new Date(iso);
 if(Number.isNaN(d.valueOf()))return '';
 return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(d);
}

/* Cabeçalho do portal (telas com sessão) */
type PortalCtx={me:Me;reloadMe:()=>void;notices:LoadState<Notice[]>&{reload:()=>void}};
export type Notice={id:string;kind:string;title:string;body:string;link:string;created_at:string;read:boolean};
const Ctx=createContext<PortalCtx|null>(null);
export function usePortal(){
 const c=useContext(Ctx);
 if(!c)throw new Error('usePortal fora do PortalShell');
 return c;
}
const NAV=[
 {href:'/portal',label:'Início'},
 {href:'/portal/cadastros',label:'Cadastros'},
 {href:'/portal/notificacoes',label:'Notificações'},
 {href:'/portal/conta',label:'Conta'},
];

export function PortalShell({title,intro,actions,children}:{title:string;intro?:ReactNode;actions?:ReactNode;children:ReactNode}){
 const pathname=usePathname();
 const me=usePortalLoad<Me>('me');
 // Contagem de avisos não lidos para a navegação (falha aqui não impede a tela).
 const notices=usePortalLoad<Notice[]>('notifications');
 const unread=notices.data?.filter(n=>!n.read).length??0;
 const [leaving,setLeaving]=useState(false);
 async function sair(){
  setLeaving(true);
  try{await portalPost('auth/logout',{},{redirect:false});}catch{/* a sessão é apagada no servidor; segue para a entrada */}
  window.location.replace(ENTRAR);
 }
 const user=me.data?.user,client=me.data?.client;
 return <div className="portal">
  <a className="ps-skip" href="#conteudo">Ir para o conteúdo</a>
  <header className="ps-bar">
   <div className="ps-bar-in">
    <Link className="ps-brand" href="/portal">
     {/* eslint-disable-next-line @next/next/no-img-element -- logotipo estático pequeno */}
     <img src="/logo-white.svg" alt="OceanPact" width={61} height={30}/>
     <span>Portal do cliente</span>
    </Link>
    <nav className="ps-nav" aria-label="Portal">
     {NAV.map(n=><Link key={n.href} href={n.href} aria-current={pathname===n.href?'page':undefined}>
      {n.label}
      {n.href==='/portal/notificacoes'&&!!unread&&<><span className="ps-count" aria-hidden="true">{unread}</span><span className="p-sr">({unread} não lidos)</span></>}
     </Link>)}
    </nav>
    <div className="ps-who">
     {user&&client&&<div className="ps-who-text"><b>{client.name}</b><span>{user.name}, {ROLE_LABEL[user.role]}</span></div>}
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
   {me.data&&<Ctx.Provider value={{me:me.data,reloadMe:me.reload,notices}}>{children}</Ctx.Provider>}
  </main>
 </div>;
}

/* Telas de acesso (sem sessão): painel marinho e formulário */
export function AccessFrame({children}:{children:ReactNode}){
 return <div className="portal">
  <div className="e-wrap">
   <aside className="e-side">
    {/* eslint-disable-next-line @next/next/no-img-element -- logotipo estático pequeno */}
    <img src="/logo-white.svg" alt="OceanPact" width={90} height={44}/>
    <div>
     <h1>Portal do cliente</h1>
     <p>Embarcações, documentos e avisos da sua empresa na Base Açu, em um só lugar.</p>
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
