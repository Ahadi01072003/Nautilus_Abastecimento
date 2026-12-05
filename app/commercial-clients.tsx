'use client';
// Comercial › Clientes do portal: abrir o portal para uma empresa cliente (já cadastrada em Solicitantes ou
// nova), ativar e desativar, e os usuários: criar (com o link de definição de senha para entregar), desativar
// e gerar link novo. Cliente cadastrado é cliente ativo: sem aprovação e sem termos.
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {AlertTriangle,ArrowLeft,Building2,Copy,LoaderCircle,LockKeyhole,Mail,Plus,Power,UserX,Ship} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Badge,Choice,Empty,Field,fmt,load,type R} from './kit';
import {Panel,send,errorText} from './commercial-kit';

const PORTAL:Record<string,[string,string]>={sem_portal:['Sem portal','muted'],ativo:['Ativo','success'],inativo:['Inativo','danger']};
const portalBadge=(s:string)=>{const [l,t]=PORTAL[s]||[s,'muted'];return <Badge tone={t}>{l}</Badge>;};
const isLocked=(u:R)=>!!u.locked_until&&Date.parse(u.locked_until)>Date.now();
type Modal={kind:'client'}|{kind:'user'}|{kind:'deactivateUser'|'passwordLink',user:R}|{kind:'deactivateClient'}|null;
/** Link para entrega manual: o portal não envia e-mail daqui. Convite (7 dias) ou nova senha (1 hora). */
type ManualLink={url:string,purpose:'convite'|'senha',name:string};

export default function CommercialClients({refreshKey,canRegister=false}:{refreshKey:number,canRegister?:boolean}){
 const [list,setList]=useState<R[]|null>(null),[error,setError]=useState('');
 const [orgId,setOrgId]=useState<string|null>(null),[detail,setDetail]=useState<R|null>(null),[detailError,setDetailError]=useState('');
 const [modal,setModal]=useState<Modal>(null),[form,setForm]=useState<R>({}),[saving,setSaving]=useState(false),[formError,setFormError]=useState('');
 const [link,setLink]=useState<ManualLink|null>(null);
 const set=(k:string,v:unknown)=>setForm(f=>({...f,[k]:v}));

 const refreshList=useCallback(async()=>{try{setList(await load<R[]>('commercial/clients'));setError('');}catch(e){setError(errorText(e));}},[]);
 const refreshDetail=useCallback(async(id:string)=>{try{setDetail(await load<R>('commercial/client?orgId='+encodeURIComponent(id)));setDetailError('');}catch(e){setDetailError(errorText(e));}},[]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refreshList();},[refreshList,refreshKey]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Idem, para o cliente aberto.
 useEffect(()=>{if(orgId)void refreshDetail(orgId);},[refreshDetail,refreshKey,orgId]);

 function openClient(id:string){setDetail(null);setDetailError('');setOrgId(id);}
 function back(){setOrgId(null);setDetail(null);}
 function open(m:Exclude<Modal,null>){
  setFormError('');setModal(m);
  if(m.kind==='client')setForm({mode:'existente',orgId:'',name:'',acronym:'',color:'#1F6F8B'});
  else if(m.kind==='user')setForm({name:'',email:''});
  else setForm({});
 }
 async function setActive(active:boolean){
  if(!orgId)return;
  try{await send(active?'commercial/clients/reactivate':'commercial/clients/deactivate',{orgId});toast.success(active?'Cliente reativado.':'Cliente desativado. As sessões dos usuários foram encerradas.');setModal(null);await Promise.all([refreshList(),refreshDetail(orgId)]);}
  catch(e){toast.error(errorText(e));}
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(!modal)return;setSaving(true);setFormError('');
  try{
   if(modal.kind==='client'){
    let id=form.orgId as string;
    // Empresa nova: cadastrada em Solicitantes como cliente ativo (exige o acesso aos Cadastros) e já com portal.
    if(form.mode==='nova')id=(await send<{id:string}>('registry/orgs',{name:form.name,acronym:form.acronym,color:form.color,category:'cliente',active:1})).id;
    await send('commercial/clients/create',{orgId:id});
    toast.success('Portal aberto. Agora crie os usuários do cliente.');setModal(null);await refreshList();openClient(id);
   }else if(modal.kind==='user'){
    const r=await send<{link:string}>('commercial/users/create',{orgId,name:form.name,email:form.email});
    setModal(null);setLink({url:r.link,purpose:'convite',name:form.name});
   }else if(modal.kind==='passwordLink'){
    const r=await send<{link:string}>('commercial/users/password-link',{userId:modal.user.id});
    setModal(null);setLink({url:r.link,purpose:r.link.includes('/portal/senha/')?'senha':'convite',name:modal.user.name});
   }else if(modal.kind==='deactivateUser'){
    await send('commercial/users/deactivate',{userId:modal.user.id});
    setModal(null);toast.success('Usuário desativado. As sessões e os links abertos deixaram de valer.');
   }else if(modal.kind==='deactivateClient'){await setActive(false);return;}
   if(orgId)await Promise.all([refreshList(),refreshDetail(orgId)]);
  }catch(err){setFormError(errorText(err));}finally{setSaving(false);}
 }
 async function copy(){try{await navigator.clipboard.writeText(link?.url||'');toast.success('Link copiado.');}catch{toast.error('Não foi possível copiar. Selecione o link e copie manualmente.');}}

 if(error&&!list)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível carregar os clientes</h2><p>{error}</p><Button onClick={()=>void refreshList()}>Tentar novamente</Button></div>;
 if(!list)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;
 const available=list.filter(o=>o.portal==='sem_portal').map(o=>({value:o.org_id,label:`${o.name} (${o.acronym})`}));
 const c=detail?.client;

 return <div className="cm-stack">
  {!orgId&&<Panel title="Clientes do portal" subtitle="Empresas da categoria Cliente em Solicitantes e a situação do portal de cada uma."
   action={<Button className="primary-action" onClick={()=>open({kind:'client'})}><Plus size={16}/> Novo cliente do portal</Button>}>
   {list.length?<div className="table-scroll cm-cards"><Table><TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead>Portal</TableHead><TableHead className="text-right">Usuários</TableHead><TableHead/></TableRow></TableHeader><TableBody>
    {list.map(o=><TableRow key={o.org_id}><TableCell className="cm-wrap"><b>{o.name}</b> <small className="cm-muted">{o.acronym}</small></TableCell><TableCell data-label="Portal">{portalBadge(o.portal)}</TableCell><TableCell className="text-right numeric" data-label="Usuários">{o.users}</TableCell>
     <TableCell className="cm-act-row"><div className="cm-row cm-end">{o.portal==='sem_portal'
      ?<Button size="sm" variant="outline" disabled={saving} onClick={async()=>{setSaving(true);try{await send('commercial/clients/create',{orgId:o.org_id});toast.success('Portal aberto.');await refreshList();openClient(o.org_id);}catch(e){toast.error(errorText(e));}finally{setSaving(false);}}}><Plus size={14}/> Abrir portal</Button>
      :<Button size="sm" variant="outline" onClick={()=>openClient(o.org_id)}>Usuários</Button>}</div></TableCell></TableRow>)}
   </TableBody></Table></div>:<Empty icon={Building2} title="Nenhuma empresa cliente" description="Crie o primeiro cliente do portal com o botão acima."/>}
  </Panel>}

  {orgId&&!c&&(detailError?<div className="error-panel"><AlertTriangle/><h2>Não foi possível abrir o cliente</h2><p>{detailError}</p><div className="cm-row cm-center"><Button onClick={()=>void refreshDetail(orgId)}>Tentar novamente</Button><Button variant="outline" onClick={back}><ArrowLeft size={15}/> Voltar à lista</Button></div></div>:<Skeleton className="h-64 rounded-xl"/>)}
  {orgId&&c&&<>
   <div><Button variant="outline" onClick={back}><ArrowLeft size={15}/> Voltar à lista</Button></div>
   <Panel title={<>{c.name} {c.active?<Badge tone="success">Ativo</Badge>:<Badge tone="danger">Inativo</Badge>}</>} subtitle={`${c.acronym} · portal aberto por ${c.created_by_name||'—'} em ${fmt(c.created_at)}`}
    action={c.active?<Button variant="outline" onClick={()=>open({kind:'deactivateClient'})}><Power size={15}/> Desativar</Button>:<Button className="primary-action" onClick={()=>void setActive(true)}><Power size={15}/> Reativar</Button>}>
    {!c.active&&<div className="notice warn cm-inner"><AlertTriangle size={17}/><span>Cliente inativo: ninguém dele entra no portal. Reative para criar usuários ou gerar links.</span></div>}
   </Panel>

   <Panel title="Usuários" subtitle="Cada usuário recebe um link para definir a senha. O portal não envia e-mail: entregue o link por um canal confiável."
    action={c.active?<Button className="primary-action" onClick={()=>open({kind:'user'})}><Plus size={16}/> Novo usuário</Button>:undefined}>
    {detail!.users.length?<div className="table-scroll cm-cards"><Table><TableHeader><TableRow><TableHead>Nome</TableHead><TableHead>E-mail</TableHead><TableHead>Acesso</TableHead><TableHead>Último acesso</TableHead><TableHead/></TableRow></TableHeader><TableBody>
     {detail!.users.map((u:R)=><TableRow key={u.id}><TableCell><b>{u.name}</b></TableCell><TableCell className="cm-wrap" data-label="E-mail">{u.email}</TableCell>
      <TableCell data-label="Acesso">{!u.active?<Badge>Inativo</Badge>:isLocked(u)?<Badge tone="danger">Bloqueado 15 min</Badge>:u.has_password?<Badge tone="success">Ativo</Badge>:<Badge tone="warning">Senha não definida</Badge>}</TableCell>
      <TableCell data-label="Último acesso">{u.last_login_at?fmt(u.last_login_at):'—'}</TableCell>
      <TableCell className="cm-act"><div className="cm-row cm-nowrap cm-end">{!!u.active&&!!c.active&&<button className="icon-action" aria-label={`Gerar link de senha de ${u.name}`} title="Gerar link de senha" onClick={()=>open({kind:'passwordLink',user:u})}><LockKeyhole size={16}/></button>}
       {!!u.active&&<button className="icon-action" aria-label={`Desativar ${u.name}`} title="Desativar" onClick={()=>open({kind:'deactivateUser',user:u})}><UserX size={16}/></button>}</div></TableCell></TableRow>)}
    </TableBody></Table></div>:<Empty title="Nenhum usuário" description={c.active?'Crie o primeiro usuário do cliente.':'Reative o cliente para criar usuários.'}/>}
   </Panel>

   <Panel title="Embarcações" subtitle="Cadastradas pelo cliente no portal, ao fazer pedidos.">
    {detail!.vessels.length?<ul className="cm-vessels">{detail!.vessels.map((v:R)=><li key={v.id}><Ship size={16}/><b>{v.name}</b><span>{[v.imo?`IMO ${v.imo}`:'Sem IMO',v.flag].filter(Boolean).join(' · ')}</span></li>)}</ul>
     :<Empty icon={Ship} title="Nenhuma embarcação" description="O cliente cadastra a embarcação no primeiro pedido."/>}
   </Panel>
  </>}

  <Dialog open={!!modal} onOpenChange={v=>{if(!saving&&!v)setModal(null)}}><DialogContent className="n-dialog"><DialogHeader><div className="modal-eyebrow"><Building2 size={16}/> COMERCIAL</div>
   <DialogTitle>{{client:'Novo cliente do portal',user:'Novo usuário',passwordLink:'Gerar link de senha',deactivateUser:'Desativar usuário',deactivateClient:'Desativar cliente'}[modal?.kind||'client']}</DialogTitle>
   <DialogDescription>{modal?.kind==='client'?'O cliente fica ativo assim que o portal é aberto.'
    :modal?.kind==='user'?'Depois de criar, aparece o link de definição de senha (vale 7 dias e uma vez) para você entregar.'
    :modal?.kind==='passwordLink'?`Novo link para ${modal.user.name}. Quem já tem senha recebe um link de nova senha (1 hora); quem ainda não definiu, um convite (7 dias). Um link anterior deixa de valer.`
    :modal?.kind==='deactivateUser'?`${modal.user.name} perde o acesso agora: as sessões abertas e os links ainda não usados deixam de valer.`
    :'Ninguém do cliente entra no portal enquanto ele estiver inativo. Os pedidos continuam no Comercial.'}</DialogDescription></DialogHeader>
   <form onSubmit={submit}><div className="form-grid">
    {modal?.kind==='client'&&<>
     <div className="segmented wide" role="group" aria-label="Empresa">{[['existente','Empresa de Solicitantes'],['nova','Nova empresa']].map(([v,l])=><button key={v} type="button" aria-pressed={form.mode===v} onClick={()=>set('mode',v)}>{l}</button>)}</div>
     {form.mode==='existente'&&(available.length?<Field label="Empresa *" wide hint="Empresas da categoria Cliente, ativas e ainda sem portal."><Choice value={form.orgId} onChange={v=>set('orgId',v)} options={available}/></Field>
      :<div className="notice wide"><Building2 size={17}/><span>Todas as empresas clientes já têm portal. Use “Nova empresa”.</span></div>)}
     {form.mode==='nova'&&(canRegister?<>
      <Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field>
      <Field label="Sigla *" hint="Até 12 letras ou números."><Input required maxLength={12} value={form.acronym} onChange={e=>set('acronym',e.target.value.toUpperCase())}/></Field>
      <Field label="Cor da etiqueta *"><Input required type="color" value={form.color} onChange={e=>set('color',e.target.value)}/></Field>
      <small className="wide cm-muted">A empresa é cadastrada em Cadastros gerais › Solicitantes como Cliente.</small>
     </>:<div className="notice warn wide"><AlertTriangle size={17}/><span>Cadastrar empresa nova exige o acesso a Cadastros gerais. Peça para cadastrar em Solicitantes, com a categoria Cliente, e depois escolha em “Empresa de Solicitantes”.</span></div>)}
    </>}
    {modal?.kind==='user'&&<>
     <Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field>
     <Field label="E-mail *" wide hint="É o login do portal."><Input required type="email" maxLength={254} value={form.email} onChange={e=>set('email',e.target.value)}/></Field>
    </>}
    {(modal?.kind==='passwordLink'||modal?.kind==='deactivateUser')&&<div className="notice wide"><Mail size={17}/><span>{modal.user.email}</span></div>}
   </div>
   {formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setModal(null)} disabled={saving}>Voltar</Button>
    <Button type="submit" className={modal?.kind==='deactivateUser'||modal?.kind==='deactivateClient'?'cm-danger':'primary-action'} disabled={saving||(modal?.kind==='client'&&(form.mode==='existente'?!form.orgId:!canRegister))}>
     {saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:{client:'Abrir portal',user:'Criar e gerar link',passwordLink:'Gerar link',deactivateUser:'Desativar',deactivateClient:'Desativar'}[modal?.kind||'client']}</Button></div></form>
  </DialogContent></Dialog>

  <Dialog open={link!==null} onOpenChange={v=>{if(!v)setLink(null)}}><DialogContent className="n-dialog"><DialogHeader><div className="modal-eyebrow">{link?.purpose==='senha'?<><LockKeyhole size={16}/> NOVA SENHA</>:<><Mail size={16}/> CONVITE</>}</div>
   <DialogTitle>{link?.purpose==='senha'?'Link de nova senha':'Link para definir a senha'}</DialogTitle><DialogDescription>Para {link?.name}. O portal não envia e-mail: entregue o link manualmente.</DialogDescription></DialogHeader>
   <div className="notice warn"><AlertTriangle size={17}/><span>{link?.purpose==='senha'?'Entregue só ao próprio usuário, por um canal confiável. Vale 1 hora e uma única vez; quem tiver o link define a senha da conta.':'Entregue só ao próprio usuário. Vale 7 dias e uma única vez.'}</span></div>
   <Input readOnly aria-label="Link" value={link?.url||''} onFocus={e=>e.currentTarget.select()}/>
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setLink(null)}>Fechar</Button><Button type="button" className="primary-action" onClick={()=>void copy()}><Copy size={16}/> Copiar</Button></div>
  </DialogContent></Dialog>
 </div>;
}
