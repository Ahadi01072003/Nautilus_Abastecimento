'use client';
// Manutenção · Documentos: quadro da frota (contadores, filtros, tabela e cartões) e ficha do equipamento (desenho 7.3 a 7.5).
// A situação vem calculada do servidor (lib/document-status.ts); a tela só ordena, filtra e desenha.
import {useCallback,useEffect,useMemo,useState} from 'react';
import {AlertTriangle,ArrowLeft,ChevronDown,Download,FileText,Plus,Search,Upload,Ban} from 'lucide-react';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Choice,Badge,Empty,load} from './kit';
import {TypesDialog,AttachDialog,CloseDialog,dmy,sizeText,type AttachTarget} from './equipment-documents-dialogs';
import {STATUS_ORDER,counts,type DocLine,type DocStatus} from '@/lib/document-status';
import {MACRO_TYPES,MACRO_LABEL} from '@/lib/maintenance-macro';
import {saoPauloDate} from '@/lib/sp-date';
import type {documentsBoard,documentsEquipment,BoardEquipment} from '@/lib/documents';
import './documents.css';

type Board=Awaited<ReturnType<typeof documentsBoard>>;
type SheetData=Awaited<ReturnType<typeof documentsEquipment>>;

const LABEL:Record<DocStatus,string>={vencido:'Vencido',vencendo:'Vencendo',faltando:'Faltando',em_dia:'Em dia',sem_vencimento:'Sem vencimento',encerrado:'Encerrado'};
const TONE:Record<DocStatus,string>={vencido:'danger',vencendo:'warning',faltando:'missing',em_dia:'success',sem_vencimento:'muted',encerrado:'muted'};
const asStatus=(v?:string|null):DocStatus|''=>(STATUS_ORDER as string[]).includes(v||'')?v as DocStatus:'';
const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`;
const norm=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
/** Data civil sem o ano quando é o ano de hoje (como no desenho: "venceu 08/12"). */
const short=(d:string,today:string)=>d.slice(0,4)===today.slice(0,4)?d.slice(5).split('-').reverse().join('/'):dmy(d);
const dayOfISO=(iso:string)=>saoPauloDate(new Date(iso));

/** A linha que representa o equipamento: pior situação; nela, a validade mais próxima (sem data por último) e o nome. */
function focusOf(lines:DocLine[]):DocLine|null{
 return [...lines].sort((a,b)=>STATUS_ORDER.indexOf(a.status)-STATUS_ORDER.indexOf(b.status)
  ||(a.expiresOn===b.expiresOn?0:a.expiresOn===null?1:b.expiresOn===null?-1:a.expiresOn<b.expiresOn?-1:1)
  ||a.typeName.localeCompare(b.typeName,'pt-BR'))[0]??null;
}
const inDays=(n:number)=>n===0?'hoje':n===1?'em 1 dia':`em ${n} dias`;
/** "Laudo de carga · venceu 08/12". */
function nextText(l:DocLine,today:string):string{
 switch(l.status){
  case 'vencido':return `${l.typeName} · ${l.expiresOn?`venceu ${short(l.expiresOn,today)}`:'vencido'}`;
  case 'vencendo':return `${l.typeName} · ${l.daysLeft===0?'vence hoje':`vence ${short(l.expiresOn!,today)} (${inDays(l.daysLeft??0)})`}`;
  case 'em_dia':return `${l.typeName} · ${dmy(l.expiresOn)}`;
  case 'faltando':return `${l.typeName} · faltando`;
  case 'sem_vencimento':return `${l.typeName} · sem vencimento`;
  default:return `${l.typeName} · encerrado`;
 }
}

/** Selos da situação do equipamento: o que está ruim; senão "em dia" (ou o que sobrou). */
function Situation({lines}:{lines:DocLine[]}){
 const c=counts(lines);
 const bad=[c.vencido&&<Badge key="v" tone="danger">{plural(c.vencido,'vencido','vencidos')}</Badge>,c.vencendo&&<Badge key="w" tone="warning">{c.vencendo} vencendo</Badge>,c.faltando&&<Badge key="f" tone="missing">{c.faltando} faltando</Badge>].filter(Boolean);
 if(bad.length)return <span className="status-cell">{bad}</span>;
 if(c.em_dia)return <span className="status-cell"><Badge tone="success">em dia</Badge></span>;
 return <span className="status-cell"><Badge tone="muted">{c.sem_vencimento?'sem vencimento':'encerrado'}</Badge></span>;
}

export function EquipmentDocuments({refreshKey,initialStatus=null}:{refreshKey:number;initialStatus?:string|null}){
 const [data,setData]=useState<Board|null>(null),[error,setError]=useState(''),[tick,setTick]=useState(0);
 // O filtro inicial vem do aviso (?situacao=). Clicar no aviso estando na aba remonta a tela (a chave muda no workspace) e reaplica.
 const [status,setStatusState]=useState<DocStatus|''>(()=>asStatus(initialStatus)),[macro,setMacro]=useState(''),[q,setQ]=useState('');
 // Mudar ou limpar a situação reescreve ?situacao= na URL (sem criar entrada no histórico), para F5 e links não reaplicarem o filtro antigo.
 const setStatus=useCallback((s:DocStatus|'')=>{
  setStatusState(s);
  const u=new URL(location.href);
  if(s)u.searchParams.set('situacao',s);else u.searchParams.delete('situacao');
  history.replaceState(history.state,'',u.pathname+u.search+u.hash);
 },[]);
 const [openId,setOpenId]=useState<string|null>(null),[types,setTypes]=useState(false),[attach,setAttach]=useState<AttachTarget|null>(null);
 const refresh=useCallback(async()=>{try{setData(await load<Board>('maint/documents'));setError('')}catch(e){setError((e as Error).message)}},[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Quadro calculado no servidor.
 useEffect(()=>{void refresh()},[refresh,refreshKey,tick]);

 const base=useMemo(()=>{
  if(!data)return [];
  const term=norm(q.trim());
  return data.equipment.filter(e=>(!macro||e.macro===macro)&&(!term||norm(e.tag).includes(term)||norm(e.description).includes(term)));
 },[data,macro,q]);
 const c=useMemo(()=>counts(base.flatMap(e=>e.lines)),[base]);
 // Pior situação primeiro, depois a validade mais próxima, depois a TAG.
 const rows=useMemo(()=>base.filter(e=>!status||e.lines.some(l=>l.typeActive&&l.status===status)).map(e=>({e,f:focusOf(e.lines)}))
  .sort((a,b)=>{
   const ra=a.f?STATUS_ORDER.indexOf(a.f.status):99,rb=b.f?STATUS_ORDER.indexOf(b.f.status):99,da=a.f?.expiresOn??null,db=b.f?.expiresOn??null;
   return ra-rb||(da===db?0:da===null?1:db===null?-1:da<db?-1:1)||a.e.tag.localeCompare(b.e.tag,'pt-BR',{numeric:true});
  }),[base,status]);

 if(openId)return <Sheet id={openId} refreshKey={refreshKey} onBack={()=>{setOpenId(null);setTick(t=>t+1)}}/>;
 if(error)return <div className="error-panel"><AlertTriangle/><h2>Documentos indisponíveis</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!data)return <Skeleton className="h-96 rounded-xl"/>;

 const pick=(s:DocStatus)=>setStatus(status===s?'':s);
 const tiles:{s:DocStatus,label:string,hint:string,color:string}[]=[
  {s:'vencido',label:'Vencidos',hint:'documentos vencidos',color:'var(--occ)'},
  {s:'vencendo',label:'Vencendo',hint:'dentro do prazo de aviso',color:'var(--mwarn)'},
  {s:'faltando',label:'Faltando',hint:'exigidos e sem documento',color:'var(--occ)'},
  {s:'em_dia',label:'Em dia',hint:'dentro da validade',color:'var(--ok)'},
 ];
 const hasFilter=!!(status||macro||q.trim());
 const macros=MACRO_TYPES.filter(m=>data.equipment.some(e=>e.macro===m));
 return <div className="mt docs">
  <div className="panel-heading mt-head"><div><h2>Documentos da frota</h2><p>Situação de cada equipamento ativo: o que vence, o que falta e o que está em dia.</p></div>
   <div className="mtc-head-acts docs-head-acts"><Button variant="outline" onClick={()=>setTypes(true)}><FileText size={16}/> Tipos de documento</Button>
    <Button className="primary-action" aria-label="Novo documento" onClick={()=>setAttach({})}><Plus size={16}/><span className="docs-lbl"> Novo documento</span></Button></div></div>
  <div className="sn-kpis mt-kpis docs-kpis">{tiles.map(t=><button key={t.s} type="button" className="sn-kpi mt-kpi" aria-pressed={status===t.s} onClick={()=>pick(t.s)}>
   <span className="k"><i style={{background:t.color}}/>{t.label}</span><span className="v">{c[t.s]}</span><span className="d">{t.hint}</span></button>)}</div>
  <section className="n-panel">
   <div className="filters mt-filters docs-filters">
    <Choice label="Tipo macro" value={macro||'all'} onChange={v=>setMacro(v==='all'?'':v)} options={[{value:'all',label:'Todos os tipos macro'},...macros.map(m=>({value:m,label:MACRO_LABEL[m]}))]}/>
    <Choice label="Situação" value={status||'all'} onChange={v=>setStatus(v==='all'?'':asStatus(v))} options={[{value:'all',label:'Todas as situações'},...STATUS_ORDER.map(s=>({value:s,label:LABEL[s]}))]}/>
    <label className="mt-search"><Search size={16} aria-hidden/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Buscar TAG ou descrição" aria-label="Buscar TAG ou descrição" maxLength={80}/></label>
   </div>
   {rows.length?<>
    <div className="table-scroll docs-table"><Table><TableHeader><TableRow><TableHead>TAG</TableHead><TableHead>Equipamento</TableHead><TableHead className="docs-c-type">Tipo</TableHead><TableHead>Situação</TableHead><TableHead>Próximo vencimento</TableHead></TableRow></TableHeader>
     <TableBody>{rows.map(({e,f})=><TableRow key={e.id} className="clickable" onClick={()=>setOpenId(e.id)}>
      <TableCell><button type="button" className="tag-label" onClick={ev=>{ev.stopPropagation();setOpenId(e.id)}}>{e.tag}</button></TableCell>
      <TableCell className="docs-c-eq">{e.description||'—'}<small className="docs-tab">{e.typeName||'Sem tipo'}</small></TableCell>
      <TableCell className="docs-c-type">{e.typeName||'Sem tipo'}</TableCell>
      <TableCell><Situation lines={e.lines}/></TableCell>
      <TableCell className="docs-c-next">{f?nextText(f,data.today):'—'}</TableCell>
     </TableRow>)}</TableBody></Table></div>
    <ul className="docs-cards">{rows.map(({e,f})=><li key={e.id}><button type="button" onClick={()=>setOpenId(e.id)}>
     <div><b>{e.tag}</b><Situation lines={e.lines}/></div>
     <span>{e.description||'—'}{e.typeName?` · ${e.typeName}`:''}</span>
     <small>{f?nextText(f,data.today):'—'}</small></button></li>)}</ul></>
    :<Empty icon={FileText} title={hasFilter?'Nenhum equipamento neste filtro':'Nenhum documento ou exigência ainda'}
      description={hasFilter?'Tire um filtro ou mude a busca para ver os outros equipamentos.':'Crie os tipos de documento, diga quais tipos de equipamento os exigem ou anexe o primeiro documento.'}
      action={hasFilter?<Button variant="outline" onClick={()=>{setStatus('');setMacro('');setQ('')}}>Limpar filtros</Button>:<Button onClick={()=>setTypes(true)}><FileText size={16}/> Tipos de documento</Button>}/>}
  </section>
  {types&&<TypesDialog types={data.types} equipmentTypes={data.equipmentTypes} onClose={()=>setTypes(false)} onChanged={async()=>{await refresh()}}/>}
  {attach&&<AttachFlow target={attach} board={data} onClose={()=>setAttach(null)} onSaved={async()=>{setAttach(null);setTick(t=>t+1)}}/>}
 </div>;
}

/** Documento ativo de verdade: existe e não está encerrado nem faltando. */
const activeLine=(l:DocLine)=>!!l.documentId&&l.status!=='encerrado'&&l.status!=='faltando';

/** Diálogo de anexar a partir do quadro: equipamento e tipo (ativo) à escolha. */
function AttachFlow({target,board,onClose,onSaved}:{target:AttachTarget,board:Board,onClose:()=>void,onSaved:()=>Promise<void>}){
 const list=board.types.filter(t=>t.active).map(t=>({id:t.id,name:t.name,hasExpiry:t.hasExpiry}));
 const actives=board.equipment.flatMap(e=>e.lines.filter(l=>activeLine(l)).map(l=>({equipmentId:e.id,typeId:l.typeId,expiresOn:l.expiresOn})));
 return <AttachDialog target={target} today={board.today} equipment={board.equipmentList} types={list} actives={actives} onClose={onClose} onSaved={onSaved}/>;
}

/* ───────────── Ficha do equipamento ───────────── */

const download=(versionId:string)=>`/api/maint/documents/download?id=${encodeURIComponent(versionId)}`;

function Sheet({id,refreshKey,onBack}:{id:string,refreshKey:number,onBack:()=>void}){
 const [data,setData]=useState<SheetData|null>(null),[error,setError]=useState<{text:string,missing:boolean}|null>(null),[tick,setTick]=useState(0);
 const [closing,setClosing]=useState<DocLine|null>(null),[attach,setAttach]=useState<AttachTarget|null>(null),[more,setMore]=useState<string|null>(null);
 const refresh=useCallback(async()=>{try{setData(await load<SheetData>('maint/documents/equipment?id='+encodeURIComponent(id)));setError(null)}catch(e){setError({text:(e as Error).message,missing:(e as {status?:number}).status===404})}},[id]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Ficha calculada no servidor.
 useEffect(()=>{void refresh()},[refresh,refreshKey,tick]);
 const back=<button type="button" className="docs-back" onClick={onBack}><ArrowLeft size={16} aria-hidden/> Documentos</button>;
 if(error)return <div className="mt docs">{back}<div className="error-panel"><AlertTriangle/><h2>{error.missing?'Equipamento não encontrado':'Ficha indisponível'}</h2><p>{error.text}</p>{error.missing?<Button onClick={onBack}>Voltar aos documentos</Button>:<Button onClick={()=>void refresh()}>Tentar novamente</Button>}</div></div>;
 if(!data)return <div className="mt docs" aria-busy="true">{back}<Skeleton className="h-64 rounded-xl"/></div>;
 const e:BoardEquipment=data.equipment,available=new Map(data.availableTypes.map(t=>[t.id,t]));
 // Exigidos primeiro (pela situação), depois os outros; encerrados por último.
 const lines=[...e.lines].sort((a,b)=>Number(a.status==='encerrado')-Number(b.status==='encerrado')||Number(b.required)-Number(a.required)
  ||STATUS_ORDER.indexOf(a.status)-STATUS_ORDER.indexOf(b.status)||a.typeName.localeCompare(b.typeName,'pt-BR'));
 const macro=e.macro&&(MACRO_TYPES as readonly string[]).includes(e.macro)?MACRO_LABEL[e.macro as keyof typeof MACRO_LABEL]:null;
 const done=async()=>{setClosing(null);setAttach(null);setTick(t=>t+1)};
 const pickTypes=data.availableTypes.map(t=>({id:t.id,name:t.name,hasExpiry:t.hasExpiry}));
 return <div className="mt docs">
  {back}
  <div className="panel-heading mt-head"><div><h2>{e.tag}{e.description?` · ${e.description}`:''}</h2><p>{e.typeName?`${e.typeName}${macro?` (${macro})`:''}`:'Sem tipo de equipamento cadastrado'}</p></div></div>
  <section className="n-panel">
   {lines.length?<ul className="docs-lines">{lines.map(l=>{
    const hist=data.history[l.typeId]??[],open=more===l.typeId,canAttach=available.has(l.typeId),active=activeLine(l);
    const text=l.status==='vencido'?`Vencido${l.expiresOn?` em ${dmy(l.expiresOn)}`:''}`
     :l.status==='vencendo'?(l.daysLeft===0?`Vence hoje · ${dmy(l.expiresOn)}`:`Vencendo · vence ${dmy(l.expiresOn)} (${inDays(l.daysLeft??0)})`)
     :l.status==='em_dia'?`Em dia · vence ${dmy(l.expiresOn)}`:l.status==='faltando'?`Faltando · exigido para ${e.typeName||'este tipo de equipamento'}`
     :l.status==='sem_vencimento'?'Sem vencimento':`Encerrado${l.closedAt?` em ${dmy(dayOfISO(l.closedAt))}`:''}${l.closeReason?` · “${l.closeReason}”`:''}`;
    return <li key={l.typeId} className={`docs-line is-${l.status}`}>
     <div className="docs-line-main"><div className="docs-line-head"><b>{l.typeName}</b>{!l.typeActive&&<Badge tone="muted">Tipo inativo</Badge>}</div>
      <Badge tone={TONE[l.status]}>{text}</Badge>
      {l.versionId&&l.status!=='faltando'&&<small>enviado por {l.sentByName} em {dmy(l.sentAt?dayOfISO(l.sentAt):null)} · {l.fileName}</small>}
      {l.notes&&l.status!=='faltando'&&<small>Observação: {l.notes}</small>}</div>
     <div className="docs-line-acts">
      {active&&<Button variant="outline" onClick={()=>setAttach({equipmentId:e.id,typeId:l.typeId,update:true})}><Upload size={15}/> Atualizar</Button>}
      {l.status==='faltando'&&canAttach&&<Button variant="outline" onClick={()=>setAttach({equipmentId:e.id,typeId:l.typeId})}><Upload size={15}/> Anexar</Button>}
      {l.status==='encerrado'&&canAttach&&<Button variant="outline" onClick={()=>setAttach({equipmentId:e.id,typeId:l.typeId})}><Upload size={15}/> Anexar de novo</Button>}
      {l.versionId&&l.status!=='faltando'&&<Button variant="outline" asChild><a href={download(l.versionId)} download><Download size={15}/> Baixar</a></Button>}
      {hist.length>0&&<Button variant="outline" className="docs-more" aria-expanded={open} aria-label={`Histórico${active?' e encerrar':''} de ${l.typeName}`} onClick={()=>setMore(open?null:l.typeId)}><ChevronDown size={15} className={open?'is-open':''}/><span>Histórico</span></Button>}
     </div>
     {open&&<History docs={hist} typeName={l.typeName} onClose={active?()=>setClosing(l):undefined}/>}
    </li>})}</ul>
    :<Empty icon={FileText} title="Nenhum documento nem exigência" description="Este equipamento ainda não tem documentos. Anexe o primeiro."/>}
   <div className="docs-sheet-foot"><Button variant="outline" disabled={!pickTypes.length} onClick={()=>setAttach({equipmentId:e.id})}><Plus size={16}/> Outro documento</Button>
    {!pickTypes.length&&<small>Todos os tipos ativos já têm documento neste equipamento.</small>}</div>
  </section>
  {attach&&<AttachDialog target={attach} today={data.today} equipment={[{id:e.id,tag:e.tag,description:e.description}]} types={attach.update?updateTypes(attach.typeId!,lines):pickTypes} actives={lines.filter(activeLine).map(l=>({equipmentId:e.id,typeId:l.typeId,expiresOn:l.expiresOn}))} onClose={()=>setAttach(null)} onSaved={done}/>}
  {closing&&<CloseDialog documentId={closing.documentId!} title={closing.typeName} onClose={()=>setClosing(null)} onDone={done}/>}
 </div>;
}

/** Atualizar: o tipo é o da linha; "tem vencimento" aparece na situação (sem vencimento = tipo sem data). */
function updateTypes(typeId:string,lines:DocLine[]){
 const l=lines.find(x=>x.typeId===typeId)!;
 return [{id:l.typeId,name:l.typeName,hasExpiry:l.status!=='sem_vencimento'}];
}

function History({docs,typeName,onClose}:{docs:SheetData['history'][string],typeName:string,onClose?:()=>void}){
 return <div className="docs-history" aria-label={`Histórico de ${typeName}`}>
  {docs.map(d=><div key={d.documentId} className="docs-hist-doc">
   <b>{d.status==='ativo'?'Documento atual':`Encerrado${d.closedAt?` em ${dmy(dayOfISO(d.closedAt))}`:''}${d.closeReason?` · “${d.closeReason}”`:''}`}</b>
   <ul>{d.versions.map((v,i)=><li key={v.id}><span><b>{dmy(dayOfISO(v.createdAt))}</b>{d.status==='ativo'&&<> <Badge tone={i===0?'success':'muted'}>{i===0?'atual':'anterior'}</Badge></>} · {v.createdByName}{v.expiresOn?` · validade ${dmy(v.expiresOn)}`:''}</span>
    <small>{v.fileName} · {sizeText(v.sizeBytes)}{v.notes?` · ${v.notes}`:''}</small>
    <Button variant="outline" asChild><a href={download(v.id)} download aria-label={`Baixar ${v.fileName} de ${dmy(dayOfISO(v.createdAt))}`}><Download size={15}/> Baixar</a></Button></li>)}</ul></div>)}
  {onClose&&<div className="docs-hist-foot"><Button variant="outline" className="docs-close" onClick={onClose}><Ban size={15}/> Encerrar documento</Button></div>}
 </div>;
}
