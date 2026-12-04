'use client';
// Novo pedido, uma tela só: serviço, embarcação, período na agenda visual, observações e enviar.
// O cliente não vê preço aqui: o Comercial analisa e manda a proposta, que aparece em Meus pedidos.
import Link from 'next/link';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {saoPauloDate} from '@/lib/sp-date';
import {type DayFree,type Period,addDays,clampFrom,daysBetween,missingDates,osLabel,periodStatus} from '@/lib/agenda-time';
import {Alert,Empty,ErrorState,Loading,PortalError,PortalShell,errorText,portalLoad,portalPost,usePortalLoad} from './portal-kit';
import {AgendaGrid,useAgendaColumns} from './agenda-grid';

type Service={id:string;name:string;description:string};
type Vessel={id:string;name:string;imo:string|null;flag:string|null};
type Availability={from:string;days:DayFree[]};
const NEW='nova';
const EMPTY_VESSEL={name:'',imo:'',flag:'',notes:''};

export default function NovoPedidoPage(){
 return <PortalShell title="Novo pedido" intro="Escolha o serviço, a embarcação e o período. O Comercial analisa e envia a proposta com o valor.">
  <NovoPedido/>
 </PortalShell>;
}

/** Disponibilidade por dia, carregada sob demanda: o bloco na tela e os dias do período escolhido. */
function useAvailability(dates:string[]){
 const [known,setKnown]=useState<Record<string,boolean[]>>({});
 const [error,setError]=useState('');
 const [tick,setTick]=useState(0);
 // Dias do bloco ou do período ainda não carregados. Um pedido repetido enquanto outro está a caminho é inofensivo.
 const key=dates.filter(d=>!known[d]).sort().join(',');
 useEffect(()=>{
  if(!key)return;
  let live=true;
  const list=key.split(','),first=list[0];
  const n=Math.min(31,daysBetween(first,list[list.length-1])+1);
  portalLoad<Availability>(`availability?from=${first}&days=${n}`).then(
   r=>{if(!live)return;setError('');setKnown(k=>({...k,...Object.fromEntries(r.days.map(d=>[d.date,d.free]))}));},
   e=>{if(live)setError(errorText(e));},
  );
  return()=>{live=false;};
 },[key,tick]);
 const days=useMemo(()=>Object.entries(known).map(([date,free])=>({date,free})),[known]);
 return {
  days,error,
  retry:()=>setTick(t=>t+1),
  /** Esquece o que foi carregado (a agenda mudou no servidor). */
  refresh:()=>{setKnown({});setTick(t=>t+1);},
 };
}

function NovoPedido(){
 const services=usePortalLoad<Service[]>('services');
 const vessels=usePortalLoad<Vessel[]>('vessels');
 const [serviceId,setServiceId]=useState('');
 const [vesselId,setVesselId]=useState('');
 const [vessel,setVessel]=useState(EMPTY_VESSEL);
 const [selection,setSelection]=useState<Period|null>(null);
 const [notes,setNotes]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [done,setDone]=useState<number|null>(null);

 // Sem embarcação cadastrada, o formulário de nova embarcação já vem aberto.
 const noVessels=vessels.data?.length===0;
 const vesselChoice=noVessels?NEW:vesselId;

 const columns=useAgendaColumns();
 const today=saoPauloDate();
 const [from,setFrom]=useState(today);
 const shown=clampFrom(from,columns,today);
 const blockDates=Array.from({length:columns},(_,i)=>addDays(shown,i));
 const selDates=selection?missingDates(selection,[]):[];
 const avail=useAvailability([...blockDates,...selDates]);
 const status=selection?periodStatus(selection,avail.days):null;

 const vesselReady=vesselChoice===NEW?vessel.name.trim().length>0:!!vesselChoice;
 const missingParts=[!serviceId&&'o serviço',!vesselReady&&'a embarcação',!selection&&'o período'].filter(Boolean) as string[];
 const canSend=!missingParts.length&&status==='livre'&&!busy;

 function reset(){
  setServiceId('');setVesselId('');setVessel(EMPTY_VESSEL);setSelection(null);setNotes('');setError('');setDone(null);
  avail.refresh();
 }

 async function submit(ev:FormEvent){
  ev.preventDefault();
  if(!canSend||!selection)return;
  setBusy(true);setError('');
  try{
   const body={serviceId,startsAt:selection.startsAt,endsAt:selection.endsAt,notes,
    ...(vesselChoice===NEW?{vessel:{name:vessel.name.trim(),imo:vessel.imo.trim(),flag:vessel.flag.trim(),notes:vessel.notes.trim()}}:{vesselId:vesselChoice})};
   const r=await portalPost<{id:string;osNumber:number}>('bookings/submit',body);
   setDone(r.osNumber);vessels.reload();
   window.scrollTo({top:0});
  }catch(e){
   setError(errorText(e));
   // A agenda mudou desde que foi carregada: recarrega para mostrar o vermelho novo.
   if(e instanceof PortalError&&e.status===409)avail.refresh();
  }finally{setBusy(false);}
 }

 if(done!==null)return <section className="p-card np-done" aria-labelledby="np-ok">
  <h2 id="np-ok" tabIndex={-1} ref={el=>el?.focus()}>Pedido {osLabel(done)} enviado.</h2>
  <p>O Comercial vai analisar e enviar a proposta.</p>
  <div className="p-actions">
   <Link className="p-btn p-btn-main" href="/portal/pedidos">Ver Meus pedidos</Link>
   <button type="button" className="p-btn p-btn-line" onClick={reset}>Fazer outro pedido</button>
  </div>
 </section>;

 return <form className="np" onSubmit={submit}>
  <section className="p-card" aria-labelledby="np-servico">
   <div className="p-card-head"><h2 id="np-servico"><span className="np-n">1</span>Serviço</h2></div>
   {services.loading&&<Loading/>}
   {!services.loading&&services.error&&<ErrorState message={services.error} onRetry={services.reload}/>}
   {services.data&&(services.data.length===0
    ?<Empty>Nenhum serviço disponível no momento. Fale com o Comercial da Nautilus.</Empty>
    :<div className="np-options" role="radiogroup" aria-labelledby="np-servico">
     {services.data.map(s=><label key={s.id} className="np-opt">
      <input type="radio" name="servico" value={s.id} checked={serviceId===s.id} onChange={()=>setServiceId(s.id)}/>
      <span><b>{s.name}</b>{s.description&&<small>{s.description}</small>}</span>
     </label>)}
    </div>)}
  </section>

  <section className="p-card" aria-labelledby="np-barco">
   <div className="p-card-head"><h2 id="np-barco"><span className="np-n">2</span>Embarcação</h2></div>
   {vessels.loading&&<Loading/>}
   {!vessels.loading&&vessels.error&&<ErrorState message={vessels.error} onRetry={vessels.reload}/>}
   {vessels.data&&<>
    {!noVessels&&<div className="np-options" role="radiogroup" aria-labelledby="np-barco">
     {vessels.data.map(v=><label key={v.id} className="np-opt">
      <input type="radio" name="embarcacao" value={v.id} checked={vesselId===v.id} onChange={()=>setVesselId(v.id)}/>
      <span><b>{v.name}</b>{(v.imo||v.flag)&&<small>{[v.imo&&`IMO ${v.imo}`,v.flag].filter(Boolean).join(' · ')}</small>}</span>
     </label>)}
     <label className="np-opt np-opt-new">
      <input type="radio" name="embarcacao" value={NEW} checked={vesselId===NEW} onChange={()=>setVesselId(NEW)}/>
      <span><b>Nova embarcação</b><small>Cadastrar outra</small></span>
     </label>
    </div>}
    {vesselChoice===NEW&&<div className={noVessels?'':'np-new'}>
     {noVessels&&<p className="p-muted p-small" style={{marginBottom:14}}>Informe a embarcação. Ela fica salva para os próximos pedidos.</p>}
     <div className="p-fields">
      <label className="p-field"><span>Nome</span>
       <input className="p-input" value={vessel.name} onChange={e=>setVessel({...vessel,name:e.target.value})} maxLength={120} required autoComplete="off"/></label>
      <label className="p-field"><span>IMO <em className="np-opt-tag">opcional</em></span>
       <input className="p-input" value={vessel.imo} onChange={e=>setVessel({...vessel,imo:e.target.value.replace(/\D/g,'').slice(0,7)})} inputMode="numeric" pattern="\d{7}" title="7 dígitos" autoComplete="off" aria-describedby="np-imo"/>
       <small id="np-imo">7 dígitos</small></label>
      <label className="p-field"><span>Bandeira <em className="np-opt-tag">opcional</em></span>
       <input className="p-input" value={vessel.flag} onChange={e=>setVessel({...vessel,flag:e.target.value})} maxLength={60} autoComplete="off"/></label>
      <label className="p-field p-field-wide"><span>Observações da embarcação <em className="np-opt-tag">opcional</em></span>
       <textarea className="p-input" rows={2} value={vessel.notes} onChange={e=>setVessel({...vessel,notes:e.target.value})} maxLength={500}/></label>
     </div>
    </div>}
   </>}
  </section>

  <section className="p-card" aria-labelledby="np-periodo">
   <div className="p-card-head"><div><h2 id="np-periodo"><span className="np-n">3</span>Período</h2>
    <p>Horário de Brasília. Clique na hora de início e depois na última hora.</p></div></div>
   {avail.error&&<div style={{marginBottom:16}}><ErrorState message={avail.error} onRetry={avail.retry}/></div>}
   <AgendaGrid from={shown} days={columns} free={avail.days} selection={selection}
    onSelect={(startsAt,endsAt)=>setSelection({startsAt,endsAt})} onNavigate={f=>setFrom(f)}/>
  </section>

  <section className="p-card" aria-labelledby="np-obs">
   <div className="p-card-head"><h2 id="np-obs"><span className="np-n">4</span>Observações <em className="np-opt-tag">opcional</em></h2></div>
   <label className="p-field"><span className="p-sr">Observações do pedido</span>
    <textarea className="p-input" rows={3} value={notes} onChange={e=>setNotes(e.target.value)} maxLength={500} placeholder="Algo que o Comercial precisa saber sobre o pedido"/></label>
  </section>

  <div className="np-send">
   {error&&<Alert kind="error">{error}</Alert>}
   <div className="p-actions">
    <button className="p-btn p-btn-main" disabled={!canSend}>{busy?'Enviando…':'Enviar pedido'}</button>
    {missingParts.length>0&&<span className="p-small p-muted">Para enviar, escolha {joinPt(missingParts)}.</span>}
    {!missingParts.length&&status==='ocupado'&&<span className="p-small np-bad">Há horários indisponíveis no período.</span>}
   </div>
  </div>
 </form>;
}

const joinPt=(xs:string[])=>xs.length<2?xs.join(''):`${xs.slice(0,-1).join(', ')} e ${xs[xs.length-1]}`;
