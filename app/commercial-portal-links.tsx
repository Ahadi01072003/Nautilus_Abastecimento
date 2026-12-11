'use client';
// Comercial › Clientes do portal: o link que o Comercial manda ao cliente (endereço curto da entrada) e, de lado, o link
// direto do cadastro de empresa nova. A base é a APP_URL do servidor (a mesma dos convites); sem ela, o endereço da tela.
import {useEffect,useState} from 'react';
import {Check,Copy,Link2} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {portalLinks,type PortalLink} from '@/lib/portal-links';

/** Montado por Clientes do portal só depois da lista e da base chegarem juntas (o `window` da reserva existe). Sem a base
 *  (APP_URL ausente ou a leitura falhou), usa o endereço da tela. */
export default function PortalLinks({base}:{base:string|null}){
 const [copied,setCopied]=useState<PortalLink['id']|null>(null);
 useEffect(()=>{if(!copied)return;const t=setTimeout(()=>setCopied(null),2000);return ()=>clearTimeout(t);},[copied]);
 const origin=base||(typeof window==='undefined'?'':window.location.origin);
 if(!origin)return null;
 const [entrada,cadastro]=portalLinks(origin);
 async function copy(l:PortalLink){
  try{await navigator.clipboard.writeText(l.url);setCopied(l.id);toast.success(`${l.label} copiado.`);}
  catch{toast.error('Não foi possível copiar. Selecione o link e copie manualmente.');}
 }
 return <section className="n-panel cm-panel cm-linkbar" aria-labelledby="cm-linkbar-title">
  <div className="cm-linkbar-text"><b id="cm-linkbar-title"><Link2 size={16} aria-hidden="true"/> Link do portal para os clientes</b><small>Mande por e-mail ou mensagem. No primeiro acesso, o cliente cadastra a empresa pela própria entrada.</small></div>
  <div className="cm-link-row"><Input readOnly aria-label={entrada.label} value={entrada.url} onFocus={e=>e.currentTarget.select()}/><Button type="button" variant="outline" onClick={()=>void copy(entrada)}>{copied==='entrada'?<><Check size={15}/> Copiado</>:<><Copy size={15}/> Copiar</>}</Button></div>
  <button type="button" className="text-action cm-linkbar-alt" onClick={()=>void copy(cadastro)}>{copied==='cadastro'?<><Check size={14}/> Link do cadastro copiado</>:'Copiar o link direto do cadastro'}</button>
 </section>;
}
