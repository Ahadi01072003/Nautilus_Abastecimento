'use client';
// Entrar no portal: e-mail e senha, depois a confirmação do acesso conforme o servidor indicar
// (código por e-mail, código do app ou cadastro do app com o QR code).
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import {Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {AccessFrame,Alert,PortalError,errorText,portalPost} from '../portal-kit';
import {TotpEnroll,type TotpSetup} from '../totp';

type Step='login'|'mfa_email'|'mfa_totp'|'totp_enroll';

export default function EntrarPage(){
 return <Suspense fallback={<AccessFrame><p className="p-muted">Carregando…</p></AccessFrame>}><Entrar/></Suspense>;
}

function Entrar(){
 const router=useRouter();
 const params=useSearchParams();
 const [step,setStep]=useState<Step>('login');
 const [email,setEmail]=useState(params.get('email')||'');
 const [password,setPassword]=useState('');
 const [code,setCode]=useState('');
 const [sentTo,setSentTo]=useState('');
 const [setup,setSetup]=useState<TotpSetup|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 // aria-invalid só para código recusado pelo servidor (400), nunca para falha de rede ou sessão.
 const [codeInvalid,setCodeInvalid]=useState(false);
 // Ao trocar de passo, o foco vai para o título do passo novo (WCAG 2.4.3).
 const heading=useRef<HTMLHeadingElement>(null);
 const shownStep=useRef<Step>(step);
 useEffect(()=>{if(shownStep.current!==step){shownStep.current=step;heading.current?.focus();}},[step]);

 /** Sessão pendente encerrada (expirou, bloqueou ou atingiu o limite de códigos): volta ao começo com a mensagem. */
 function restart(message:string){
  setStep('login');setCode('');setSentTo('');setSetup(null);setNotice('');setCodeInvalid(false);setError(message);
 }
 function fail(e:unknown,opts:{sending?:boolean}={}){
  const status=e instanceof PortalError?e.status:0;
  if(status===401||status===423||(opts.sending&&status===429))restart(errorText(e));
  else{setError(errorText(e));setCodeInvalid(status===400);}
 }

 async function sendCode(){
  setBusy(true);setError('');setNotice('');
  try{
   const r=await portalPost<{sentTo:string}>('auth/mfa/send',{},{redirect:false});
   setSentTo(r.sentTo);setNotice(`Enviamos um código para ${r.sentTo}. Ele vale por 10 minutos.`);
  }catch(e){fail(e,{sending:true});}
  finally{setBusy(false);}
 }
 async function startEnroll(){
  setBusy(true);setError('');
  try{setSetup(await portalPost<TotpSetup>('auth/totp/start',{},{redirect:false}));}
  catch(e){fail(e);}
  finally{setBusy(false);}
 }

 async function login(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');setNotice('');
  let next:Step|null=null;
  try{next=(await portalPost<{next:Exclude<Step,'login'>}>('auth/login',{email,password},{redirect:false})).next;}
  catch(e){setError(errorText(e));}
  finally{setBusy(false);}
  if(!next)return;
  setPassword('');setCode('');setCodeInvalid(false);setStep(next);
  if(next==='mfa_email')await sendCode();
  if(next==='totp_enroll')await startEnroll();
 }

 async function confirm(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');
  const path=step==='mfa_email'?'auth/mfa/verify':step==='mfa_totp'?'auth/totp/verify':'auth/totp/confirm';
  try{
   await portalPost(path,{code:code.trim()},{redirect:false});
   router.replace('/portal');
  }catch(e){fail(e);setBusy(false);}
 }

 const codeField=<label className="p-field">
  <span>Código de 6 dígitos</span>
  <input className="p-input p-code" value={code} onChange={e=>{setCode(e.target.value.replace(/\D/g,'').slice(0,6));setCodeInvalid(false);}}
   inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required aria-invalid={codeInvalid||undefined}/>
 </label>;

 return <AccessFrame>
  {step==='login'&&<>
   <header><span className="e-step">Passo 1 de 2</span><h2 ref={heading} tabIndex={-1}>Entrar</h2><p>Use o e-mail cadastrado pelo Comercial da Nautilus.</p></header>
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
   <div className="e-links"><Link href="/portal/senha">Esqueci a senha</Link></div>
  </>}

  {step==='mfa_email'&&<>
   <header><span className="e-step">Passo 2 de 2</span><h2 ref={heading} tabIndex={-1}>Confirme o acesso</h2>
    <p>{sentTo?<>Digite o código enviado para <b>{sentTo}</b>.</>:'Enviando o código para o seu e-mail…'}</p></header>
   {error&&<Alert kind="error">{error}</Alert>}
   {notice&&!error&&<Alert kind="ok">{notice}</Alert>}
   <form className="p-form" onSubmit={confirm}>
    {codeField}
    <button className="p-btn p-btn-main" disabled={busy||code.length!==6}>{busy?'Confirmando…':'Confirmar acesso'}</button>
   </form>
   <div className="e-links">
    <button type="button" className="p-btn p-btn-quiet" onClick={sendCode} disabled={busy}>Enviar outro código</button>
    <button type="button" className="p-btn p-btn-quiet" onClick={()=>restart('')}>Voltar</button>
   </div>
  </>}

  {step==='mfa_totp'&&<>
   <header><span className="e-step">Passo 2 de 2</span><h2 ref={heading} tabIndex={-1}>Confirme o acesso</h2><p>Digite o código que aparece agora no seu app autenticador.</p></header>
   {error&&<Alert kind="error">{error}</Alert>}
   <form className="p-form" onSubmit={confirm}>
    {codeField}
    <button className="p-btn p-btn-main" disabled={busy||code.length!==6}>{busy?'Confirmando…':'Confirmar acesso'}</button>
   </form>
   <div className="e-links"><button type="button" className="p-btn p-btn-quiet" onClick={()=>restart('')}>Voltar</button></div>
  </>}

  {step==='totp_enroll'&&<>
   <header><span className="e-step">Passo 2 de 2</span><h2 ref={heading} tabIndex={-1}>Cadastre o app autenticador</h2>
    <p>Para proteger a conta, o portal pede um código do app a cada acesso.</p></header>
   {error&&<Alert kind="error">{error}</Alert>}
   {!setup&&busy&&<p className="p-muted" role="status">Gerando o QR code…</p>}
   {!setup&&!busy&&<button type="button" className="p-btn p-btn-line" onClick={startEnroll}>Gerar o QR code</button>}
   {setup&&<form className="p-form" onSubmit={confirm}>
    <TotpEnroll setup={setup} compact/>
    {codeField}
    <button className="p-btn p-btn-main" disabled={busy||code.length!==6}>{busy?'Confirmando…':'Ativar e entrar'}</button>
   </form>}
   <div className="e-links"><button type="button" className="p-btn p-btn-quiet" onClick={()=>restart('')}>Voltar</button></div>
  </>}
 </AccessFrame>;
}
