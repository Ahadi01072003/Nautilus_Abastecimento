'use client';
// Comercial › Berços: ocupação da semana (grade hora × dia, uma faixa por berço, com OS e cliente nos
// confirmados e o motivo nos bloqueios), cadastro dos berços e bloqueios. Bloqueio em horas cheias de
// São Paulo, fim exclusivo, como na agenda do portal; o servidor recusa sobreposição.
import {useCallback,useEffect,useMemo,useState,type FormEvent} from 'react';
import {AlertTriangle,Anchor,ChevronLeft,ChevronRight,LoaderCircle,Lock,Pencil,Plus,Trash2,CalendarRange} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Badge,Choice,Empty,Field,Toggle,load,type R,type Option} from './kit';
import {Panel,send,errorText} from './commercial-kit';
import {weekWindow,placeBar,blockPeriod} from '@/lib/commercial-ui';
import {addDays,dayLabel,hourLabel,periodLabel,spCell,weekday,shortDate} from '@/lib/agenda-time';
import {saoPauloDate} from '@/lib/sp-date';

const HOURS:Option[]=Array.from({length:24},(_,h)=>({value:String(h),label:hourLabel(h)}));
type Modal={kind:'berth',item?:R}|{kind:'block',berthId?:string}|null;

/** Caminho do local ("Base Açu › Cais › Berço 1") a partir da lista com os pais. */
function locationPaths(locations:R[]):Option[]{
 const byId=new Map(locations.map(l=>[l.id,l]));
 const path=(l:R):string=>{const names=[l.name];let p=l.parent_id?byId.get(l.parent_id):null,guard=0;while(p&&guard++<10){names.unshift(p.name);p=p.parent_id?byId.get(p.parent_id):null;}return names.join(' › ');};
 return locations.map(l=>({value:l.id,label:path(l)})).sort((a,b)=>a.label.localeCompare(b.label,'pt-BR'));
}

export default function CommercialBerths({refreshKey}:{refreshKey:number}){
 const [data,setData]=useState<R|null>(null),[error,setError]=useState('');
 const [from,setFrom]=useState(()=>saoPauloDate()),[occ,setOcc]=useState<R[]|null>(null),[occError,setOccError]=useState('');
 const [modal,setModal]=useState<Modal>(null),[form,setForm]=useState<R>({}),[saving,setSaving]=useState(false),[formError,setFormError]=useState('');
 const [removing,setRemoving]=useState<R|null>(null);
 const set=(k:string,v:unknown)=>setForm(f=>({...f,[k]:v}));

 const refresh=useCallback(async()=>{try{setData(await load<R>('commercial/berths'));setError('');}catch(e){setError(errorText(e));}},[]);
 const refreshOcc=useCallback(async()=>{try{setOcc(await load<R[]>(`commercial/occupancy?from=${from}&days=7`));setOccError('');}catch(e){setOccError(errorText(e));}},[from]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refresh();},[refresh,refreshKey]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Idem, para a semana na tela.
 useEffect(()=>{void refreshOcc();},[refreshOcc,refreshKey]);

 const locations=useMemo(()=>locationPaths(data?.locations||[]),[data]);
 const locName=(id:string)=>locations.find(l=>l.value===id)?.label||'—';
 const berthName=(id:string)=>data?.berths.find((b:R)=>b.id===id)?.name||'—';

 function open(m:Exclude<Modal,null>){
  setFormError('');setModal(m);
  if(m.kind==='berth'){const it=m.item;setForm({name:it?.name||'',locationId:it?.location_id||'',position:String(it?.position??((data?.berths.length||0)+1)),active:it?!!it.active:true});}
  else{const today=saoPauloDate();setForm({berthId:m.berthId||data?.berths.find((b:R)=>b.active)?.id||'',startDate:today,startHour:'8',endDate:today,endHour:'12',reason:''});}
 }
 const blockRange=modal?.kind==='block'?blockPeriod(form.startDate,Number(form.startHour),form.endDate,Number(form.endHour)):null;

 async function submit(e:FormEvent){
  e.preventDefault();if(!modal)return;setSaving(true);setFormError('');
  try{
   if(modal.kind==='berth'){
    const position=Number(form.position);
    if(!Number.isInteger(position)||position<0){setFormError('Ordem: use um número inteiro (0 ou mais).');return;}
    await send('commercial/berths/save',{id:modal.item?.id,version:modal.item?.version,name:form.name,locationId:form.locationId,active:!!form.active,position});
    toast.success(modal.item?'Berço alterado.':'Berço cadastrado.');
   }else{
    if(!blockRange){setFormError('O fim precisa ser depois do início.');return;}
    await send('commercial/blocks/add',{berthId:form.berthId,...blockRange,reason:form.reason});
    toast.success('Bloqueio adicionado.');
   }
   setModal(null);await Promise.all([refresh(),refreshOcc()]);
  }catch(err){setFormError(errorText(err));}finally{setSaving(false);}
 }
 async function remove(){
  if(!removing)return;setSaving(true);
  try{await send('commercial/blocks/remove',{id:removing.id});toast.success('Bloqueio removido.');setRemoving(null);await Promise.all([refresh(),refreshOcc()]);}
  catch(e){toast.error(errorText(e));}finally{setSaving(false);}
 }

 if(error&&!data)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os berços</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!data)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;
 const today=saoPauloDate();

 return <div className="cm-stack">
  <Panel title="Ocupação da semana" subtitle="Horário de São Paulo. Confirmados mostram a OS e o cliente; bloqueios, o motivo."
   action={<div className="cm-weeknav" role="group" aria-label="Semana">
    <button type="button" className="icon-action" aria-label="Semana anterior" onClick={()=>setFrom(f=>addDays(f,-7))}><ChevronLeft size={16}/></button>
    <button type="button" className="chip" disabled={from===today} onClick={()=>setFrom(today)}>Hoje</button>
    <button type="button" className="icon-action" aria-label="Próxima semana" onClick={()=>setFrom(f=>addDays(f,7))}><ChevronRight size={16}/></button>
   </div>}>
   <Occupancy from={from} berths={data.berths} occ={occ} error={occError} onRetry={()=>void refreshOcc()}/>
  </Panel>

  <div className="cm-two">
   <Panel title="Berços" subtitle="Todos os berços ativos formam a disponibilidade do portal. O local do berço vira o local da OS."
    action={<Button className="primary-action" onClick={()=>open({kind:'berth'})}><Plus size={16}/> Novo berço</Button>}>
    {data.berths.length?<div className="table-scroll cm-cards"><Table><TableHeader><TableRow><TableHead>Ordem</TableHead><TableHead>Berço</TableHead><TableHead>Local</TableHead><TableHead>Situação</TableHead><TableHead/></TableRow></TableHeader><TableBody>
     {data.berths.map((b:R)=><TableRow key={b.id}><TableCell className="numeric cm-hide-sm">{b.position}</TableCell><TableCell><b>{b.name}</b></TableCell><TableCell className="cm-wrap" data-label="Local">{locName(b.location_id)}</TableCell><TableCell data-label="Situação"><Badge tone={b.active?'success':'muted'}>{b.active?'Ativo':'Inativo'}</Badge></TableCell>
      <TableCell className="cm-act"><div className="cm-row cm-nowrap cm-end"><button className="icon-action" aria-label={`Alterar ${b.name}`} title="Alterar" onClick={()=>open({kind:'berth',item:b})}><Pencil size={16}/></button>{!!b.active&&<button className="icon-action" aria-label={`Bloquear período do ${b.name}`} title="Bloquear período" onClick={()=>open({kind:'block',berthId:b.id})}><Lock size={16}/></button>}</div></TableCell></TableRow>)}
    </TableBody></Table></div>:<Empty icon={Anchor} title="Nenhum berço cadastrado" description="Sem berço ativo, o portal não mostra horário disponível."/>}
   </Panel>

   <Panel title="Bloqueios" subtitle="Períodos em que o berço não recebe pedidos. Não podem cobrir um confirmado."
    action={<Button variant="outline" disabled={!data.berths.some((b:R)=>b.active)} onClick={()=>open({kind:'block'})}><Lock size={15}/> Novo bloqueio</Button>}>
    {data.blocks.length?<ul className="cm-blocks">{data.blocks.map((k:R)=><li key={k.id}>
     <div><b>{berthName(k.berth_id)}</b><span>{periodLabel({startsAt:k.starts_at,endsAt:k.ends_at})}</span><small>{k.reason||'Sem motivo'} · por {k.created_by_name||'—'}</small></div>
     <button className="icon-action" aria-label={`Remover bloqueio do ${berthName(k.berth_id)}`} title="Remover" onClick={()=>setRemoving(k)}><Trash2 size={16}/></button>
    </li>)}</ul>:<Empty icon={CalendarRange} title="Nenhum bloqueio vigente"/>}
   </Panel>
  </div>

  <Dialog open={!!modal} onOpenChange={v=>{if(!saving&&!v)setModal(null)}}><DialogContent className="n-dialog"><DialogHeader><div className="modal-eyebrow"><Anchor size={16}/> COMERCIAL</div>
   <DialogTitle>{modal?.kind==='berth'?(modal.item?`Berço · ${modal.item.name}`:'Novo berço'):'Novo bloqueio'}</DialogTitle>
   <DialogDescription>{modal?.kind==='berth'?'Desativar um berço com agendamento confirmado futuro é recusado.':'Início e fim em horas cheias, no horário de São Paulo. O fim não entra no bloqueio.'}</DialogDescription></DialogHeader>
   <form onSubmit={submit}><div className="form-grid">
    {modal?.kind==='berth'&&<>
     <Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field>
     <Field label="Local *" wide hint={locations.length?'O local do berço vira o local da OS.':'Nenhum local ativo. Cadastre em Cadastros gerais › Locais.'}><Choice value={form.locationId} onChange={v=>set('locationId',v)} options={locations}/></Field>
     <Field label="Ordem *" hint="Posição na lista e na grade."><Input required inputMode="numeric" value={form.position} onChange={e=>set('position',e.target.value)}/></Field>
     <Toggle title="Berço ativo" description="Só berços ativos entram na disponibilidade." checked={!!form.active} onChange={v=>set('active',v)}/>
    </>}
    {modal?.kind==='block'&&<>
     <Field label="Berço *" wide><Choice value={form.berthId} onChange={v=>set('berthId',v)} options={data.berths.filter((b:R)=>b.active).map((b:R)=>({value:b.id,label:b.name}))}/></Field>
     <Field label="Início: dia *"><Input required type="date" value={form.startDate} onChange={e=>set('startDate',e.target.value)}/></Field>
     <Field label="Início: hora *"><Choice value={form.startHour} onChange={v=>set('startHour',v)} options={HOURS}/></Field>
     <Field label="Fim: dia *"><Input required type="date" value={form.endDate} onChange={e=>set('endDate',e.target.value)}/></Field>
     <Field label="Fim: hora *"><Choice value={form.endHour} onChange={v=>set('endHour',v)} options={HOURS}/></Field>
     <div className={`notice wide ${blockRange?'':'warn'}`}><CalendarRange size={17}/><span>{blockRange?`Bloqueia ${periodLabel(blockRange)}.`:'O fim precisa ser depois do início.'}</span></div>
     <Field label="Motivo" wide hint="Aparece na grade de ocupação. Até 200 caracteres."><Input maxLength={200} value={form.reason} onChange={e=>set('reason',e.target.value)}/></Field>
    </>}
   </div>
   {formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setModal(null)} disabled={saving}>Voltar</Button><Button type="submit" className="primary-action" disabled={saving||(modal?.kind==='berth'&&!form.locationId)||(modal?.kind==='block'&&(!form.berthId||!blockRange))}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:modal?.kind==='block'?'Bloquear':'Salvar'}</Button></div></form>
  </DialogContent></Dialog>

  <Dialog open={!!removing} onOpenChange={v=>{if(!saving&&!v)setRemoving(null)}}><DialogContent className="n-dialog"><DialogHeader><div className="modal-eyebrow"><Lock size={16}/> BLOQUEIO</div><DialogTitle>Remover bloqueio?</DialogTitle>
   <DialogDescription>{removing&&`${berthName(removing.berth_id)} · ${periodLabel({startsAt:removing.starts_at,endsAt:removing.ends_at})}. O período volta a ficar disponível no portal.`}</DialogDescription></DialogHeader>
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setRemoving(null)} disabled={saving}>Voltar</Button><Button type="button" className="cm-danger" disabled={saving} onClick={()=>void remove()}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Removendo…</>:'Remover bloqueio'}</Button></div>
  </DialogContent></Dialog>
 </div>;
}

/** Grade da semana: colunas = 7 dias × 24 horas, uma faixa por berço; barras posicionadas pelo período. */
function Occupancy({from,berths,occ,error,onRetry}:{from:string,berths:R[],occ:R[]|null,error:string,onRetry:()=>void}){
 const w=useMemo(()=>weekWindow(from),[from]);
 const [now]=useState(()=>Date.now());
 const nowPos=now>w.startMs&&now<w.endMs?(now-w.startMs)/(w.endMs-w.startMs):null;
 const today=spCell(now).date;
 // Berços da grade: os ativos e os inativos que ainda têm ocupação na semana.
 const rows=berths.filter(b=>b.active||occ?.some(o=>o.berthId===b.id));
 if(error)return <div className="form-error cm-occ-error" role="alert"><AlertTriangle size={17}/><span>{error}</span><Button size="sm" variant="outline" onClick={onRetry}>Tentar novamente</Button></div>;
 if(!occ)return <div className="cm-occ-loading"><Skeleton className="h-40 rounded-lg"/></div>;
 if(!rows.length)return <Empty icon={Anchor} title="Nenhum berço ativo" description="Cadastre um berço para ver a ocupação."/>;
 const legendCount={pedido:occ.filter(o=>o.kind==='pedido').length,bloqueio:occ.filter(o=>o.kind==='bloqueio').length};
 return <>
  <div className="cm-occ-scroll" tabIndex={0} aria-label={`Ocupação de ${dayLabel(w.days[0])} a ${dayLabel(w.days[6])}`}>
   <div className="cm-occ">
    <div className="cm-occ-head" aria-hidden="true">
     <div className="cm-occ-corner">Berço</div>
     <div className="cm-occ-days">{w.days.map(d=><div key={d} className={`cm-occ-day ${d===today?'today':''}`}><b>{weekday(d)}</b> {shortDate(d)}<span className="cm-occ-ticks"><i>00</i><i>06</i><i>12</i><i>18</i></span></div>)}</div>
    </div>
    {rows.map(b=><div className="cm-occ-row" key={b.id}>
     <div className="cm-occ-name"><b>{b.name}</b>{!b.active&&<small>inativo</small>}</div>
     <div className="cm-occ-track">
      {nowPos!=null&&<><span className="cm-occ-past" style={{width:`${nowPos*100}%`}}/><span className="cm-occ-now" style={{left:`${nowPos*100}%`}}/></>}
      {occ.filter(o=>o.berthId===b.id).map((o,i)=>{const p=placeBar(w,o.startsAt,o.endsAt);if(!p)return null;
       const when=periodLabel({startsAt:o.startsAt,endsAt:o.endsAt}),label=o.label||(o.kind==='bloqueio'?'Bloqueio':'Pedido');
       return <span key={i} className={`cm-bar ${o.kind} ${p.clipStart?'clip-s':''} ${p.clipEnd?'clip-e':''}`} style={{left:`${p.left*100}%`,width:`${p.width*100}%`}} title={`${label} · ${when}`} aria-label={`${b.name}: ${o.kind==='bloqueio'?'bloqueio':'confirmado'}, ${label}, ${when}`}>{o.kind==='bloqueio'&&<Lock size={11} aria-hidden/>}<span>{label}</span></span>;})}
     </div>
    </div>)}
   </div>
  </div>
  <div className="cm-occ-legend"><span><i className="pedido"/>Confirmado ({legendCount.pedido})</span><span><i className="bloqueio"/>Bloqueio ({legendCount.bloqueio})</span><span><i className="past"/>Passado</span><small>Passe o mouse ou toque numa barra para ver o período.</small></div>
  {occ.length>0&&<ul className="cm-occ-list" aria-label="Ocupações da semana">{occ.map((o,i)=><li key={i}><i className={o.kind}/><b>{o.berthName}</b><span>{periodLabel({startsAt:o.startsAt,endsAt:o.endsAt})}</span><span className="cm-occ-label">{o.label||(o.kind==='bloqueio'?'Bloqueio':'Pedido')}</span></li>)}</ul>}
 </>;
}
