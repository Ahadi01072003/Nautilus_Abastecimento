'use client';
// Entrar no portal: e-mail e senha. Com a senha certa, a sessão vem no cookie e a tela segue para Novo pedido.
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import {Suspense,useState,type FormEvent} from 'react';
import {AccessFrame,Alert,errorText,portalPost} from '../portal-kit';

export default function EntrarPage(){
 return <Suspense fallback={<AccessFrame><p className="p-muted">Carregando…</p></AccessFrame>}><Entrar/></Suspense>;
}

function Entrar(){
 const router=useRouter();
 const params=useSearchParams();
 const [email,setEmail]=useState(params.get('email')||'');
 const [password,setPassword]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');

 async function login(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');
  try{
   await portalPost('auth/login',{email,password},{redirect:false});
   router.replace('/portal');
  }catch(e){setError(errorText(e));setBusy(false);}
 }

 return <AccessFrame>
  <header><h2>Entrar</h2><p>Use o e-mail do seu cadastro.</p></header>
  {error&&<Alert kind="error">{error}</Alert>}
  <form className="p-form" onSubmit={login}>
   <label className="p-field"><span>E-mail</span>
    <input className="p-input" type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="username" required autoFocus/>
   </label>
   <label className="p-field"><span>Senha</span>
    <input className="p-input" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required/>
   </label>
   <button className="p-btn p-btn-main" disabled={busy}>{busy?'Entrando…':'Entrar'}</button>
  </form>
  <div className="e-links"><Link href="/portal/senha">Esqueci a senha</Link><Link href="/portal/cadastro">Primeiro acesso? Cadastre sua empresa</Link></div>
 </AccessFrame>;
}
