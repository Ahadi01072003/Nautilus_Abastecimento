'use client';
// Comercial › Clientes do portal: cadastro aprovado, usuários e convites, MFA, projetos,
// embarcações e condições gerais. O servidor revalida cada ação; "lead" só esconde o que
// seria recusado (Aprovar, Suspender, Reativar e Publicar condições gerais).
import {useCallback,useEffect,useState,FormEvent,ReactNode} from 'react';
import {Briefcase,Plus,Pencil,AlertTriangle,LoaderCircle,Copy,KeyRound,LockKeyhole,Unlock,Mail,ArrowLeft,Building2} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Skeleton} from '@/components/ui/skeleton';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Choice,Badge,Empty,Field,Toggle,fmt,post,load,type R} from './kit';

const STATUS:Record<string,[string,string]>={sem_portal:['Sem portal','muted'],em_analise:['Em análise','warning'],aprovado:['Aprovado','success'],suspenso:['Suspenso','danger']};
const ROLES=[{value:'solicitante',label:'Solicitante'},{value:'aprovador',label:'Aprovador'},{value:'financeiro',label:'Financeiro'},{value:'leitor',label:'Leitor'}];
const roleName=(r:string)=>ROLES.find(x=>x.value===r)?.label||r;
const DOC_STATUS:Record<string,[string,string]>={ok:['Em dia','success'],vencendo:['Vencendo','warning'],vencido:['Vencido','danger'],sem_validade:['Sem validade','muted']};
const statusBadge=(s:string)=>{const [l,t]=STATUS[s]||[s,'muted'];return <Badge tone={t}>{l}</Badge>};
const isLocked=(u:R)=>!!u.locked_until&&Date.parse(u.locked_until)>Date.now();
type Modal={kind:string,item?:R}|null;
/** Link para entrega manual (sem e-mail): convite (7 dias) ou nova senha (1 hora). */
type ManualLink={url:string,purpose:'convite'|'senha'};

function Panel({title,subtitle,action,children}:{title:string,subtitle?:string,action?:ReactNode,children:ReactNode}){
 return <section className="n-panel"><div className="panel-heading"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>{action}</div>{children}</section>;
}

export default function CommercialClients({refreshKey,lead=false}:{refreshKey:number,lead?:boolean}){
 const [list,setList]=useState<R[]|null>(null),[detail,setDetail]=useState<R|null>(null),[orgId,setOrgId]=useState<string|null>(null),[terms,setTerms]=useState<R|null>(null),[error,setError]=useState('');
 const [modal,setModal]=useState<Modal>(null),[form,setForm]=useState<R>({}),[saving,setSaving]=useState(false),[formError,setFormError]=useState(''),[link,setLink]=useState<ManualLink|null>(null);
 const set=(k:string,v:unknown)=>setForm(f=>({...f,[k]:v}));

 const refresh=useCallback(async()=>{
  try{
   setList(await load<R[]>('commercial/clients'));
   if(orgId){setDetail(await load<R>('commercial/client?org='+encodeURIComponent(orgId)));setTerms(await load<R>('commercial/terms'))}
   setError('');
  }catch(e){setError((e as Error).message)}
 },[orgId]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Dados recebidos de uma consulta assíncrona ao servidor.
 useEffect(()=>{void refresh()},[refresh,refreshKey]);

 async function act(path:string,body:R,ok:string){
  try{await post(path,body);toast.success(ok);await refresh()}catch(e){toast.error((e as Error).message)}
 }
 function open(kind:string,item?:R){
  setFormError('');setModal({kind,item});
  if(kind==='invite')setForm({name:'',email:'',role:'solicitante'});
  else if(kind==='user')setForm({name:item?.name||'',role:item?.role||'solicitante',active:!!item?.active});
  else if(kind==='project')setForm({name:item?.name||'',costCenter:item?.cost_center||'',clientRef:item?.client_ref||'',active:item?!!item.active:true});
  else if(kind==='vessel')setForm({name:item?.name||'',imo:item?.imo||'',mmsi:item?.mmsi||'',flag:item?.flag||'',loa:item?.loa_m??'',beam:item?.beam_m??'',draft:item?.draft_m??'',vesselType:item?.vessel_type||'',agency:item?.agency||'',active:item?!!item.active:true});
  else if(kind==='terms')setForm({body:terms?.current?.body||''});
  else setForm({reason:''});
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(!modal)return;setSaving(true);setFormError('');
  const it=modal.item;
  try{
   if(modal.kind==='invite'){
    const r=await post('commercial/users/invite',{orgId,...form});
    setModal(null);if(r.sent)toast.success('Convite enviado por e-mail.');else setLink({url:r.link,purpose:'convite'});
   }else if(modal.kind==='reinvite'){
    const r=await post('commercial/users/reinvite',{userId:it!.id});
    setModal(null);if(r.sent)toast.success('Convite reenviado por e-mail.');else setLink({url:r.link,purpose:'convite'});
   }else if(modal.kind==='passwordLink'){
    const r=await post('commercial/users/password-link',{userId:it!.id});
    setModal(null);if(r.sent)toast.success('Link de nova senha enviado por e-mail.');else setLink({url:r.link,purpose:'senha'});
   }else{
    if(modal.kind==='user')await post('commercial/users/update',{userId:it!.id,name:form.name,role:form.role,active:form.active?1:0});
    else if(modal.kind==='resetMfa')await post('commercial/users/reset-mfa',{userId:it!.id,reason:form.reason});
    else if(modal.kind==='suspend')await post('commercial/clients/suspend',{orgId:it!.org_id,version:it!.version,reason:form.reason});
    else if(modal.kind==='project')await post('commercial/projects/save',{orgId,id:it?.id,name:form.name,costCenter:form.costCenter,clientRef:form.clientRef,active:form.active?1:0});
    else if(modal.kind==='vessel')await post('commercial/vessels/save',{orgId,id:it?.id,version:it?.version,...form,active:form.active?1:0});
    else if(modal.kind==='terms')await post('commercial/terms/publish',{body:form.body});
    setModal(null);toast.success(modal.kind==='resetMfa'?'Autenticador redefinido. No próximo acesso, o usuário confirma pelo código enviado por e-mail ou, sem e-mail disponível, cadastra o app de novo.':'Salvo com sucesso.');
   }
   await refresh();
  }catch(err){setFormError((err as Error).message)}finally{setSaving(false)}
 }
 async function copy(){try{await navigator.clipboard.writeText(link?.url||'');toast.success('Link copiado.')}catch{toast.error('Não foi possível copiar. Selecione o link e copie manualmente.')}}

 if(error&&!list)return <div className="error-panel"><AlertTriangle/><h2>Não foi possível acessar os dados</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!list)return <div className="loading-grid"><Skeleton className="h-64 rounded-xl"/></div>;

 const c=detail?.client;
 const title={invite:'Convidar usuário',reinvite:'Reenviar convite',passwordLink:'Gerar link de nova senha',user:'Alterar usuário',resetMfa:'Redefinir autenticador',suspend:'Suspender cliente',project:it(modal,'Projeto'),vessel:it(modal,'Embarcação'),terms:'Publicar condições gerais'}[modal?.kind||'']||'';
 function it(m:Modal,n:string){return m?.item?`${n} · edição`:n}

 return <>
  {error&&!(orgId&&!c)&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{error}</div>}
  {!orgId&&<Panel title="Clientes do portal" subtitle="Organizações cliente cadastradas e a situação do portal de cada uma.">
   {list.length?<div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead>Portal</TableHead><TableHead>Usuários</TableHead><TableHead>Ações</TableHead></TableRow></TableHeader><TableBody>
    {list.map(o=><TableRow key={o.org_id}><TableCell><b>{o.name}</b> <small>{o.acronym}</small></TableCell><TableCell>{statusBadge(o.portal_status)}</TableCell><TableCell>{o.users}</TableCell>
     <TableCell><div className="row-actions" style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
      {o.portal_status==='sem_portal'?<Button size="sm" onClick={()=>void act('commercial/clients/create',{orgId:o.org_id},'Portal criado. Aguarda aprovação.')}><Plus size={14}/> Criar portal</Button>
       :<Button size="sm" variant="outline" onClick={()=>{setDetail(null);setOrgId(o.org_id)}}>Abrir</Button>}
      {lead&&o.portal_status==='em_analise'&&<Button size="sm" onClick={()=>void act('commercial/clients/approve',{orgId:o.org_id,version:o.version},'Cliente aprovado.')}>Aprovar</Button>}
      {lead&&o.portal_status==='aprovado'&&<Button size="sm" variant="outline" onClick={()=>open('suspend',o)}>Suspender</Button>}
      {lead&&o.portal_status==='suspenso'&&<Button size="sm" onClick={()=>void act('commercial/clients/reactivate',{orgId:o.org_id,version:o.version},'Cliente reativado.')}>Reativar</Button>}
     </div></TableCell></TableRow>)}
   </TableBody></Table></div>:<Empty icon={Building2} title="Nenhum cliente cadastrado" description="Cadastre organizações da categoria Cliente em Cadastros gerais."/>}
  </Panel>}

  {orgId&&!c&&(error?<div className="error-panel"><AlertTriangle/><h2>Não foi possível abrir o cliente</h2><p>{error}</p><div className="row-actions" style={{display:"flex",gap:8,flexWrap:"wrap",justifyContent:"center"}}><Button onClick={()=>void refresh()}>Tentar novamente</Button><Button variant="outline" onClick={()=>{setOrgId(null);setDetail(null);setError('')}}><ArrowLeft size={15}/> Voltar à lista</Button></div></div>:<Skeleton className="h-64 rounded-xl"/>)}
  {orgId&&c&&<>
   <div className="header-actions"><Button variant="outline" onClick={()=>{setOrgId(null);setDetail(null)}}><ArrowLeft size={15}/> Voltar à lista</Button></div>
   <Panel title={c.name} subtitle={`${c.acronym} · criado por ${c.created_by_name||'—'} em ${fmt(c.created_at)}${c.approved_at?` · aprovado por ${c.approved_by_name} em ${fmt(c.approved_at)}`:''}`} action={<div className="row-actions" style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>{statusBadge(c.status)}
    {lead&&c.status==='em_analise'&&<Button size="sm" onClick={()=>void act('commercial/clients/approve',{orgId:c.org_id,version:c.version},'Cliente aprovado.')}>Aprovar</Button>}
    {lead&&c.status==='aprovado'&&<Button size="sm" variant="outline" onClick={()=>open('suspend',c)}>Suspender</Button>}
    {lead&&c.status==='suspenso'&&<Button size="sm" onClick={()=>void act('commercial/clients/reactivate',{orgId:c.org_id,version:c.version},'Cliente reativado.')}>Reativar</Button>}</div>}>
    {c.status==='suspenso'&&c.suspended_reason&&<div className="notice warn"><AlertTriangle size={17}/><span>Suspenso: {c.suspended_reason}</span></div>}
    {c.status==='em_analise'&&<div className="notice"><Briefcase size={17}/><span>O cadastro aguarda aprovação do Responsável Comercial. Convites só saem depois disso.</span></div>}
   </Panel>
   <Tabs defaultValue="users"><TabsList className="n-tabs"><TabsTrigger value="users">Usuários</TabsTrigger><TabsTrigger value="projects">Projetos</TabsTrigger><TabsTrigger value="vessels">Embarcações</TabsTrigger><TabsTrigger value="terms">Condições gerais</TabsTrigger><TabsTrigger value="history">Histórico</TabsTrigger></TabsList>

    <TabsContent value="users"><Panel title="Usuários do portal" action={c.status==='aprovado'?<Button className="primary-action" onClick={()=>open('invite')}><Plus size={16}/> Convidar usuário</Button>:undefined}>
     {detail!.users.length?<div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Nome</TableHead><TableHead>E-mail</TableHead><TableHead>Perfil</TableHead><TableHead>Acesso</TableHead><TableHead>Autenticador</TableHead><TableHead>Ações</TableHead></TableRow></TableHeader><TableBody>
      {detail!.users.map((u:R)=><TableRow key={u.id}><TableCell>{u.name}</TableCell><TableCell>{u.email}</TableCell><TableCell>{roleName(u.role)}</TableCell>
       <TableCell>{!u.active?<Badge>Inativo</Badge>:isLocked(u)?<Badge tone="danger">Bloqueado</Badge>:u.has_password?<Badge tone="success">Ativo</Badge>:<Badge tone="warning">Convite pendente</Badge>}</TableCell>
       <TableCell>{u.totp_confirmed?'Aplicativo':'E-mail'}</TableCell>
       <TableCell><div className="row-actions" style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
        <button className="icon-action" aria-label={`Alterar ${u.name}`} title="Alterar" onClick={()=>open('user',u)}><Pencil size={16}/></button>
        {!u.has_password&&u.active&&c.status==='aprovado'&&<button className="icon-action" aria-label={`Reenviar convite de ${u.name}`} title="Reenviar convite" onClick={()=>open('reinvite',u)}><Mail size={16}/></button>}
        {!!u.has_password&&!!u.active&&c.status==='aprovado'&&<button className="icon-action" aria-label={`Gerar link de nova senha de ${u.name}`} title="Gerar link de nova senha" onClick={()=>open('passwordLink',u)}><LockKeyhole size={16}/></button>}
        <button className="icon-action" aria-label={`Redefinir autenticador de ${u.name}`} title="Redefinir autenticador" onClick={()=>open('resetMfa',u)}><KeyRound size={16}/></button>
        {(isLocked(u)||u.failed_attempts>0||u.mfa_failed>0)&&<Button size="sm" variant="outline" onClick={()=>void act('commercial/users/unlock',{userId:u.id},'Usuário desbloqueado.')}><Unlock size={14}/> Desbloquear</Button>}
       </div></TableCell></TableRow>)}
     </TableBody></Table></div>:<Empty title="Nenhum usuário" description={c.status==='aprovado'?'Convide a primeira pessoa do cliente.':'Aprove o cadastro para convidar usuários.'}/>}
    </Panel></TabsContent>

    <TabsContent value="projects"><Panel title="Projetos do cliente" action={<Button className="primary-action" onClick={()=>open('project')}><Plus size={16}/> Novo projeto</Button>}>
     {detail!.projects.length?<div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Projeto</TableHead><TableHead>Centro de custo</TableHead><TableHead>Referência do cliente</TableHead><TableHead>Situação</TableHead><TableHead/></TableRow></TableHeader><TableBody>
      {detail!.projects.map((p:R)=><TableRow key={p.id}><TableCell>{p.name}</TableCell><TableCell>{p.cost_center||'—'}</TableCell><TableCell>{p.client_ref||'—'}</TableCell><TableCell><Badge tone={p.active?'success':'muted'}>{p.active?'Ativo':'Inativo'}</Badge></TableCell><TableCell><button className="icon-action" aria-label={`Alterar ${p.name}`} onClick={()=>open('project',p)}><Pencil size={16}/></button></TableCell></TableRow>)}
     </TableBody></Table></div>:<Empty title="Nenhum projeto" description="Projetos organizam as solicitações do cliente."/>}
    </Panel></TabsContent>

    <TabsContent value="vessels"><Panel title="Embarcações" action={<Button className="primary-action" onClick={()=>open('vessel')}><Plus size={16}/> Nova embarcação</Button>}>
     {detail!.vessels.length?<div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Nome</TableHead><TableHead>IMO</TableHead><TableHead>Tipo</TableHead><TableHead>LOA × Boca × Calado (m)</TableHead><TableHead>Documentos</TableHead><TableHead>Situação</TableHead><TableHead/></TableRow></TableHeader><TableBody>
      {detail!.vessels.map((v:R)=><TableRow key={v.id}><TableCell>{v.name}</TableCell><TableCell>{v.imo}</TableCell><TableCell>{v.vessel_type||'—'}</TableCell><TableCell>{v.loa_m} × {v.beam_m} × {v.draft_m}</TableCell>
       <TableCell>{v.documents.length?v.documents.map((d:R)=>{const [l,t]=DOC_STATUS[d.status]||[d.status,'muted'];return <div key={d.id}>{d.doc_type} <Badge tone={t}>{l}</Badge></div>}):'—'}</TableCell>
       <TableCell><Badge tone={v.active?'success':'muted'}>{v.active?'Ativa':'Inativa'}</Badge></TableCell><TableCell><button className="icon-action" aria-label={`Alterar ${v.name}`} onClick={()=>open('vessel',v)}><Pencil size={16}/></button></TableCell></TableRow>)}
     </TableBody></Table></div>:<Empty title="Nenhuma embarcação" description="Cadastre as embarcações que o cliente poderá indicar nas solicitações."/>}
    </Panel></TabsContent>

    <TabsContent value="terms"><Panel title="Condições gerais" subtitle="Texto único para todos os clientes. Cada nova versão exige novo aceite." action={lead?<Button className="primary-action" onClick={()=>open('terms')}><Plus size={16}/> Publicar nova versão</Button>:undefined}>
     <div className="notice"><Briefcase size={17}/><span>{c.terms_version?`Este cliente aceitou a versão ${c.terms_version}${c.terms_accepted_at?` em ${fmt(c.terms_accepted_at)}`:''}.`:'Este cliente ainda não aceitou as condições gerais.'}</span></div>
     {terms?.current?<><p><b>Versão vigente: {terms.current.version}</b> · publicada por {terms.current.created_by_name} em {fmt(terms.current.created_at)}</p><pre className="terms-body" style={{whiteSpace:'pre-wrap'}}>{terms.current.body}</pre></>:<Empty title="Nenhuma versão publicada"/>}
     {(terms?.history?.length||0)>1&&<small>Versões anteriores: {terms!.history.slice(1).map((h:R)=>`v${h.version} (${fmt(h.created_at,true)})`).join(', ')}</small>}
    </Panel></TabsContent>

    <TabsContent value="history"><Panel title="Histórico" subtitle="As 50 últimas ações sobre este cliente.">
     {detail!.audits.length?<div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Quando</TableHead><TableHead>Quem</TableHead><TableHead>Ação</TableHead></TableRow></TableHeader><TableBody>
      {detail!.audits.map((a:R)=><TableRow key={a.id}><TableCell>{fmt(a.created_at)}</TableCell><TableCell>{a.actor_name||'—'} <small>{a.actor_kind}</small></TableCell><TableCell>{a.action}</TableCell></TableRow>)}
     </TableBody></Table></div>:<Empty title="Sem registros"/>}
    </Panel></TabsContent>
   </Tabs>
  </>}

  <Dialog open={!!modal} onOpenChange={v=>{if(!saving&&!v)setModal(null)}}><DialogContent className="n-dialog"><DialogHeader><div className="modal-eyebrow"><Briefcase size={16}/> COMERCIAL</div><DialogTitle>{title}</DialogTitle><DialogDescription>{{invite:'O convite vale por 7 dias e uma única vez.',reinvite:`Gera um novo link para ${modal?.item?.name||'o usuário'}. O link anterior deixa de valer.`,passwordLink:`Gera um link para ${modal?.item?.name||'o usuário'} definir uma senha nova. Vale 1 hora e uma única vez; um link anterior deixa de valer. Ao usar, as sessões abertas são encerradas.`,resetMfa:'O usuário perde as sessões abertas. No próximo acesso, confirma pelo código enviado por e-mail ou, sem e-mail disponível, cadastra o app autenticador de novo.',suspend:'O cliente perde o acesso ao portal imediatamente. A reativação é feita pelo Responsável.',terms:'Todos os clientes terão de aceitar a nova versão.'}[modal?.kind||'']||'Confira os dados e salve.'}</DialogDescription></DialogHeader>
   <form onSubmit={submit}><div className="form-grid">
    {modal?.kind==='invite'&&<><Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field><Field label="E-mail *" wide><Input required type="email" maxLength={254} value={form.email} onChange={e=>set('email',e.target.value)}/></Field><Field label="Perfil de acesso *" wide><Choice value={form.role} onChange={v=>set('role',v)} options={ROLES}/></Field></>}
    {(modal?.kind==='reinvite'||modal?.kind==='passwordLink')&&<div className="notice wide"><Mail size={17}/><span>{modal.item?.email}</span></div>}
    {modal?.kind==='user'&&<><Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field><Field label="Perfil de acesso *" wide><Choice value={form.role} onChange={v=>set('role',v)} options={ROLES}/></Field><Toggle title="Acesso ativo" description="Desativar encerra as sessões do usuário." checked={!!form.active} onChange={v=>set('active',v)}/></>}
    {(modal?.kind==='resetMfa'||modal?.kind==='suspend')&&<Field label="Motivo *" wide hint="Mínimo de 5 caracteres. Fica no histórico."><Textarea required minLength={5} maxLength={300} value={form.reason} onChange={e=>set('reason',e.target.value)}/></Field>}
    {modal?.kind==='project'&&<><Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field><Field label="Centro de custo"><Input maxLength={60} value={form.costCenter} onChange={e=>set('costCenter',e.target.value)}/></Field><Field label="Referência do cliente"><Input maxLength={120} value={form.clientRef} onChange={e=>set('clientRef',e.target.value)}/></Field><Toggle title="Projeto ativo" checked={!!form.active} onChange={v=>set('active',v)}/></>}
    {modal?.kind==='vessel'&&<><Field label="Nome *" wide><Input required maxLength={120} value={form.name} onChange={e=>set('name',e.target.value)}/></Field><Field label="IMO *" hint="7 dígitos."><Input required inputMode="numeric" maxLength={10} value={form.imo} onChange={e=>set('imo',e.target.value)}/></Field><Field label="MMSI" hint="9 dígitos."><Input inputMode="numeric" maxLength={9} value={form.mmsi} onChange={e=>set('mmsi',e.target.value)}/></Field><Field label="LOA (m) *"><Input required inputMode="decimal" value={form.loa} onChange={e=>set('loa',e.target.value)}/></Field><Field label="Boca (m) *"><Input required inputMode="decimal" value={form.beam} onChange={e=>set('beam',e.target.value)}/></Field><Field label="Calado (m) *"><Input required inputMode="decimal" value={form.draft} onChange={e=>set('draft',e.target.value)}/></Field><Field label="Bandeira"><Input maxLength={60} value={form.flag} onChange={e=>set('flag',e.target.value)}/></Field><Field label="Tipo"><Input maxLength={60} value={form.vesselType} onChange={e=>set('vesselType',e.target.value)}/></Field><Field label="Agência" wide><Input maxLength={120} value={form.agency} onChange={e=>set('agency',e.target.value)}/></Field><Toggle title="Embarcação ativa" checked={!!form.active} onChange={v=>set('active',v)}/></>}
    {modal?.kind==='terms'&&<Field label="Texto *" wide><Textarea required minLength={20} maxLength={50000} rows={12} value={form.body} onChange={e=>set('body',e.target.value)}/></Field>}
   </div>{formError&&<div className="form-error" role="alert"><AlertTriangle size={17}/>{formError}</div>}<div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setModal(null)} disabled={saving}>Voltar</Button><Button type="submit" className="primary-action" disabled={saving}>{saving?<><LoaderCircle className="animate-spin" size={16}/> Salvando…</>:{invite:'Gerar convite',reinvite:'Gerar convite',passwordLink:'Gerar link',resetMfa:'Redefinir',suspend:'Suspender',terms:'Publicar'}[modal?.kind||'']||'Salvar'}</Button></div></form>
  </DialogContent></Dialog>

  <Dialog open={link!==null} onOpenChange={v=>{if(!v)setLink(null)}}><DialogContent className="n-dialog"><DialogHeader><div className="modal-eyebrow">{link?.purpose==='senha'?<><LockKeyhole size={16}/> NOVA SENHA</>:<><Mail size={16}/> CONVITE</>}</div><DialogTitle>{link?.purpose==='senha'?'Link de nova senha':'Link do convite'}</DialogTitle><DialogDescription>Não foi possível enviar o e-mail; entregue o link manualmente.</DialogDescription></DialogHeader>
   <div className="notice warn"><AlertTriangle size={17}/><span>{link?.purpose==='senha'?'Entregue este link só ao próprio usuário, por um canal confiável. Ele vale 1 hora e uma única vez; quem o tiver define a senha da conta.':'Entregue este link só ao próprio usuário. Ele vale 7 dias e uma única vez.'}</span></div>
   <Input readOnly aria-label={link?.purpose==='senha'?'Link de nova senha':'Link do convite'} value={link?.url||''} onFocus={e=>e.currentTarget.select()}/>
   <div className="modal-footer"><Button type="button" variant="outline" onClick={()=>setLink(null)}>Fechar</Button><Button type="button" className="primary-action" onClick={()=>void copy()}><Copy size={16}/> Copiar</Button></div>
  </DialogContent></Dialog>
 </>;
}
