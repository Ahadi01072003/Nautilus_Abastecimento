'use client';
// Comercial › Pedidos do portal: fila por situação e detalhe com o preço calculado e as ações de cada
// situação (spec §6): enviar ou revisar a proposta, recusar, confirmar no berço escolhido e cancelar.
// Toda ação manda a `version` lida; um 409 recarrega o detalhe e avisa que alguém mudou o pedido antes.
import {useCallback,useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {AlertTriangle,ArrowLeft,ArrowUpRight,Inbox,LoaderCircle,Send,Anchor,Ban,XCircle,CheckCircle2,Info,Save} from 'lucide-react';
import {toast} from 'sonner';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Badge,Empty,Field,fmt,load,type R} from './kit';
import {Panel,BookingBadge,BOOKING_STATUS,STALE,send,isConflict,errorText,money,priceLine} from './commercial-kit';
import {periodLabel,osLabel} from '@/lib/agenda-time';
import {CLASS_LABEL,isClientClass,type ClientClass} from '@/lib/commercial-pricing';
import {classBadge} from './commercial-client-sheet';
import ProposalForm from './commercial-proposal';
import {conflictSummary,requestedPeriodNote,shortPeriod} from '@/lib/commercial-ui';
import type {Stretch} from '@/lib/booking-conflicts';

const PENDING=['em_validacao','aceita'];
const FILTERS:{id:string,label:string}[]=[{id:'pendentes',label:'Esperando ação'},{id:'todos',label:'Todos'},{id:'conflito',label:'Em conflito'},...Object.entries(BOOKING_STATUS).map(([id,s])=>({id,label:s.label}))];
const matches=(b:R,f:string)=>f==='todos'||(f==='pendentes'?PENDING.includes(b.status):f==='conflito'?b.conflict_state==='conflito':b.status===f);
/** Mensagem do servidor quando a versão enviada já não vale (lib/bookings CHANGED). */
const SERVER_CHANGED=/mudou/i;
const period=(b:R)=>periodLabel({startsAt:b.starts_at,endsAt:b.ends_at});
/** Contraproposta de horário ainda pendente ("15/12 13h–17h"), o que o selo de conflito da fila usa; vazio se não há ou é igual ao atual. */
const proposedPeriod=(b:R)=>b.status==='proposta_enviada'&&b.proposed_starts_at&&b.proposed_ends_at&&(b.proposed_starts_at!==b.starts_at||b.proposed_ends_at!==b.ends_at)?shortPeriod({startsAt:b.proposed_starts_at,endsAt:b.proposed_ends_at}):'';
/** Classe do cliente no envio (a do preço gravado) e a de hoje; pedidos antigos sem classe contam como Spot. */
const sentClass=(b:R):ClientClass=>isClientClass(b.client_class)?b.client_class:'spot';
const nowClass=(b:R):ClientClass=>isClientClass(b.org_class)?b.org_class:sentClass(b);
/** A tabela de hoje (classe e preço especial atuais) dá outro valor por hora que o gravado no envio. */
const OPEN=['em_validacao','proposta_enviada','aceita'];
/** Só pedidos ainda abertos mostram a tabela e a classe de hoje: nos encerrados não há mais decisão de preço. */
const isOpen=(b:R)=>OPEN.includes(b.status);
const classChanged=(b:R)=>isOpen(b)&&nowClass(b)!==sentClass(b);

export default function CommercialBookings({refreshKey,onChanged}:{refreshKey:number,onChanged?:()=>void}){
 const [list,setList]=useState<R[]|null>(null),[error,setError]=useState('');
 const [filter,setFilter]=useState('pendentes'),[selected,setSelected]=useState<string|null>(null);
 const [detail,setDetail]=useState<R|null>(null),[detailError,setDetailError]=useState('');
 // Aviso de corrida preso ao pedido: continua visível depois do recarregamento.
 const [alert,setAlert]=useState<{id:string,text:string}|null>(null);
 // Proposta com algo digitado (avisada pelo formulário) e o destino que esperou a confirmação (null = voltar à fila).
 const dirtyRef=useRef(false),warnRef=useRef<HTMLDivElement>(null);
 const [pending,setPending]=useState<{id:string|null}|null>(null);
 // Muda a cada 409: o formulário da proposta recomeça do pedido recarregado (o pedido mudou).
 const [epoch,setEpoch]=useState(0);
 const onDirty=useCallback((d:boolean)=>{dirtyRef.current=d;},[]);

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

 function open(id:string,force=false){
  if(id!==selected&&dirtyRef.current&&!force){setPending({id});return;}
  setPending(null);
  if(id!==selected){setDetail(null);setDetailError('');setAlert(null);}
  setSelected(id);
  // Celular e tablet: o detalhe toma o lugar da fila; volta ao topo para ele aparecer.
  if(window.matchMedia('(max-width:1179px)').matches)requestAnimationFrame(()=>window.scrollTo({top:0}));
 }
 function close(force=false){
  if(dirtyRef.current&&!force){setPending({id:null});return;}
  setPending(null);setSelected(null);setDetail(null);setAlert(null);
 }
 // O aviso fica à vista (a ação que o pediu pode estar no fim da tela).
 useEffect(()=>{if(pending){warnRef.current?.scrollIntoView({block:'nearest'});warnRef.current?.focus({preventScroll:true});}},[pending]);
 /** Depois de uma ação (ou de um 409): lista, detalhe e contador do menu. */
 async function changed(id:string){await Promise.all([refreshList(),refreshDetail(id)]);onChanged?.();}

 const counts=useMemo(()=>Object.fromEntries(FILTERS.map(f=>[f.id,(list||[]).filter(b=>matches(b,f.id)).length])),[list]);
 const rows=(list||[]).filter(b=>matches(b,filter));

 if(error&&!list)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os pedidos</h2><p>{error}</p><Button onClick={()=>void refreshList()}>Tentar novamente</Button></div>;
 if(!list)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;

 return <div className={`cm-split ${selected?'has-detail':''}`}>
  <Panel className="cm-queue-panel" title="Fila de pedidos" subtitle="Em validação e aceitos esperam o Comercial." action={<span className="count-label">{rows.length} de {list.length}</span>}>
   <div className="cm-chips" role="group" aria-label="Filtrar por situação">
    {FILTERS.filter(f=>f.id==='pendentes'||f.id==='todos'||counts[f.id]>0||filter===f.id).map(f=><button key={f.id} type="button" className={`chip ${filter===f.id?'on':''}`} aria-pressed={filter===f.id} onClick={()=>setFilter(f.id)}>{f.label} <b>{counts[f.id]}</b></button>)}
   </div>
   {rows.length?<ul className="cm-queue">{rows.map(b=><li key={b.id}><button type="button" className={`cm-qitem ${selected===b.id?'on':''}`} aria-current={selected===b.id?'true':undefined} onClick={()=>open(b.id)}>
    <span className="cm-qtop"><b className="cm-os">{osLabel(b.os_number)}</b><span className="cm-qbadges"><ConflictBadge state={b.conflict_state}/><BookingBadge status={b.status}/></span></span>
    <span className="cm-qorg">{b.org_name} <span className="cm-qclass">{classBadge(sentClass(b))}{classChanged(b)&&<small className="cm-qnow">agora {CLASS_LABEL[nowClass(b)]}</small>}</span></span>
    <span className="cm-qmeta">{b.service_name} · {b.vessel_name}</span>
    {proposedPeriod(b)&&<span className="cm-qprop">Proposto: {proposedPeriod(b)}</span>}
    <span className="cm-qfoot"><span>{period(b)} · {b.hours} h</span><b>{money(b.proposed_cents??b.computed_cents)}</b></span>
   </button></li>)}</ul>
   :<Empty icon={Inbox} title={filter==='pendentes'?'Nenhum pedido esperando ação':'Nenhum pedido nesta situação'} description={filter==='pendentes'?'Pedidos novos e propostas aceitas pelo cliente aparecem aqui.':undefined}/>}
  </Panel>

  <div className="cm-detail-col">
   {!selected&&<div className="cm-placeholder"><Inbox size={26}/><p>Escolha um pedido na fila para ver o preço calculado e as ações.</p></div>}
   {selected&&!detail&&(detailError?<div className="error-panel"><AlertTriangle/><h2>Não foi possível abrir o pedido</h2><p>{detailError}</p><div className="cm-row"><Button onClick={()=>void refreshDetail(selected)}>Tentar novamente</Button><Button variant="outline" onClick={()=>close(true)}><ArrowLeft size={15}/> Voltar à fila</Button></div></div>:<Skeleton className="h-96 rounded-xl"/>)}
   {pending&&<div ref={warnRef} tabIndex={-1} className="notice warn cm-discard" role="alert"><AlertTriangle size={17}/>
    <span>Há uma proposta em edição. {pending.id?'Abrir outro pedido':'Voltar à fila'} descarta o que foi digitado.</span>
    <div className="cm-discard-btns"><Button type="button" variant="outline" onClick={()=>pending.id?open(pending.id,true):close(true)}>{pending.id?'Abrir mesmo assim':'Voltar mesmo assim'}</Button><Button type="button" onClick={()=>setPending(null)}>Continuar editando</Button></div>
   </div>}
   {selected&&detail&&<Detail key={detail.id} b={detail} epoch={epoch} onDirty={onDirty} onOpen={open} alert={alert&&alert.id===detail.id?alert.text:''} onBack={()=>close()}
    onDone={async(msg)=>{setAlert(null);toast.success(msg);await changed(detail.id);}}
    onConflict={async(sentVersion,serverMsg)=>{
     const fresh=await refreshDetail(detail.id);await refreshList();onChanged?.();setEpoch(n=>n+1);
     setAlert({id:detail.id,text:SERVER_CHANGED.test(serverMsg)||(fresh&&fresh.version!==sentVersion)?STALE:serverMsg});
    }}/>}
  </div>
 </div>;
}

type Mode='propose'|'refuse'|'confirm'|'cancel'|null;
const initialMode=(status:string):Mode=>status==='em_validacao'?'propose':status==='aceita'?'confirm':null;
const CLOSED=['recusada','recusada_cliente','cancelada'];
const signed=(c:number)=>`${c<0?'−':'+'}${money(Math.abs(c))}`;

/** Selo da fila e do detalhe: Conflito (não cabe) ou Simultâneo (divide hora e cabe). */
function ConflictBadge({state}:{state?:string|null}){
 return state==='conflito'?<Badge tone="danger">Conflito</Badge>:state==='simultaneo'?<Badge tone="muted">Simultâneo</Badge>:null;
}

/** Quadro do conflito (só o Comercial vê): o trecho mais cheio do próprio pedido e os outros pedidos do grupo, com "Abrir" na mesma tela. */
function ConflictBox({c,onOpen}:{c:R,onOpen:(id:string)=>void}){
 const title=c.state==='conflito'?'Conflito de horário':c.state==='simultaneo'?'Pedidos no mesmo horário':'Pedidos próximos no horário';
 return <section className={`cm-conflict ${c.state||''}`} aria-label={title}>
  <div className="cm-cf-head"><AlertTriangle size={18}/><div><b>{title}</b>{c.worst&&c.state&&<span>{conflictSummary(c.worst as Stretch,c.state)}</span>}</div></div>
  <ul className="cm-group">{(c.group as R[]).map(g=><li key={g.id}>
   <div className="cm-gtop"><b className="cm-os">{osLabel(g.os_number)}</b><span className="cm-gorg">{g.org_name}</span>{isClientClass(g.org_class)&&classBadge(g.org_class)}<BookingBadge status={g.status}/>{g.overlaps&&<Badge tone="warning">divide hora com este</Badge>}</div>
   <div className="cm-gfoot"><small>{periodLabel({startsAt:g.starts_at,endsAt:g.ends_at})}</small><Button type="button" variant="outline" size="sm" onClick={()=>onOpen(g.id)}><ArrowUpRight size={15}/> Abrir<span className="sr-only"> {osLabel(g.os_number)}</span></Button></div>
  </li>)}</ul>
 </section>;
}

/** Responsável a bordo: o Comercial corrige enquanto o pedido não está encerrado. Mesmas regras de telefone do portal (8 a 20 dígitos). */
function Onboard({b,onDone,onConflict}:{b:R,onDone:(msg:string)=>Promise<void>,onConflict:(sentVersion:number,serverMsg:string)=>Promise<void>}){
 const [name,setName]=useState<string>(b.onboard_name||''),[phone,setPhone]=useState<string>(b.onboard_phone||'');
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 const closed=CLOSED.includes(b.status);
 const dirty=name.trim()!==(b.onboard_name||'')||phone.trim()!==(b.onboard_phone||'');
 const n=phone.replace(/\D/g,'').length;
 async function submit(e:FormEvent){
  e.preventDefault();setError('');
  if(!name.trim()||!phone.trim()){setError('Informe o nome e o telefone do responsável a bordo.');return;}
  if(n<8||n>20){setError('Telefone do responsável inválido.');return;}
  setSaving(true);
  try{await send('commercial/bookings/onboard',{id:b.id,version:b.version,name:name.trim(),phone:phone.trim()});await onDone('Responsável a bordo atualizado.');}
  catch(err){if(isConflict(err))await onConflict(b.version,errorText(err));else setError(errorText(err));}
  finally{setSaving(false);}
 }
 return <section className="cm-onboard" aria-label="Responsável a bordo">
  <span className="cm-eyebrow">Responsável a bordo</span>
  {b.status==='confirmada'&&<small className="cm-muted">A descrição do planejamento foi feita na confirmação. Avise a Operação da troca.</small>}
  {closed?<p>{b.onboard_name?`${b.onboard_name} · ${b.onboard_phone}`:'Não informado.'}</p>
  :<form onSubmit={e=>void submit(e)} noValidate>
   <div className="form-grid">
    <Field label="Nome"><Input maxLength={120} autoComplete="off" value={name} onChange={e=>setName(e.target.value)}/></Field>
    <Field label="Telefone"><Input type="tel" inputMode="tel" maxLength={40} autoComplete="off" value={phone} onChange={e=>setPhone(e.target.value.replace(/[^\d\s()+.\-]/g,''))}/></Field>
   </div>
   {error&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>}
   <div className="cm-form-foot"><Button type="submit" variant="outline" disabled={saving||!dirty}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:<><Save size={15}/> Salvar responsável</>}</Button></div>
  </form>}
 </section>;
}

function Detail({b,alert,epoch,onDirty,onBack,onOpen,onDone,onConflict}:{b:R,alert:string,epoch:number,onDirty:(d:boolean)=>void,onBack:()=>void,onOpen:(id:string)=>void,onDone:(msg:string)=>Promise<void>,onConflict:(sentVersion:number,serverMsg:string)=>Promise<void>}){
 const os=osLabel(b.os_number);
 // Depois do aceite de outro horário: o que o cliente tinha pedido e o que ficou.
 const askedNote=b.status!=='recusada_cliente'?requestedPeriodNote({startsAt:b.requested_starts_at,endsAt:b.requested_ends_at},{startsAt:b.starts_at,endsAt:b.ends_at}):'';
 const history=[
  {at:b.created_at,text:`Pedido enviado por ${b.user_name}`},
  b.proposed_at&&{at:b.proposed_at,text:`Proposta ${b.proposal_version>1?`revisada (versão ${b.proposal_version})`:'enviada'} por ${b.proposed_by_name||'—'}`},
  b.answered_at&&{at:b.answered_at,text:b.status==='recusada_cliente'?'Recusada pelo cliente':'Aceita pelo cliente'},
  b.answered_at&&askedNote&&{at:b.answered_at,text:askedNote},
  b.confirmed_at&&{at:b.confirmed_at,text:`Confirmado por ${b.confirmed_by_name||'—'}${b.berth_name?` no ${b.berth_name}`:''}`},
  b.closed_at&&{at:b.closed_at,text:`${b.status==='recusada'?'Recusado':'Cancelado'} por ${b.closed_by_name||'—'}`},
 ].filter(Boolean) as {at:string,text:string}[];
 const lines:R[]=b.lines||[],proposed=b.proposal_version>0&&b.proposed_cents!=null;
 // Ajuste do Comercial sobre as linhas: o total proposto menos a soma das linhas na proposta (sem linhas, o calculado do pedido).
 const base=lines.length?lines.filter(l=>l.in_proposal===1).reduce((a,l)=>a+(l.proposed_cents??0),0):b.computed_cents;
 const adj=proposed?b.proposed_cents-base:0;
 const docs:{name:string,description:string}[]=Array.isArray(b.documents_ack)?b.documents_ack:[];
 const moved=b.proposed_starts_at&&b.proposed_ends_at;
 return <Panel className="cm-detail" title={<>{os} <BookingBadge status={b.status}/><ConflictBadge state={b.conflict?.state}/></>} subtitle={`${b.org_name} · pedido em ${fmt(b.created_at)}`}
  action={<Button variant="outline" size="sm" className="cm-back" onClick={onBack}><ArrowLeft size={15}/> Fila</Button>}>
  {alert&&<div className="form-error cm-alert" role="alert"><AlertTriangle size={17}/><span>{alert}</span></div>}
  <dl className="cm-facts">
   <div><dt>Cliente</dt><dd><b>{b.org_name}</b><small>{b.user_name} · {b.user_email}</small></dd></div>
   <div><dt>Serviço</dt><dd>{b.service_name}</dd></div>
   <div><dt>Embarcação</dt><dd><b>{b.vessel_name}</b><small>{[b.vessel_imo?`IMO ${b.vessel_imo}`:'Sem IMO',b.vessel_flag].filter(Boolean).join(' · ')}</small></dd></div>
   <div><dt>Período (São Paulo)</dt><dd><b>{period(b)}</b><small>{b.hours} {b.hours===1?'hora':'horas'}</small>{moved&&b.status==='proposta_enviada'&&<small>Proposto: {periodLabel({startsAt:b.proposed_starts_at,endsAt:b.proposed_ends_at})}</small>}</dd></div>
   {b.status==='confirmada'&&<div><dt>Berço e OS</dt><dd><b>{b.berth_name}</b><small>{b.work_order_number?`${osLabel(b.work_order_number)} · ${b.work_order_status||''}`:'—'}</small></dd></div>}
   <div className="wide"><dt>Observações do cliente</dt><dd className={b.notes?'':'cm-muted'}>{b.notes||'Sem observações.'}</dd></div>
  </dl>

  {b.conflict&&<ConflictBox c={b.conflict} onOpen={onOpen}/>}

  <section className="cm-price" aria-label="Linhas e preço">
   <span className="cm-eyebrow">Linhas do pedido</span>
   {lines.length?<div className="table-scroll cm-lines"><Table><TableHeader><TableRow><TableHead>Linha</TableHead><TableHead>Pedido do cliente</TableHead><TableHead className="text-right">Valor/hora gravado</TableHead><TableHead className="text-right">Calculado</TableHead><TableHead>Proposta</TableHead></TableRow></TableHeader><TableBody>
    {lines.map(l=>{
     const own=l.origin==='comercial',today=l.today_hourly_cents,out=proposed&&l.in_proposal!==1;
     const hoje=isOpen(b)?(today==null?'Hoje: sem preço':today!==l.hourly_cents?`Hoje: ${money(today)}/h`:''):'';
     return <TableRow key={l.id}>
      <TableCell className="cm-wrap"><b>{l.kind==='servico'?b.service_name:l.type_name||'Equipamento'}</b>{own&&<small className="cm-sub">incluído pelo Comercial</small>}{l.type_active===0&&<small className="cm-sub">tipo inativo</small>}{hoje&&<small className="cm-sub cm-today">{hoje}</small>}</TableCell>
      <TableCell data-label="Pedido do cliente">{own?'—':l.kind==='servico'?`${l.hours} h`:`${l.quantity} × ${l.hours} h`}</TableCell>
      <TableCell className="text-right numeric" data-label="Valor/hora gravado">{money(l.hourly_cents)}</TableCell>
      <TableCell className="text-right numeric" data-label="Calculado">{own?'—':money(l.computed_cents)}</TableCell>
      <TableCell data-label="Proposta">{!proposed?'—':out?<Badge tone="warning">fora da proposta</Badge>:<>{l.kind==='servico'?`${l.proposed_hours} h`:`${l.proposed_quantity} × ${l.proposed_hours} h`} · <b>{money(l.proposed_cents)}</b></>}</TableCell>
     </TableRow>;})}
   </TableBody></Table></div>
   :<strong className="cm-price-line">{priceLine(b.hours,b.hourly_cents)}</strong>}
   <div className="cm-linetotal"><span>Total calculado do pedido</span><b>{money(b.computed_cents)}</b></div>
   <small>Valor por hora gravado no envio do pedido, na classe do cliente naquele dia. Valores sem impostos.</small>
   <div className="cm-classline"><span>Classe no envio: {classBadge(sentClass(b))}</span>{classChanged(b)&&<span>Classe atual: {classBadge(nowClass(b))}</span>}</div>
   {proposed&&<div className="cm-proposal">
    <div><span className="cm-eyebrow">Valor proposto{b.proposal_version>1?` · versão ${b.proposal_version}`:''}</span><strong>{money(b.proposed_cents)}</strong>{adj!==0&&<small>Ajuste sobre as linhas: {signed(adj)} · {adj<0?'desconto':'acréscimo'}.</small>}</div>
    {b.proposal_text&&<div><span className="cm-eyebrow">Texto ao cliente</span><p>{b.proposal_text}</p></div>}
    {b.internal_note&&<div><span className="cm-eyebrow">Nota interna</span><p>{b.internal_note}</p></div>}
   </div>}
  </section>

  <section className="cm-ack" aria-label="Documentação">
   <span className="cm-eyebrow">Documentação</span>
   {b.documents_ack_at&&docs.length?<>
    <p>Cliente ciente em {fmt(b.documents_ack_at)}</p>
    <ul>{docs.map((d,i)=><li key={i}><b>{d.name}</b>{d.description&&<small>{d.description}</small>}</li>)}</ul>
   </>:<p className="cm-muted">Serviço sem documentos exigidos.</p>}
  </section>

  <Onboard key={`${b.id}:${b.version}`} b={b} onDone={onDone} onConflict={onConflict}/>

  {(b.refuse_reason||b.client_reason||b.cancel_reason)&&<div className="notice warn cm-reason"><Info size={17}/><span>{b.refuse_reason?`Motivo da recusa: ${b.refuse_reason}`:b.cancel_reason?`Motivo do cancelamento: ${b.cancel_reason}`:`Motivo do cliente: ${b.client_reason}`}</span></div>}

  <Actions key={`${b.id}:${b.status}:${b.proposal_version}:${epoch}`} b={b} onDirty={onDirty} onDone={onDone} onConflict={onConflict}/>

  <ol className="cm-history" aria-label="Histórico">{history.map((h,i)=><li key={i}><time>{fmt(h.at)}</time><span>{h.text}</span></li>)}</ol>
 </Panel>;
}

function Actions({b,onDirty,onDone,onConflict}:{b:R,onDirty:(d:boolean)=>void,onDone:(msg:string)=>Promise<void>,onConflict:(sentVersion:number,serverMsg:string)=>Promise<void>}){
 const [mode,setMode]=useState<Mode>(initialMode(b.status));
 const [reason,setReason]=useState('');
 const [berths,setBerths]=useState<R[]|null>(null),[berthId,setBerthId]=useState(''),[berthsError,setBerthsError]=useState('');
 const [saving,setSaving]=useState(false),[formError,setFormError]=useState('');
 const os=osLabel(b.os_number);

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
  if(mode==='refuse')void run('commercial/bookings/refuse',{reason},()=>`${os} recusado.`);
  else if(mode==='cancel')void run('commercial/bookings/cancel',{reason},()=>`${os} cancelado.`);
  else if(mode==='confirm'){
   if(!berthId){setFormError('Escolha o berço.');return;}
   void run('commercial/bookings/confirm',{berthId},r=>`${osLabel(r.number??b.os_number)} lançada no ${berths?.find(x=>x.id===berthId)?.name||'berço escolhido'}. Já aparece na Operação.`);
  }
 }
 const busy=saving?<><LoaderCircle className="animate-spin" size={16}/> Enviando…</>:null;
 const osStarted=b.status==='confirmada'&&b.work_order_status&&!['programada','cancelada'].includes(b.work_order_status);

 // Situações finais: nada a fazer.
 if(CLOSED.includes(b.status))return null;

 const buttons:{m:Exclude<Mode,null>,label:string,icon:React.ReactNode}[]=
  b.status==='em_validacao'?[{m:'propose',label:'Enviar proposta',icon:<Send size={15}/>},{m:'refuse',label:'Recusar',icon:<Ban size={15}/>}]
  :b.status==='proposta_enviada'?[{m:'propose',label:'Revisar proposta',icon:<Send size={15}/>},{m:'cancel',label:'Cancelar',icon:<XCircle size={15}/>}]
  :b.status==='aceita'?[{m:'confirm',label:'Confirmar agendamento',icon:<Anchor size={15}/>},{m:'propose',label:'Revisar proposta',icon:<Send size={15}/>},{m:'cancel',label:'Cancelar',icon:<XCircle size={15}/>}]
  :osStarted?[]:[{m:'cancel',label:'Cancelar agendamento',icon:<XCircle size={15}/>}];

 return <section className="cm-actions" aria-label="Ações">
  {b.status==='proposta_enviada'&&<div className="notice"><Info size={17}/><span>Aguardando a resposta do cliente no portal. Revisar troca a proposta: a anterior deixa de valer.</span></div>}
  {b.status==='confirmada'&&<div className="notice"><CheckCircle2 size={17}/><span>{osStarted?`A ${osLabel(b.work_order_number||b.os_number)} já começou. Trate o cancelamento pela Operação.`:`Confirmado no ${b.berth_name}. A OS segue pela Operação; cancelar aqui cancela a OS e libera o berço.`}</span></div>}
  {buttons.length>0&&<div className="segmented cm-modes" role="group" aria-label="Ação">{buttons.map(x=><button key={x.m} type="button" aria-pressed={mode===x.m} onClick={()=>choose(mode===x.m&&b.status!=='em_validacao'?null:x.m)}>{x.icon}{x.label}</button>)}</div>}

  {mode==='propose'&&<ProposalForm b={b} onDirty={onDirty} saving={saving} serverError={formError} onSend={body=>void run('commercial/bookings/propose',body,()=>`Proposta da ${os} enviada ao cliente.`)}/>}
  {mode&&mode!=='propose'&&<form className="cm-form" onSubmit={submit}>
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
     {busy||(mode==='refuse'?'Recusar pedido':mode==='cancel'?(b.status==='confirmada'?'Cancelar agendamento e OS':'Cancelar pedido'):'Confirmar agendamento')}
    </Button>
   </div>
  </form>}
 </section>;
}
