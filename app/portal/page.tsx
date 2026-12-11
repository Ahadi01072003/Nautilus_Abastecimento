'use client';
// Novo pedido, uma tela só: serviço (com a documentação a providenciar), embarcação, período na agenda visual, equipamentos da base,
// responsável a bordo, observações e o resumo com o valor estimado. O Comercial confere a disponibilidade e responde com a proposta.
// Servidor e tela usam as mesmas contas (lib/booking-lines.ts); a sugestão de horas só preenche o campo, o servidor não depende dela.
import Link from 'next/link';
import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {saoPauloDate} from '@/lib/sp-date';
import {MAX_UNITS,lineCents,periodHoursOf,sendHint,submitFailure,suggestedHours} from '@/lib/booking-lines';
import {type DayFree,type Period,addDays,clampFrom,daysBetween,missingDates,osLabel,periodStatus} from '@/lib/agenda-time';
import {Alert,Empty,ErrorState,Loading,PortalError,PortalShell,errorText,money,portalLoad,portalPost,usePortalLoad} from './portal-kit';
import {AgendaGrid,useAgendaColumns} from './agenda-grid';

type Doc={name:string;description:string};
type Service={id:string;name:string;description:string;price_cents:number;documents:Doc[];documents_version:string};
type EquipmentTypes={jornada:{start:string;end:string};types:{id:string;name:string;price_cents:number}[]};
/** Linha de equipamento na tela: quantidade e horas como texto (o campo aceita digitar); horas `null` = ainda a sugestão. */
type EqLine={key:number;typeId:string;quantity:string;hours:string|null};
type Vessel={id:string;name:string;imo:string|null;flag:string|null};
type Availability={from:string;days:DayFree[]};
const NEW='nova';
const EMPTY_VESSEL={name:'',imo:'',flag:'',notes:''};

export default function NovoPedidoPage(){
 return <PortalShell title="Novo pedido" intro="Escolha o serviço, a embarcação e o período. O Comercial analisa e envia a proposta com o valor final.">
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

const MSG_TYPE='Equipamento indisponível. Escolha outro tipo.';
const MSG_QTY=`Quantidade inválida: de 1 a ${MAX_UNITS}.`;
const MSG_HOURS='Horas de uso inválidas: de 1 até as horas do período.';
const MSG_DUP='Cada tipo de equipamento entra uma vez só. Ajuste a quantidade.';
const MSG_PHONE='Telefone do responsável inválido.';
const intOf=(v:string)=>/^\d+$/.test(v.trim())?Number(v):NaN;
const phoneDigits=(v:string)=>v.replace(/\D/g,'').length;
const phoneOk=(v:string)=>{const n=phoneDigits(v);return n>=8&&n<=20;};
/** Valor da linha ou o aviso de valor alto (a conta é a do servidor). */
function priced(q:number,h:number,price:number):{cents:number}|{error:string}{
 try{return {cents:lineCents(q,h,price)};}catch(e){return {error:errorText(e)};}
}

function NovoPedido(){
 const services=usePortalLoad<Service[]>('services');
 const vessels=usePortalLoad<Vessel[]>('vessels');
 const equipment=usePortalLoad<EquipmentTypes>('equipment-types');
 const [serviceId,setServiceId]=useState('');
 const [ack,setAck]=useState(false);
 const [docsError,setDocsError]=useState('');
 const [vesselId,setVesselId]=useState('');
 const [vessel,setVessel]=useState(EMPTY_VESSEL);
 const [selection,setSelection]=useState<Period|null>(null);
 const [lines,setLines]=useState<EqLine[]>([]);
 const lineKey=useRef(0);
 const barRef=useBarHeight();
 const [onboard,setOnboard]=useState({name:'',phone:''});
 const [phoneSeen,setPhoneSeen]=useState(false);
 const [notes,setNotes]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [done,setDone]=useState<number|null>(null);
 const docsAlert=useRef<HTMLDivElement>(null);
 const sendAlert=useRef<HTMLDivElement>(null);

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

 const service=services.data?.find(x=>x.id===serviceId)||null;
 const docs=service?.documents||[];
 const hoursOfPeriod=selection?periodHoursOf(selection.startsAt,selection.endsAt):0;
 // Sugestão pela jornada: só preenche o campo das horas que o cliente ainda não mexeu.
 const suggestion=selection&&equipment.data?suggestedHours(selection.startsAt,selection.endsAt,equipment.data.jornada):0;
 const types=equipment.data?.types||[];
 /** Horas mostradas: a sugestão enquanto o cliente não mexeu; o que ele digitou, cortado no máximo do período. */
 const hoursText=(l:EqLine)=>{
  if(!selection)return l.hours??'';
  if(l.hours===null)return String(suggestion);
  const n=intOf(l.hours);
  return Number.isFinite(n)&&n>hoursOfPeriod?String(hoursOfPeriod):l.hours;
 };

 // Cada linha: o que está errado (texto exato do servidor) e o valor, quando dá para calcular.
 const checked=lines.map((l,i)=>{
  const type=types.find(t=>t.id===l.typeId);
  const qty=intOf(l.quantity),hrs=intOf(hoursText(l));
  const typeError=!l.typeId?'':!type?MSG_TYPE:lines.findIndex(o=>o.typeId===l.typeId)<i?MSG_DUP:'';
  const qtyError=qty>=1&&qty<=MAX_UNITS?'':MSG_QTY;
  const hoursError=!selection||(hrs>=1&&hrs<=hoursOfPeriod)?'':MSG_HOURS;
  const value=type&&!qtyError&&!hoursError&&selection?priced(qty,hrs,type.price_cents):null;
  return {l,type,qty,hrs,typeError,qtyError,hoursError,value};
 });
 const eqIncomplete=checked.some(c=>!c.l.typeId);
 const eqInvalid=checked.some(c=>c.typeError||c.qtyError||c.hoursError||(c.value&&'error' in c.value));

 const servicePart=service&&selection?priced(1,hoursOfPeriod,service.price_cents):null;
 const rows:{key:string;name:string;calc:string;cents:number}[]=[];
 if(service&&selection&&servicePart&&'cents' in servicePart)rows.push({key:'s',name:service.name,calc:`${hoursOfPeriod} h × ${money(service.price_cents)}`,cents:servicePart.cents});
 for(const c of checked)if(c.type&&c.value&&'cents' in c.value)rows.push({key:String(c.l.key),name:c.type.name,calc:`${c.qty} × ${c.hrs} h × ${money(c.type.price_cents)}`,cents:c.value.cents});
 const total=rows.reduce((a,r)=>a+r.cents,0);
 const highValue=[servicePart,...checked.map(c=>c.value)].find(v=>v&&'error' in v) as {error:string}|undefined;

 const vesselReady=vesselChoice===NEW?vessel.name.trim().length>0:!!vesselChoice;
 const onboardMissing=!onboard.name.trim()||!onboard.phone.trim();
 const phoneBad=!!onboard.phone.trim()&&!phoneOk(onboard.phone);
 const chooseParts=[!serviceId&&'o serviço',!vesselReady&&'a embarcação',!selection&&'o período',eqIncomplete&&'o tipo de cada equipamento'].filter(Boolean) as string[];
 const missingHint=sendHint({choose:chooseParts,onboard:onboardMissing,ack:docs.length>0&&!ack});
 // O aviso da documentação mora no bloco dela; se a lista nova do serviço veio vazia (ou o serviço saiu), ele não tem onde aparecer: vai junto do botão.
 const docsOrphan=!!docsError&&!(service&&docs.length>0);
 const shownError=error||(docsOrphan?docsError:'');
 const invalid=eqInvalid||phoneBad||!!highValue;
 const canSend=!missingHint&&!invalid&&status==='livre'&&!busy;

 function chooseService(id:string){
  if(id!==serviceId){setServiceId(id);setAck(false);setDocsError('');}
 }
 function setLine(key:number,patch:Partial<EqLine>){setLines(ls=>ls.map(l=>l.key===key?{...l,...patch}:l));}
 function addLine(){setLines(ls=>[...ls,{key:++lineKey.current,typeId:'',quantity:'1',hours:null}]);}

 function reset(){
  setServiceId('');setAck(false);setDocsError('');setVesselId('');setVessel(EMPTY_VESSEL);setSelection(null);setLines([]);
  setOnboard({name:'',phone:''});setPhoneSeen(false);setNotes('');setError('');setDone(null);
  avail.refresh();
 }

 async function submit(ev:FormEvent){
  ev.preventDefault();
  if(!canSend||!selection||!service)return;
  setBusy(true);setError('');setDocsError('');
  try{
   const body={serviceId,startsAt:selection.startsAt,endsAt:selection.endsAt,notes,
    equipment:checked.map(c=>({typeId:c.l.typeId,quantity:c.qty,hours:c.hrs})),
    documentsAck:ack,documentsVersion:service.documents_version,
    onboard:{name:onboard.name.trim(),phone:onboard.phone.trim()},
    ...(vesselChoice===NEW?{vessel:{name:vessel.name.trim(),imo:vessel.imo.trim(),flag:vessel.flag.trim(),notes:vessel.notes.trim()}}:{vesselId:vesselChoice})};
   const r=await portalPost<{id:string;osNumber:number}>('bookings/submit',body);
   setDone(r.osNumber);vessels.reload();
   window.scrollTo({top:0});
  }catch(e){
   // Só o 409 da documentação (a lista mudou no meio do preenchimento) recarrega os serviços e pede o "ciente" de novo; qualquer outra falha,
   // inclusive o 409 de embarcação repetida, aparece junto do botão de enviar.
   if(submitFailure(e instanceof PortalError?e.status:null,errorText(e))==='docs'){setAck(false);setDocsError(errorText(e));services.reload();}
   else setError(errorText(e));
  }finally{setBusy(false);}
 }
 useEffect(()=>{if(docsError)docsAlert.current?.focus();},[docsError]);
 // O botão fixo envia de qualquer ponto da página; o aviso de recusa fica no fim, então leva a tela até ele.
 useEffect(()=>{const el=sendAlert.current;if(shownError&&el){el.scrollIntoView({block:'center'});el.focus({preventScroll:true});}},[shownError]);

 if(done!==null)return <section className="p-card np-done" aria-labelledby="np-ok">
  <h2 id="np-ok" tabIndex={-1} ref={el=>el?.focus()}>Pedido {osLabel(done)} enviado.</h2>
  <p>O Comercial vai analisar e enviar a proposta.</p>
  <div className="p-actions">
   <Link className="p-btn p-btn-main" href="/portal/pedidos">Ver Meus pedidos</Link>
   <button type="button" className="p-btn p-btn-line" onClick={reset}>Fazer outro pedido</button>
  </div>
 </section>;

 const hintNode=missingHint?<span className="p-small p-muted">{missingHint}</span>
  :invalid?<span className="p-small np-bad">Corrija os campos marcados em vermelho.</span>
  :status==='ocupado'?<span className="p-small np-bad">O período inclui horas fora do prazo.</span>:null;
 return <form className="np" onSubmit={submit}>
  <section className="p-card" aria-labelledby="np-servico">
   <div className="p-card-head"><h2 id="np-servico"><span className="np-n">1</span>Serviço</h2></div>
   {services.loading&&<Loading/>}
   {!services.loading&&services.error&&!services.data&&<ErrorState message={services.error} onRetry={services.reload}/>}
   {services.data&&(services.data.length===0
    ?<Empty>Nenhum serviço disponível no momento. Fale com o Comercial da Nautilus.</Empty>
    :<div className="np-options" role="radiogroup" aria-labelledby="np-servico">
     {services.data.map(s=><label key={s.id} className="np-opt">
      <input type="radio" name="servico" value={s.id} checked={serviceId===s.id} onChange={()=>chooseService(s.id)}/>
      <span><b>{s.name}</b>{s.description&&<small>{s.description}</small>}<small className="np-price">{money(s.price_cents)} por hora</small></span>
     </label>)}
    </div>)}
   {service&&docs.length>0&&<div className="np-docs">
    <h3 id="np-docs-t">Documentação que você precisa providenciar</h3>
    <ul aria-labelledby="np-docs-t">
     {docs.map((d,i)=><li key={i}><b>{d.name}</b>{d.description&&<small>{d.description}</small>}</li>)}
    </ul>
    {docsError&&!docsOrphan&&<Alert kind="error" alertRef={docsAlert}>{docsError}</Alert>}
    <label className="c-terms"><input type="checkbox" checked={ack} onChange={e=>{setAck(e.target.checked);setDocsError('');}}/><span>Estou ciente da documentação necessária</span></label>
   </div>}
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
    <p>Horário de Brasília. Clique na hora de início e depois na última hora.</p>
    <p>O Comercial confere a disponibilidade e responde com a proposta.</p></div></div>
   {avail.error&&<div style={{marginBottom:16}}><ErrorState message={avail.error} onRetry={avail.retry}/></div>}
   <AgendaGrid from={shown} days={columns} free={avail.days} selection={selection}
    onSelect={(startsAt,endsAt)=>setSelection({startsAt,endsAt})} onNavigate={f=>setFrom(f)}/>
  </section>

  <section className="p-card" aria-labelledby="np-equip">
   <div className="p-card-head"><div><h2 id="np-equip"><span className="np-n">4</span>Equipamentos da base <em className="np-opt-tag">opcional</em></h2>
    <p>Cada tipo entra uma vez só: ajuste a quantidade e as horas de uso de cada unidade.</p></div></div>
   {equipment.loading&&<Loading/>}
   {!equipment.loading&&equipment.error&&!equipment.data&&<ErrorState message={equipment.error} onRetry={equipment.reload}/>}
   {equipment.data&&(types.length===0
    ?<Empty>Nenhum equipamento disponível para pedido agora. Fale com o Comercial da Nautilus.</Empty>
    :<div className="np-eqs">
     {checked.length>0&&<ul className="np-eq-list">
      {checked.map((c,n)=>{
       const id=`np-eq${c.l.key}`;
       return <li key={c.l.key} className="np-eq">
        <label className="p-field np-eq-type"><span>Tipo de equipamento</span>
         <select className="p-input" value={c.l.typeId} onChange={e=>setLine(c.l.key,{typeId:e.target.value})} aria-invalid={!!c.typeError} aria-describedby={c.typeError?`${id}-t`:undefined}>
          <option value="">Escolha o tipo</option>
          {types.map(t=><option key={t.id} value={t.id}>{t.name} · {money(t.price_cents)}/h</option>)}
         </select>
         {c.typeError&&<small id={`${id}-t`} className="np-err">{c.typeError}</small>}</label>
        <label className="p-field"><span>Quantidade</span>
         <input className="p-input" inputMode="numeric" autoComplete="off" value={c.l.quantity} maxLength={3}
          onChange={e=>setLine(c.l.key,{quantity:e.target.value.replace(/\D/g,'')})} aria-invalid={!!c.qtyError} aria-describedby={c.qtyError?`${id}-q`:undefined}/>
         {c.qtyError&&<small id={`${id}-q`} className="np-err">{c.qtyError}</small>}</label>
        <label className="p-field"><span>Horas por unidade</span>
         <input className="p-input" inputMode="numeric" autoComplete="off" value={hoursText(c.l)} maxLength={4} disabled={!selection}
          onChange={e=>setLine(c.l.key,{hours:e.target.value.replace(/\D/g,'')})} aria-invalid={!!c.hoursError} aria-describedby={c.hoursError?`${id}-h`:`${id}-hd`}/>
         {c.hoursError?<small id={`${id}-h`} className="np-err">{c.hoursError}</small>
          :<small id={`${id}-hd`}>{selection?`até ${hoursOfPeriod} h`:'Escolha o período antes'}</small>}</label>
        <div className="np-eq-foot">
         <span className="np-eq-val">{c.value&&'cents' in c.value?money(c.value.cents):''}</span>
         <button type="button" className="p-btn p-btn-quiet" onClick={()=>setLines(ls=>ls.filter(l=>l.key!==c.l.key))} aria-label={`Remover equipamento ${n+1}`}>Remover</button>
        </div>
       </li>;
      })}
     </ul>}
     <div><button type="button" className="p-btn p-btn-line" onClick={addLine}>Adicionar equipamento</button></div>
    </div>)}
  </section>

  <section className="p-card" aria-labelledby="np-resp">
   <div className="p-card-head"><div><h2 id="np-resp"><span className="np-n">5</span>Responsável a bordo</h2>
    <p>Quem a equipe da base procura na embarcação durante o serviço.</p></div></div>
   <div className="p-fields">
    <label className="p-field"><span>Nome</span>
     <input className="p-input" value={onboard.name} onChange={e=>setOnboard({...onboard,name:e.target.value})} maxLength={120} autoComplete="off"/></label>
    <label className="p-field"><span>Telefone</span>
     <input className="p-input" type="tel" inputMode="tel" value={onboard.phone} maxLength={40} autoComplete="off" onBlur={()=>setPhoneSeen(true)}
      onChange={e=>setOnboard({...onboard,phone:e.target.value.replace(/[^\d\s()+.\-]/g,'')})} aria-invalid={phoneBad&&phoneSeen} aria-describedby={phoneBad&&phoneSeen?'np-fone':undefined}/>
     {phoneBad&&phoneSeen&&<small id="np-fone" className="np-err">{MSG_PHONE}</small>}</label>
   </div>
  </section>

  <section className="p-card" aria-labelledby="np-obs">
   <div className="p-card-head"><h2 id="np-obs"><span className="np-n">6</span>Observações <em className="np-opt-tag">opcional</em></h2></div>
   <label className="p-field"><span className="p-sr">Observações do pedido</span>
    <textarea className="p-input" rows={3} value={notes} onChange={e=>setNotes(e.target.value)} maxLength={500} placeholder="Algo que o Comercial precisa saber sobre o pedido"/></label>
  </section>

  <section className="p-card" aria-labelledby="np-resumo">
   <div className="p-card-head"><h2 id="np-resumo"><span className="np-n">7</span>Resumo</h2></div>
   {rows.length===0
    ?<p className="p-muted">Escolha o serviço e o período para ver o valor estimado.</p>
    :<>
     <ul className="np-sum">
      {rows.map(r=><li key={r.key}><b>{r.name}</b><span>{r.calc} = <b>{money(r.cents)}</b></span></li>)}
     </ul>
     <div className="np-total"><span>Valor estimado</span><b>{money(total)}</b></div>
     <p className="p-small p-muted">Sem impostos. O valor final vem na proposta do Comercial.</p>
    </>}
   {highValue&&<div style={{marginTop:12}}><Alert kind="error">{highValue.error}</Alert></div>}
  </section>

  <div className="np-send">
   {shownError&&<Alert kind="error" alertRef={sendAlert}>{shownError}</Alert>}
   <div className="p-actions">
    <button className="p-btn p-btn-main" disabled={!canSend}>{busy?'Enviando…':'Enviar pedido'}</button>
    {hintNode}
   </div>
  </div>

  <div className="np-bar" ref={barRef}>
   {hintNode&&<div className="np-bar-hint" role="status">{hintNode}</div>}
   <div className="np-bar-row">
    <div className="np-bar-total"><span>Valor estimado</span><b>{rows.length?money(total):'—'}</b></div>
    <button className="p-btn p-btn-main" disabled={!canSend}>{busy?'Enviando…':'Enviar pedido'}</button>
   </div>
  </div>
 </form>;
}

/** Mede a barra fixa do celular e reserva o mesmo espaço no fim do formulário (--np-bar-h). */
function useBarHeight(){
 const ro=useRef<ResizeObserver|null>(null);
 return (el:HTMLDivElement|null)=>{
  ro.current?.disconnect();ro.current=null;
  const form=el?.parentElement;
  if(!el||!form)return;
  const set=()=>form.style.setProperty('--np-bar-h',`${el.offsetHeight}px`);
  set();ro.current=new ResizeObserver(set);ro.current.observe(el);
 };
}
