'use client';
// Definir a senha pelo link do Comercial ou do e-mail: convite (primeiro acesso) ou nova senha.
// Os dois links usam a mesma ação (auth/invite/accept); o token diz o propósito.
import Link from 'next/link';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {AccessFrame,Alert,Loading,PASSWORD_HINT,errorText,portalPost,usePortalLoad} from './portal-kit';

type Invite={name:string;email:string;orgName:string;purpose:'convite'|'senha'};

export function DefinirSenha({token,mode}:{token:string;mode:'convite'|'senha'}){
 const info=usePortalLoad<Invite>(`invite?token=${encodeURIComponent(token)}`);
 const [password,setPassword]=useState('');
 const [repeat,setRepeat]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [done,setDone]=useState<string|null>(null);
 const convite=mode==='convite';
 // Senha definida: o título muda e recebe o foco (WCAG 2.4.3).
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{if(done)heading.current?.focus();},[done]);

 async function submit(ev:FormEvent){
  ev.preventDefault();
  setError('');
  if(password!==repeat){setError('As senhas não conferem. Digite a mesma senha nos dois campos.');return;}
  setBusy(true);
  try{
   const r=await portalPost<{email:string}>('auth/invite/accept',{token,password},{redirect:false});
   setDone(r.email);setPassword('');setRepeat('');
  }catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }

 return <AccessFrame>
  {info.error?<header><h2>Link indisponível</h2></header>:done?<header><h2 ref={heading} tabIndex={-1}>Senha definida</h2></header>:<header>
   <h2>{convite?'Crie sua senha':'Defina a nova senha'}</h2>
   <p>{convite?'O Comercial da Nautilus liberou seu acesso ao portal. Crie uma senha para entrar.':'Escolha uma senha nova para entrar no portal.'}</p>
  </header>}
  {info.loading&&<Loading label="Conferindo o link"/>}
  {!info.loading&&info.error&&<>
   <Alert kind="error"><b>{info.error}</b><span>{convite?'Peça um novo convite ao Comercial da Nautilus.':'Peça um novo link de senha.'}</span></Alert>
   <div className="e-links">{convite?<Link href="/portal/entrar">Ir para a entrada</Link>:<Link href="/portal/senha">Pedir um novo link</Link>}</div>
  </>}
  {info.data&&done&&<>
   <Alert kind="ok"><b>Senha definida.</b><span>Entre com {done} e a senha que você acabou de criar.</span></Alert>
   <Link className="p-btn p-btn-main" href={`/portal/entrar?email=${encodeURIComponent(done)}`}>Entrar no portal</Link>
  </>}
  {info.data&&!done&&<>
   <div className="e-who"><b>{info.data.name}</b><span>{info.data.email}</span><span>{info.data.orgName}</span></div>
   {error&&<Alert kind="error">{error}</Alert>}
   <form className="p-form" onSubmit={submit}>
    <input type="email" value={info.data.email} autoComplete="username" readOnly hidden/>
    <label className="p-field"><span>{convite?'Senha':'Nova senha'}</span>
     <input className="p-input" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password" required minLength={8} aria-describedby="senha-regra"/>
     <small id="senha-regra">{PASSWORD_HINT}</small>
    </label>
    <label className="p-field"><span>Repita a senha</span>
     <input className="p-input" type="password" value={repeat} onChange={e=>setRepeat(e.target.value)} autoComplete="new-password" required minLength={8}/>
    </label>
    <button className="p-btn p-btn-main" disabled={busy}>{busy?'Salvando…':convite?'Criar senha':'Salvar nova senha'}</button>
   </form>
  </>}
 </AccessFrame>;
}
