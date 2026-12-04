'use client';
// Conta: dados do usuário, troca de senha, método de confirmação do acesso (e-mail ou app) e condições gerais,
// com o aceite pelo Aprovador.
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Alert,Empty,ErrorState,Loading,PASSWORD_HINT,PortalShell,ROLE_LABEL,errorText,portalPost,usePortal,usePortalLoad} from '../portal-kit';
import {TotpEnroll,type TotpSetup} from '../totp';

type Terms={version:number|null;body:string;accepted:boolean};

export default function ContaPage(){
 return <PortalShell title="Conta" intro="Seus dados de acesso e as condições gerais da sua empresa.">
  <Conta/>
 </PortalShell>;
}

function Conta(){
 const {me}=usePortal();
 return <div className="p-grid">
  <div className="p-stack">
   <section className="p-card" aria-labelledby="a-dados">
    <div className="p-card-head"><h2 id="a-dados">Seus dados</h2></div>
    <dl className="a-facts">
     <div><dt>Nome</dt><dd>{me.user.name}</dd></div>
     <div><dt>E-mail</dt><dd>{me.user.email}</dd></div>
     <div><dt>Perfil</dt><dd>{ROLE_LABEL[me.user.role]}</dd></div>
     <div><dt>Empresa</dt><dd>{me.client.name}</dd></div>
    </dl>
    <p className="p-small p-muted" style={{marginTop:16}}>Para mudar nome, e-mail ou perfil, fale com o Comercial da Nautilus.</p>
   </section>
   <TermsCard/>
  </div>
  <div className="p-stack">
   <PasswordCard/>
   <MfaCard/>
  </div>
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
  <div className="p-card-head"><div><h2 id="a-senha">Senha</h2><p>Ao trocar, as outras sessões abertas com a sua conta são encerradas.</p></div></div>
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

function MfaCard(){
 const {me,reloadMe}=usePortal();
 const method=me.user.mfaMethod;
 const [mode,setMode]=useState<'idle'|'password'|'enroll'>('idle');
 const [password,setPassword]=useState('');
 const [setup,setSetup]=useState<TotpSetup|null>(null);
 const [code,setCode]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [ok,setOk]=useState('');
 const reset=()=>{setMode('idle');setPassword('');setSetup(null);setCode('');setError('');};
 // Ao abrir o cadastro do app, o foco vai para o título do passo (WCAG 2.4.3).
 const enrollHeading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{if(mode==='enroll')enrollHeading.current?.focus();},[mode]);

 async function confirmPassword(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');setOk('');
  try{
   if(method==='email'){
    setSetup(await portalPost<TotpSetup>('auth/totp/start',{password}));
    setPassword('');setMode('enroll');
   }else{
    await portalPost('account/mfa',{method:'email',password});
    reset();setOk('Pronto: o acesso volta a ser confirmado pelo código enviado por e-mail.');reloadMe();
   }
  }catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }
 async function confirmCode(ev:FormEvent){
  ev.preventDefault();
  setBusy(true);setError('');
  try{
   await portalPost('auth/totp/confirm',{code:code.trim()});
   reset();setOk('App autenticador ativado. Nos próximos acessos, use o código do app.');reloadMe();
  }catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }

 return <section className="p-card" aria-labelledby="a-mfa">
  <div className="p-card-head"><div><h2 id="a-mfa">Confirmação do acesso</h2>
   <p>Depois da senha, o portal pede um código. Hoje: <b>{method==='totp'?'código do app autenticador':'código enviado por e-mail'}</b>.</p></div></div>
  <div className="p-form">
   {ok&&<Alert kind="ok">{ok}</Alert>}
   {error&&<Alert kind="error">{error}</Alert>}
   {mode==='idle'&&<div><button type="button" className="p-btn p-btn-line" onClick={()=>{setOk('');setMode('password');}}>
    {method==='totp'?'Voltar ao código por e-mail':'Usar app autenticador'}</button></div>}
   {mode==='password'&&<form className="p-form" onSubmit={confirmPassword}>
    <input type="email" value={me.user.email} autoComplete="username" readOnly hidden/>
    <label className="p-field"><span>Confirme com a senha atual</span>
     <input className="p-input" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required autoFocus/>
    </label>
    <div className="p-actions">
     <button className="p-btn p-btn-main" disabled={busy}>{busy?'Conferindo…':method==='totp'?'Voltar ao e-mail':'Gerar o QR code'}</button>
     <button type="button" className="p-btn p-btn-quiet" onClick={reset} disabled={busy}>Cancelar</button>
    </div>
   </form>}
   {mode==='enroll'&&setup&&<form className="p-form" onSubmit={confirmCode} aria-labelledby="a-mfa-cadastro">
    <h3 id="a-mfa-cadastro" ref={enrollHeading} tabIndex={-1}>Cadastre o app autenticador</h3>
    <TotpEnroll setup={setup}/>
    <label className="p-field"><span>Código de 6 dígitos</span>
     <input className="p-input p-code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required/>
    </label>
    <div className="p-actions">
     <button className="p-btn p-btn-main" disabled={busy||code.length!==6}>{busy?'Ativando…':'Ativar app autenticador'}</button>
     <button type="button" className="p-btn p-btn-quiet" onClick={reset} disabled={busy}>Cancelar</button>
    </div>
   </form>}
  </div>
 </section>;
}

function TermsCard(){
 const {me,reloadMe}=usePortal();
 const terms=usePortalLoad<Terms>('terms');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [ok,setOk]=useState(false);
 const ready=!!terms.data;
 // Vindo do aviso do Início (/portal/conta#condicoes): rola até aqui quando o texto carrega.
 useEffect(()=>{if(ready&&window.location.hash==='#condicoes')document.getElementById('condicoes')?.scrollIntoView();},[ready]);
 const version=terms.data?.version??null;
 const accepted=version!==null&&me.client.termsVersion===version;
 async function accept(){
  if(version===null)return;
  setBusy(true);setError('');
  try{await portalPost('terms/accept',{version});setOk(true);reloadMe();terms.reload();}
  catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }
 return <section className="p-card" id="condicoes" aria-labelledby="a-termos">
  <div className="p-card-head"><div><h2 id="a-termos">Condições gerais</h2>
   {version!==null&&<p>Versão {version}. {accepted?`Aceitas pela sua empresa.`:me.client.termsVersion!==null?`Sua empresa aceitou a versão ${me.client.termsVersion}; falta aceitar a atual.`:'Ainda não aceitas pela sua empresa.'}</p>}</div>
   {version!==null&&<span className={`p-tag ${accepted?'p-tag-ok':'p-tag-vencendo'}`}>{accepted?'Aceitas':'Aceite pendente'}</span>}
  </div>
  {terms.loading&&<Loading/>}
  {!terms.loading&&terms.error&&<ErrorState message={terms.error} onRetry={terms.reload}/>}
  {terms.data&&version===null&&<Empty>Nenhuma condição geral publicada pela Nautilus.</Empty>}
  {terms.data&&version!==null&&<>
   <pre className="a-terms" tabIndex={0} aria-label={`Texto das condições gerais, versão ${version}`}>{terms.data.body}</pre>
   {ok&&<Alert kind="ok">Condições gerais aceitas em nome de {me.client.name}.</Alert>}
   {error&&<Alert kind="error">{error}</Alert>}
   {!accepted&&(me.user.role==='aprovador'
    ?<div className="p-actions"><button type="button" className="p-btn p-btn-main" onClick={accept} disabled={busy}>{busy?'Registrando…':`Aceitar as condições gerais (versão ${version})`}</button>
     <span className="p-small p-muted">O aceite vale para a empresa inteira.</span></div>
    :<p className="p-muted">O aceite é feito pelo Aprovador da sua empresa.</p>)}
  </>}
 </section>;
}
