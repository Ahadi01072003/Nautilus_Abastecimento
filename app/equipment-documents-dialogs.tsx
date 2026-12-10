'use client';
// Manutenção · Documentos: diálogos (Tipos de documento, Anexar/Atualizar e Encerrar). O servidor confere tudo de novo;
// aqui ficam o aviso de validade vencida, o envio binário e a mensagem de erro dentro do diálogo.
import {useState,FormEvent} from 'react';
import {FileText,LoaderCircle,AlertTriangle,Plus,Pencil,Upload,Ban,Lock} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Checkbox} from '@/components/ui/checkbox';
import {Switch} from '@/components/ui/switch';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Choice,Badge,Empty,Field,Toggle,post} from './kit';
import {prepareUpload} from './image-reduce';
import {MACRO_TYPES,MACRO_LABEL} from '@/lib/maintenance-macro';
import type {DocumentType} from '@/lib/documents';

export const dmy=(d?:string|null)=>d?d.split('-').reverse().join('/'):'—';
const sizeText=(n:number)=>n>=1048576?`${(n/1048576).toLocaleString('pt-BR',{maximumFractionDigits:1})} MB`:`${Math.max(1,Math.round(n/1024))} KB`;
export {sizeText};

export type EqType={id:string;name:string;macro:string|null;active:boolean};

/* ───────────── Tipos de documento ───────────── */

export function TypesDialog({types,equipmentTypes,onClose,onChanged}:{types:DocumentType[],equipmentTypes:EqType[],onClose:()=>void,onChanged:()=>Promise<void>}){
 const [editing,setEditing]=useState<DocumentType|'new'|null>(null);
 const names=new Map(equipmentTypes.map(t=>[t.id,t.name]));
 return <Dialog open onOpenChange={v=>{if(!v)onClose()}}><DialogContent className="n-dialog n-dialog-wide mtc-touch docs-dialog">
  <DialogHeader><div className="modal-eyebrow"><FileText size={16}/> MANUTENÇÃO · DOCUMENTOS</div>
   <DialogTitle>{editing?(editing==='new'?'Novo tipo de documento':editing.name):'Tipos de documento'}</DialogTitle>
   <DialogDescription>{editing?'Mudar o prazo de aviso vale na hora. A exigência é por tipo de equipamento.':'Catálogo do que cada equipamento precisa ter: laudos, certificados, seguros e outros documentos.'}</DialogDescription></DialogHeader>
  {editing?<TypeForm key={editing==='new'?'new':editing.id} type={editing==='new'?null:editing} equipmentTypes={equipmentTypes} onBack={()=>setEditing(null)} onSaved={async()=>{await onChanged();setEditing(null)}}/>
   :<>
    {types.length?<ul className="docs-types">{types.map(t=><li key={t.id} className={t.active?'':'is-off'}>
     <div><b>{t.name}</b>{!t.active&&<Badge tone="muted">Inativo</Badge>}
      <small>{t.hasExpiry?`Com vencimento · avisa ${t.alertDays} ${t.alertDays===1?'dia':'dias'} antes`:'Sem vencimento'} · {t.documents} {t.documents===1?'documento':'documentos'}</small>
      <small>{t.equipmentTypeIds.length?`Exigido para: ${t.equipmentTypeIds.map(i=>names.get(i)||'tipo removido').join(', ')}`:'Não é exigido de nenhum tipo de equipamento'}</small></div>
     <Button type="button" variant="outline" onClick={()=>setEditing(t)} aria-label={`Editar ${t.name}`}><Pencil size={15}/> Editar</Button></li>)}</ul>
     :<Empty icon={FileText} title="Nenhum tipo de documento" description="Crie o primeiro tipo (ex.: Laudo de carga, ART, Seguro) e diga quais equipamentos o exigem."/>}
    <div className="modal-footer"><Button type="button" variant="outline" onClick={onClose}>Fechar</Button><Button type="button" className="primary-action" onClick={()=>setEditing('new')}><Plus size={16}/> Novo tipo</Button></div>
   </>}
 </DialogContent></Dialog>;
}

function TypeForm({type,equipmentTypes,onBack,onSaved}:{type:DocumentType|null,equipmentTypes:EqType[],onBack:()=>void,onSaved:()=>Promise<void>}){
 const [name,setName]=useState(type?.name??''),[hasExpiry,setHasExpiry]=useState(type?.hasExpiry??true),[days,setDays]=useState(String(type?.alertDays??3));
 const [active,setActive]=useState(type?.active??true),[ids,setIds]=useState<string[]>(type?.equipmentTypeIds??[]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const locked=!!type&&type.documents>0;
 // Tipos de equipamento inativos que ainda estão exigidos aqui continuam na lista (marcados): senão salvar apagaria a exigência em silêncio.
 // Calculado a partir do que está GRAVADO (não do estado `ids`): desmarcar um inativo não o faz sumir da lista.
 const saved=type?.equipmentTypeIds??[],visible=equipmentTypes.filter(t=>t.active||saved.includes(t.id));
 const groups=[...MACRO_TYPES.map(m=>[m,MACRO_LABEL[m]] as const),['none','Sem tipo macro'] as const]
  .map(([m,label])=>({label,items:visible.filter(t=>(t.macro&&(MACRO_TYPES as readonly string[]).includes(t.macro)?t.macro:'none')===m)})).filter(g=>g.items.length);
 const toggle=(id:string,on:boolean)=>setIds(l=>on?[...l,id]:l.filter(x=>x!==id));
 async function submit(e:FormEvent){e.preventDefault();if(busy)return;setBusy(true);setError('');
  try{const x=await post('maint/documents/type',{...(type?{id:type.id}:{}),name:name.trim(),hasExpiry,alertDays:hasExpiry?Number(days):(type?.alertDays??3),active,equipmentTypeIds:ids});toast.success(x.message||'Tipo de documento salvo.');await onSaved()}
  catch(err){setError((err as Error).message)}finally{setBusy(false)}}
 return <form onSubmit={submit}><div className="form-grid">
  <Field label="Nome *" wide><Input required maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="Ex.: Laudo de carga"/></Field>
  <LockableToggle title="Tem vencimento" description={locked?`Este tipo já tem ${type.documents} ${type.documents===1?'documento':'documentos'}: para mudar o vencimento, crie outro tipo.`:'Desligue para manual, nota fiscal e afins.'} checked={hasExpiry} disabled={locked} onChange={setHasExpiry}/>
  {hasExpiry&&<Field label="Avisar com antecedência de (dias) *" hint="De 0 a 365 dias antes da validade."><Input required inputMode="numeric" autoComplete="off" maxLength={3} value={days} onChange={e=>setDays(e.target.value.replace(/\D/g,''))}/></Field>}
  <fieldset className="n-field wide docs-req"><legend>Exigido para</legend>
   {groups.length?groups.map(g=><div key={g.label} className="docs-req-group"><b>{g.label}</b><div className="checkbox-options">{g.items.map(t=><label key={t.id}><Checkbox checked={ids.includes(t.id)} onCheckedChange={v=>toggle(t.id,!!v)}/>{t.name}{!t.active&&<small> (inativo)</small>}</label>)}</div></div>)
    :<small>Nenhum tipo de equipamento cadastrado.</small>}
   <small>Quem tem o tipo marcado passa a aparecer como “faltando” até anexar o documento. Pode ficar vazio.</small></fieldset>
  <Toggle title="Ativo" description="Tipo inativo some do “faltando” e dos avisos; os documentos dele continuam na ficha." checked={active} onChange={setActive}/>
 </div>
 {error&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>}
 <div className="modal-footer"><Button type="button" variant="outline" onClick={onBack} disabled={busy}>Voltar</Button><Button type="submit" className="primary-action" disabled={busy||!name.trim()||(hasExpiry&&days==='')}>{busy?<LoaderCircle size={16} className="animate-spin"/>:null} Salvar tipo</Button></div></form>;
}

/** Mesmo desenho do Toggle do kit, com o interruptor travado e o cadeado quando o tipo já tem documentos. */
function LockableToggle({title,description,checked,disabled,onChange}:{title:string,description:string,checked:boolean,disabled:boolean,onChange:(v:boolean)=>void}){
 if(!disabled)return <Toggle title={title} description={description} checked={checked} onChange={onChange}/>;
 return <div className="switch-field wide"><div><b id="docs-lock-title">{title} <Lock size={13} aria-hidden/></b><small>{description}</small></div><Switch aria-labelledby="docs-lock-title" checked={checked} disabled/></div>;
}

/* ───────────── Anexar / Atualizar ───────────── */

export type AttachTarget={equipmentId?:string;typeId?:string;/** Atualizar: documento ativo que já existe. */update?:boolean};
type Pick={id:string;name:string;hasExpiry:boolean};

/** Novo documento (equipamento e tipo à escolha), Anexar (tipo definido) ou Atualizar (versão nova). */
export function AttachDialog({target,today,equipment,types,actives=[],onClose,onSaved}:{target:AttachTarget,today:string,equipment:{id:string;tag:string;description:string}[],types:Pick[],actives?:{equipmentId:string;typeId:string;expiresOn:string|null}[],onClose:()=>void,onSaved:()=>Promise<void>}){
 const [eq,setEq]=useState(target.equipmentId??''),[typeId,setTypeId]=useState(target.typeId??''),[expires,setExpires]=useState(''),[file,setFile]=useState<File|null>(null),[notes,setNotes]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const type=types.find(t=>t.id===typeId),fixedEq=equipment.find(e=>e.id===target.equipmentId);
 const past=!!expires&&expires<today;
 // Novo documento de um tipo que o equipamento já tem ativo: o servidor grava uma versão nova (desenho 7.2); a tela avisa antes.
 const current=!target.update&&type?actives.find(a=>a.equipmentId===eq&&a.typeId===type.id):undefined,currentTag=equipment.find(e=>e.id===eq)?.tag;
 const updating=!!target.update||!!current;
 const shortDate=(d:string)=>d.slice(0,4)===today.slice(0,4)?dmy(d).slice(0,5):dmy(d);
 const title=target.update?'Atualizar documento':target.typeId&&target.equipmentId?'Anexar documento':'Novo documento';
 async function submit(e:FormEvent){e.preventDefault();if(busy||!file||!type)return;setBusy(true);setError('');
  try{
   const blob=await prepareUpload(file);
   // Imagem reduzida sai em JPEG: o nome acompanha o conteúdo.
   const name=blob===file?file.name:file.name.replace(/\.[^.]*$/,'')+'.jpg';
   const q=new URLSearchParams({equipment:eq,type:type.id,name,...(type.hasExpiry?{expires}:{}),...(notes.trim()?{notes:notes.trim()}:{})});
   const r=await fetch('/api/maint/documents/file?'+q,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:blob});
   const j:Record<string,unknown>=await r.json().catch(()=>({}));
   if(r.status===401){window.location.reload();return}
   if(!r.ok)throw new Error(String(j.error||'Não foi possível enviar o arquivo.'));
   toast.success(String(j.message||'Documento enviado.'));await onSaved();
  }catch(err){setError((err as Error).message)}finally{setBusy(false)}}
 return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose()}}><DialogContent className="n-dialog mtc-touch docs-dialog">
  <DialogHeader><div className="modal-eyebrow"><Upload size={16}/> {fixedEq?`${fixedEq.tag} · `:''}DOCUMENTOS</div>
   <DialogTitle>{title}{target.update&&type?` · ${type.name}`:''}</DialogTitle>
   <DialogDescription>{target.update?'Grava uma versão nova: a anterior fica no histórico, com download.':'PDF, JPG ou PNG, até 4 MB. Imagem maior é reduzida antes de enviar.'}</DialogDescription></DialogHeader>
  <form onSubmit={submit}><div className="form-grid">
   {!target.equipmentId&&<Field label="Equipamento *" wide><Choice value={eq} onChange={setEq} placeholder="Escolha a TAG" options={equipment.map(e=>({value:e.id,label:e.description?`${e.tag} · ${e.description}`:e.tag}))}/></Field>}
   {!target.typeId&&<Field label="Tipo de documento *" wide><Choice value={typeId} onChange={setTypeId} placeholder={types.length?'Escolha o tipo':'Nenhum tipo disponível'} disabled={!types.length} options={types.map(t=>({value:t.id,label:t.name}))}/></Field>}
   {type?.hasExpiry&&<Field label="Validade *" hint={past?undefined:'O documento vale até o fim desse dia.'}><Input type="date" required value={expires} onChange={e=>setExpires(e.target.value)}/></Field>}
   {current&&<p className="docs-note wide" role="status">{currentTag} já tem {type!.name} ({current.expiresOn?`vence ${shortDate(current.expiresOn)}`:'sem vencimento'}): o envio grava uma versão nova; a atual vai para o histórico.</p>}
   {type&&!type.hasExpiry&&<p className="docs-note wide">Este tipo não tem vencimento.</p>}
   {past&&<p className="docs-warn wide" role="status"><AlertTriangle size={15} aria-hidden/> Essa data já passou: o documento continua vencido.</p>}
   <Field label="Arquivo *" wide hint="No celular, o seletor oferece a câmera."><Input type="file" required accept="application/pdf,image/jpeg,image/png" onChange={e=>setFile(e.target.files?.[0]||null)}/></Field>
   <Field label="Observação" wide hint={`${notes.length}/300`}><Textarea maxLength={300} rows={2} value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
  </div>
  {error&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>}
  <div className="modal-footer"><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
   <Button type="submit" className="primary-action" disabled={busy||!eq||!type||!file||(!!type.hasExpiry&&!expires)}>{busy?<LoaderCircle size={16} className="animate-spin"/>:<Upload size={16}/>} {busy?'Enviando…':updating?'Atualizar':'Enviar'}</Button></div></form>
 </DialogContent></Dialog>;
}

/* ───────────── Encerrar ───────────── */

export function CloseDialog({documentId,title,onClose,onDone}:{documentId:string,title:string,onClose:()=>void,onDone:()=>Promise<void>}){
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(e:FormEvent){e.preventDefault();if(busy)return;setBusy(true);setError('');
  try{const x=await post('maint/documents/close',{documentId,reason:reason.trim()});toast.success(x.message||'Documento encerrado.');await onDone()}
  catch(err){setError((err as Error).message)}finally{setBusy(false)}}
 return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose()}}><DialogContent className="n-dialog mtc-touch docs-dialog">
  <DialogHeader><div className="modal-eyebrow"><Ban size={16}/> DOCUMENTOS</div><DialogTitle>Encerrar {title}</DialogTitle>
   <DialogDescription>O documento sai dos avisos e fica no histórico. Se o tipo for exigido, o equipamento sai do “faltando” para ele (serve para “não se aplica”). Não dá para reabrir: anexar de novo cria outro documento.</DialogDescription></DialogHeader>
  <form onSubmit={submit}><div className="form-grid"><Field label="Motivo *" wide><Textarea required maxLength={300} rows={3} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Ex.: equipamento não circula em via pública"/></Field></div>
   {error&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Voltar</Button><Button type="submit" className="primary-action" disabled={busy||!reason.trim()}>{busy?<LoaderCircle size={16} className="animate-spin"/>:<Ban size={16}/>} Encerrar documento</Button></div></form>
 </DialogContent></Dialog>;
}
