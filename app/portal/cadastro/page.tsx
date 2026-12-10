'use client';
// Cadastro próprio da empresa no portal (sem senha): o Comercial analisa e, na aprovação, o cliente recebe o link para criar a senha.
import Link from 'next/link';
import {useEffect,useLayoutEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react';
import {cnpjEdit} from '@/lib/cnpj';
import {AccessFrame,Alert,errorText,portalPost} from '../portal-kit';

const UFS=['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
const GENERIC='Não foi possível concluir o cadastro com estes dados.';
const EMPTY={cnpj:'',legalName:'',tradeName:'',companyPhone:'',city:'',uf:'',personName:'',jobTitle:'',personPhone:'',email:'',hp_campo:''};
type Form=typeof EMPTY;

export default function CadastroPage(){
 const [f,setF]=useState<Form>(EMPTY);
 const [accept,setAccept]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState<{text:string;n:number}|null>(null);
 const alertRef=useRef<HTMLDivElement>(null);
 const cnpjRef=useRef<HTMLInputElement>(null);
 const caret=useRef<number|null>(null);
 const sending=useRef(false);
 const [done,setDone]=useState('');
 const set=(k:keyof Form)=>(ev:{target:{value:string}})=>setF(s=>({...s,[k]:ev.target.value}));

 // Editar no meio não leva o cursor para o fim: a máscara e a nova posição vêm de `cnpjEdit` e são recolocadas a cada render (sem lista de dependências, pois a edição pode devolver o mesmo texto).
 function onCnpj(ev:ChangeEvent<HTMLInputElement>){
  const el=ev.target,t=(ev.nativeEvent as InputEvent).inputType??'';
  const r=cnpjEdit(f.cnpj,el.value,el.selectionStart??el.value.length,t==='deleteContentBackward'?'back':t==='deleteContentForward'?'forward':null);
  caret.current=r.caret;
  setF(s=>({...s,cnpj:r.value}));
 }
 useLayoutEffect(()=>{
  const el=cnpjRef.current;
  if(caret.current===null||!el||document.activeElement!==el)return;
  el.setSelectionRange(caret.current,caret.current);caret.current=null;
 });

 async function submit(ev:FormEvent){
  ev.preventDefault();
  if(sending.current)return;
  sending.current=true;
  setBusy(true);setError(null);
  try{
   const r=await portalPost<{message:string}>('signup',{...f,acceptTerms:accept},{redirect:false});
   setDone(r.message);
  }catch(e){setError(s=>({text:errorText(e),n:(s?.n??0)+1}));}
  finally{sending.current=false;setBusy(false);}
 }

 // Erro novo (mesmo com o mesmo texto): leva o alerta para a vista e o foco para ele.
 useEffect(()=>{
  if(!error)return;
  const el=alertRef.current;
  el?.scrollIntoView({block:'center'});
  el?.focus({preventScroll:true});
 },[error]);

 if(done)return <AccessFrame>
  <header><h2>Cadastro enviado</h2></header>
  <Alert kind="ok"><span>{done}</span></Alert>
  <Link className="p-btn p-btn-line" href="/portal/entrar">Voltar para entrar</Link>
 </AccessFrame>;

 return <AccessFrame>
  <div className="e-box-wide" style={{display:'grid',gap:24}}>
   <header><h2>Cadastre sua empresa</h2><p>O Comercial da Nautilus analisa o cadastro. Não há senha agora: o link para criá-la chega quando for aprovado.</p></header>
   {error&&<Alert kind="error" alertRef={alertRef}><span>{error.text}</span>{error.text===GENERIC&&<small className="c-fine">Se precisar, fale com o Comercial da Nautilus.</small>}</Alert>}
   <form className="p-form" onSubmit={submit}>
    <fieldset className="c-group">
     <legend>Empresa</legend>
     <div className="c-grid">
      <label className="p-field"><span>CNPJ</span>
       <input className="p-input" name="cnpj" value={f.cnpj} ref={cnpjRef} onChange={onCnpj} inputMode="text" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" placeholder="00.000.000/0000-00" required aria-describedby="cnpj-dica"/>
       <small id="cnpj-dica" className="c-fine">Números ou letras: o CNPJ novo da Receita pode ter letras.</small>
      </label>
      <label className="p-field"><span>Razão social</span>
       <input className="p-input" name="legalName" value={f.legalName} onChange={set('legalName')} autoComplete="organization" maxLength={120} required/>
      </label>
      <label className="p-field"><span>Nome fantasia (opcional)</span>
       <input className="p-input" name="tradeName" value={f.tradeName} onChange={set('tradeName')} autoComplete="off" maxLength={120}/>
      </label>
      <label className="p-field c-third"><span>Telefone da empresa</span>
       <input className="p-input" name="companyPhone" type="tel" value={f.companyPhone} onChange={set('companyPhone')} autoComplete="off" maxLength={20} required/>
      </label>
      <label className="p-field c-third"><span>Cidade</span>
       <input className="p-input" name="city" value={f.city} onChange={set('city')} autoComplete="address-level2" maxLength={120} required/>
      </label>
      <label className="p-field c-third"><span>UF</span>
       <select className="p-input" name="uf" value={f.uf} onChange={set('uf')} autoComplete="address-level1" required>
        <option value="">Selecione</option>
        {UFS.map(u=><option key={u} value={u}>{u}</option>)}
       </select>
      </label>
     </div>
    </fieldset>
    <fieldset className="c-group">
     <legend>Você</legend>
     <div className="c-grid">
      <label className="p-field c-half"><span>Nome</span>
       <input className="p-input" name="personName" value={f.personName} onChange={set('personName')} autoComplete="name" maxLength={120} required/>
      </label>
      <label className="p-field c-half"><span>Cargo</span>
       <input className="p-input" name="jobTitle" value={f.jobTitle} onChange={set('jobTitle')} autoComplete="organization-title" maxLength={120} required/>
      </label>
      <label className="p-field c-half"><span>Telefone</span>
       <input className="p-input" name="personPhone" type="tel" value={f.personPhone} onChange={set('personPhone')} autoComplete="tel" maxLength={20} required/>
      </label>
      <label className="p-field c-half"><span>E-mail (será o seu login)</span>
       <input className="p-input" name="email" type="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={254} required/>
      </label>
     </div>
    </fieldset>
    {/* Isca contra robôs: fora da tela e do leitor de tela; quem preenche é descartado no servidor sem aviso. */}
    <div className="c-isca" aria-hidden="true">
     <label>Não preencher<input type="text" name="hp_campo" value={f.hp_campo} onChange={set('hp_campo')} tabIndex={-1} autoComplete="off"/></label>
    </div>
    <label className="c-terms">
     <input type="checkbox" checked={accept} onChange={ev=>setAccept(ev.target.checked)} required/>
     <span>Li e aceito os <Link href="/portal/termos" target="_blank" rel="noopener noreferrer">termos de uso</Link> (abre em outra aba).</span>
    </label>
    <button type="submit" className="p-btn p-btn-main" aria-disabled={busy}>{busy?'Enviando…':'Enviar cadastro'}</button>
   </form>
   <div className="e-links"><span>Já tem acesso?</span><Link href="/portal/entrar">Entrar</Link></div>
  </div>
 </AccessFrame>;
}
