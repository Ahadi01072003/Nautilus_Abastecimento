'use client';
// Início: documentos das embarcações perto do vencimento (ou vencidos), resumo do cadastro e avisos não lidos.
// O Aprovador vê o aviso para aceitar as condições gerais quando a versão vigente ainda não foi aceita.
import Link from 'next/link';
import {Empty,ErrorState,Loading,PortalShell,brDate,usePortal,usePortalLoad} from './portal-kit';
import {saoPauloDate} from '@/lib/sp-date';

type Due={vesselName:string;docType:string;validUntil:string;status:'vencendo'|'vencido'};
type Home={documentsDue:Due[];unread:number;vessels:number;projects:number};
type Terms={version:number|null;body:string;accepted:boolean};

export default function InicioPage(){
 return <PortalShell title="Início" intro="O que pede atenção no cadastro da sua empresa.">
  <Inicio/>
 </PortalShell>;
}

/** Dias entre hoje (no calendário de São Paulo, como o servidor) e a data AAAA-MM-DD; negativo se já passou. */
function daysUntil(iso:string){
 const day=(s:string)=>{const [y,m,d]=s.split('-').map(Number);return Date.UTC(y,m-1,d);};
 return Math.round((day(iso)-day(saoPauloDate()))/86400000);
}
function countdown(doc:Due){
 const n=daysUntil(doc.validUntil);
 if(n===0)return {big:'Hoje',small:'vence hoje'};
 if(n>0)return {big:String(n),small:n===1?'dia para vencer':'dias para vencer'};
 const late=-n;
 return {big:String(late),small:late===1?'dia vencido':'dias vencido'};
}

function TermsNotice(){
 const {me}=usePortal();
 const terms=usePortalLoad<Terms>(me.user.role==='aprovador'?'terms':null);
 if(me.user.role!=='aprovador'||!terms.data||terms.data.version===null)return null;
 if(me.client.termsVersion===terms.data.version)return null;
 return <div className="h-terms p-alert p-alert-note" role="status">
  <span><b>Aceite as condições gerais.</b> {me.client.termsVersion===null
   ?'Sua empresa ainda não aceitou as condições gerais de uso do berço.'
   :`As condições gerais mudaram para a versão ${terms.data.version}. Leia e aceite a nova versão.`}</span>
  <Link className="p-btn p-btn-main p-btn-sm" href="/portal/conta#condicoes">Ler e aceitar</Link>
 </div>;
}

function Inicio(){
 const {notices}=usePortal();
 const home=usePortalLoad<Home>('home');
 const unread=(notices.data||[]).filter(n=>!n.read);
 return <>
  <TermsNotice/>
  <div className="p-grid">
   <section className="p-card" aria-labelledby="h-docs">
    <div className="p-card-head">
     <div><h2 id="h-docs">Documentos para renovar</h2><p>Vencidos e os que vencem nos próximos 30 dias, das embarcações ativas.</p></div>
    </div>
    {home.loading&&<Loading/>}
    {!home.loading&&home.error&&<ErrorState message={home.error} onRetry={home.reload}/>}
    {home.data&&(home.data.documentsDue.length===0
     ?<Empty action={<Link className="p-btn p-btn-line" href="/portal/cadastros">Ver embarcações</Link>}>Nenhum documento vence nos próximos 30 dias.</Empty>
     :<ul className="h-due">
      {home.data.documentsDue.map((d,i)=>{const c=countdown(d);return <li key={`${d.vesselName}-${d.docType}-${i}`}>
       <div className={`h-days h-days-${d.status}`}><b>{c.big}</b><span>{c.small}</span></div>
       <div className="h-doc"><b>{d.docType}</b><span>{d.vesselName}, validade {brDate(d.validUntil)}</span></div>
       <span className={`p-tag p-tag-${d.status}`}>{d.status==='vencido'?'Vencido':'Vencendo'}</span>
      </li>;})}
     </ul>)}
    {home.data&&home.data.documentsDue.length>0&&<p className="p-small p-muted" style={{marginTop:16}}>Envie a versão renovada em <Link href="/portal/cadastros">Cadastros</Link>.</p>}
   </section>

   <div className="p-stack">
    <section className="p-card" aria-labelledby="h-resumo">
     <div className="p-card-head"><h2 id="h-resumo">Resumo</h2></div>
     {home.loading&&<Loading/>}
     {!home.loading&&home.error&&<p className="p-muted">Resumo indisponível no momento.</p>}
     {home.data&&<dl className="h-facts">
      <div><dt>Embarcações ativas</dt><dd>{home.data.vessels}</dd></div>
      <div><dt>Projetos ativos</dt><dd>{home.data.projects}</dd></div>
      <div><dt>Avisos não lidos</dt><dd>{home.data.unread}</dd></div>
     </dl>}
    </section>

    <section className="p-card" aria-labelledby="h-avisos">
     <div className="p-card-head"><h2 id="h-avisos">Avisos não lidos</h2></div>
     {notices.loading&&<Loading/>}
     {!notices.loading&&notices.error&&<ErrorState message={notices.error} onRetry={notices.reload}/>}
     {notices.data&&(unread.length===0
      ?<Empty>Nenhum aviso novo.</Empty>
      :<ul className="h-notes">{unread.slice(0,3).map(n=><li key={n.id}><b>{n.title}</b><span>{n.body}</span></li>)}</ul>)}
     {notices.data&&<p className="p-small" style={{marginTop:18}}><Link href="/portal/notificacoes">Ver todos os avisos</Link></p>}
    </section>
   </div>
  </div>
 </>;
}
