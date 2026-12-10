'use client';
// Comercial › Equipamentos: preço por hora de cada tipo de equipamento nas três classes de cliente (Spot, Recorrente, Fixo).
// O Spot é também a base do lucro cessante da Manutenção: mudar o Spot avisa antes de gravar. Os três valores andam juntos
// (os três preenchidos ou os três vazios = "Sem preço"). Versão otimista pelo `updated_at` do tipo.
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {AlertTriangle,LoaderCircle,Pencil,Truck,Info,Trash2} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {MACRO_LABEL,type MacroType} from '@/lib/maintenance-macro';
import {Empty,load,type R} from './kit';
import {Panel,PriceFields,priceText,priceCents,send,errorText,isConflict,money,type PriceText} from './commercial-kit';

export const SPOT_NOTE='O Spot é também a base do lucro cessante da Manutenção.';
export const SPOT_CHANGE_WARNING='Este valor também muda a estimativa de lucro cessante das corretivas em andamento.';
const macroLabel=(m:string|null)=>m&&m in MACRO_LABEL?MACRO_LABEL[m as MacroType]:null;
const price=(c:number|null)=>c==null?<span className="cm-muted">Sem preço</span>:<b>{money(c)}</b>;

type Step='form'|'confirm'|'remove';

export default function CommercialEquipment({refreshKey}:{refreshKey:number}){
 const [data,setData]=useState<R[]|null>(null),[error,setError]=useState('');
 const [item,setItem]=useState<R|null>(null),[form,setForm]=useState<PriceText>({spot:'',recorrente:'',fixo:''}),[step,setStep]=useState<Step>('form'),[saving,setSaving]=useState(false),[formError,setFormError]=useState('');

 const refresh=useCallback(async()=>{try{setData(await load<R[]>('commercial/equipment-prices'));setError('');}catch(e){setError(errorText(e));}},[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refresh();},[refresh,refreshKey]);

 function open(t:R){setFormError('');setStep('form');setItem(t);setForm(priceText(t.hourly_cents,t.recorrente_cents,t.fixo_cents));}
 const prices=priceCents(form);
 const spotDiffers=!!prices&&prices.spotCents!==item?.hourly_cents;
 const hasPrice=item?.hourly_cents!=null;

 /** `null` limpa os três preços (Remover preço); do contrário grava os três do formulário. */
 async function save(p:{spotCents:number;recorrenteCents:number;fixoCents:number}|null){
  if(!item)return;
  setSaving(true);setFormError('');
  try{
   const r=await send<{spotChanged:boolean}>('commercial/equipment-prices/save',{id:item.id,updatedAt:item.updated_at,prices:p});
   toast.success(p?`Preços de ${item.name} salvos.${r.spotChanged?' A estimativa de lucro cessante das corretivas em andamento já usa o novo Spot.':''}`:`Preço de ${item.name} removido.`);
   setItem(null);await refresh();
  }catch(err){
   if(isConflict(err)){toast.error(errorText(err));setItem(null);await refresh();}
   else setFormError(errorText(err));
  }finally{setSaving(false);}
 }
 function submit(e:FormEvent){
  e.preventDefault();if(!item)return;
  if(step==='remove'){void save(null);return;}
  if(!prices){setFormError('Informe os três valores por hora em reais, por exemplo 1.500,00.');return;}
  // Spot diferente do gravado: mostra o aviso e só grava na confirmação.
  if(step==='form'&&spotDiffers){setFormError('');setStep('confirm');return;}
  void save(prices);
 }

 if(error&&!data)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os tipos de equipamento</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!data)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;

 return <div className="cm-stack">
  <Panel title="Preço por tipo de equipamento" subtitle="Valor por hora, sem impostos, em cada classe de cliente. Tipo sem preço mostra “Sem preço” até o Comercial definir os três valores.">
   <div className="notice cm-inner"><Info size={17}/><span>{SPOT_NOTE}</span></div>
   {data.length?<div className="table-scroll cm-cards cm-cards-lg"><Table><TableHeader><TableRow><TableHead>Tipo</TableHead><TableHead>Tipo macro</TableHead><TableHead className="text-right">Unidades ativas</TableHead><TableHead className="text-right">Spot</TableHead><TableHead className="text-right">Recorrente</TableHead><TableHead className="text-right">Fixo</TableHead><TableHead/></TableRow></TableHeader><TableBody>
    {data.map((t:R)=><TableRow key={t.id}>
     <TableCell className="cm-wrap"><b>{t.name}</b></TableCell>
     <TableCell className="cm-wrap" data-label="Tipo macro">{macroLabel(t.macro_type)||<span className="cm-muted">Sem tipo macro</span>}</TableCell>
     <TableCell className="text-right numeric" data-label="Unidades ativas">{t.units}</TableCell>
     <TableCell className="text-right numeric" data-label="Spot">{price(t.hourly_cents)}</TableCell>
     <TableCell className="text-right numeric" data-label="Recorrente">{price(t.recorrente_cents)}</TableCell>
     <TableCell className="text-right numeric" data-label="Fixo">{price(t.fixo_cents)}</TableCell>
     <TableCell className="cm-act"><button className="icon-action" aria-label={`Editar preços de ${t.name}`} title="Editar" onClick={()=>open(t)}><Pencil size={16}/></button></TableCell>
    </TableRow>)}
   </TableBody></Table></div>:<Empty icon={Truck} title="Nenhum tipo de equipamento ativo" description="Os tipos são cadastrados em Cadastros gerais › Tipos e equipamentos."/>}
   <p className="cm-footnote">Os tipos e as unidades são cadastrados em Cadastros gerais; aqui só os preços.</p>
  </Panel>

  <Dialog open={!!item} onOpenChange={v=>{if(!saving&&!v)setItem(null)}}><DialogContent className="n-dialog cm-dialog"><DialogHeader><div className="modal-eyebrow"><Truck size={16}/> COMERCIAL</div>
   <DialogTitle>{item?`Preço · ${item.name}`:'Preço do tipo'}</DialogTitle>
   <DialogDescription>{step==='remove'?'Remover os três valores deixa o tipo sem preço.':'Valor por hora de cada classe de cliente. Vale para os próximos pedidos.'}</DialogDescription></DialogHeader>
   <form onSubmit={submit}>
    {step==='form'&&<div className="form-grid">
     <PriceFields value={form} onChange={setForm}/>
     <div className="notice wide"><Info size={17}/><span>{SPOT_NOTE}</span></div>
    </div>}
    {step==='confirm'&&prices&&<div className="cm-confirm">
     <div className="notice warn" role="alert"><AlertTriangle size={17}/><span>{SPOT_CHANGE_WARNING}</span></div>
     <dl className="cm-facts cm-facts-tight"><div><dt>Spot hoje</dt><dd>{money(item?.hourly_cents)}</dd></div><div><dt>Spot novo</dt><dd><b>{money(prices.spotCents)}</b></dd></div></dl>
    </div>}
    {step==='remove'&&<div className="cm-confirm">
     <div className="notice warn" role="alert"><AlertTriangle size={17}/><span>{item?.name} fica sem preço nas três classes. {SPOT_CHANGE_WARNING}</span></div>
    </div>}
    {formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
    <div className="modal-footer cm-footer-split">
     {step==='form'&&hasPrice&&<Button type="button" variant="outline" className="cm-remove" disabled={saving} onClick={()=>{setFormError('');setStep('remove');}}><Trash2 size={15}/> Remover preço</Button>}
     <Button type="button" variant="outline" onClick={()=>{if(step==='form')setItem(null);else{setFormError('');setStep('form');}}} disabled={saving}>Voltar</Button>
     <Button type="submit" className={step==='remove'?'cm-danger':'primary-action'} disabled={saving}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:step==='confirm'?'Confirmar e salvar':step==='remove'?'Remover os três preços':'Salvar'}</Button>
    </div></form>
  </DialogContent></Dialog>
 </div>;
}
