'use client';
// Comercial › Clientes do portal › Cadastros em análise e Recusados: lista, diálogo de análise (empresa nova ou acesso a
// empresa existente), aprovar, recusar e reabrir. O servidor confere versão e situação (409 = outra pessoa analisou antes).
import {useCallback,useEffect,useState} from 'react';
import {AlertTriangle,Building2,Copy,Inbox,LoaderCircle,LockKeyhole,Mail,RotateCcw,UserRound,XCircle} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {CLASS_LABEL,CLIENT_CLASSES,type ClientClass} from '@/lib/commercial-pricing';
import {formatCnpj} from '@/lib/cnpj';
import {Badge,Empty,Field,fmt,load,type R} from './kit';
import {Panel,send,errorText,isConflict} from './commercial-kit';

/** Link para entrega manual: convite (7 dias) ou nova senha (1 hora). `note` troca a frase de entrega (aprovação: o e-mail pode ter ido junto). */
export type ManualLink={url:string,purpose:'convite'|'senha',name:string,note?:string};

export function LinkDialog({link,onClose}:{link:ManualLink|null,onClose:()=>void}){
 async function copy(){try{await navigator.clipboard.writeText(link?.url||'');toast.success('Link copiado.');}catch{toast.error('Não foi possível copiar. Selecione o link e copie manualmente.');}}
 return <Dialog open={link!==null} onOpenChange={v=>{if(!v)onClose()}}><DialogContent className="n-dialog cm-dialog"><DialogHeader><div className="modal-eyebrow">{link?.purpose==='senha'?<><LockKeyhole size={16}/> NOVA SENHA</>:<><Mail size={16}/> CONVITE</>}</div>
  <DialogTitle>{link?.purpose==='senha'?'Link de nova senha':'Link para definir a senha'}</DialogTitle><DialogDescription>Para {link?.name}. {link?.note||'O portal não envia e-mail: entregue o link manualmente.'}</DialogDescription></DialogHeader>
  <div className="notice warn"><AlertTriangle size={17}/><span>{link?.purpose==='senha'?'Entregue só ao próprio usuário, por um canal confiável. Vale 1 hora e uma única vez; quem tiver o link define a senha da conta.':'Entregue só ao próprio usuário. Vale 7 dias e uma única vez.'}</span></div>
  <Input readOnly aria-label="Link" value={link?.url||''} onFocus={e=>e.currentTarget.select()}/>
  <div className="modal-footer"><Button type="button" variant="outline" onClick={onClose}>Fechar</Button><Button type="button" className="primary-action" onClick={()=>void copy()}><Copy size={16}/> Copiar</Button></div>
 </DialogContent></Dialog>;
}

const REASON:Record<string,string>={cnpj:'CNPJ igual',raiz:'Mesmo grupo pela raiz do CNPJ',nome:'Nome parecido'};
const KIND:Record<string,string>={empresa_nova:'Empresa nova',acesso:'Acesso a empresa existente'};
const DOMAIN_WARNING='E-mail de domínio diferente dos usuários desta empresa: confirme com o cliente antes de aprovar.';
const NOISE=new Set(['de','da','do','das','dos','e','ltda','sa','me','eireli']);

/** Sugestão de sigla: iniciais em maiúsculas (sem acento, sem "de/da/ltda…"), só A-Z e 0-9, até 12. Nome de uma palavra só: as 3 primeiras letras. */
export function acronymOf(name:string):string{
 const words=name.normalize('NFD').replace(/\p{M}/gu,'').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
 const useful=words.filter(w=>!NOISE.has(w.toLowerCase()));
 const list=useful.length?useful:words;
 const initials=list.map(w=>w[0]).join('');
 return (initials.length>=2?initials:(list[0]||'').slice(0,3)).slice(0,12);
}

/** O que o Comercial confere antes de liberar uma empresa com portal a uma pessoa nova (pedido de acesso, ou vínculo a empresa que já tem portal). */
function AccessCheck({orgName,cls,users,domainWarning}:{orgName:string,cls?:ClientClass,users?:R[],domainWarning:boolean}){
 return <div className="cm-access" data-testid="access-check">
  <div className="cm-eyebrow">Empresa que receberá o acesso</div>
  <p className="cm-lead"><b>{orgName}</b>{cls&&<> <Badge tone="info">{CLASS_LABEL[cls]}</Badge></>}</p>
  <div className="cm-eyebrow">Usuários ativos da empresa</div>
  {users?.length?<ul className="cm-users">{users.map((u,i)=><li key={i}><b>{u.name}</b><span>{u.email}</span></li>)}</ul>:<p className="cm-muted">A empresa ainda não tem usuários ativos.</p>}
  {domainWarning&&<div className="notice warn" role="alert"><AlertTriangle size={17}/><span>{DOMAIN_WARNING}</span></div>}
  <small className="cm-muted">Aprovar libera os pedidos e as propostas da empresa para esta pessoa.</small>
 </div>;
}

/** Listas de cadastros: em análise (mais antigos primeiro) ou recusados (decididos mais recentemente primeiro). */
export function SignupList({status,refreshKey,onAnalyze,onChanged}:{status:'em_analise'|'recusado',refreshKey:number,onAnalyze:(id:string)=>void,onChanged:()=>void}){
 const [rows,setRows]=useState<R[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState('');
 const refresh=useCallback(async()=>{try{setRows(await load<R[]>('commercial/signups?status='+status));setError('');}catch(e){setError(errorText(e));}},[status]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refresh();},[refresh,refreshKey]);
 async function reopen(s:R){
  setBusy(s.id);
  try{await send('commercial/signups/reopen',{id:s.id,version:s.version});toast.success('Cadastro de volta para a análise.');onChanged();}
  catch(e){toast.error(errorText(e));if(isConflict(e))onChanged();}
  finally{setBusy('');await refresh();}
 }
 if(error&&!rows)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os cadastros</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!rows)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;
 const open=status==='em_analise';
 return <Panel title={open?'Cadastros em análise':'Cadastros recusados'} subtitle={open?'Pedidos feitos pelo próprio cliente no portal, dos mais antigos para os mais novos.':'Os mais recentes primeiro. Reabra a análise se a recusa foi um engano.'}>
  {rows.length?<div className="table-scroll cm-cards cm-cards-xl"><Table><TableHeader><TableRow><TableHead>Empresa</TableHead><TableHead>{open?'Recebido em':'Recusado em'}</TableHead><TableHead>Tipo</TableHead><TableHead>Pessoa</TableHead>{!open&&<TableHead>Motivo</TableHead>}<TableHead/></TableRow></TableHeader><TableBody>
   {rows.map(s=><TableRow key={s.id}>
    <TableCell className="cm-wrap"><b>{s.legal_name}</b><small className="cm-sub">{formatCnpj(s.cnpj)}{s.kind==='acesso'&&s.target_org_name?` · ${s.target_org_name}`:''}</small></TableCell>
    <TableCell data-label={open?'Recebido em':'Recusado em'}>{fmt(open?s.created_at:s.decided_at)}{!open&&<small className="cm-sub">{s.decided_by_name||'—'}</small>}</TableCell>
    <TableCell data-label="Tipo"><Badge tone={s.kind==='acesso'?'info':'warning'}>{KIND[s.kind]||s.kind}</Badge></TableCell>
    <TableCell className="cm-wrap" data-label="Pessoa"><b>{s.person_name}</b>, {s.job_title}<small className="cm-sub">{s.email} · {s.person_phone}</small></TableCell>
    {!open&&<TableCell className="cm-wrap cm-reason-cell" data-label="Motivo">{s.refuse_reason||'—'}</TableCell>}
    <TableCell className="cm-act-row"><div className="cm-row cm-end">{open
     ?<Button size="sm" variant="outline" className="cm-touch" onClick={()=>onAnalyze(s.id)}>Analisar</Button>
     :<Button size="sm" variant="outline" className="cm-touch" disabled={busy===s.id} onClick={()=>void reopen(s)}>{busy===s.id?<LoaderCircle className="animate-spin" size={14}/>:<RotateCcw size={14}/>} Reabrir análise</Button>}</div></TableCell>
   </TableRow>)}
  </TableBody></Table></div>:<Empty icon={Inbox} title={open?'Nenhum cadastro em análise':'Nenhum cadastro recusado'} description={open?'Quando um cliente se cadastrar no portal, o pedido aparece aqui.':'Os cadastros recusados aparecem aqui.'}/>}
 </Panel>;
}

type Props={onClose:()=>void,onDone:()=>void,onLink:(l:ManualLink)=>void};

/** Diálogo de análise de um cadastro: empresa nova (criar ou vincular, classe) ou acesso (usuários e aviso de domínio). O conteúdo
 *  monta de novo a cada cadastro aberto (`key`), então o formulário nasce limpo sem efeito de reinício. */
export function AnalyzeDialog({id,onClose,onDone,onLink}:Props&{id:string|null}){
 const [saving,setSaving]=useState(false);
 return <Dialog open={!!id} onOpenChange={v=>{if(!saving&&!v)onClose()}}><DialogContent className="n-dialog n-dialog-wide cm-dialog">
  {id&&<AnalyzeBody key={id} id={id} saving={saving} setSaving={setSaving} onClose={onClose} onDone={onDone} onLink={onLink}/>}
 </DialogContent></Dialog>;
}

function AnalyzeBody({id,saving,setSaving,onClose,onDone,onLink}:Props&{id:string,saving:boolean,setSaving:(v:boolean)=>void}){
 const [detail,setDetail]=useState<R|null>(null),[loadError,setLoadError]=useState('');
 const [pick,setPick]=useState('nova'),[name,setName]=useState(''),[acronym,setAcronym]=useState(''),[touched,setTouched]=useState(false),[color,setColor]=useState('#1F6F8B');
 const [cls,setCls]=useState<ClientClass|''>(''),[refusing,setRefusing]=useState(false),[reason,setReason]=useState('');
 const [formError,setFormError]=useState('');
 useEffect(()=>{
  let live=true;
  load<R>('commercial/signup?id='+encodeURIComponent(id)).then(d=>{
   if(!live)return;
   const s=d.signup,first=d.suggestions[0],n=(s.trade_name||s.legal_name) as string;
   // Só a sugestão por CNPJ ou raiz já vem marcada; "por nome" não (evita vincular por engano).
   setPick(s.kind==='empresa_nova'&&first&&(first.reason==='cnpj'||first.reason==='raiz')?first.orgId:'nova');setName(n);setAcronym(acronymOf(n));setColor('#1F6F8B');setDetail(d);
  }).catch(e=>live&&setLoadError(errorText(e)));
  return()=>{live=false;};
 },[id]);
 const s=detail?.signup,suggestions=(detail?.suggestions||[]) as R[];
 const linked=suggestions.find(x=>x.orgId===pick)||null;
 const isNew=s?.kind==='empresa_nova',hasPortal=!!linked?.hasPortal,needsClass=isNew&&!hasPortal;
 const accessClass=suggestions.find(x=>x.orgId===s?.target_org_id)?.clientClass as ClientClass|undefined;
 function changeName(v:string){setName(v);if(!touched)setAcronym(acronymOf(v));}

 async function approve(){
  if(!s)return;
  setSaving(true);setFormError('');
  try{
   const body:R={id:s.id,version:s.version};
   if(isNew){
    if(pick==='nova'){body.mode='nova';body.newOrg={name:name.trim(),acronym:acronym.trim(),color};}
    else{body.mode='vincular';body.orgId=pick;}
    if(needsClass)body.clientClass=cls;
   }
   const r=await send<{link:string}>('commercial/signups/approve',body);
   toast.success('Cadastro aprovado.');
   onLink({url:r.link,purpose:'convite',name:s.person_name,note:'Entregue o link à pessoa. Com o e-mail do portal ligado, ela também o recebe por e-mail.'});
   onDone();onClose();
  }catch(e){fail(e);}finally{setSaving(false);}
 }
 async function refuse(){
  if(!s)return;
  setSaving(true);setFormError('');
  try{await send('commercial/signups/refuse',{id:s.id,version:s.version,reason:reason.trim()});toast.success('Cadastro recusado.');onDone();onClose();}
  catch(e){fail(e);}finally{setSaving(false);}
 }
 // 409: outra pessoa decidiu antes; fecha e atualiza as listas. Os demais erros ficam no diálogo, com o que o servidor explicou.
 function fail(e:unknown){
  if(isConflict(e)&&/analisou/i.test(errorText(e))){toast.error(errorText(e));onDone();onClose();return;}
  setFormError(errorText(e));
 }
 const canApprove=!!s&&(!isNew||(pick==='nova'?!!name.trim()&&!!acronym.trim():true))&&(!needsClass||!!cls);

 return <><DialogHeader><div className="modal-eyebrow"><Building2 size={16}/> COMERCIAL · CADASTRO</div>
  <DialogTitle>Analisar cadastro{s?` · ${KIND[s.kind]}`:''}</DialogTitle>
  <DialogDescription>{isNew?'Confira os dados, escolha a empresa e a classe e aprove ou recuse.':s?'Pedido de acesso a uma empresa que já tem portal. Confira a pessoa antes de aprovar.':'Carregando o cadastro.'}</DialogDescription></DialogHeader>
  {loadError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{loadError}</div>}
  {!detail&&!loadError&&<Skeleton className="h-48 rounded-xl"/>}
  {s&&<div className="cm-analyze">
   <dl className="cm-facts cm-facts-tight">
    <div className="wide"><dt>{isNew?'Empresa':'Empresa informada no cadastro'}</dt><dd><b>{s.legal_name}</b>{s.trade_name&&<> ({s.trade_name})</>}<small>{formatCnpj(s.cnpj)} · {s.city}/{s.uf} · {s.company_phone}</small></dd></div>
    <div className="wide"><dt>Pessoa</dt><dd><UserRound size={14} className="inline"/> <b>{s.person_name}</b>, {s.job_title}<small>{s.email} · {s.person_phone}</small></dd></div>
    <div><dt>Recebido em</dt><dd>{fmt(s.created_at)}</dd></div>
   </dl>

   {isNew&&<>
    <fieldset className="cm-berths cm-pick"><legend>{suggestions.length?'Empresas parecidas já cadastradas':'Empresa'}</legend>
     <div className="cm-pick-options" role="radiogroup" aria-label="Empresa">
      {suggestions.map(x=><label key={x.orgId} className={pick===x.orgId?'on':''}><input type="radio" name="org" checked={pick===x.orgId} onChange={()=>setPick(x.orgId)}/>
       <span><b>Vincular a {x.name}</b> <small>({x.acronym})</small><small className="cm-sub">{REASON[x.reason]}{x.hasPortal?` · já tem portal, classe ${CLASS_LABEL[x.clientClass as ClientClass]||'—'}`:' · sem portal'}</small></span></label>)}
      <label className={pick==='nova'?'on':''}><input type="radio" name="org" checked={pick==='nova'} onChange={()=>setPick('nova')}/><span><b>Criar empresa nova</b>{suggestions.length>0&&<small className="cm-sub">Nenhuma das empresas acima é esta.</small>}</span></label>
     </div>
    </fieldset>
    {pick==='nova'&&<div className="form-grid cm-new-org">
     <Field label="Nome no sistema *" wide><Input maxLength={120} value={name} onChange={e=>changeName(e.target.value)}/></Field>
     <Field label="Sigla *" hint="Até 12 letras ou números."><Input maxLength={12} value={acronym} onChange={e=>{setTouched(true);setAcronym(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''));}}/></Field>
     <Field label="Cor da etiqueta *"><Input type="color" value={color} onChange={e=>setColor(e.target.value)}/></Field>
    </div>}
    {pick!=='nova'&&linked&&!linked.hasPortal&&<small className="cm-muted">O portal da empresa {linked.name} é aberto agora.</small>}
    {needsClass?<div className="cm-class n-field"><label id="cm-class-label">Classe do cliente *</label>
     <div className="segmented wide" role="group" aria-labelledby="cm-class-label">{CLIENT_CLASSES.map(c=><button key={c} type="button" aria-pressed={cls===c} onClick={()=>setCls(c)}>{CLASS_LABEL[c]}</button>)}</div>
     <small className="cm-muted">Define a tabela de preços dos pedidos dele. Dá para trocar depois, na ficha do cliente.</small></div>
     :<div className="notice"><Building2 size={17}/><span>A empresa já tem portal: a classe dela não muda ({CLASS_LABEL[linked?.clientClass as ClientClass]||'—'}).</span></div>}
    {linked&&linked.reason!=='cnpj'&&<p className="cm-link-cnpj" data-testid="link-cnpj">O CNPJ {formatCnpj(s.cnpj)} passa a fazer parte desta empresa.</p>}
   </>}

   {!isNew&&<AccessCheck orgName={s.target_org_name} cls={accessClass} users={detail!.users as R[]|undefined} domainWarning={!!detail!.domainWarning}/>}
   {isNew&&linked?.hasPortal&&<AccessCheck orgName={linked.name} cls={linked.clientClass as ClientClass|undefined} users={linked.users as R[]|undefined} domainWarning={!!linked.domainWarning}/>}

   {refusing&&<div className="cm-refuse"><Field label="Motivo da recusa *" hint="Vai à pessoa por e-mail quando o e-mail do portal está ligado."><Textarea rows={3} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} autoFocus/></Field></div>}
   {formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer">
    {refusing?<>
     <Button type="button" variant="outline" onClick={()=>{setRefusing(false);setFormError('');}} disabled={saving}>Voltar</Button>
     <Button type="button" className="cm-danger" disabled={saving||!reason.trim()} onClick={()=>void refuse()}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Recusando…</>:<><XCircle size={16}/> Confirmar recusa</>}</Button>
    </>:<>
     <Button type="button" variant="outline" onClick={()=>{setRefusing(true);setFormError('');}} disabled={saving}>Recusar…</Button>
     <Button type="button" className="primary-action" disabled={saving||!canApprove} onClick={()=>void approve()}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Aprovando…</>:'Aprovar'}</Button>
    </>}
   </div>
  </div>}
 </>;
}
