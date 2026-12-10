'use client';
// Ficha do cliente do portal (Comercial): selo da classe e troca de classe, preços especiais e histórico de classe.
// Classe e preço especial valem para os pedidos novos e para as propostas revisadas; o que já foi enviado guarda o valor do envio.
import {useEffect,useState,type FormEvent} from 'react';
import {AlertTriangle,History,LoaderCircle,Pencil,Plus,Repeat,Tag,Trash2} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {CLASS_LABEL,CLIENT_CLASSES,type ClientClass} from '@/lib/commercial-pricing';
import {Badge,Choice,Empty,Field,fmt,load,type R} from './kit';
import {Panel,send,errorText,money,reaisToCents,centsToReais} from './commercial-kit';

const CLASS_TONE:Record<ClientClass,string>={spot:'muted',recorrente:'info',fixo:'success'};
export const classBadge=(c:ClientClass)=><Badge tone={CLASS_TONE[c]}>{CLASS_LABEL[c]}</Badge>;
const KIND_LABEL:Record<string,string>={servico:'Serviço',equipamento:'Equipamento'};

type Dlg={kind:'class'}|{kind:'price',item?:R}|{kind:'remove',item:R}|null;

/** Seções da ficha: Preços especiais e Histórico de classe, mais o diálogo de troca de classe (aberto pelo botão do cabeçalho: `classOpen`). */
export function ClientSheetSections({detail,classOpen,onClassClose,onChanged}:{detail:R,classOpen:boolean,onClassClose:()=>void,onChanged:()=>void|Promise<void>}){
 const c=detail.client,cls=c.client_class as ClientClass,orgId=c.org_id as string;
 const [dlg,setDlg]=useState<Dlg>(null),[saving,setSaving]=useState(false),[formError,setFormError]=useState('');
 const [toClass,setToClass]=useState<ClientClass|''>(''),[reason,setReason]=useState('');
 const [kind,setKind]=useState<'servico'|'equipamento'>('servico'),[itemId,setItemId]=useState(''),[value,setValue]=useState('');
 const [options,setOptions]=useState<{servico:R[];equipamento:R[]}|null>(null),[optionsError,setOptionsError]=useState('');
 const prices=detail.prices as R[],history=detail.classHistory as R[];
 const cents=reaisToCents(value);

 // Abrir a troca de classe pelo cabeçalho reinicia o formulário.
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Reinicia o formulário ao abrir o diálogo.
 useEffect(()=>{if(classOpen){setToClass('');setReason('');setFormError('');}},[classOpen]);

 async function openPrice(item?:R){
  setFormError('');setDlg({kind:'price',item});
  setKind(item?.kind||'servico');setItemId(item?.item_id||'');setValue(centsToReais(item?.hourly_cents));
  if(options||item)return;
  try{
   const [s,t]=await Promise.all([load<R>('commercial/services'),load<R[]>('commercial/equipment-prices')]);
   setOptions({servico:(s.services as R[]).filter(x=>x.active),equipamento:t});setOptionsError('');
  }catch(e){setOptionsError(errorText(e));}
 }
 async function run(job:()=>Promise<unknown>,done:string,close:()=>void){
  setSaving(true);setFormError('');
  try{await job();toast.success(done);close();await onChanged();}catch(e){setFormError(errorText(e));}finally{setSaving(false);}
 }
 function submitClass(e:FormEvent){
  e.preventDefault();if(!toClass)return;
  void run(()=>send('commercial/clients/class',{orgId,clientClass:toClass,reason:reason.trim()}),`Classe alterada para ${CLASS_LABEL[toClass]}.`,onClassClose);
 }
 function submitPrice(e:FormEvent){
  e.preventDefault();
  if(dlg?.kind!=='price')return;
  if(!itemId){setFormError('Escolha o serviço ou o tipo de equipamento.');return;}
  if(cents==null){setFormError('Informe o valor por hora em reais, por exemplo 1.500,00.');return;}
  const edit=dlg.item;
  void run(()=>send('commercial/client-prices/save',{orgId,kind:edit?edit.kind:kind,itemId:edit?edit.item_id:itemId,hourlyCents:cents}),edit?'Preço especial alterado.':'Preço especial criado.',()=>setDlg(null));
 }
 const taken=new Set(prices.filter(p=>p.kind===kind).map(p=>p.item_id));
 const choices=((options?.[kind]||[]) as R[]).filter(o=>!taken.has(o.id)).map(o=>({value:o.id as string,label:o.name as string}));

 return <>
  <Panel title="Preços especiais" subtitle={`Valor por hora só deste cliente. Sem preço especial, vale a tabela da classe ${CLASS_LABEL[cls]}.`}
   action={<Button className="primary-action" onClick={()=>void openPrice()}><Plus size={16}/> Preço especial</Button>}>
   {prices.length?<div className="table-scroll cm-cards cm-cards-lg"><Table><TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Tipo</TableHead><TableHead className="text-right">Valor da classe</TableHead><TableHead className="text-right">Especial</TableHead><TableHead/></TableRow></TableHeader><TableBody>
    {prices.map(p=><TableRow key={p.id}>
     <TableCell className="cm-wrap"><b>{p.item_name}</b></TableCell>
     <TableCell data-label="Tipo">{KIND_LABEL[p.kind]}</TableCell>
     <TableCell className="text-right numeric" data-label={`Tabela ${CLASS_LABEL[cls]}`}>{p.class_cents==null?<span className="cm-muted">Sem preço</span>:`${money(p.class_cents)}/h`}</TableCell>
     <TableCell className="text-right numeric" data-label="Especial"><b>{money(p.hourly_cents)}/h</b></TableCell>
     <TableCell className="cm-act-row"><div className="cm-row cm-nowrap cm-end">
      <button className="icon-action" aria-label={`Editar o preço especial de ${p.item_name}`} title="Editar" onClick={()=>void openPrice(p)}><Pencil size={16}/></button>
      <button className="icon-action" aria-label={`Remover o preço especial de ${p.item_name}`} title="Remover" onClick={()=>{setFormError('');setDlg({kind:'remove',item:p});}}><Trash2 size={16}/></button></div></TableCell>
    </TableRow>)}
   </TableBody></Table></div>:<Empty icon={Tag} title="Nenhum preço especial" description={`Este cliente paga a tabela da classe ${CLASS_LABEL[cls]} em todos os itens.`}/>}
  </Panel>

  <Panel title="Histórico de classe" subtitle="Quem trocou a classe, quando e por quê.">
   {history.length?<ul className="cm-classlog">{history.map(h=><li key={h.id}>
    <time>{fmt(h.changed_at)}</time>
    <span className="cm-change">{h.from_class?<>{classBadge(h.from_class)} <b aria-label="para">→</b> {classBadge(h.to_class)}</>:<>Classe na abertura do portal: {classBadge(h.to_class)}</>}</span>
    <small>{h.changed_by_name||'—'}{h.reason?` · ${h.reason}`:''}</small></li>)}</ul>
    :<Empty icon={History} title="Sem trocas de classe registradas." description={`A classe atual é ${CLASS_LABEL[cls]}.`}/>}
  </Panel>

  <Dialog open={classOpen} onOpenChange={v=>{if(!saving&&!v)onClassClose()}}><DialogContent className="n-dialog cm-dialog"><DialogHeader><div className="modal-eyebrow"><Repeat size={16}/> CLASSE DO CLIENTE</div>
   <DialogTitle>Trocar classe</DialogTitle><DialogDescription>{c.name} está na classe {CLASS_LABEL[cls]}. A troca vale para os pedidos novos e para as propostas revisadas; proposta já enviada mantém o valor enviado.</DialogDescription></DialogHeader>
   <form onSubmit={submitClass}><div className="form-grid">
    <div className="n-field wide"><label id="cm-to-class">Nova classe *</label>
     <div className="segmented wide" role="group" aria-labelledby="cm-to-class">{CLIENT_CLASSES.map(k=><button key={k} type="button" disabled={k===cls} aria-pressed={toClass===k} onClick={()=>setToClass(k)}>{CLASS_LABEL[k]}{k===cls?' (atual)':''}</button>)}</div></div>
    <Field label="Motivo" wide hint="Opcional. Fica no histórico de classe."><Textarea rows={2} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
   </div>
   {formError&&classOpen&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={onClassClose} disabled={saving}>Voltar</Button>
    <Button type="submit" className="primary-action" disabled={saving||!toClass}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:'Trocar classe'}</Button></div></form>
  </DialogContent></Dialog>

  <Dialog open={dlg?.kind==='price'} onOpenChange={v=>{if(!saving&&!v)setDlg(null)}}><DialogContent className="n-dialog cm-dialog"><DialogHeader><div className="modal-eyebrow"><Tag size={16}/> PREÇO ESPECIAL</div>
   <DialogTitle>{dlg?.kind==='price'&&dlg.item?`Preço especial: ${dlg.item.item_name}`:'Novo preço especial'}</DialogTitle>
   <DialogDescription>Valor por hora só de {c.name} para o item escolhido. Vale para os pedidos novos; o que já foi enviado não muda.</DialogDescription></DialogHeader>
   <form onSubmit={submitPrice}><div className="form-grid">
    {dlg?.kind==='price'&&!dlg.item&&<>
     <div className="segmented wide" role="group" aria-label="Tipo de item">{(['servico','equipamento'] as const).map(k=><button key={k} type="button" aria-pressed={kind===k} onClick={()=>{setKind(k);setItemId('');}}>{KIND_LABEL[k]}</button>)}</div>
     {optionsError?<div className="form-error wide" role="alert"><AlertTriangle size={17}/>{optionsError}</div>
      :<Field label={kind==='servico'?'Serviço *':'Tipo de equipamento *'} wide hint={options&&!choices.length?'Todos os itens deste tipo já têm preço especial.':undefined}><Choice value={itemId} onChange={setItemId} options={choices} disabled={!options}/></Field>}
    </>}
    {dlg?.kind==='price'&&dlg.item&&<div className="notice wide"><Tag size={17}/><span>{KIND_LABEL[dlg.item.kind]} · {dlg.item.item_name} · tabela {CLASS_LABEL[cls]}: {dlg.item.class_cents==null?'sem preço':`${money(dlg.item.class_cents)}/h`}</span></div>}
    <Field label="Valor por hora (R$) *" wide hint={cents!=null?`${money(cents)} por hora.`:'Ex.: 1.500,00'}><Input required inputMode="decimal" value={value} onChange={e=>setValue(e.target.value)}/></Field>
   </div>
   {formError&&dlg?.kind==='price'&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setDlg(null)} disabled={saving}>Voltar</Button>
    <Button type="submit" className="primary-action" disabled={saving}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:'Salvar'}</Button></div></form>
  </DialogContent></Dialog>

  <Dialog open={dlg?.kind==='remove'} onOpenChange={v=>{if(!saving&&!v)setDlg(null)}}><DialogContent className="n-dialog cm-dialog"><DialogHeader><div className="modal-eyebrow"><Trash2 size={16}/> PREÇO ESPECIAL</div>
   <DialogTitle>Remover preço especial</DialogTitle>
   <DialogDescription>{dlg?.kind==='remove'?`${dlg.item.item_name} volta ao preço da classe ${CLASS_LABEL[cls]}${dlg.item.class_cents==null?' (hoje sem preço)':` (${money(dlg.item.class_cents)}/h)`} nos pedidos novos.`:''}</DialogDescription></DialogHeader>
   {formError&&dlg?.kind==='remove'&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setDlg(null)} disabled={saving}>Voltar</Button>
    <Button type="button" className="cm-danger" disabled={saving} onClick={()=>{if(dlg?.kind==='remove')void run(()=>send('commercial/client-prices/remove',{id:dlg.item.id}),'Preço especial removido.',()=>setDlg(null));}}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Removendo…</>:'Remover'}</Button></div>
  </DialogContent></Dialog>
 </>;
}
