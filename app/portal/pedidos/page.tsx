'use client';
// Meus pedidos: OS, serviço, embarcação, período (horário de Brasília) e situação.
// "Proposta recebida" abre o valor, o texto do Comercial e o aviso de impostos, com Aceitar e Recusar.
import Link from 'next/link';
import {useState} from 'react';
import {osLabel,periodHours,periodLabel} from '@/lib/agenda-time';
import {Alert,Empty,ErrorState,Loading,PortalError,PortalShell,errorText,money,portalPost,usePortalLoad} from '../portal-kit';

type Status='em_validacao'|'proposta_enviada'|'aceita'|'confirmada'|'recusada'|'recusada_cliente'|'cancelada';
type Booking={
 id:string;os_number:number;status:Status;status_label:string;starts_at:string;ends_at:string;notes:string;
 service_name:string;vessel_name:string;proposal_version:number;proposed_cents:number|null;proposal_text:string;
 refuse_reason:string|null;client_reason:string|null;cancel_reason:string|null;
};
const TAX_NOTICE='Impostos conforme a legislação, destacados na nota fiscal.';
/** Resposta recusada com 409: o Comercial revisou, cancelou ou a proposta já foi respondida (outra aba ou pessoa). */
const STALE='A proposta mudou ou já foi respondida. A lista foi atualizada: confira a situação e o valor atual antes de responder.';

export default function PedidosPage(){
 return <PortalShell title="Meus pedidos" intro="Acompanhe a análise, responda as propostas e veja os agendamentos confirmados.">
  <Pedidos/>
 </PortalShell>;
}

function Pedidos(){
 const list=usePortalLoad<Booking[]>('bookings');
 const [open,setOpen]=useState<string|null>(null);
 const [ok,setOk]=useState('');
 // Aviso de proposta desatualizada, preso ao pedido: continua visível depois de recarregar a lista.
 const [stale,setStale]=useState<string|null>(null);
 if(list.loading)return <div className="p-card"><Loading/></div>;
 if(list.error&&!list.data)return <div className="p-card"><ErrorState message={list.error} onRetry={list.reload}/></div>;
 const rows=list.data||[];
 const waiting=rows.filter(r=>r.status==='proposta_enviada').length;
 return <div className="p-stack">
  {ok&&<Alert kind="ok">{ok}</Alert>}
  {waiting>0&&!ok&&<Alert kind="note"><b>{waiting===1?'Você tem 1 proposta para responder.':`Você tem ${waiting} propostas para responder.`}</b></Alert>}
  <section className="p-card" aria-label="Pedidos">
   {rows.length===0
    ?<Empty action={<Link className="p-btn p-btn-main" href="/portal">Fazer um pedido</Link>}>Você ainda não fez nenhum pedido.</Empty>
    :<ul className="mp-list">
     {rows.map(r=><li key={r.id} className={`mp-item${r.status==='proposta_enviada'?' mp-action':''}`}>
      <div className="mp-row">
       <div className="mp-main">
        <b className="mp-os">{osLabel(r.os_number)}</b>
        <span className="mp-what">{r.service_name} · {r.vessel_name}</span>
        <span className="mp-when">{periodLabel({startsAt:r.starts_at,endsAt:r.ends_at})} · {periodHours({startsAt:r.starts_at,endsAt:r.ends_at})} h</span>
       </div>
       <div className="mp-side">
        <span className={`p-tag mp-tag-${r.status}`}>{r.status_label}</span>
        {r.status==='proposta_enviada'&&<button type="button" className="p-btn p-btn-line p-btn-sm" aria-expanded={open===r.id} aria-controls={`mp-p-${r.id}`}
         onClick={()=>{setOk('');setStale(null);setOpen(open===r.id?null:r.id);}}>{open===r.id?'Fechar proposta':'Ver proposta'}</button>}
       </div>
      </div>
      <Detail r={r}/>
      {stale===r.id&&<Alert kind="error">{STALE}</Alert>}
      {r.status==='proposta_enviada'&&open===r.id&&<Proposal key={r.proposal_version} r={r}
       onDone={msg=>{setOpen(null);setStale(null);setOk(msg);list.reload();}}
       onStale={()=>{setOk('');setStale(r.id);list.reload();}}/>}
     </li>)}
    </ul>}
  </section>
 </div>;
}

/** Uma linha sobre o que acontece agora, conforme a situação. */
function Detail({r}:{r:Booking}){
 const value=r.proposed_cents!=null?money(r.proposed_cents):'';
 const text:Record<Status,string>={
  em_validacao:'O Comercial está analisando o pedido e vai enviar a proposta.',
  proposta_enviada:'',
  aceita:`Você aceitou a proposta de ${value}. O Comercial vai confirmar o agendamento.`,
  confirmada:`Agendamento confirmado. Valor: ${value}.`,
  recusada:r.refuse_reason?`Motivo: ${r.refuse_reason}`:'',
  recusada_cliente:r.client_reason?`Seu motivo: ${r.client_reason}`:'',
  cancelada:r.cancel_reason?`Motivo: ${r.cancel_reason}`:'',
 };
 return text[r.status]?<p className="mp-detail">{text[r.status]}</p>:null;
}

function Proposal({r,onDone,onStale}:{r:Booking;onDone:(msg:string)=>void;onStale:()=>void}){
 const [refusing,setRefusing]=useState(false);
 const [reason,setReason]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function answer(accept:boolean){
  setBusy(true);setError('');
  try{
   await portalPost('bookings/answer',{id:r.id,accept,proposalVersion:r.proposal_version,reason:accept?'':reason});
   onDone(accept?`Proposta da ${osLabel(r.os_number)} aceita. O Comercial vai confirmar o agendamento.`:`Proposta da ${osLabel(r.os_number)} recusada.`);
  }catch(e){
   setBusy(false);
   // Versão velha na tela: recarrega a lista para mostrar a proposta atual (o aviso fica no pedido).
   if(e instanceof PortalError&&e.status===409){setError('');onStale();}
   else setError(errorText(e));
  }
 }
 return <div className="mp-proposal" id={`mp-p-${r.id}`}>
  <div className="mp-value">
   <span>Valor proposto</span>
   <b>{r.proposed_cents!=null?money(r.proposed_cents):'—'}</b>
   <small>{TAX_NOTICE}</small>
  </div>
  {r.proposal_text&&<p className="mp-text">{r.proposal_text}</p>}
  {error&&<Alert kind="error">{error}</Alert>}
  {!refusing
   ?<div className="p-actions">
    <button type="button" className="p-btn p-btn-main" onClick={()=>answer(true)} disabled={busy}>{busy?'Enviando…':'Aceitar'}</button>
    <button type="button" className="p-btn p-btn-line" onClick={()=>setRefusing(true)} disabled={busy}>Recusar</button>
   </div>
   :<div className="p-form">
    <label className="p-field"><span>Motivo da recusa <em className="np-opt-tag">opcional</em></span>
     <textarea className="p-input" rows={2} value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} autoFocus/></label>
    <div className="p-actions">
     <button type="button" className="p-btn p-btn-danger" onClick={()=>answer(false)} disabled={busy}>{busy?'Enviando…':'Confirmar recusa'}</button>
     <button type="button" className="p-btn p-btn-quiet" onClick={()=>setRefusing(false)} disabled={busy}>Voltar</button>
    </div>
   </div>}
 </div>;
}
