'use client';
// Comercial: peças comuns às telas de pedidos, berços, serviços e clientes do portal.
// O servidor revalida cada consulta e ação (acesso `comercial`).
import type {ReactNode} from 'react';
import {Badge,type R} from './kit';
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

export {money,reaisToCents,centsToReais,priceLine} from '@/lib/commercial-ui';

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
