// Termos de uso do portal (texto provisório): página pública, aberta em outra aba a partir do cadastro.
import type {Metadata} from 'next';
import Link from 'next/link';
import {TERMS_SECTIONS,TERMS_TITLE,TERMS_VERSION} from '@/lib/portal-terms';

export const metadata:Metadata={title:`${TERMS_TITLE} · OceanPact`,robots:{index:false,follow:false}};

export default function TermosPage(){
 return <div className="portal">
  <main className="t-wrap" id="conteudo">
   <header><h1>{TERMS_TITLE}</h1><p className="p-muted">Versão {TERMS_VERSION}</p></header>
   {TERMS_SECTIONS.map(s=><section key={s.title}><h2>{s.title}</h2><p>{s.text}</p></section>)}
   <Link className="t-back" href="/portal/cadastro">Voltar para o cadastro</Link>
  </main>
 </div>;
}
