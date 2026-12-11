'use client';
// Meus pedidos: OS, serviço, embarcação, período (horário de Brasília) e situação; as linhas (estimado), o responsável a bordo e a documentação
// de que o cliente ficou ciente ficam em "Itens, responsável e documentação".
// "Proposta recebida" abre as linhas propostas (marcas do que o Comercial mudou), o ajuste, o valor, o texto do Comercial e o aviso de impostos,
// com Aceitar e Recusar. Linha incluída pelo Comercial não tem original do cliente: aparece só pelos valores da proposta.
import Link from 'next/link';
import {useState} from 'react';
import {osLabel,periodHours,periodLabel} from '@/lib/agenda-time';
import {requestedPeriodNote} from '@/lib/commercial-ui';
import {Alert,Empty,ErrorState,Loading,PortalError,PortalShell,errorText,money,portalPost,usePortalLoad} from '../portal-kit';

type Status='em_validacao'|'proposta_enviada'|'aceita'|'confirmada'|'recusada'|'recusada_cliente'|'cancelada';
type Doc={name:string;description:string};
type Line={
 id:string;kind:'servico'|'equipamento';name:string;origin:'cliente'|'comercial';quantity:number;hours:number;price_cents:number;estimate_cents:number;
 proposal:{included:boolean;quantity:number|null;hours:number|null;cents:number|null}|null;
};
type Booking={
 id:string;os_number:number;status:Status;status_label:string;starts_at:string;ends_at:string;notes:string;
 service_name:string;vessel_name:string;proposal_version:number;proposed_cents:number|null;proposal_text:string;
 refuse_reason:string|null;client_reason:string|null;cancel_reason:string|null;
 onboard_name:string;onboard_phone:string;documents_ack:Doc[]|null;documents_ack_at:string|null;
 estimate_cents:number;requested_starts_at:string|null;requested_ends_at:string|null;proposed_starts_at:string|null;proposed_ends_at:string|null;lines:Line[];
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
 const [stale,setStale]=useState<{id:string;text:string}|null>(null);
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
        {asked(r)&&<span className="mp-asked">{asked(r)}</span>}
       </div>
       <div className="mp-side">
        <span className={`p-tag mp-tag-${r.status}`}>{r.status_label}</span>
        {r.status==='proposta_enviada'&&<button type="button" className="p-btn p-btn-line p-btn-sm" aria-expanded={open===r.id} aria-controls={`mp-p-${r.id}`}
         onClick={()=>{setOk('');setStale(null);setOpen(open===r.id?null:r.id);}}>{open===r.id?'Fechar proposta':'Ver proposta'}</button>}
       </div>
      </div>
      <Detail r={r}/>
      <Info r={r}/>
      {stale?.id===r.id&&<Alert kind="error">{stale.text}</Alert>}
      {r.status==='proposta_enviada'&&open===r.id&&<Proposal key={r.proposal_version} r={r}
       onDone={msg=>{setOpen(null);setStale(null);setOk(msg);list.reload();}}
       onStale={text=>{setOk('');setStale({id:r.id,text});list.reload();}}/>}
     </li>)}
    </ul>}
  </section>
 </div>;
}

/** Cada período curto numa linha só: espaço fixo entre a data e a hora e junção depois do traço (o texto ainda quebra entre um período e outro). */
const keepPeriods=(t:string)=>t.replace(/(\d{2}\/\d{2}) (\d{2}h)–/g,'$1\u00a0$2–\u2060').replace(/–\u2060(\d{2}\/\d{2}) (\d{2}h)/g,'–\u2060$1\u00a0$2');
/** O cliente aceitou outro horário: o que ele tinha pedido, ao lado do atual (sem aviso se igual). */
const asked=(r:Booking)=>keepPeriods(requestedPeriodNote({startsAt:r.requested_starts_at,endsAt:r.requested_ends_at},{startsAt:r.starts_at,endsAt:r.ends_at}));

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

function Proposal({r,onDone,onStale}:{r:Booking;onDone:(msg:string)=>void;onStale:(text:string)=>void}){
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
   // 409: a proposta mudou ou já foi respondida (recarrega a lista para mostrar a atual) ou o servidor recusou o aceite com um texto próprio
   // (ex.: o horário proposto já começou), que aparece como veio. O aviso fica no pedido.
   if(e instanceof PortalError&&e.status===409){setError('');onStale(/mudou ou já foi respondida/.test(e.message)?STALE:e.message);}
   else setError(errorText(e));
  }
 }
 return <div className="mp-proposal" id={`mp-p-${r.id}`}>
  <NewPeriod r={r}/>
  <Lines r={r} view="proposal"/>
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

// ---------------------------------------------------------------- linhas, responsável e documentação

const stamp=(iso:string)=>new Date(iso).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
/** O que o cliente vê das linhas: a composição da proposta (se há uma viva ou aceita) ou o que ele pediu, com o valor estimado. */
const proposalView=(r:Booking)=>['proposta_enviada','aceita','confirmada'].includes(r.status)&&r.lines.some(l=>l.proposal);
const signed=(cents:number)=>(cents<0?'− ':'+ ')+money(Math.abs(cents));

function Info({r}:{r:Booking}){
 const docs=r.documents_ack||[];
 const lines=r.status!=='proposta_enviada'&&r.lines.length>0;
 if(!lines&&!r.onboard_name&&!docs.length)return null;
 return <details className="mp-more">
  <summary>Itens, responsável e documentação</summary>
  <div className="mp-info">
   {lines&&<Lines r={r} view={proposalView(r)?'proposal':'estimate'} footer/>}
   {(r.onboard_name||docs.length>0)&&<dl className="mp-facts">
    {r.onboard_name&&<div><dt>Responsável a bordo</dt><dd>{r.onboard_name}{r.onboard_phone&&` · ${r.onboard_phone}`}</dd></div>}
    {docs.length>0&&<div><dt>Documentação{r.documents_ack_at?`: ciente em ${stamp(r.documents_ack_at)}`:': ciente'}</dt>
     <dd><ul className="mp-docs">{docs.map((d,i)=><li key={i}>{d.name}</li>)}</ul></dd></div>}
   </dl>}
  </div>
 </details>;
}

/** Proposta com outro horário: destaque com o período atual e o proposto. */
function NewPeriod({r}:{r:Booking}){
 if(!r.proposed_starts_at||!r.proposed_ends_at)return null;
 const now={startsAt:r.starts_at,endsAt:r.ends_at},next={startsAt:r.proposed_starts_at,endsAt:r.proposed_ends_at};
 if(now.startsAt===next.startsAt&&now.endsAt===next.endsAt)return null;
 return <Alert kind="note"><span>O Comercial propôs outro horário: de <b>{periodLabel(now)}</b> para <b>{periodLabel(next)}</b>.</span></Alert>;
}

/** Tabela das linhas (vira cartões no celular). "estimate": o pedido do cliente com o valor estimado; "proposal": a composição proposta com as marcas. */
function Lines({r,view,footer}:{r:Booking;view:'estimate'|'proposal';footer?:boolean}){
 if(view==='estimate'){
  // Linha incluída pelo Comercial não existe no pedido do cliente.
  const mine=r.lines.filter(l=>l.origin==='cliente');
  if(!mine.length)return null;
  return <table className="mp-table">
   <caption className="p-sr">Itens do pedido</caption>
   <thead><tr><th scope="col">Item</th><th scope="col">Pedido</th><th scope="col" className="num">Estimado</th></tr></thead>
   <tbody>{mine.map(l=><tr key={l.id}>
    <td data-label="Item" className="mp-name">{l.name}</td>
    <td data-label="Pedido">{l.kind==='servico'?`${l.hours} h`:`${l.quantity} × ${l.hours} h`} × {money(l.price_cents)}</td>
    <td data-label="Estimado" className="num">{money(l.estimate_cents)}</td>
   </tr>)}</tbody>
   {footer&&<tfoot><tr><th scope="row" colSpan={2}>Valor estimado</th><td data-label="Valor estimado" className="num">{money(r.estimate_cents)}</td></tr></tfoot>}
  </table>;
 }
 const shown=r.lines.filter(l=>l.proposal&&(l.origin==='cliente'||l.proposal.included));
 const sum=shown.reduce((a,l)=>a+(l.proposal!.included?l.proposal!.cents??0:0),0);
 const gap=r.proposed_cents!=null?r.proposed_cents-sum:0;
 return <table className="mp-table">
  <caption className="p-sr">Itens da proposta</caption>
  <thead><tr><th scope="col">Item</th><th scope="col">Proposta</th><th scope="col" className="num">Valor</th></tr></thead>
  <tbody>
   {shown.map(l=>{
    const p=l.proposal!;
    if(l.origin==='cliente'&&!p.included)return <tr key={l.id} className="mp-removed">
     <td data-label="Item" className="mp-name"><s>{l.name}</s> <span className="mp-mark mp-mark-out">retirado da proposta</span></td>
     <td data-label="Proposta"></td><td data-label="Valor" className="num"></td>
    </tr>;
    const q=p.quantity??l.quantity,h=p.hours??l.hours;
    const marks=l.origin==='comercial'?['incluído pelo Comercial']
     :[h!==l.hours&&`você pediu ${l.hours} h`,l.kind==='equipamento'&&q!==l.quantity&&`você pediu ${l.quantity}`].filter(Boolean) as string[];
    return <tr key={l.id}>
     <td data-label="Item" className="mp-name">{l.name}{marks.map(m=><span key={m} className={`mp-mark${l.origin==='comercial'?' mp-mark-in':''}`}>{m}</span>)}</td>
     <td data-label="Proposta">{l.kind==='servico'?`${h} h`:`${q} × ${h} h`}</td>
     <td data-label="Valor" className="num">{p.cents!=null?money(p.cents):'—'}</td>
    </tr>;
   })}
   {gap!==0&&<tr>
    <td data-label="Item" className="mp-name">Ajuste do Comercial</td>
    <td data-label="Proposta"></td><td data-label="Valor" className="num">{signed(gap)}</td>
   </tr>}
  </tbody>
  {footer&&r.proposed_cents!=null&&<tfoot><tr><th scope="row" colSpan={2}>Total da proposta</th><td data-label="Total da proposta" className="num">{money(r.proposed_cents)}</td></tr></tfoot>}
 </table>;
}
