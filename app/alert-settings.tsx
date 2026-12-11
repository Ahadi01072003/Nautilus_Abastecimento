'use client';
// Notificações no cadastro: a seção "Notificações no sistema" do usuário e o diálogo "Notificações por perfil" (desenho 7.3).
import {useEffect,useMemo,useState} from 'react';
import {LoaderCircle,AlertTriangle,Bell,RotateCcw} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Choice,Badge,Toggle,load,post} from './kit';
import {ALERT_TYPES,ALERT_ORDER,MODULE_LABEL,visibleTypes,withType,effectiveTypes,defaultTypesFor,sameTypes,type AlertType,type AlertModule} from '@/lib/alert-types';
import type {Profile} from '@/lib/access';
import './alert-settings.css';

const PROFILE_LABEL:Record<Profile,string>={fueler:'Abastecedor',planner:'Planejador',operator:'Operador',maintainer:'Mantenedor',almoxarife:'Almoxarife',manager:'Gestão'};
const MODULES=Object.keys(MODULE_LABEL) as AlertModule[];
export type AlertDefaults=Partial<Record<string,string[]>>;

/** Chaves dos tipos agrupadas por módulo. `shown` limita aos tipos listados; `marked` diz quais estão ligados. */
function Switches({shown,marked,onToggle}:{shown:AlertType[],marked:Set<AlertType>,onToggle:(t:AlertType,on:boolean)=>void}){
 return <>{MODULES.map(m=>{const list=shown.filter(t=>ALERT_TYPES[t].module===m);return list.length?<section className="as-group" key={m} aria-label={MODULE_LABEL[m]}><h4>{MODULE_LABEL[m]}</h4>{list.map(t=><Toggle key={t} title={ALERT_TYPES[t].label} checked={marked.has(t)} onChange={v=>onToggle(t,v)}/>)}</section>:null})}</>;
}

/** Seção do diálogo do usuário. `value` nulo = segue o padrão do perfil; a lista só mostra o que o perfil e os acessos do formulário permitem. */
export function AlertTypesField({profile,capabilities,orgScope,hiddenScreens=[],value,defaults,onChange}:{profile:string,capabilities:string[],orgScope:string[],hiddenScreens?:string[],value:AlertType[]|null,defaults:AlertDefaults,onChange:(v:AlertType[]|null)=>void}){
 const custom=value!==null;
 // Padrão por acesso: quem tem o acesso comercial já vem com os três avisos do Comercial marcados (a lista personalizada vence).
 const effective=useMemo(()=>effectiveTypes(value,defaultTypesFor(defaults[profile]||[],capabilities)),[value,defaults,profile,capabilities]);
 const shown=useMemo(()=>visibleTypes(profile,capabilities,orgScope,hiddenScreens),[profile,capabilities,orgScope,hiddenScreens]);
 const marked=new Set(effective),hidden=ALERT_ORDER.length-shown.length;
 // Mudar uma chave a partir do padrão grava a lista efetiva com a mudança (os tipos escondidos acompanham a lista).
 const toggle=(t:AlertType,on:boolean)=>onChange(withType(effective,t,on));
 return <div className="n-field wide as-field">
  <div className="as-head"><div><label id="as-title">Notificações no sistema</label><small>Avisos no pop-up e no sino do topo, só para o que a pessoa pode abrir.</small></div><Badge tone={custom?'warning':'info'}>{custom?'Personalizado':'Padrão do perfil'}</Badge></div>
  {shown.length?<div className="as-list" role="group" aria-labelledby="as-title"><Switches shown={shown} marked={marked} onToggle={toggle}/></div>:<div className="notice"><Bell size={17}/><span>O perfil e os acessos escolhidos não recebem nenhum tipo de notificação no sistema.</span></div>}
  {hidden>0&&shown.length>0&&<small className="as-hidden">{hidden} {hidden>1?'tipos não aparecem':'tipo não aparece'}: dependem de acessos que esta pessoa não tem.</small>}
  {custom&&<Button type="button" variant="outline" className="as-reset" onClick={()=>onChange(null)}><RotateCcw size={15}/> Voltar ao padrão do perfil</Button>}
 </div>;
}

/** Padrão de notificações de cada perfil (só a Gestão). Edições de vários perfis ficam na tela até Salvar; quem não foi personalizado acompanha. */
export function ProfileDefaultsDialog({open,onClose,onSaved}:{open:boolean,onClose:()=>void,onSaved?:()=>void}){
 const [data,setData]=useState<{defaults:AlertDefaults,followers:Record<string,number>}|null>(null),[error,setError]=useState('');
 const [profile,setProfile]=useState<Profile>('maintainer'),[drafts,setDrafts]=useState<Record<string,AlertType[]>>({}),[saving,setSaving]=useState(false);
 /* eslint-disable react-hooks/set-state-in-effect -- Abrir o diálogo recarrega os padrões gravados e descarta edições antigas. */
 useEffect(()=>{
  if(!open)return;
  setData(null);setError('');setDrafts({});setSaving(false);
  let live=true;
  load<{defaults:AlertDefaults,followers:Record<string,number>}>('alerts/profile-defaults').then(d=>{if(live)setData(d)}).catch(e=>{if(live)setError((e as Error).message)});
  return()=>{live=false};
 },[open]);
 /* eslint-enable react-hooks/set-state-in-effect */
 const current=data?(drafts[profile]??effectiveTypes(data.defaults[profile]||[],[])):[];
 const marked=new Set(current),dirty=Object.keys(drafts);
 const n=data?.followers[profile]??0;
 // Voltar a ficar igual ao padrão gravado descarta o rascunho do perfil (não fica "alterado" nem liga o Salvar sem mudança).
 const toggle=(t:AlertType,on:boolean)=>{const next=withType(current,t,on),saved=effectiveTypes(data?.defaults[profile]||[],[]);setDrafts(d=>{const x={...d};if(sameTypes(next,saved))delete x[profile];else x[profile]=next;return x})};
 async function save(){
  setSaving(true);setError('');
  try{for(const p of dirty){await post('alerts/profile-defaults',{profile:p,types:drafts[p]});setData(d=>d&&{...d,defaults:{...d.defaults,[p]:drafts[p]}});setDrafts(d=>{const x={...d};delete x[p];return x})}
   toast.success(dirty.length>1?'Padrões salvos.':'Padrão salvo.');onSaved?.();onClose();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');onSaved?.()}finally{setSaving(false)}
 }
 // Com rascunho, tocar fora, Esc e o X não fecham (no celular é fácil perder as chaves de vários perfis); só Cancelar descarta.
 const keep=(e:Event)=>{if(dirty.length)e.preventDefault()};
 return <Dialog open={open} onOpenChange={v=>{if(!saving&&!v&&!dirty.length)onClose()}}><DialogContent className="n-dialog as-dialog" showCloseButton={!dirty.length} onEscapeKeyDown={keep} onInteractOutside={keep}><DialogHeader><div className="modal-eyebrow"><Bell size={16}/> NOTIFICAÇÕES</div><DialogTitle>Notificações por perfil</DialogTitle><DialogDescription>O padrão vale para quem não foi personalizado no cadastro do usuário. Cada pessoa só recebe o que o perfil e os acessos dela permitem abrir.</DialogDescription></DialogHeader>
  {!data&&!error&&<div className="as-loading"><LoaderCircle className="animate-spin" size={18}/> Carregando…</div>}
  {data&&<div className="as-body">
   <div className="n-field"><label>Perfil</label><Choice value={profile} onChange={v=>setProfile(v as Profile)} label="Perfil" options={Object.entries(PROFILE_LABEL).map(([value,label])=>({value,label:label+(drafts[value]?' (alterado)':'')}))}/></div>
   <p className="as-followers" aria-live="polite">{n===0?'Nenhuma pessoa ativa segue este padrão.':n===1?'1 pessoa segue este padrão.':`${n} pessoas seguem este padrão.`}</p>
   <div className="as-list"><Switches shown={ALERT_ORDER} marked={marked} onToggle={toggle}/></div>
  </div>}
  <div className="modal-footer">{error?<div className="form-error as-error" role="alert"><AlertTriangle size={17}/>{error}</div>:dirty.length>0&&<small className="as-unsaved" role="status">Alterações não salvas. Cancelar descarta.</small>}<Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button><Button type="button" className="primary-action" onClick={()=>void save()} disabled={saving||!data||!dirty.length}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:'Salvar'}</Button></div>
 </DialogContent></Dialog>;
}
