'use client';
// Manutenção › Não conformidades: as NC comuns (não críticas) dos checklists do equipamento ainda sem tratamento,
// agrupadas por equipamento + modelo + item. "Abrir corretiva" abre a corretiva com o item, a última observação e o
// horímetro (o servidor preenche) e mostra o registro; "Sem ação" pede o motivo. Os dois encerram o grupo inteiro;
// uma NC nova do mesmo item depois disso abre um grupo novo. Regras e mensagens vêm do servidor
// (lib/equipment-checklist.ts). A lista vem inteira (o servidor devolve todos os grupos em aberto) e os filtros
// rodam na tela: o de equipamento só oferece as TAGs que têm grupo em aberto.
import {useCallback,useEffect,useMemo,useState,type FormEvent} from 'react';
import {AlertTriangle,CheckCircle2,ClipboardX,LoaderCircle,Wrench,Ban,Gauge} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Choice,Empty,Field,Toggle,post,load,toLocalInput,fromLocalInput,type R} from './kit';
import {MACRO_TYPES,MACRO_LABEL,fmtHours} from '@/lib/maintenance-macro';
import {macroText,shortWhen} from './equipment-checklist';
import {RecordDialog} from './maintenance';

const NO_FILTERS={macro:'',equipment:''};
const nowLocal=()=>toLocalInput(new Date().toISOString());
/** "3× · desde 01/12 · última 08/12 21:33" (horário de São Paulo). */
const whenText=(g:R)=>`${g.count}× · desde ${shortWhen(g.firstAt).slice(0,5)} · última ${shortWhen(g.lastAt)}`;
const groupKey=(g:R)=>`${g.equipmentId}\u0000${g.templateId}\u0000${g.itemKey}`;

export function OpenNonconformities({refreshKey}:{refreshKey:number}){
 const [data,setData]=useState<R|null>(null),[error,setError]=useState(''),[filters,setFilters]=useState(NO_FILTERS);
 const [treating,setTreating]=useState<{group:R,action:'corretiva'|'sem_acao'}|null>(null),[recordId,setRecordId]=useState<string|null>(null);
 const refresh=useCallback(async()=>{try{setData(await load<R>('maint/ncs'));setError('')}catch(e){setError((e as Error).message)}},[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Lista vinda do servidor.
 useEffect(()=>{void refresh()},[refresh,refreshKey]);
 const groups=useMemo(()=>(data?.groups as R[]|undefined)||[],[data]);
 const equipment=useMemo(()=>[...new Map(groups.map(g=>[g.equipmentId,g.tag as string])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR')),[groups]);
 const shown=groups.filter(g=>(!filters.macro||(filters.macro==='none'?!g.macro:g.macro===filters.macro))&&(!filters.equipment||g.equipmentId===filters.equipment));
 if(!data)return error?<div className="error-panel"><AlertTriangle/><h2>Não conformidades indisponíveis</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>:<Skeleton className="h-96 rounded-xl"/>;
 const f=(k:keyof typeof NO_FILTERS,v:string)=>setFilters(x=>({...x,[k]:v}));
 const filtered=!!(filters.macro||filters.equipment);
 const total=shown.reduce((n,g)=>n+g.count,0);
 return <div className="mt nco">
  {error&&<div className="form-error nco-reload" role="alert"><AlertTriangle size={17}/><span>Não foi possível atualizar a lista. {error}</span><button type="button" className="text-action" onClick={()=>void refresh()}>Tentar novamente</button></div>}
  <section className="n-panel">
   <div className="panel-heading"><div><h2>Não conformidades em aberto</h2><p>Cada linha junta as não conformidades comuns do mesmo item no mesmo equipamento. Abrir corretiva ou Sem ação encerra o grupo inteiro.</p></div></div>
   {groups.length>0&&<div className="filters nco-filters">
    <Choice label="Tipo macro" value={filters.macro||'all'} onChange={v=>f('macro',v==='all'?'':v)} options={[{value:'all',label:'Todos os tipos macro'},...MACRO_TYPES.map(m=>({value:m,label:MACRO_LABEL[m]})),{value:'none',label:'Sem tipo macro'}]}/>
    <Choice label="Equipamento" value={filters.equipment||'all'} onChange={v=>f('equipment',v==='all'?'':v)} options={[{value:'all',label:'Todas as TAGs'},...equipment.map(([value,label])=>({value,label}))]}/>
    {filtered&&<button type="button" className="text-action nco-clear" onClick={()=>setFilters(NO_FILTERS)}>Limpar</button>}
    <span className="count-label nco-total">{shown.length} grupo{shown.length===1?'':'s'} · {total} não conformidade{total===1?'':'s'}</span>
   </div>}
   {shown.length?<ul className="nco-list">{shown.map(g=><li key={groupKey(g)}>
    <div className="nco-main">
     <div className="nco-top"><b className="tag-label">{g.tag}</b><span>{macroText(g.macro)}</span></div>
     <b className="nco-item">{g.itemText}</b>
     <span className="nco-when">{whenText(g)}</span>
     {g.lastNote?<p className="nco-note">“{g.lastNote}”</p>:<p className="nco-note none">Sem observação.</p>}
     <small className="nco-hour"><Gauge size={13} aria-hidden/> Horímetro {g.lastHourmeter==null?'—':`${fmtHours(g.lastHourmeter)} h`}</small>
    </div>
    {data.canAct&&<div className="nco-acts">
     <Button type="button" className="primary-action" onClick={()=>setTreating({group:g,action:'corretiva'})}><Wrench size={15}/> Abrir corretiva</Button>
     <Button type="button" variant="outline" onClick={()=>setTreating({group:g,action:'sem_acao'})}><Ban size={15}/> Sem ação</Button>
    </div>}
   </li>)}</ul>
   :filtered?<Empty icon={ClipboardX} title="Nenhuma não conformidade com estes filtros" description="Ajuste os filtros acima." action={<Button variant="outline" onClick={()=>setFilters(NO_FILTERS)}>Limpar filtros</Button>}/>
   :<Empty icon={CheckCircle2} title="Nenhuma não conformidade em aberto" description="Tudo tratado. As não conformidades comuns dos checklists concluídos aparecem aqui, agrupadas por equipamento e item, até alguém abrir a corretiva ou encerrar sem ação."/>}
  </section>
  {treating&&<TreatDialog group={treating.group} action={treating.action} onClose={()=>setTreating(null)}
   onDone={async id=>{setTreating(null);await refresh();if(id)setRecordId(id)}} onStale={()=>void refresh()}/>}
  {recordId&&<RecordDialog id={recordId} onClose={()=>setRecordId(null)} onChanged={refresh}/>}
 </div>;
}

/** Abrir corretiva (equipamento parado? e início) ou Sem ação (motivo) para o grupo inteiro. Um identificador por
 * diálogo aberto: toque duplo ou reenvio depois de uma falha de rede não tratam o grupo duas vezes. */
function TreatDialog({group:g,action,onClose,onDone,onStale}:{group:R,action:'corretiva'|'sem_acao',onClose:()=>void,onDone:(id:string|null)=>Promise<void>,onStale:()=>void}){
 const [operationKey]=useState(()=>crypto.randomUUID());
 const [stopped,setStopped]=useState(false),[start,setStart]=useState(nowLocal),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const corrective=action==='corretiva';
 async function submit(e:FormEvent){
  e.preventDefault();if(busy)return;
  setBusy(true);setError('');
  const base={operationKey,equipmentId:g.equipmentId,templateId:g.templateId,itemKey:g.itemKey};
  try{
   const x=await post(corrective?'maint/nc/corrective':'maint/nc/dismiss',corrective?{...base,stopped,startedAt:fromLocalInput(start)}:{...base,reason});
   toast.success(typeof x.message==='string'?x.message:corrective?'Corretiva aberta.':'Não conformidades encerradas sem ação.');
   await onDone(corrective?x.id||null:null);
  }catch(err){
   const message=err instanceof TypeError?'Sem conexão com o servidor. Confira a rede e tente de novo.':(err as Error).message;
   setError(message);
   // Grupo já tratado por outra pessoa: a lista atualiza por trás do diálogo.
   if(/já foram tratadas/.test(message))onStale();
  }finally{setBusy(false)}
 }
 return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose()}}><DialogContent className="n-dialog nco-dialog mtc-touch">
  <DialogHeader><div className="modal-eyebrow">{corrective?<Wrench size={16}/>:<Ban size={16}/>} {corrective?'ABRIR CORRETIVA':'SEM AÇÃO'} · {g.tag}</div>
   <DialogTitle>{g.itemText}</DialogTitle>
   <DialogDescription>{corrective
    ?`A corretiva abre com o equipamento, o item, a última observação e o horímetro. ${g.count===1?'A não conformidade fica encerrada':`As ${g.count} não conformidades do grupo ficam encerradas`}.`
    :`${g.count===1?'A não conformidade fica encerrada':`As ${g.count} não conformidades do grupo ficam encerradas`} sem corretiva, com o motivo registrado. Uma não conformidade nova deste item abre um grupo novo.`}</DialogDescription>
  </DialogHeader>
  <form onSubmit={submit}>
   <dl className="eqc-facts nco-facts">
    <div><dt>Equipamento</dt><dd><b>{g.tag}</b> · {macroText(g.macro)}</dd></div>
    <div><dt>Ocorrências</dt><dd>{whenText(g)}</dd></div>
    <div><dt>Última observação</dt><dd>{g.lastNote||'Sem observação.'}</dd></div>
    <div><dt>Horímetro</dt><dd>{g.lastHourmeter==null?'—':`${fmtHours(g.lastHourmeter)} h`}</dd></div>
   </dl>
   <div className="form-grid nco-fields">
    {corrective?<>
     <Toggle title="Equipamento parado?" description="Bloqueia novas reservas e o início de etapas com este equipamento até a conclusão. A parada começa no início informado." checked={stopped} onChange={setStopped}/>
     <Field label="Início (Brasília) *" hint="Quando a corretiva começou (pode ser antes de agora)."><Input type="datetime-local" required value={start} max={nowLocal()} onChange={e=>setStart(e.target.value)}/></Field>
    </>:<Field label="Motivo *" wide hint="Fica registrado no fechamento e na auditoria."><Textarea required maxLength={500} value={reason} placeholder="Ex.: Desgaste dentro do limite do fabricante; acompanhar na próxima preventiva." onChange={e=>setReason(e.target.value)}/></Field>}
   </div>
   {error&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Voltar</Button>
    <Button type="submit" className="primary-action" disabled={busy||(corrective?!start:!reason.trim())}>{busy?<LoaderCircle size={16} className="animate-spin"/>:corrective?<Wrench size={16}/>:<Ban size={16}/>} {corrective?'Abrir corretiva':'Encerrar sem ação'}</Button></div>
  </form>
 </DialogContent></Dialog>;
}
