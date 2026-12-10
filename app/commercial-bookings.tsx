'use client';
// Comercial › Pedidos do portal: fila por situação e detalhe com o preço calculado e as ações de cada
// situação (spec §6): enviar ou revisar a proposta, recusar, confirmar no berço escolhido e cancelar.
// Toda ação manda a `version` lida; um 409 recarrega o detalhe e avisa que alguém mudou o pedido antes.
import {useCallback,useEffect,useMemo,useState,type FormEvent} from 'react';
import {AlertTriangle,ArrowLeft,Inbox,LoaderCircle,Send,Anchor,Ban,XCircle,CheckCircle2,Info} from 'lucide-react';
import {toast} from 'sonner';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Empty,Field,fmt,load,type R} from './kit';
import {Panel,BookingBadge,BOOKING_STATUS,STALE,send,isConflict,errorText,money,priceLine,reaisToCents,centsToReais} from './commercial-kit';
import {periodLabel,osLabel} from '@/lib/agenda-time';
import {CLASS_LABEL,isClientClass,type ClientClass} from '@/lib/commercial-pricing';
import {classBadge} from './commercial-client-sheet';

const PENDING=['em_validacao','aceita'];
const FILTERS:{id:string,label:string}[]=[{id:'pendentes',label:'Esperando ação'},{id:'todos',label:'Todos'},...Object.entries(BOOKING_STATUS).map(([id,s])=>({id,label:s.label}))];
const matches=(b:R,f:string)=>f==='todos'||(f==='pendentes'?PENDING.includes(b.status):b.status===f);
const TAX='Impostos conforme a legislação, destacados na nota fiscal.';
/** Mensagem do servidor quando a versão enviada já não vale (lib/bookings CHANGED). */
const SERVER_CHANGED=/mudou/i;
const period=(b:R)=>periodLabel({startsAt:b.starts_at,endsAt:b.ends_at});
/** Classe do cliente no envio (a do preço gravado) e a de hoje; pedidos antigos sem classe contam como Spot. */
const sentClass=(b:R):ClientClass=>isClientClass(b.client_class)?b.client_class:'spot';
const nowClass=(b:R):ClientClass=>isClientClass(b.org_class)?b.org_class:sentClass(b);
/** A tabela de hoje (classe e preço especial atuais) dá outro valor por hora que o gravado no envio. */
const OPEN=['em_validacao','proposta_enviada','aceita'];
/** Só pedidos ainda abertos mostram a tabela e a classe de hoje: nos encerrados não há mais decisão de preço. */
const isOpen=(b:R)=>OPEN.includes(b.status);
const classChanged=(b:R)=>isOpen(b)&&nowClass(b)!==sentClass(b);
const repriced=(b:R)=>isOpen(b)&&b.current_hourly_cents!=null&&b.current_hourly_cents!==b.hourly_cents;

export default function CommercialBookings({refreshKey,onChanged}:{refreshKey:number,onChanged?:()=>void}){
 const [list,setList]=useState<R[]|null>(null),[error,setError]=useState('');
 const [filter,setFilter]=useState('pendentes'),[selected,setSelected]=useState<string|null>(null);
 const [detail,setDetail]=useState<R|null>(null),[detailError,setDetailError]=useState('');
 // Aviso de corrida preso ao pedido: continua visível depois do recarregamento.
 const [alert,setAlert]=useState<{id:string,text:string}|null>(null);

 const refreshList=useCallback(async()=>{
  try{setList(await load<R[]>('commercial/bookings'));setError('');}catch(e){setError(errorText(e));}
 },[]);
 const refreshDetail=useCallback(async(id:string)=>{
  try{const d=await load<R>('commercial/booking?id='+encodeURIComponent(id));setDetail(d);setDetailError('');return d;}
  catch(e){setDetailError(errorText(e));return null;}
 },[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refreshList();},[refreshList,refreshKey]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Idem, para o pedido aberto.
 useEffect(()=>{if(selected)void refreshDetail(selected);},[refreshDetail,refreshKey,selected]);

 function open(id:string){
  if(id!==selected){setDetail(null);setDetailError('');setAlert(null);}
  setSelected(id);
  // Celular e tablet: o detalhe toma o lugar da fila; volta ao topo para ele aparecer.
  if(window.matchMedia('(max-width:1179px)').matches)requestAnimationFrame(()=>window.scrollTo({top:0}));
 }
 function close(){setSelected(null);setDetail(null);setAlert(null);}
 /** Depois de uma ação (ou de um 409): lista, detalhe e contador do menu. */
 async function changed(id:string){await Promise.all([refreshList(),refreshDetail(id)]);onChanged?.();}

 const counts=useMemo(()=>Object.fromEntries(FILTERS.map(f=>[f.id,(list||[]).filter(b=>matches(b,f.id)).length])),[list]);
 const rows=(list||[]).filter(b=>matches(b,filter));

 if(error&&!list)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os pedidos</h2><p>{error}</p><Button onClick={()=>void refreshList()}>Tentar novamente</Button></div>;
 if(!list)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;

 return <div className={`cm-split ${selected?'has-detail':''}`}>
  <Panel className="cm-queue-panel" title="Fila de pedidos" subtitle="Em validação e aceitos esperam o Comercial." action={<span className="count-label">{rows.length} de {list.length}</span>}>
   <div className="cm-chips" role="group" aria-label="Filtrar por situação">
    {FILTERS.filter(f=>f.id==='pendentes'||f.id==='todos'||counts[f.id]>0).map(f=><button key={f.id} type="button" className={`chip ${filter===f.id?'on':''}`} aria-pressed={filter===f.id} onClick={()=>setFilter(f.id)}>{f.label} <b>{counts[f.id]}</b></button>)}
   </div>
   {rows.length?<ul className="cm-queue">{rows.map(b=><li key={b.id}><button type="button" className={`cm-qitem ${selected===b.id?'on':''}`} aria-current={selected===b.id?'true':undefined} onClick={()=>open(b.id)}>
    <span className="cm-qtop"><b className="cm-os">{osLabel(b.os_number)}</b><BookingBadge status={b.status}/></span>
    <span className="cm-qorg">{b.org_name} <span className="cm-qclass">{classBadge(sentClass(b))}{classChanged(b)&&<small className="cm-qnow">agora {CLASS_LABEL[nowClass(b)]}</small>}</span></span>
    <span className="cm-qmeta">{b.service_name} · {b.vessel_name}</span>
    <span className="cm-qfoot"><span>{period(b)} · {b.hours} h</span><b>{money(b.proposed_cents??b.computed_cents)}</b></span>
   </button></li>)}</ul>
   :<Empty icon={Inbox} title={filter==='pendentes'?'Nenhum pedido esperando ação':'Nenhum pedido nesta situação'} description={filter==='pendentes'?'Pedidos novos e propostas aceitas pelo cliente aparecem aqui.':undefined}/>}
  </Panel>

  <div className="cm-detail-col">
   {!selected&&<div className="cm-placeholder"><Inbox size={26}/><p>Escolha um pedido na fila para ver o preço calculado e as ações.</p></div>}
   {selected&&!detail&&(detailError?<div className="error-panel"><AlertTriangle/><h2>Não foi possível abrir o pedido</h2><p>{detailError}</p><div className="cm-row"><Button onClick={()=>void refreshDetail(selected)}>Tentar novamente</Button><Button variant="outline" onClick={close}><ArrowLeft size={15}/> Voltar à fila</Button></div></div>:<Skeleton className="h-96 rounded-xl"/>)}
   {selected&&detail&&<Detail key={detail.id} b={detail} alert={alert&&alert.id===detail.id?alert.text:''} onBack={close}
    onDone={async(msg)=>{setAlert(null);toast.success(msg);await changed(detail.id);}}
    onConflict={async(sentVersion,serverMsg)=>{
     const fresh=await refreshDetail(detail.id);await refreshList();onChanged?.();
     setAlert({id:detail.id,text:SERVER_CHANGED.test(serverMsg)||(fresh&&fresh.version!==sentVersion)?STALE:serverMsg});
    }}/>}
  </div>
 </div>;
}

type Mode='propose'|'refuse'|'confirm'|'cancel'|null;
const initialMode=(status:string):Mode=>status==='em_validacao'?'propose':status==='aceita'?'confirm':null;

function Detail({b,alert,onBack,onDone,onConflict}:{b:R,alert:string,onBack:()=>void,onDone:(msg:string)=>Promise<void>,onConflict:(sentVersion:number,serverMsg:string)=>Promise<void>}){
 const os=osLabel(b.os_number);
 const history=[
  {at:b.created_at,text:`Pedido enviado por ${b.user_name}`},
  b.proposed_at&&{at:b.proposed_at,text:`Proposta ${b.proposal_version>1?`revisada (versão ${b.proposal_version})`:'enviada'} por ${b.proposed_by_name||'—'}`},
  b.answered_at&&{at:b.answered_at,text:b.status==='recusada_cliente'?'Recusada pelo cliente':'Aceita pelo cliente'},
  b.confirmed_at&&{at:b.confirmed_at,text:`Confirmado por ${b.confirmed_by_name||'—'}${b.berth_name?` no ${b.berth_name}`:''}`},
  b.closed_at&&{at:b.closed_at,text:`${b.status==='recusada'?'Recusado':'Cancelado'} por ${b.closed_by_name||'—'}`},
 ].filter(Boolean) as {at:string,text:string}[];
 const adjusted=b.proposed_cents!=null&&b.proposed_cents!==b.computed_cents;
 return <Panel className="cm-detail" title={<>{os} <BookingBadge status={b.status}/></>} subtitle={`${b.org_name} · pedido em ${fmt(b.created_at)}`}
  action={<Button variant="outline" size="sm" className="cm-back" onClick={onBack}><ArrowLeft size={15}/> Fila</Button>}>
  {alert&&<div className="form-error cm-alert" role="alert"><AlertTriangle size={17}/><span>{alert}</span></div>}
  <dl className="cm-facts">
   <div><dt>Cliente</dt><dd><b>{b.org_name}</b><small>{b.user_name} · {b.user_email}</small></dd></div>
   <div><dt>Serviço</dt><dd>{b.service_name}</dd></div>
   <div><dt>Embarcação</dt><dd><b>{b.vessel_name}</b><small>{[b.vessel_imo?`IMO ${b.vessel_imo}`:'Sem IMO',b.vessel_flag].filter(Boolean).join(' · ')}</small></dd></div>
   <div><dt>Período (São Paulo)</dt><dd><b>{period(b)}</b><small>{b.hours} {b.hours===1?'hora':'horas'}</small></dd></div>
   {b.status==='confirmada'&&<div><dt>Berço e OS</dt><dd><b>{b.berth_name}</b><small>{b.work_order_number?`${osLabel(b.work_order_number)} · ${b.work_order_status||''}`:'—'}</small></dd></div>}
   <div className="wide"><dt>Observações do cliente</dt><dd className={b.notes?'':'cm-muted'}>{b.notes||'Sem observações.'}</dd></div>
  </dl>

  <section className="cm-price" aria-label="Preço">
   <span className="cm-eyebrow">Preço calculado</span>
   <strong className="cm-price-line">{priceLine(b.hours,b.hourly_cents)}</strong>
   <small>Valor por hora gravado no envio do pedido, na classe do cliente naquele dia. Valores sem impostos.</small>
   <div className="cm-classline"><span>Classe no envio: {classBadge(sentClass(b))}</span>{classChanged(b)&&<span>Classe atual: {classBadge(nowClass(b))}</span>}</div>
   {b.proposed_cents!=null&&<div className="cm-proposal">
    <div><span className="cm-eyebrow">Valor proposto{b.proposal_version>1?` · versão ${b.proposal_version}`:''}</span><strong>{money(b.proposed_cents)}</strong>{adjusted&&<small>{b.proposed_cents<b.computed_cents?'Desconto':'Acréscimo'} de {money(Math.abs(b.proposed_cents-b.computed_cents))} sobre o calculado.</small>}</div>
    {b.proposal_text&&<div><span className="cm-eyebrow">Texto ao cliente</span><p>{b.proposal_text}</p></div>}
    {b.internal_note&&<div><span className="cm-eyebrow">Nota interna</span><p>{b.internal_note}</p></div>}
   </div>}
  </section>

  {(b.refuse_reason||b.client_reason||b.cancel_reason)&&<div className="notice warn cm-reason"><Info size={17}/><span>{b.refuse_reason?`Motivo da recusa: ${b.refuse_reason}`:b.cancel_reason?`Motivo do cancelamento: ${b.cancel_reason}`:`Motivo do cliente: ${b.client_reason}`}</span></div>}

  <Actions key={`${b.id}:${b.version}`} b={b} onDone={onDone} onConflict={onConflict}/>

  <ol className="cm-history" aria-label="Histórico">{history.map((h,i)=><li key={i}><time>{fmt(h.at)}</time><span>{h.text}</span></li>)}</ol>
 </Panel>;
}

function Actions({b,onDone,onConflict}:{b:R,onDone:(msg:string)=>Promise<void>,onConflict:(sentVersion:number,serverMsg:string)=>Promise<void>}){
 const [mode,setMode]=useState<Mode>(initialMode(b.status));
 const [value,setValue]=useState(centsToReais(b.proposed_cents??b.computed_cents));
 const [text,setText]=useState<string>(b.proposal_text||''),[note,setNote]=useState<string>(b.internal_note||''),[reason,setReason]=useState('');
 const [berths,setBerths]=useState<R[]|null>(null),[berthId,setBerthId]=useState(''),[berthsError,setBerthsError]=useState('');
 const [saving,setSaving]=useState(false),[formError,setFormError]=useState('');
 const os=osLabel(b.os_number),cents=reaisToCents(value);

 useEffect(()=>{
  if(mode!=='confirm')return;
  let live=true;
  load<R[]>('commercial/booking/free-berths?id='+encodeURIComponent(b.id))
   .then(r=>{if(!live)return;setBerths(r);setBerthsError('');setBerthId(id=>r.some(x=>x.id===id)?id:r.length===1?r[0].id:'');})
   .catch(e=>{if(live)setBerthsError(errorText(e));});
  return()=>{live=false;};
 },[mode,b.id]);

 function choose(m:Mode){setFormError('');setMode(m);}
 async function run(path:string,body:R,ok:(r:R)=>string){
  setSaving(true);setFormError('');
  try{const r=await send(path,{id:b.id,version:b.version,...body});await onDone(ok(r));}
  catch(e){if(isConflict(e))await onConflict(b.version,errorText(e));else setFormError(errorText(e));}
  finally{setSaving(false);}
 }
 function submit(e:FormEvent){
  e.preventDefault();
  if(mode==='propose'){
   if(cents==null){setFormError('Informe o valor em reais, por exemplo 1.500,00.');return;}
   void run('commercial/bookings/propose',{proposedCents:cents,proposalText:text,internalNote:note},()=>`Proposta da ${os} enviada ao cliente.`);
  }else if(mode==='refuse')void run('commercial/bookings/refuse',{reason},()=>`${os} recusado.`);
  else if(mode==='cancel')void run('commercial/bookings/cancel',{reason},()=>`${os} cancelado.`);
  else if(mode==='confirm'){
   if(!berthId){setFormError('Escolha o berço.');return;}
   void run('commercial/bookings/confirm',{berthId},r=>`${osLabel(r.number??b.os_number)} lançada no ${berths?.find(x=>x.id===berthId)?.name||'berço escolhido'}. Já aparece na Operação.`);
  }
 }
 const busy=saving?<><LoaderCircle className="animate-spin" size={16}/> Enviando…</>:null;
 const osStarted=b.status==='confirmada'&&b.work_order_status&&!['programada','cancelada'].includes(b.work_order_status);

 // Situações finais: nada a fazer.
 if(['recusada','recusada_cliente','cancelada'].includes(b.status))return null;

 const buttons:{m:Exclude<Mode,null>,label:string,icon:React.ReactNode}[]=
  b.status==='em_validacao'?[{m:'propose',label:'Enviar proposta',icon:<Send size={15}/>},{m:'refuse',label:'Recusar',icon:<Ban size={15}/>}]
  :b.status==='proposta_enviada'?[{m:'propose',label:'Revisar proposta',icon:<Send size={15}/>},{m:'cancel',label:'Cancelar',icon:<XCircle size={15}/>}]
  :b.status==='aceita'?[{m:'confirm',label:'Confirmar agendamento',icon:<Anchor size={15}/>},{m:'cancel',label:'Cancelar',icon:<XCircle size={15}/>}]
  :osStarted?[]:[{m:'cancel',label:'Cancelar agendamento',icon:<XCircle size={15}/>}];

 return <section className="cm-actions" aria-label="Ações">
  {b.status==='proposta_enviada'&&<div className="notice"><Info size={17}/><span>Aguardando a resposta do cliente no portal. Revisar troca a proposta: a anterior deixa de valer.</span></div>}
  {b.status==='confirmada'&&<div className="notice"><CheckCircle2 size={17}/><span>{osStarted?`A ${osLabel(b.work_order_number||b.os_number)} já começou. Trate o cancelamento pela Operação.`:`Confirmado no ${b.berth_name}. A OS segue pela Operação; cancelar aqui cancela a OS e libera o berço.`}</span></div>}
  {buttons.length>0&&<div className="segmented cm-modes" role="group" aria-label="Ação">{buttons.map(x=><button key={x.m} type="button" aria-pressed={mode===x.m} onClick={()=>choose(mode===x.m&&b.status!=='em_validacao'&&b.status!=='aceita'?null:x.m)}>{x.icon}{x.label}</button>)}</div>}

  {mode&&<form className="cm-form" onSubmit={submit}>
   {mode==='propose'&&<>
    <div className="form-grid">
     <Field label="Valor proposto (R$) *" hint={cents==null?'Ex.: 6.000,00':cents===b.computed_cents?'Igual ao calculado.':`Calculado: ${money(b.computed_cents)}. Ajuste de ${money(Math.abs(cents-b.computed_cents))} ${cents<b.computed_cents?'para menos':'para mais'}.`}><Input required inputMode="decimal" value={value} onChange={e=>setValue(e.target.value)}/></Field>
     {repriced(b)&&<div className="cm-taxnote wide"><Info size={15}/><span>Pela tabela de hoje: {money(b.current_hourly_cents)}/h, ou {money(b.hours*b.current_hourly_cents)} em {b.hours} h.{classChanged(b)?` Classe atual: ${CLASS_LABEL[nowClass(b)]}.`:''} O valor calculado segue o do envio; ajuste aqui se quiser propor o de hoje.</span></div>}
     <div className="cm-taxnote"><Info size={15}/><span>O cliente vê o valor com o aviso: “{TAX}”</span></div>
     <Field label="Texto ao cliente" wide hint="Opcional. Aparece com o valor na proposta."><Textarea maxLength={1000} rows={3} value={text} onChange={e=>setText(e.target.value)}/></Field>
     <Field label="Nota interna" wide hint="Opcional. Só o Comercial vê. Use para justificar o ajuste."><Textarea maxLength={1000} rows={2} value={note} onChange={e=>setNote(e.target.value)}/></Field>
    </div>
   </>}
   {(mode==='refuse'||mode==='cancel')&&<div className="form-grid">
    <Field label="Motivo *" wide hint={mode==='refuse'?'O cliente vê o motivo da recusa.':b.status==='confirmada'?'O cliente vê o motivo. A OS é cancelada e o berço fica livre.':'O cliente vê o motivo do cancelamento.'}><Textarea required maxLength={500} rows={3} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
   </div>}
   {mode==='confirm'&&<fieldset className="cm-berths"><legend>Berço livre em {period(b)}</legend>
    {berthsError?<div className="form-error" role="alert"><AlertTriangle size={17}/>{berthsError}</div>
     :!berths?<Skeleton className="h-16 rounded-lg"/>
     :berths.length?<div className="cm-berth-options">{berths.map(x=><label key={x.id} className={berthId===x.id?'on':''}><input type="radio" name="berth" value={x.id} checked={berthId===x.id} onChange={()=>setBerthId(x.id)}/><Anchor size={16}/><span>{x.name}</span></label>)}</div>
     :<div className="notice warn"><AlertTriangle size={17}/><span>Nenhum berço livre no período. Combine outro período com o cliente fora do sistema ou cancele o pedido.</span></div>}
    <small>Confirmar ocupa o berço e lança a {os} com este número, já programada para a Operação.</small>
   </fieldset>}
   {formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="cm-form-foot">
    <Button type="submit" className={mode==='refuse'||mode==='cancel'?'cm-danger':'primary-action'} disabled={saving||(mode==='confirm'&&!berths?.length)}>
     {busy||(mode==='propose'?(b.status==='proposta_enviada'?'Enviar proposta revisada':'Enviar proposta'):mode==='refuse'?'Recusar pedido':mode==='cancel'?(b.status==='confirmada'?'Cancelar agendamento e OS':'Cancelar pedido'):'Confirmar agendamento')}
    </Button>
   </div>
  </form>}
 </section>;
}
