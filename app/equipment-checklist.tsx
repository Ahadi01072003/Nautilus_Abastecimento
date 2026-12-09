'use client';
// Checklist do equipamento, fora da OS: Manutenção › Checklists (lista com filtros, detalhe e Preencher checklist) e
// Operação › Checklist do equipamento (abre direto no preenchimento, com "Meus últimos checklists" embaixo).
// O preenchimento é feito primeiro para o celular: painel de baixo abaixo de 760 px e diálogo no tablet e no
// computador. Cada resposta é salva na hora (a tela mostra antes e volta atrás se o servidor recusar); a NC crítica
// impede o equipamento na hora e a mensagem do servidor aparece num aviso. Regras e mensagens vêm do servidor
// (lib/equipment-checklist.ts); a tela só importa o que não depende de servidor.
import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ListChecks,AlertTriangle,LoaderCircle,CheckCircle2,Search,Lock,Wrench,Plus,Gauge} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Choice,Badge,Empty,Field,Period,fmt,post,load,type R} from './kit';
import {NoteSheet} from './note-fields';
import {MACRO_TYPES,MACRO_LABEL,fmtHours,type MacroType} from '@/lib/maintenance-macro';

type Mode='manutencao'|'operacao';
const PHONE='(max-width:759px)';
type Answer='C'|'NC'|'NA';
const ANSWERS:[Answer,string,string][]=[['C','C','Conforme'],['NC','NC','Não conforme'],['NA','N/A','Não se aplica']];
const ANSWER_TONE:Record<string,string>={C:'success',NC:'danger',NA:'muted'};
const RECORD:Record<string,[string,string]>={em_andamento:['Em andamento','info'],concluida:['Concluída','success'],anulada:['Anulada','muted']};
const PERIODS=[['7','7 dias'],['30','30 dias'],['90','90 dias']];
const NO_FILTERS={equipment:'',macro:'',periodo:'30',nc:false};
const MINE=10,PAGE=50;

export const macroText=(m:string|null|undefined)=>m&&m in MACRO_LABEL?MACRO_LABEL[m as MacroType]:'Sem tipo macro';
const hoursText=(h:number|null|undefined)=>h==null?'—':`${fmtHours(h)} h`;
const SHORT=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
/** Data e hora curtas (dd/mm hh:mm) no horário de São Paulo, como nas mensagens de horímetro do servidor. */
export function shortWhen(iso:string){
 const p=Object.fromEntries(SHORT.formatToParts(new Date(iso)).map(x=>[x.type,x.value]));
 return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}
/** A observação aparece quando a resposta é NC ou quando o modelo pede observação para ela. */
const noteOpen=(q:R,a?:string)=>!!a&&(a==='NC'||(q.note_on as string[]).includes(a));
const noteRequired=(q:R,a?:string)=>!!a&&(q.note_on as string[]).includes(a);

/** Painel de baixo no celular e diálogo no tablet e no computador, com o mesmo conteúdo. A escolha fica fixa enquanto
 * está aberto: girar o celular (390 → 844 px) não troca o painel pelo diálogo nem perde o que já foi digitado. */
function Shell({eyebrow,title,description,onClose,children}:{eyebrow:ReactNode,title:string,description:string,onClose:()=>void,children:ReactNode}){
 const [phone]=useState(()=>typeof window!=='undefined'&&window.matchMedia(PHONE).matches);
 if(phone)return <NoteSheet open onClose={onClose} eyebrow={eyebrow} title={title} description={description}>{children}</NoteSheet>;
 return <Dialog open onOpenChange={v=>{if(!v)onClose()}}><DialogContent className="n-dialog n-dialog-wide eqc-dialog">
  <DialogHeader><div className="modal-eyebrow">{eyebrow}</div><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
  {children}
 </DialogContent></Dialog>;
}

/* ───────────── Lista ───────────── */

function Counts({r}:{r:R}){
 return <span className="eqc-counts" aria-label={`${r.c} conforme, ${r.nc} não conforme, ${r.na} não se aplica`}><span>{r.c} C</span><span className={r.nc?'nc':''}>{r.nc} NC</span><span>{r.na} N/A</span></span>;
}
function Flags({r,dash=true}:{r:R,dash?:boolean}){
 const items=[r.status!=='concluido'&&<Badge key="d" tone="warning">Em preenchimento</Badge>,r.criticalNc>0&&<Badge key="nc" tone="danger">NC crítica</Badge>,
  r.correctives>0&&<Badge key="c" tone="info"><Wrench size={11}/> {r.correctives} corretiva{r.correctives>1?'s':''}</Badge>].filter(Boolean);
 return items.length?<span className="status-cell">{items}</span>:dash?<span className="eqc-dash">—</span>:null;
}
/** Linhas da lista: tabela no tablet e no computador, cartões no celular. Tocar abre o detalhe (ou continua o rascunho).
 * No tablet (menu lateral aberto), "Preenchido por" vai para baixo da data e, até 900 px, a data e o horímetro vão para
 * baixo da TAG (eqc-tab, eqc-narrow): C / NC / N/A e Situação ficam à vista sem rolar a tabela. */
function Rows({rows,onOpen}:{rows:R[],onOpen:(r:R)=>void}){
 const when=(r:R)=>fmt(r.completedAt||r.createdAt),who=(r:R)=>r.completedBy||r.createdBy;
 return <>
  <div className="table-scroll eqc-table"><Table><TableHeader><TableRow><TableHead className="eqc-c-when">Data</TableHead><TableHead>Equipamento</TableHead><TableHead className="text-right eqc-c-hour">Horímetro</TableHead><TableHead>C / NC / N/A</TableHead><TableHead>Situação</TableHead><TableHead className="eqc-c-who">Preenchido por</TableHead></TableRow></TableHeader>
   <TableBody>{rows.map(r=><TableRow key={r.id} className="clickable" onClick={()=>onOpen(r)}>
    <TableCell className="eqc-when eqc-c-when">{when(r)}<small className="eqc-tab">{who(r)}</small></TableCell>
    <TableCell className="eqc-c-eq"><button type="button" className="tag-label" onClick={e=>{e.stopPropagation();onOpen(r)}}>{r.tag}</button><small>{macroText(r.macro)}<span className="eqc-narrow"> · {hoursText(r.hourmeter)}</span></small><small className="eqc-narrow">{when(r)} · {who(r)}</small></TableCell>
    <TableCell className="eqc-num eqc-c-hour">{hoursText(r.hourmeter)}</TableCell>
    <TableCell><Counts r={r}/></TableCell>
    <TableCell><Flags r={r}/></TableCell>
    <TableCell className="eqc-c-who">{who(r)}</TableCell>
   </TableRow>)}</TableBody></Table></div>
  <ul className="eqc-cards">{rows.map(r=><li key={r.id}><button type="button" onClick={()=>onOpen(r)}>
   <span className="eqc-card-top"><b className="tag-label">{r.tag}</b><span>{when(r)}</span></span>
   <small>{macroText(r.macro)} · {hoursText(r.hourmeter)}</small>
   <span className="eqc-card-flags"><Counts r={r}/><Flags r={r} dash={false}/></span>
   <small>{who(r)}</small>
  </button></li>)}</ul>
 </>;
}

/** Falha de rede em português (o fetch do navegador só diz "Failed to fetch"). */
const failure=(e:unknown)=>e instanceof TypeError?'Sem conexão com o servidor. Confira a rede e tente de novo.':(e as Error).message;
const isPhone=()=>typeof window!=='undefined'&&window.matchMedia(PHONE).matches;
/** O mesmo texto do servidor (start), mostrado já ao escolher o equipamento sem modelo pré-uso. */
const NO_PRE_USE='Este equipamento não tem checklist pré-uso vinculado. Vincule um modelo em Cadastros gerais › Checklists.';
type Fill={id:string|null,key:string,n:number};

export function EquipmentChecklists({refreshKey,mode}:{refreshKey:number,mode:Mode}){
 const [filters,setFilters]=useState(NO_FILTERS),[data,setData]=useState<R|null>(null),[error,setError]=useState('');
 // O preenchimento aberto fica aqui, fora do estado da lista: o checklist iniciado (`id`) e o identificador do Começar
 // (`key`). Uma falha ao recarregar a lista não fecha o painel, e o mesmo checklist continua.
 const [fill,setFill]=useState<Fill|null>(null),[detail,setDetail]=useState<string|null>(null),[shownRows,setShownRows]=useState(PAGE);
 // Operação: só "Meus últimos checklists" (mine=1, os 10 do usuário: leve no celular); Manutenção: os filtros vão para o servidor.
 const query=useMemo(()=>mode==='operacao'?'mine=1':new URLSearchParams(Object.entries({equipment:filters.equipment,macro:filters.macro,periodo:filters.periodo,nc:filters.nc?'1':''}).filter(([,v])=>v)).toString(),[mode,filters]);
 const refresh=useCallback(async()=>{try{setData(await load<R>('maint/checklists?'+query));setError('')}catch(e){setError(failure(e))}},[query]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Lista vinda do servidor.
 useEffect(()=>{void refresh()},[refresh,refreshKey]);
 // Abre direto no preenchimento, uma vez, quando o servidor confirma que pode preencher: na Operação sempre e, no
 // celular, também na Manutenção (spec 7.2: no máximo 2 toques pelo menu, seja pela Operação, seja pela Manutenção).
 const [auto,setAuto]=useState(()=>mode==='operacao'||isPhone());
 if(auto&&data){setAuto(false);if(data.canFill)setFill({id:null,key:crypto.randomUUID(),n:0});}
 if(!data)return error?<div className="error-panel"><AlertTriangle/><h2>Checklists indisponíveis</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>:<Skeleton className="h-96 rounded-xl"/>;
 const canFill=!!data.canFill,listFirst=mode==='manutencao'||!canFill;
 const open=(id:string|null)=>setFill(f=>({id,key:crypto.randomUUID(),n:(f?.n??0)+1}));
 const start=()=>open(null);
 // O próprio rascunho continua no preenchimento; o resto abre o detalhe.
 const openRow=(r:R)=>{if(canFill&&r.status!=='concluido'&&r.mine)open(r.id);else setDetail(r.id)};
 const rows=data.checklists as R[];
 // A lista mostra 50 por vez (o servidor manda até 300); trocar um filtro volta para os 50 primeiros.
 const f=(k:keyof typeof NO_FILTERS,v:string|boolean)=>{setFilters(x=>({...x,[k]:v}));setShownRows(PAGE)};
 const filtered=filters.equipment||filters.macro||filters.nc||filters.periodo!==NO_FILTERS.periodo;
 return <div className="mt eqc">
  {error&&<div className="form-error eqc-reload" role="alert"><AlertTriangle size={17}/><span>Não foi possível atualizar a lista. {error}</span><button type="button" className="text-action" onClick={()=>void refresh()}>Tentar novamente</button></div>}
  {listFirst?<>
   <div className="panel-heading mt-head"><div><h2>Checklists pré-uso</h2><p>Toque numa linha para ver as respostas e as corretivas abertas pelo checklist.</p></div>{canFill&&<Button className="primary-action eqc-go" onClick={start}><Plus size={16}/> Preencher checklist</Button>}</div>
   <section className="n-panel">
    <div className="filters mt-filters eqc-filters">
     <Choice label="Equipamento" value={filters.equipment||'all'} onChange={v=>f('equipment',v==='all'?'':v)} options={[{value:'all',label:'Todas as TAGs'},...(data.equipment as R[]).map(e=>({value:e.id,label:e.tag}))]}/>
     <Choice label="Tipo macro" value={filters.macro||'all'} onChange={v=>f('macro',v==='all'?'':v)} options={[{value:'all',label:'Todos os tipos macro'},...MACRO_TYPES.map(m=>({value:m,label:MACRO_LABEL[m]}))]}/>
     <Choice label="Período" value={filters.periodo} onChange={v=>f('periodo',v)} options={PERIODS.map(([value,label])=>({value,label}))}/>
     <button type="button" className="eqc-toggle" aria-pressed={filters.nc} onClick={()=>f('nc',!filters.nc)}>Com não conformidade</button>
     {filtered&&<button type="button" className="text-action eqc-clear" onClick={()=>{setFilters(NO_FILTERS);setShownRows(PAGE)}}>Limpar</button>}
     <span className="count-label eqc-total">{rows.length} checklist{rows.length===1?'':'s'}{rows.length>=300?' (os 300 mais recentes)':''}</span>
    </div>
    {rows.length?<><Rows rows={rows.slice(0,shownRows)} onOpen={openRow}/>{rows.length>shownRows&&<div className="eqc-more"><Button type="button" variant="outline" onClick={()=>setShownRows(n=>n+PAGE)}>Mostrar mais {Math.min(PAGE,rows.length-shownRows)}</Button><span className="count-label">{shownRows} de {rows.length}</span></div>}</>:<Empty icon={ListChecks} title="Nenhum checklist no filtro" description="Os checklists pré-uso preenchidos aparecem aqui, com o horímetro, as não conformidades e as corretivas abertas." action={canFill?<Button onClick={start}><Plus size={16}/> Preencher checklist</Button>:undefined}/>}
   </section>
  </>:<>
   <section className="n-panel eqc-hero"><div><h2>Checklist pré-uso</h2><p>Escolha o equipamento, informe o horímetro e responda C, NC ou N/A. Cada resposta é salva na hora.</p></div><Button className="primary-action eqc-go" onClick={start}><ListChecks size={16}/> Preencher checklist</Button></section>
   <section className="n-panel">
    <div className="panel-heading"><div><h2>Meus últimos checklists</h2><p>Os {MINE} mais recentes que você iniciou. Toque num rascunho para continuar.</p></div></div>
    {rows.length?<Rows rows={rows} onOpen={openRow}/>:<p className="sn-empty eqc-none">Você ainda não preencheu nenhum checklist do equipamento.</p>}
   </section>
  </>}
  {fill&&<ChecklistFill key={fill.n} instanceId={fill.id} operationKey={fill.key} equipment={data.equipment as R[]} onStarted={id=>setFill(x=>x&&{...x,id})}
   onChanged={()=>void refresh()} onAnother={start} onClose={()=>{setFill(null);void refresh()}}/>}
  {detail&&<ChecklistDetail id={detail} onClose={()=>setDetail(null)} onContinue={canFill?id=>{setDetail(null);open(id)}:undefined}/>}
 </div>;
}

/* ───────────── Preenchimento ───────────── */

/** Preenchimento: equipamento (busca por TAG), horímetro e Começar; depois as perguntas, salvas a cada toque, e
 * Concluir checklist no rodapé fixo. O checklist iniciado (`instanceId`) e o identificador do Começar vêm de fora:
 * se algo falhar no caminho, o mesmo checklist continua (e um Começar repetido devolve o mesmo, sem duplicar). */
function ChecklistFill({instanceId,operationKey,equipment,onStarted,onChanged,onAnother,onClose}:{instanceId:string|null,operationKey:string,equipment:R[],onStarted:(id:string)=>void,onChanged:()=>void,onAnother:()=>void,onClose:()=>void}){
 const [detail,setDetail]=useState<R|null>(null),[loadError,setLoadError]=useState(''),[loading,setLoading]=useState(false);
 const fetchDetail=useCallback(async(id:string)=>{setLoading(true);try{setDetail(await load<R>('maint/checklist?id='+encodeURIComponent(id)));setLoadError('')}catch(e){setLoadError(failure(e))}finally{setLoading(false)}},[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Checklist vindo do servidor ao começar ou continuar.
 useEffect(()=>{if(instanceId)void fetchDetail(instanceId)},[instanceId,fetchDetail]);
 const inst=detail?.instance;
 const eyebrow=<><ListChecks size={16}/> {inst?`${inst.tag} · ${inst.code} v${inst.version}`:'Checklist pré-uso'}</>;
 return <Shell eyebrow={eyebrow} title={inst?.title||'Preencher checklist'} onClose={onClose}
  description={instanceId?'Cada resposta é salva na hora. NC em pergunta crítica bloqueia o equipamento imediatamente; a corretiva abre quando o checklist for concluído.':'Escolha o equipamento e informe o horímetro atual para começar.'}>
  {!instanceId?<StartStep equipment={equipment} operationKey={operationKey} onStarted={id=>{onStarted(id);onChanged()}}/>
   // Já carregado, uma falha ao recarregar (depois do Concluir) não tira as perguntas nem a mensagem do rodapé.
   :detail?<Questions key={instanceId} detail={detail} onCompleted={()=>{onChanged();void fetchDetail(instanceId)}} onAnother={onAnother} onClose={onClose}/>
   :loadError?<div className="eqc-fill"><div className="form-error eqc-reload" role="alert"><AlertTriangle size={17}/><span>Não foi possível abrir o checklist iniciado. {loadError}</span></div>
     <div className="eqc-foot"><Button type="button" className="primary-action eqc-submit" disabled={loading} onClick={()=>void fetchDetail(instanceId)}>{loading?<LoaderCircle className="animate-spin" size={16}/>:null} Tentar novamente</Button></div></div>
   :<Skeleton className="h-64 rounded"/>}
 </Shell>;
}

function StartStep({equipment,operationKey,onStarted}:{equipment:R[],operationKey:string,onStarted:(id:string)=>void}){
 const [q,setQ]=useState(''),[equipmentId,setEquipmentId]=useState(''),[versionId,setVersionId]=useState(''),[hourmeter,setHourmeter]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const chosen=equipment.find(e=>e.id===equipmentId);
 const term=q.trim().toLocaleLowerCase('pt-BR');
 const matches=term?equipment.filter(e=>`${e.tag} ${e.description}`.toLocaleLowerCase('pt-BR').includes(term)):equipment;
 const choose=(id:string)=>{setEquipmentId(id);setVersionId('');setError('')};
 const versions=(chosen?.versions||[]) as R[],noTemplate=!!chosen&&!versions.length;
 // Por que o Começar está desabilitado (sem modelo pré-uso, o aviso acima já explica).
 const why=!chosen?'Escolha o equipamento para começar.':noTemplate?'':versions.length>1&&!versionId?'Escolha o checklist para começar.':!hourmeter.trim()?'Informe o horímetro para começar.':'';
 async function begin(){
  if(!chosen||why||noTemplate||busy)return;
  setBusy(true);setError('');
  // Toque duplo, reenvio ou um Começar depois de uma falha usam o mesmo identificador: o servidor devolve o mesmo checklist.
  try{const r=await post('maint/checklist/start',{operationKey,equipmentId:chosen.id,versionId:versionId||null,hourmeter:hourmeter.trim()});onStarted(r.id)}
  catch(e){setError(failure(e))}finally{setBusy(false)}
 }
 return <form className="eqc-fill" onSubmit={e=>{e.preventDefault();void begin()}}>
  <fieldset className="n-field wide eqc-pick"><legend>Equipamento *</legend>
   {chosen?<div className="eqc-chosen"><div><b className="tag-label">{chosen.tag}</b><small>{chosen.macroLabel}{chosen.description?` · ${chosen.description}`:''}</small></div><button type="button" className="eqc-change" onClick={()=>{choose('');setQ('')}}>Trocar</button></div>
    :<><div className="mt-search eqc-search"><Search size={16} aria-hidden/><input type="search" placeholder="Buscar por TAG" aria-label="Buscar equipamento por TAG" value={q} maxLength={60} onChange={e=>setQ(e.target.value)}/></div>
     {matches.length?<ul className="eqc-eqlist">{matches.map(e=><li key={e.id}><button type="button" onClick={()=>choose(e.id)}>
      <b className="tag-label">{e.tag}</b><span className="eqc-eq-text"><span>{e.description}</span><small>{e.macroLabel}</small></span>
      {(e.impediments as R[]).length>0?<Badge tone="danger"><Lock size={11}/> Impedido</Badge>:!(e.versions as R[]).length?<Badge>Sem checklist</Badge>:null}
     </button></li>)}</ul>:<p className="sn-empty">Nenhum equipamento ativo com essa TAG.</p>}</>}
  </fieldset>
  {chosen&&<>
   <p className="eqc-last"><Gauge size={16} aria-hidden/>{chosen.horimetro?`Última leitura: ${fmtHours(chosen.horimetro.value)} h em ${shortWhen(chosen.horimetro.read_at)}`:'Sem leitura de horímetro registrada.'}</p>
   {(chosen.impediments as R[]).length>0&&<p className="eqc-warn" role="status"><Lock size={16} aria-hidden/>{`Equipamento impedido: ${(chosen.impediments as R[]).map(i=>i.reason).join('; ')}. Preencha mesmo assim para registrar a condição.`}</p>}
   {noTemplate?<p className="eqc-warn" role="alert"><AlertTriangle size={16} aria-hidden/>{NO_PRE_USE}</p>:<>
    {versions.length>1&&<Field label="Checklist *"><Choice value={versionId} onChange={setVersionId} options={versions.map(v=>({value:v.versionId,label:v.title}))} placeholder="Escolha o checklist"/></Field>}
    <div className="eqc-hour">
     <Field label="Horímetro (h) *" hint={error?undefined:'Use vírgula para a casa decimal, por exemplo 1.234,5.'}><Input required inputMode="decimal" autoComplete="off" enterKeyHint="go" maxLength={14} value={hourmeter} aria-invalid={!!error}
      placeholder="Ex.: 1.234,5" onChange={e=>{setHourmeter(e.target.value.replace(/[^\d.,]/g,''));setError('')}}/></Field>
     {error&&<p className="eqc-error" role="alert"><AlertTriangle size={15} aria-hidden/>{error}</p>}
    </div>
   </>}
  </>}
  <div className="eqc-foot"><div className="eqc-start-act">{why&&<p className="eqc-why" id="eqc-why">{why}</p>}
   <Button type="submit" className="primary-action eqc-submit" disabled={!!why||noTemplate||busy} aria-describedby={why?'eqc-why':undefined}>{busy?<LoaderCircle className="animate-spin" size={16}/>:null} Começar</Button></div></div>
 </form>;
}

type Saved={answer:Answer,note:string};
function Questions({detail,onCompleted,onAnother,onClose}:{detail:R,onCompleted:()=>void,onAnother:()=>void,onClose:()=>void}){
 const inst=detail.instance,questions=detail.questions as R[],instanceId=inst.id as string;
 const initial=useMemo(()=>Object.fromEntries((detail.answers as R[]).map(a=>[a.question_id,{answer:a.answer,note:a.note||''}])) as Record<string,Saved>,[detail.answers]);
 // Na tela: a resposta mostrada (antes da confirmação) e o texto digitado; no servidor: a última resposta confirmada.
 const [shown,setShown]=useState<Record<string,Answer>>(()=>Object.fromEntries(Object.entries(initial).map(([k,v])=>[k,v.answer])));
 const [notes,setNotes]=useState<Record<string,string>>(()=>Object.fromEntries(Object.entries(initial).map(([k,v])=>[k,v.note])));
 const confirmed=useRef<Record<string,Saved>>(initial),sent=useRef<Record<string,Saved>>(initial),seq=useRef<Record<string,number>>({}),chains=useRef<Record<string,Promise<void>>>({});
 const [saving,setSaving]=useState<Record<string,number>>({}),[errors,setErrors]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false),[footError,setFootError]=useState(''),[done,setDone]=useState<string|null>(inst.status==='concluido'?`Checklist concluído por ${inst.completed_by_name||'—'}${inst.completed_at?' em '+fmt(inst.completed_at):''}.`:null);
 const [fixHour,setFixHour]=useState<string|null>(null);
 const readOnly=!detail.canFill||inst.status==='concluido'||!!done;
 /** Salva a resposta na hora. As de uma mesma pergunta vão em fila, na ordem dos toques; se o servidor recusar a
  * última, a tela volta para a última resposta confirmada e mostra o motivo embaixo da pergunta. */
 function save(q:R,answer:Answer,typed=notes[q.id]||''){
  const n=(seq.current[q.id]||0)+1;seq.current[q.id]=n;
  const note=noteOpen(q,answer)?typed.trim():'';
  sent.current={...sent.current,[q.id]:{answer,note}};
  setShown(s=>({...s,[q.id]:answer}));setErrors(x=>({...x,[q.id]:''}));
  setSaving(s=>({...s,[q.id]:(s[q.id]||0)+1}));
  const run=async()=>{
   try{
    // O aviso da NC crítica aparece quando a resposta muda; salvar só a observação de novo não repete o aviso.
    const changed=confirmed.current[q.id]?.answer!==answer;
    const r=await post('maint/checklist/answer',{instanceId,questionId:q.id,answer,note});
    confirmed.current={...confirmed.current,[q.id]:{answer,note}};
    if(changed&&r.message&&r.message!=='Resposta salva.')toast.warning(r.message,{duration:12000});
   }catch(e){
    if(seq.current[q.id]===n){
     const back=confirmed.current[q.id];
     sent.current={...sent.current,[q.id]:back};
     setShown(s=>{const next={...s};if(back)next[q.id]=back.answer;else delete next[q.id];return next});
     setErrors(x=>({...x,[q.id]:failure(e)}));
    }
   }finally{setSaving(s=>({...s,[q.id]:(s[q.id]||1)-1}))}
  };
  chains.current[q.id]=(chains.current[q.id]||Promise.resolve()).then(run);
 }
 /** Observação digitada depois da resposta: salva de novo ao sair do campo, se mudou. */
 function blurNote(q:R){
  const a=shown[q.id];if(!a||readOnly)return;
  const typed=(notes[q.id]||'').trim(),last=sent.current[q.id];
  if(!last||last.answer!==a||last.note!==typed)save(q,a,typed);
 }
 async function complete(){
  if(busy)return;
  setBusy(true);setFootError('');
  try{
   await Promise.all(Object.values(chains.current));// respostas e observações ainda a caminho chegam antes
   const r=await post('maint/checklist/complete',{instanceId,...(fixHour!=null?{hourmeter:fixHour.trim()}:{})});
   const message=typeof r.message==='string'?r.message:'Checklist concluído.';
   setDone(message);setFixHour(null);toast.success(message);onCompleted();
  }catch(e){
   const message=failure(e);setFootError(message);
   // Horímetro recusado na conclusão (outra leitura entrou no meio): deixa corrigir e concluir de novo.
   if(/^Horímetro/.test(message)&&fixHour==null)setFixHour(inst.hourmeter==null?'':fmtHours(inst.hourmeter));
  }finally{setBusy(false)}
 }
 const answered=questions.filter(q=>shown[q.id]).length,nc=questions.filter(q=>shown[q.id]==='NC').length;
 return <div className="eqc-fill">
  <div className="eqc-summary"><span><Gauge size={15} aria-hidden/> Horímetro {hoursText(inst.hourmeter)}</span><span>{answered}/{questions.length} respondidas</span>{nc>0&&<Badge tone="danger">{nc} NC</Badge>}</div>
  <ol className="eqc-questions">{questions.map(q=>{const a=shown[q.id],open=noteOpen(q,a),must=noteRequired(q,a);return <li key={q.id} className={a==='NC'?'nc':''}>
   <div className="eqc-q"><b>{q.position}. {q.text}</b>{q.critical?<Badge tone="danger">Crítico</Badge>:null}{q.required?null:<Badge>Opcional</Badge>}{saving[q.id]?<LoaderCircle size={14} className="animate-spin" aria-label="Salvando"/>:null}</div>
   <div className="eqc-seg" role="group" aria-label={`Resposta da pergunta ${q.position}`}>{ANSWERS.filter(([v])=>v!=='NA'||q.allow_na).map(([v,label,long])=>
    <button key={v} type="button" data-v={v} aria-pressed={a===v} aria-label={long} disabled={readOnly} onClick={()=>{if(a!==v)save(q,v)}}>{label}</button>)}</div>
   {open&&<Input aria-label={`Observação da pergunta ${q.position}`} disabled={readOnly} maxLength={1200} placeholder={must?'Observação obrigatória':'Observação (opcional)'}
    value={notes[q.id]??''} onChange={e=>setNotes(n=>({...n,[q.id]:e.target.value}))} onBlur={()=>blurNote(q)}/>}
   {errors[q.id]&&<small className="eqc-error" role="alert"><AlertTriangle size={14} aria-hidden/>{errors[q.id]}</small>}
  </li>})}</ol>
  <div className="eqc-foot">
   {fixHour!=null&&!done&&<Field label="Horímetro (h) *"><Input inputMode="decimal" autoComplete="off" maxLength={14} value={fixHour} onChange={e=>setFixHour(e.target.value.replace(/[^\d.,]/g,''))}/></Field>}
   {footError&&!done&&<p className="eqc-error" role="alert"><AlertTriangle size={15} aria-hidden/>{footError}</p>}
   {done&&<p className="eqc-done" role="status"><CheckCircle2 size={16} aria-hidden/>{done}</p>}
   {done?<div className="eqc-foot-acts"><Button type="button" variant="outline" onClick={onClose}>Fechar</Button>{detail.canFill&&<Button type="button" className="primary-action" onClick={onAnother}><Plus size={16}/> Preencher outro</Button>}</div>
    :!readOnly&&<Button type="button" className="primary-action eqc-submit" disabled={busy} onClick={()=>void complete()}>{busy?<LoaderCircle className="animate-spin" size={16}/>:<CheckCircle2 size={16}/>} Concluir checklist</Button>}
  </div>
 </div>;
}

/* ───────────── Detalhe ───────────── */

/** Também aberto pelo registro da corretiva ("Ver checklist"), por cima dele. */
export function ChecklistDetail({id,onClose,onContinue}:{id:string,onClose:()=>void,onContinue?:(id:string)=>void}){
 const [d,setD]=useState<R|null>(null),[error,setError]=useState('');
 useEffect(()=>{load<R>('maint/checklist?id='+encodeURIComponent(id)).then(setD,e=>setError(failure(e)))},[id]);
 const inst=d?.instance,draft=inst&&inst.status!=='concluido';
 const answerOf=(q:R)=>(d?.answers as R[]|undefined)?.find(a=>a.question_id===q.id);
 const textOf=(questionId:string|null)=>(d?.questions as R[]|undefined)?.find(q=>q.id===questionId)?.text;
 return <Shell eyebrow={<><ListChecks size={16}/> {inst?`${inst.tag} · ${inst.code} v${inst.version}`:'Checklist'}</>} title={inst?.title||'Checklist'} onClose={onClose}
  description="Respostas do checklist e as corretivas que ele abriu. As respostas não são editadas aqui.">
  {error?<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>:!d?<Skeleton className="h-64 rounded"/>:<div className="eqc-fill">
   <dl className="eqc-facts">
    <div><dt>Equipamento</dt><dd><b>{inst.tag}</b> · {macroText(inst.macro_type)}{inst.equipment_description?` · ${inst.equipment_description}`:''}</dd></div>
    <div><dt>Horímetro</dt><dd>{hoursText(inst.hourmeter)}</dd></div>
    <div><dt>Situação</dt><dd>{draft?<Badge tone="warning">Em preenchimento</Badge>:<Badge tone="success">Concluído</Badge>}</dd></div>
    <div><dt>Iniciado</dt><dd>{inst.created_by_name} · {fmt(inst.created_at)}</dd></div>
    {inst.completed_at&&<div><dt>Concluído</dt><dd>{inst.completed_by_name} · {fmt(inst.completed_at)}</dd></div>}
   </dl>
   {(d.impediments as R[]).length>0&&<p className="eqc-warn"><Lock size={16} aria-hidden/>{`Equipamento impedido agora: ${(d.impediments as R[]).map(i=>i.reason).join('; ')}.`}</p>}
   <section className="eqc-sec"><h3>Respostas</h3>
    <ol className="eqc-answers">{(d.questions as R[]).map(q=>{const a=answerOf(q);return <li key={q.id} className={a?.answer==='NC'?'nc':''}>
     <div className="eqc-q"><b>{q.position}. {q.text}</b>{q.critical?<Badge tone="danger">Crítico</Badge>:null}</div>
     {a?<Badge tone={ANSWER_TONE[a.answer]}>{a.answer==='NA'?'N/A':a.answer}</Badge>:<Badge>Sem resposta</Badge>}
     {a?.note&&<p>{a.note}</p>}
    </li>})}</ol>
   </section>
   <section className="eqc-sec"><h3>Corretivas abertas por este checklist</h3>
    {(d.correctives as R[]).length?<ul className="eqc-correctives">{(d.correctives as R[]).map(c=><li key={c.id}>
     <div className="eqc-q"><Wrench size={15} aria-hidden/><b>{c.failure||textOf(c.checklist_question_id)||'Corretiva'}</b><Badge tone={RECORD[c.status]?.[1]||'muted'}>{RECORD[c.status]?.[0]||c.status}</Badge></div>
     {c.downtime_start&&<small>Parada: <Period a={c.downtime_start} b={c.downtime_end}/></small>}
    </li>)}</ul>:<p className="sn-empty">{draft?'A corretiva da NC crítica abre quando o checklist for concluído.':'Nenhuma corretiva aberta por este checklist.'}</p>}
   </section>
   <div className="eqc-foot eqc-foot-acts"><Button type="button" variant="outline" onClick={onClose}>Fechar</Button>{draft&&d.canFill&&onContinue&&<Button type="button" className="primary-action" onClick={()=>onContinue(id)}><ListChecks size={16}/> Continuar preenchimento</Button>}</div>
  </div>}
 </Shell>;
}
