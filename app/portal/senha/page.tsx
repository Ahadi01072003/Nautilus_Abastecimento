'use client';
// Esqueci a senha: pede o e-mail e envia o link de nova senha (a resposta é a mesma, exista o e-mail ou não).
import Link from 'next/link';
import {useState,type FormEvent} from 'react';
import {AccessFrame,Alert,errorText,portalPost} from '../portal-kit';

export default function EsqueciSenhaPage(){
 const [email,setEmail]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [sent,setSent]=useState(false);

 async function submit(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');
  try{await portalPost('auth/password/forgot',{email},{redirect:false});setSent(true);}
  catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }

 return <AccessFrame>
  <header><h2>Esqueci a senha</h2><p>Informe o e-mail de acesso. Enviaremos um link para definir uma senha nova.</p></header>
  {sent?<>
   <Alert kind="ok"><b>Pedido recebido.</b><span>Se este e-mail tiver acesso ao portal, o link chega em instantes. Ele vale por 1 hora e só pode ser usado uma vez.</span></Alert>
   <Link className="p-btn p-btn-line" href="/portal/entrar">Voltar para a entrada</Link>
  </>:<>
   {error&&<Alert kind="error">{error}</Alert>}
   <form className="p-form" onSubmit={submit}>
    <label className="p-field"><span>E-mail</span>
     <input className="p-input" type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="username" required autoFocus/>
    </label>
    <button className="p-btn p-btn-main" disabled={busy}>{busy?'Enviando…':'Enviar link'}</button>
   </form>
   <div className="e-links"><Link href="/portal/entrar">Voltar para a entrada</Link></div>
  </>}
 </AccessFrame>;
}
