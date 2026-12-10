'use client';
// Comercial: peças comuns às telas de pedidos, berços, serviços e clientes do portal.
// O servidor revalida cada consulta e ação (acesso `comercial`).
import type {ReactNode} from 'react';
import {Wand2} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {derivedPrices,type PriceTriple} from '@/lib/commercial-pricing';
import {Badge,Field,type R} from './kit';
import './commercial.css';

/** Erro de uma chamada à API interna, com o status HTTP (409 = alguém mudou antes). */
export class ApiError extends Error{constructor(message:string,readonly status:number){super(message);}}

/** POST na API interna. Diferente do `post` do kit, guarda o status para a tela tratar o 409. */
export async function send<T=R>(path:string,body:R):Promise<T>{
 const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const j:R=await r.json().catch(()=>({}));
 if(r.status===401){window.location.reload();throw new ApiError('Sua sessão expirou. Entre novamente.',401);}
 if(!r.ok)throw new ApiError(j.error||'Não foi possível salvar.',r.status);
 return j as T;
}
export const isConflict=(e:unknown)=>e instanceof ApiError&&e.status===409;
export const errorText=(e:unknown)=>e instanceof Error?e.message:'Não foi possível salvar.';

/** Aviso de corrida: outra pessoa mudou o pedido antes desta ação. */
export const STALE='Outra pessoa alterou este pedido. Atualize.';

import {money,reaisToCents,centsToReais} from '@/lib/commercial-ui';
export {money,reaisToCents,centsToReais,priceLine} from '@/lib/commercial-ui';

/** Os três valores por hora digitados (texto em reais), na ordem Spot, Recorrente, Fixo. */
export type PriceText={spot:string;recorrente:string;fixo:string};
export const priceText=(spot?:number|null,recorrente?:number|null,fixo?:number|null):PriceText=>({spot:centsToReais(spot),recorrente:centsToReais(recorrente),fixo:centsToReais(fixo)});
/** Os três valores em centavos; null se algum faltar, estiver inválido ou passar de R$ 1.000.000,00 (o servidor recusa). */
export function priceCents(t:PriceText):PriceTriple|null{
 const spotCents=reaisToCents(t.spot),recorrenteCents=reaisToCents(t.recorrente),fixoCents=reaisToCents(t.fixo);
 if(spotCents==null||recorrenteCents==null||fixoCents==null)return null;
 return [spotCents,recorrenteCents,fixoCents].every(c=>c<=100000000)?{spotCents,recorrenteCents,fixoCents}:null;
}

/** Formulário dos três valores por hora (Serviços e Equipamentos). Nada é derivado sozinho: o botão preenche Recorrente e Fixo
 * a partir do Spot digitado (−10% e −20%, na dezena de reais) e o Comercial ainda pode ajustar cada campo antes de salvar. */
export function PriceFields({value,onChange}:{value:PriceText;onChange:(v:PriceText)=>void}){
 const spot=reaisToCents(value.spot),rec=reaisToCents(value.recorrente),fixo=reaisToCents(value.fixo);
 const set=(k:keyof PriceText,v:string)=>onChange({...value,[k]:v});
 const hint=(c:number|null)=>c!=null?`${money(c)} por hora.`:'Ex.: 1.500,00';
 return <>
  <Field label="Spot (R$/h) *" hint={hint(spot)}><Input required inputMode="decimal" autoComplete="off" value={value.spot} onChange={e=>set('spot',e.target.value)}/></Field>
  <div className="cm-fill"><Button type="button" variant="outline" disabled={spot==null||spot>100000000} onClick={()=>{if(spot!=null){const d=derivedPrices(spot);onChange({...value,recorrente:centsToReais(d.recorrenteCents),fixo:centsToReais(d.fixoCents)});}}}><Wand2 size={15}/> Preencher Recorrente e Fixo com −10% e −20%</Button></div>
  <Field label="Recorrente (R$/h) *" hint={hint(rec)}><Input required inputMode="decimal" autoComplete="off" value={value.recorrente} onChange={e=>set('recorrente',e.target.value)}/></Field>
  <Field label="Fixo (R$/h) *" hint={hint(fixo)}><Input required inputMode="decimal" autoComplete="off" value={value.fixo} onChange={e=>set('fixo',e.target.value)}/></Field>
 </>;
}

/** Situações do pedido como o Comercial as vê (o cliente vê os rótulos do portal). */
export const BOOKING_STATUS:Record<string,{label:string,tone:string}>={
 em_validacao:{label:'Em validação',tone:'warning'},
 proposta_enviada:{label:'Proposta enviada',tone:'info'},
 aceita:{label:'Aceito pelo cliente',tone:'warning'},
 confirmada:{label:'Confirmado',tone:'success'},
 recusada:{label:'Recusado',tone:'danger'},
 recusada_cliente:{label:'Recusado pelo cliente',tone:'danger'},
 cancelada:{label:'Cancelado',tone:'muted'},
};
export function BookingBadge({status}:{status:string}){const s=BOOKING_STATUS[status]||{label:status,tone:'muted'};return <Badge tone={s.tone}>{s.label}</Badge>;}

export function Panel({title,subtitle,action,children,className=''}:{title:ReactNode,subtitle?:ReactNode,action?:ReactNode,children:ReactNode,className?:string}){
 return <section className={`n-panel cm-panel ${className}`}><div className="panel-heading"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>{action}</div>{children}</section>;
}
