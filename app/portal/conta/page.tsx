'use client';
// Conta: nome, e-mail e empresa, troca de senha e sair.
import {useState,type FormEvent} from 'react';
import {Alert,ENTRAR,PASSWORD_HINT,PortalShell,errorText,portalPost,usePortal} from '../portal-kit';

export default function ContaPage(){
 return <PortalShell title="Conta" intro="Seus dados de acesso ao portal.">
  <Conta/>
 </PortalShell>;
}

function Conta(){
 const {me}=usePortal();
 const [leaving,setLeaving]=useState(false);
 async function sair(){
  setLeaving(true);
  try{await portalPost('auth/logout',{},{redirect:false});}catch{/* a sessão é apagada no servidor; segue para a entrada */}
  window.location.replace(ENTRAR);
 }
 return <div className="a-grid">
  <section className="p-card" aria-labelledby="a-dados">
   <div className="p-card-head"><h2 id="a-dados">Seus dados</h2></div>
   <dl className="a-facts">
    <div><dt>Nome</dt><dd>{me.user.name}</dd></div>
    <div><dt>E-mail</dt><dd>{me.user.email}</dd></div>
    <div><dt>Empresa</dt><dd>{me.org.name}</dd></div>
   </dl>
   <p className="p-small p-muted" style={{marginTop:16}}>Para mudar nome ou e-mail, fale com o Comercial da Nautilus.</p>
   <div style={{marginTop:20}}>
    <button type="button" className="p-btn p-btn-line" onClick={sair} disabled={leaving}>{leaving?'Saindo…':'Sair do portal'}</button>
   </div>
  </section>
  <PasswordCard/>
 </div>;
}

function PasswordCard(){
 const {me}=usePortal();
 const [current,setCurrent]=useState('');
 const [next,setNext]=useState('');
 const [repeat,setRepeat]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [ok,setOk]=useState(false);
 async function submit(ev:FormEvent){
  ev.preventDefault();
  setError('');setOk(false);
  if(next!==repeat){setError('A nova senha e a repetição não conferem.');return;}
  setBusy(true);
  try{
   await portalPost('account/password',{currentPassword:current,newPassword:next});
   setOk(true);setCurrent('');setNext('');setRepeat('');
  }catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }
 return <section className="p-card" aria-labelledby="a-senha">
  <div className="p-card-head"><div><h2 id="a-senha">Trocar senha</h2><p>Ao trocar, as outras sessões abertas com a sua conta são encerradas.</p></div></div>
  <form className="p-form" onSubmit={submit}>
   {ok&&<Alert kind="ok">Senha alterada.</Alert>}
   {error&&<Alert kind="error">{error}</Alert>}
   <input type="email" value={me.user.email} autoComplete="username" readOnly hidden/>
   <label className="p-field"><span>Senha atual</span><input className="p-input" type="password" value={current} onChange={e=>setCurrent(e.target.value)} autoComplete="current-password" required/></label>
   <label className="p-field"><span>Nova senha</span><input className="p-input" type="password" value={next} onChange={e=>setNext(e.target.value)} autoComplete="new-password" required minLength={8} aria-describedby="a-regra"/><small id="a-regra">{PASSWORD_HINT}</small></label>
   <label className="p-field"><span>Repita a nova senha</span><input className="p-input" type="password" value={repeat} onChange={e=>setRepeat(e.target.value)} autoComplete="new-password" required minLength={8}/></label>
   <div><button className="p-btn p-btn-main" disabled={busy}>{busy?'Salvando…':'Trocar senha'}</button></div>
  </form>
 </section>;
}
