'use client';
// Cadastros: embarcações com os documentos e o status de validade, formulário de embarcação, envio e remoção de
// documento, e projetos (só leitura). Cadastrar, alterar, enviar e remover só para Solicitante e Aprovador.
import {useState,type FormEvent} from 'react';
import {Alert,Empty,ErrorState,Loading,PortalError,PortalShell,brDate,canEditRegistry,errorText,portalHref,portalPost,usePortal,usePortalLoad} from '../portal-kit';

type DocStatus='sem_validade'|'ok'|'vencendo'|'vencido';
type VesselDoc={id:string;doc_type:string;number:string;valid_until:string|null;file_name:string|null;size_bytes:number|null;status:DocStatus};
type Vessel={id:string;name:string;imo:string;mmsi:string|null;flag:string;loa_m:number;beam_m:number;draft_m:number;vessel_type:string;agency:string;active:0|1;version:number;documents:VesselDoc[]};
type Project={id:string;name:string;cost_center:string;client_ref:string};

const STATUS_LABEL:Record<DocStatus,string>={sem_validade:'Sem validade',ok:'Em dia',vencendo:'Vencendo',vencido:'Vencido'};
const DOC_TYPES=['Certificado de Classe','Certificado de Registro (PRPM)','Certificado de Segurança da Navegação','Certificado IOPP','Seguro P&I','Cartão de Tripulação de Segurança'];
const MAX_FILE=4_194_304;
const m=(n:number)=>`${n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})} m`;
const kb=(n:number|null)=>n===null?'':n<1024*1024?`${Math.max(1,Math.round(n/1024))} KB`:`${(n/1024/1024).toLocaleString('pt-BR',{maximumFractionDigits:1})} MB`;

export default function CadastrosPage(){
 return <PortalShell title="Cadastros" intro="Embarcações, documentos e projetos da sua empresa.">
  <Cadastros/>
 </PortalShell>;
}

function Cadastros(){
 const {me}=usePortal();
 const canEdit=canEditRegistry(me.user.role);
 const vessels=usePortalLoad<Vessel[]>('vessels');
 const projects=usePortalLoad<Project[]>('projects');
 const [creating,setCreating]=useState(false);
 const [flash,setFlash]=useState('');
 const done=(message:string)=>{setFlash(message);setCreating(false);vessels.reload();};
 const list=[...(vessels.data||[])].sort((a,b)=>b.active-a.active);

 return <div className="p-stack" style={{gap:40}}>
  <section aria-labelledby="c-emb" className="p-stack" style={{gap:20}}>
   <div className="p-card-head" style={{marginBottom:0}}>
    <div><h2 id="c-emb">Embarcações</h2>
     <p>{canEdit?'Mantenha os dados e os documentos em dia para agilizar a atracação.':'Seu perfil vê as embarcações e baixa os documentos, sem alterar.'}</p></div>
    {canEdit&&!creating&&!!vessels.data?.length&&<button type="button" className="p-btn p-btn-main" onClick={()=>{setFlash('');setCreating(true);}}>Nova embarcação</button>}
   </div>
   {flash&&<Alert kind="ok">{flash}</Alert>}
   {creating&&<div className="p-card"><VesselForm onDone={done} onCancel={()=>setCreating(false)} onStale={vessels.reload}/></div>}
   {vessels.loading&&<div className="p-card"><Loading/></div>}
   {!vessels.loading&&vessels.error&&<div className="p-card"><ErrorState message={vessels.error} onRetry={vessels.reload}/></div>}
   {vessels.data&&list.length===0&&!creating&&<div className="p-card">
    <Empty action={canEdit?<button type="button" className="p-btn p-btn-line" onClick={()=>setCreating(true)}>Cadastrar a primeira embarcação</button>:undefined}>
     Nenhuma embarcação cadastrada.{canEdit?'':' Peça ao Solicitante ou ao Aprovador da sua empresa para cadastrar.'}
    </Empty>
   </div>}
   {list.length>0&&<div className="c-vessels">
    {list.map(v=><VesselCard key={v.id} vessel={v} canEdit={canEdit} onDone={done} onStale={vessels.reload}/>)}
   </div>}
  </section>

  <section aria-labelledby="c-proj" className="p-stack" style={{gap:20}}>
   <div className="p-card-head" style={{marginBottom:0}}>
    <div><h2 id="c-proj">Projetos</h2><p>Projetos ativos cadastrados pelo Comercial da Nautilus. Para mudar, fale com o Comercial.</p></div>
   </div>
   <div className="p-card">
    {projects.loading&&<Loading/>}
    {!projects.loading&&projects.error&&<ErrorState message={projects.error} onRetry={projects.reload}/>}
    {projects.data&&(projects.data.length===0
     ?<Empty>Nenhum projeto ativo.</Empty>
     :<table className="c-table">
      <thead><tr><th scope="col">Projeto</th><th scope="col">Centro de custo</th><th scope="col">Referência do cliente</th></tr></thead>
      <tbody>{projects.data.map(p=><tr key={p.id}>
       <td><b>{p.name}</b></td>
       <td><span className="c-lab">Centro de custo: </span>{p.cost_center||'Não informado'}</td>
       <td><span className="c-lab">Referência do cliente: </span>{p.client_ref||'Não informada'}</td>
      </tr>)}</tbody>
     </table>)}
   </div>
  </section>
 </div>;
}

function VesselCard({vessel:v,canEdit,onDone,onStale}:{vessel:Vessel;canEdit:boolean;onDone:(m:string)=>void;onStale:()=>void}){
 const [panel,setPanel]=useState<'edit'|'upload'|null>(null);
 const finish=(message:string)=>{setPanel(null);onDone(message);};
 return <article className="p-card" aria-labelledby={`v-${v.id}`}>
  <div className="c-vessel-head">
   <div style={{minWidth:0}}>
    <div className="p-actions" style={{gap:10}}><h3 id={`v-${v.id}`}>{v.name}</h3>{!v.active&&<span className="p-tag p-tag-inativa">Inativa</span>}</div>
    <dl className="c-specs">
     <div><dt>IMO</dt><dd>{v.imo}</dd></div>
     {v.mmsi&&<div><dt>MMSI</dt><dd>{v.mmsi}</dd></div>}
     {v.vessel_type&&<div><dt>Tipo</dt><dd>{v.vessel_type}</dd></div>}
     {v.flag&&<div><dt>Bandeira</dt><dd>{v.flag}</dd></div>}
     <div><dt>Comprimento</dt><dd>{m(v.loa_m)}</dd></div>
     <div><dt>Boca</dt><dd>{m(v.beam_m)}</dd></div>
     <div><dt>Calado</dt><dd>{m(v.draft_m)}</dd></div>
     {v.agency&&<div><dt>Agência</dt><dd>{v.agency}</dd></div>}
    </dl>
   </div>
   {canEdit&&!panel&&<div className="p-actions">
    <button type="button" className="p-btn p-btn-line p-btn-sm" onClick={()=>setPanel('edit')}>Editar dados</button>
    <button type="button" className="p-btn p-btn-line p-btn-sm" onClick={()=>setPanel('upload')}>Enviar documento</button>
   </div>}
  </div>
  {panel==='edit'&&<div className="c-panel"><VesselForm vessel={v} onDone={finish} onCancel={()=>setPanel(null)} onStale={()=>{setPanel(null);onStale();}}/></div>}
  {panel==='upload'&&<div className="c-panel"><UploadForm vessel={v} onDone={finish} onCancel={()=>setPanel(null)}/></div>}
  <div className="c-docs">
   <h4 className="p-sr">Documentos de {v.name}</h4>
   {v.documents.length===0
    ?<p className="p-muted" style={{padding:'12px 0 0'}}>Nenhum documento enviado.</p>
    :v.documents.map(d=><DocRow key={d.id} doc={d} canEdit={canEdit} onDone={onDone}/>)}
  </div>
 </article>;
}

function DocRow({doc:d,canEdit,onDone}:{doc:VesselDoc;canEdit:boolean;onDone:(m:string)=>void}){
 const [confirming,setConfirming]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function remove(){
  setBusy(true);setError('');
  try{await portalPost('vessel-documents/remove',{id:d.id});onDone(`${d.doc_type} removido.`);}
  catch(e){setError(errorText(e));setBusy(false);}
 }
 return <div className="c-doc">
  <div><b>{d.doc_type}</b><span>{d.number?`Nº ${d.number}`:'Sem número'}{d.file_name?`, ${d.file_name} (${kb(d.size_bytes)})`:', sem arquivo'}</span></div>
  <span className="p-small">{d.valid_until?`Validade ${brDate(d.valid_until)}`:'Sem data de validade'}</span>
  <span className={`p-tag p-tag-${d.status}`}>{STATUS_LABEL[d.status]}</span>
  <div className="c-doc-act">
   {d.file_name&&<a className="p-btn p-btn-quiet p-btn-sm" href={portalHref(`vessel-document?id=${encodeURIComponent(d.id)}`)} download>Baixar<span className="p-sr"> {d.doc_type}</span></a>}
   {canEdit&&!confirming&&<button type="button" className="p-btn p-btn-quiet p-btn-sm" onClick={()=>setConfirming(true)}>Remover<span className="p-sr"> {d.doc_type}</span></button>}
   {canEdit&&confirming&&<>
    <button type="button" className="p-btn p-btn-danger p-btn-sm" onClick={remove} disabled={busy}>{busy?'Removendo…':'Confirmar remoção'}</button>
    <button type="button" className="p-btn p-btn-quiet p-btn-sm" onClick={()=>{setConfirming(false);setError('');}} disabled={busy}>Cancelar</button>
   </>}
  </div>
  {error&&<div style={{gridColumn:'1/-1'}}><Alert kind="error">{error}</Alert></div>}
 </div>;
}

/** "87,5" ou "87.5" vira número; vazio ou inválido vai como null e o servidor explica o limite. */
const num=(s:string)=>{const t=s.trim().replace(',','.');if(!t)return null;const n=Number(t);return Number.isFinite(n)?n:null;};
const dec=(n:number|undefined)=>n===undefined?'':String(n).replace('.',',');

/** Nova embarcação fica direto sob o h2 da seção (h3); a edição fica dentro do cartão da embarcação (h4). */
function VesselForm({vessel,onDone,onCancel,onStale}:{vessel?:Vessel;onDone:(m:string)=>void;onCancel:()=>void;onStale:()=>void}){
 const Title=vessel?'h4':'h3';
 const [f,setF]=useState({
  name:vessel?.name||'',imo:vessel?.imo||'',mmsi:vessel?.mmsi||'',flag:vessel?.flag||'',
  loa:dec(vessel?.loa_m),beam:dec(vessel?.beam_m),draft:dec(vessel?.draft_m),
  vesselType:vessel?.vessel_type||'',agency:vessel?.agency||'',active:vessel?vessel.active===1:true,
 });
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [stale,setStale]=useState(false);
 const set=(k:keyof typeof f)=>(e:{target:{value:string}})=>setF(s=>({...s,[k]:e.target.value}));
 async function submit(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');setStale(false);
  const body:Record<string,unknown>={name:f.name,imo:f.imo,mmsi:f.mmsi,flag:f.flag,loa:num(f.loa),beam:num(f.beam),draft:num(f.draft),vesselType:f.vesselType,agency:f.agency,active:f.active};
  if(vessel){body.id=vessel.id;body.version=vessel.version;}
  try{await portalPost('vessels/save',body);onDone(vessel?`${f.name} atualizada.`:`${f.name} cadastrada.`);}
  catch(e){setError(errorText(e));setStale(e instanceof PortalError&&e.status===409&&!!vessel&&/alterou/.test(e.message));setBusy(false);}
 }
 const id=vessel?.id||'nova';
 return <form className="p-form" onSubmit={submit} aria-labelledby={`f-${id}`}>
  <Title id={`f-${id}`} className={vessel?'c-form-title':'c-form-title c-form-title-lg'}>{vessel?`Editar ${vessel.name}`:'Nova embarcação'}</Title>
  {error&&<Alert kind="error"><span>{error}</span>{stale&&<button type="button" className="p-btn p-btn-line p-btn-sm" style={{justifySelf:'start',marginTop:6}} onClick={onStale}>Atualizar a tela</button>}</Alert>}
  <div className="p-fields">
   <label className="p-field p-field-wide"><span>Nome da embarcação</span><input className="p-input" value={f.name} onChange={set('name')} required maxLength={120}/></label>
   <label className="p-field"><span>IMO</span><input className="p-input" value={f.imo} onChange={set('imo')} required inputMode="numeric" maxLength={11} aria-describedby={`imo-${id}`}/><small id={`imo-${id}`}>7 dígitos</small></label>
   <label className="p-field"><span>MMSI (opcional)</span><input className="p-input" value={f.mmsi} onChange={set('mmsi')} inputMode="numeric" maxLength={9} aria-describedby={`mmsi-${id}`}/><small id={`mmsi-${id}`}>9 dígitos</small></label>
   <label className="p-field"><span>Bandeira</span><input className="p-input" value={f.flag} onChange={set('flag')} maxLength={60}/></label>
   <label className="p-field"><span>Tipo</span><input className="p-input" value={f.vesselType} onChange={set('vesselType')} maxLength={60} placeholder="PSV, AHTS, OSRV…"/></label>
   <label className="p-field"><span>Comprimento (LOA, m)</span><input className="p-input" value={f.loa} onChange={set('loa')} required inputMode="decimal"/></label>
   <label className="p-field"><span>Boca (m)</span><input className="p-input" value={f.beam} onChange={set('beam')} required inputMode="decimal"/></label>
   <label className="p-field"><span>Calado (m)</span><input className="p-input" value={f.draft} onChange={set('draft')} required inputMode="decimal"/></label>
   <label className="p-field"><span>Agência marítima</span><input className="p-input" value={f.agency} onChange={set('agency')} maxLength={120}/></label>
   {vessel&&<label className="p-check p-field-wide"><input type="checkbox" checked={f.active} onChange={e=>setF(s=>({...s,active:e.target.checked}))}/>Embarcação ativa</label>}
  </div>
  <div className="p-actions">
   <button className="p-btn p-btn-main" disabled={busy}>{busy?'Salvando…':vessel?'Salvar alterações':'Cadastrar embarcação'}</button>
   <button type="button" className="p-btn p-btn-quiet" onClick={onCancel} disabled={busy}>Cancelar</button>
  </div>
 </form>;
}

function UploadForm({vessel,onDone,onCancel}:{vessel:Vessel;onDone:(m:string)=>void;onCancel:()=>void}){
 const [docType,setDocType]=useState('');
 const [number,setNumber]=useState('');
 const [validUntil,setValidUntil]=useState('');
 const [file,setFile]=useState<File|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function submit(ev:FormEvent){
  ev.preventDefault();
  setError('');
  if(!file){setError('Escolha o arquivo do documento.');return;}
  if(file.size>MAX_FILE){setError('Arquivo acima de 4 MB.');return;}
  if(!/\.(pdf|jpe?g|png)$/i.test(file.name)){setError('Envie PDF, JPG ou PNG.');return;}
  setBusy(true);
  const q=new URLSearchParams({vesselId:vessel.id,docType,number,validUntil,fileName:file.name});
  try{await portalPost(`vessel-documents/upload?${q}`,file);onDone(`${docType} enviado para ${vessel.name}.`);}
  catch(e){setError(errorText(e));setBusy(false);}
 }
 const id=vessel.id;
 return <form className="p-form" onSubmit={submit} aria-labelledby={`u-${id}`}>
  <h4 id={`u-${id}`} className="c-form-title">Enviar documento de {vessel.name}</h4>
  {error&&<Alert kind="error">{error}</Alert>}
  <div className="p-fields">
   <label className="p-field p-field-wide"><span>Tipo do documento</span>
    <input className="p-input" value={docType} onChange={e=>setDocType(e.target.value)} required maxLength={80} list={`tipos-${id}`}/>
    <datalist id={`tipos-${id}`}>{DOC_TYPES.map(t=><option key={t} value={t}/>)}</datalist>
   </label>
   <label className="p-field"><span>Número (opcional)</span><input className="p-input" value={number} onChange={e=>setNumber(e.target.value)} maxLength={80}/></label>
   <label className="p-field"><span>Validade (opcional)</span><input className="p-input" type="date" value={validUntil} onChange={e=>setValidUntil(e.target.value)}/></label>
   <label className="p-field p-field-wide"><span>Arquivo</span>
    <input className="p-input p-file" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" required aria-describedby={`arq-${id}`}
     onChange={e=>setFile(e.target.files?.[0]||null)}/>
    <small id={`arq-${id}`}>PDF, JPG ou PNG, até 4 MB.</small>
   </label>
  </div>
  <div className="p-actions">
   <button className="p-btn p-btn-main" disabled={busy}>{busy?'Enviando…':'Enviar documento'}</button>
   <button type="button" className="p-btn p-btn-quiet" onClick={onCancel} disabled={busy}>Cancelar</button>
  </div>
 </form>;
}
