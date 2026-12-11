// Programação publicada do D+1 (P3): o que a reunião das 16:00 publicou, por barra. Serve à TV (tela cheia,
// atualiza sozinha) e ao celular do líder. Mostra só versões publicadas; mudanças não publicadas não aparecem.
import type {Metadata} from 'next';
import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {SESSION_COOKIE,sessionMember} from '@/lib/auth';
import {requirePage} from '@/lib/screen-routes';
import {AppError} from '@/lib/domain';
import ProgramView from './view';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Programação do dia · NAUTILUS',robots:{index:false,follow:false}};

export default async function Programacao({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const member=await sessionMember((await cookies()).get(SESSION_COOKIE)?.value).catch(()=>null);
 if(!member||member.must_change_password)redirect('/');
 // Segue as telas de onde é aberta (Programação do dia e as telas de OS, pelo Painel central); os dados vêm da API, que confere de novo.
 try{await requirePage(member,'/programacao');}
 catch(e){if(!(e instanceof AppError))throw e;return <main style={{padding:40,fontFamily:'system-ui'}}><h1>Programação indisponível</h1><p>{e.message}</p></main>;}
 const s=await searchParams,one=(v:string|string[]|undefined)=>Array.isArray(v)?v[0]:v||'';
 const bar=one(s.bar),day=one(s.day);
 return <ProgramView bar={bar==='ocp'||bar==='equinor'?bar:''} day={/^\d{4}-\d{2}-\d{2}$/.test(day)?day:''}/>;
}
