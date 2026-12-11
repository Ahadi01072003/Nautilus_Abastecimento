'use client';
// Comercial › Clientes do portal: os endereços que o Comercial manda ao cliente (entrada pelo endereço curto e cadastro de empresa nova).
import {useSyncExternalStore} from 'react';
import {Copy} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {portalLinks,type PortalLink} from '@/lib/portal-links';
import {Panel} from './commercial-kit';

const noSubscribe=()=>()=>{};

export default function PortalLinks(){
 // O endereço em que o sistema está aberto (no servidor não há: o quadro só aparece no navegador).
 const origin=useSyncExternalStore(noSubscribe,()=>window.location.origin,()=>'');
 if(!origin)return null;
 async function copy(l:PortalLink){
  try{await navigator.clipboard.writeText(l.url);toast.success(`${l.label}: link copiado.`);}
  catch{toast.error('Não foi possível copiar. Selecione o link e copie manualmente.');}
 }
 return <Panel title="Link do portal para os clientes" subtitle="Mande ao cliente por e-mail ou mensagem. Na tela de entrada do Nautilus também há o botão Portal do cliente.">
  <div className="cm-links">{portalLinks(origin).map(l=><div key={l.id} className="cm-link">
   <div className="cm-link-head"><b>{l.label}</b><small className="cm-muted">{l.hint}</small></div>
   <div className="cm-link-row"><Input readOnly aria-label={`${l.label}, endereço`} value={l.url} onFocus={e=>e.currentTarget.select()}/><Button type="button" variant="outline" onClick={()=>void copy(l)}><Copy size={15}/> Copiar</Button></div>
  </div>)}</div>
 </Panel>;
}
