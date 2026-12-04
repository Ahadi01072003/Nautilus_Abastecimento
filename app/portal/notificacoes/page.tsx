'use client';
// Notificações: os 50 avisos mais recentes do usuário, com marcar como lido (um ou todos).
import Link from 'next/link';
import {useState} from 'react';
import {Alert,Empty,ErrorState,Loading,PortalShell,brDateTime,errorText,portalPost,usePortal,type Notice} from '../portal-kit';

export default function NotificacoesPage(){
 return <PortalShell title="Notificações" intro="Avisos da Nautilus para você, do mais recente ao mais antigo.">
  <Notificacoes/>
 </PortalShell>;
}

/** Só links internos do portal viram atalho. */
const internal=(link:string)=>/^\/portal(\/[\w\-/?=&%.]*)?$/.test(link)?link:null;

function Notificacoes(){
 const {notices}=usePortal();
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState('');
 const unread=(notices.data||[]).filter(n=>!n.read).length;
 async function mark(body:{id:string}|{all:true},key:string){
  setBusy(key);setError('');
  try{await portalPost('notifications/read',body);notices.reload();}
  catch(e){setError(errorText(e));}
  finally{setBusy(null);}
 }
 return <section className="p-card" aria-labelledby="n-title">
  <div className="p-card-head">
   <div><h2 id="n-title">Avisos</h2>{notices.data&&<p>{unread===0?'Todos lidos.':unread===1?'1 aviso não lido.':`${unread} avisos não lidos.`}</p>}</div>
   {unread>0&&<button type="button" className="p-btn p-btn-line" onClick={()=>mark({all:true},'all')} disabled={!!busy}>{busy==='all'?'Marcando…':'Marcar todos como lidos'}</button>}
  </div>
  {error&&<div style={{marginBottom:16}}><Alert kind="error">{error}</Alert></div>}
  {notices.loading&&<Loading/>}
  {!notices.loading&&notices.error&&<ErrorState message={notices.error} onRetry={notices.reload}/>}
  {notices.data&&(notices.data.length===0
   ?<Empty>Nenhum aviso por enquanto. Quando houver novidade sobre documentos ou cadastros, ela aparece aqui.</Empty>
   :<ul className="n-list">{notices.data.map((n:Notice)=>{const link=internal(n.link);return <li key={n.id} className={`n-item${n.read?'':' n-unread'}`}>
    <span className="n-dot" aria-hidden="true"/>
    <div style={{minWidth:0}}>
     <b>{n.title}</b>{!n.read&&<span className="p-sr"> (não lido)</span>}
     <p>{n.body}</p>
     <div className="n-meta"><span>{brDateTime(n.created_at)}</span>{link&&<Link href={link}>Abrir<span className="p-sr"> {n.title}</span></Link>}</div>
    </div>
    <div className="n-act">{!n.read&&<button type="button" className="p-btn p-btn-quiet p-btn-sm" onClick={()=>mark({id:n.id},n.id)} disabled={!!busy}>
     {busy===n.id?'Marcando…':'Marcar como lido'}<span className="p-sr">: {n.title}</span></button>}</div>
   </li>;})}</ul>)}
 </section>;
}
