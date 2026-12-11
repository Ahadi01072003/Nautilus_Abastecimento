'use client';
// Comercial › Serviços: o que o cliente pede no portal. Valor por hora em R$ (gravado em centavos) e o tipo
// de atividade usado para lançar a OS na confirmação. Três valores por hora (Spot, Recorrente, Fixo); mudar não altera pedidos já enviados.
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {AlertTriangle,ArrowDown,ArrowUp,LoaderCircle,Pencil,Plus,Tag,Info,Trash2} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Badge,Choice,Empty,Field,Toggle,load,type R} from './kit';
import {Panel,PriceFields,priceText,priceCents,send,errorText,money} from './commercial-kit';
import {serviceTypeOptions,type ServiceType} from '@/lib/commercial-ui';
import {MAX_DOCS} from '@/lib/booking-lines';

type Doc={name:string;description:string};

export default function CommercialServices({refreshKey}:{refreshKey:number}){
 const [data,setData]=useState<R|null>(null),[error,setError]=useState('');
 const [modal,setModal]=useState<{item?:R}|null>(null),[form,setForm]=useState<R>({}),[saving,setSaving]=useState(false),[formError,setFormError]=useState('');
 const set=(k:string,v:unknown)=>setForm(f=>({...f,[k]:v}));

 const refresh=useCallback(async()=>{try{setData(await load<R>('commercial/services'));setError('');}catch(e){setError(errorText(e));}},[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refresh();},[refresh,refreshKey]);

 function open(item?:R){
  setFormError('');setModal({item});
  setForm({name:item?.name||'',description:item?.description||'',...priceText(item?.hourly_cents,item?.recorrente_cents,item?.fixo_cents),activityTypeId:item?.activity_type_id||'',active:item?!!item.active:true,documents:((item?.documents as Doc[]|undefined)||[]).map(x=>({name:x.name,description:x.description}))});
 }
 const docs=(form.documents as Doc[]|undefined)||[];
 const setDocs=(next:Doc[])=>set('documents',next);
 const editDoc=(i:number,patch:Partial<Doc>)=>setDocs(docs.map((x,j)=>j===i?{...x,...patch}:x));
 const moveDoc=(i:number,by:number)=>{const j=i+by;if(j<0||j>=docs.length)return;const next=[...docs];[next[i],next[j]]=[next[j],next[i]];setDocs(next);};
 const prices=modal?priceCents({spot:form.spot||'',recorrente:form.recorrente||'',fixo:form.fixo||''}):null;
 async function submit(e:FormEvent){
  e.preventDefault();if(!modal)return;
  if(!prices){setFormError('Informe os três valores por hora em reais, por exemplo 1.500,00.');return;}
  setSaving(true);setFormError('');
  try{
   // Os três valores seguem do formulário como estão: o Comercial confere cada um (o botão só preenche, não grava sozinho).
   await send('commercial/services/save',{id:modal.item?.id,version:modal.item?.version,name:form.name,description:form.description,hourlyCents:prices.spotCents,recorrenteCents:prices.recorrenteCents,fixoCents:prices.fixoCents,activityTypeId:form.activityTypeId,active:!!form.active,documents:docs.filter(x=>x.name.trim())});
   toast.success(modal.item?'Serviço alterado.':'Serviço cadastrado.');setModal(null);await refresh();
  }catch(err){setFormError(errorText(err));}finally{setSaving(false);}
 }

 if(error&&!data)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os serviços</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!data)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;
 const allTypes=data.activityTypes as ServiceType[];
 // O tipo inativo do serviço em edição continua visível no seletor, marcado como inativo.
 const types=serviceTypeOptions(allTypes,modal?.item?.activity_type_id||'');
 const typeInactive=!!form.activityTypeId&&!allTypes.some(t=>t.id===form.activityTypeId&&t.active===1);
 const typeName=(id:string)=>{const t=allTypes.find(x=>x.id===id);return t?`${t.code} · ${t.name}${t.active===1?'':' (inativo)'}`:'Tipo inativo';};

 return <div className="cm-stack">
  <Panel title="Serviços do portal" subtitle="O cliente escolhe o serviço no portal e vê o valor por hora da classe dele. O preço do pedido é horas × o valor por hora da classe do cliente (Spot, Recorrente ou Fixo), gravado no envio."
   action={<Button className="primary-action" onClick={()=>open()}><Plus size={16}/> Novo serviço</Button>}>
   {data.services.length?<div className="table-scroll cm-cards cm-cards-lg"><Table><TableHeader><TableRow><TableHead>Serviço</TableHead><TableHead className="text-right">Spot</TableHead><TableHead className="text-right">Recorrente</TableHead><TableHead className="text-right">Fixo</TableHead><TableHead>Documentos</TableHead><TableHead>Tipo de atividade da OS</TableHead><TableHead>Situação</TableHead><TableHead/></TableRow></TableHeader><TableBody>
    {data.services.map((s:R)=><TableRow key={s.id}>
     <TableCell className="cm-wrap"><b>{s.name}</b>{s.description&&<small className="cm-desc">{s.description}</small>}</TableCell>
     <TableCell className="text-right numeric" data-label="Spot"><b>{money(s.hourly_cents)}</b></TableCell>
     <TableCell className="text-right numeric" data-label="Recorrente">{money(s.recorrente_cents)}</TableCell>
     <TableCell className="text-right numeric" data-label="Fixo">{money(s.fixo_cents)}</TableCell>
     <TableCell data-label="Documentos">{(s.documents as Doc[]).length}{s.documents_suggested===1&&<small className="inline"> · sugestão, revise</small>}</TableCell>
     <TableCell className="cm-wrap" data-label="Tipo de atividade da OS">{typeName(s.activity_type_id)}</TableCell>
     <TableCell data-label="Situação"><Badge tone={s.active?'success':'muted'}>{s.active?'Ativo':'Inativo'}</Badge></TableCell>
     <TableCell className="cm-act"><button className="icon-action" aria-label={`Alterar ${s.name}`} title="Alterar" onClick={()=>open(s)}><Pencil size={16}/></button></TableCell>
    </TableRow>)}
   </TableBody></Table></div>:<Empty icon={Tag} title="Nenhum serviço cadastrado" description="Sem serviço ativo, o cliente não consegue fazer pedidos."/>}
   <p className="cm-footnote">Valores sem impostos. A proposta mostra “Impostos conforme a legislação, destacados na nota fiscal”.</p>
  </Panel>

  <Dialog open={!!modal} onOpenChange={v=>{if(!saving&&!v)setModal(null)}}><DialogContent className="n-dialog cm-dialog"><DialogHeader><div className="modal-eyebrow"><Tag size={16}/> COMERCIAL</div>
   <DialogTitle>{modal?.item?`Serviço · ${modal.item.name}`:'Novo serviço'}</DialogTitle>
   <DialogDescription>O nome e a descrição aparecem para o cliente no portal; os valores, não.</DialogDescription></DialogHeader>
   <form onSubmit={submit}><div className="form-grid">
    <Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field>
    <Field label="Descrição" wide hint="Até 500 caracteres."><Textarea maxLength={500} rows={3} value={form.description} onChange={e=>set('description',e.target.value)}/></Field>
    <PriceFields value={{spot:form.spot,recorrente:form.recorrente,fixo:form.fixo}} onChange={v=>setForm(f=>({...f,...v}))}/>
    <Field label="Tipo de atividade *" hint={typeInactive?'Tipo inativo: para o serviço ficar ativo, escolha um tipo ativo.':'Fluxo usado para lançar a OS na confirmação.'}><Choice value={form.activityTypeId} onChange={v=>set('activityTypeId',v)} options={types}/></Field>
    <fieldset className="n-field wide cm-docs"><legend>Documentos exigidos do cliente</legend>
     <small>O cliente vê esta lista no portal e marca que está ciente ao pedir. Até {MAX_DOCS} documentos; linhas sem nome são descartadas.</small>
     {modal?.item?.documents_suggested===1&&<Badge tone="warning">Sugestão do sistema · revise</Badge>}
     <ul className="cm-doc-list">{docs.map((x,i)=><li key={i} className="cm-doc">
      <div className="cm-doc-fields">
       <Input aria-label={`Nome do documento ${i+1}`} placeholder="Nome do documento" maxLength={120} value={x.name} onChange={e=>editDoc(i,{name:e.target.value})}/>
       <Input aria-label={`Descrição do documento ${i+1}`} placeholder="Descrição (opcional)" maxLength={300} value={x.description} onChange={e=>editDoc(i,{description:e.target.value})}/>
      </div>
      <div className="cm-doc-tools">
       <button type="button" className="icon-action" aria-label={`Subir documento ${i+1}`} title="Subir" disabled={i===0} onClick={()=>moveDoc(i,-1)}><ArrowUp size={16}/></button>
       <button type="button" className="icon-action" aria-label={`Descer documento ${i+1}`} title="Descer" disabled={i===docs.length-1} onClick={()=>moveDoc(i,1)}><ArrowDown size={16}/></button>
       <button type="button" className="icon-action" aria-label={`Remover documento ${i+1}`} title="Remover" onClick={()=>setDocs(docs.filter((_,j)=>j!==i))}><Trash2 size={16}/></button>
      </div>
     </li>)}</ul>
     <Button type="button" variant="outline" disabled={docs.length>=MAX_DOCS} onClick={()=>setDocs([...docs,{name:'',description:''}])}><Plus size={16}/> Adicionar documento</Button>
    </fieldset>
    <Toggle title="Serviço ativo" description="Só serviços ativos aparecem no portal." checked={!!form.active} onChange={v=>set('active',v)}/>
    {modal?.item&&<div className="notice wide"><Info size={17}/><span>Mudar os valores vale para os próximos pedidos. Os já enviados mantêm o valor gravado.</span></div>}
   </div>
   {formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setModal(null)} disabled={saving}>Voltar</Button><Button type="submit" className="primary-action" disabled={saving||!form.activityTypeId}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:'Salvar'}</Button></div></form>
  </DialogContent></Dialog>
 </div>;
}
