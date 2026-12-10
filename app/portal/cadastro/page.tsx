'use client';
// Cadastro próprio da empresa no portal (sem senha): o Comercial analisa e, na aprovação, o cliente recebe o link para criar a senha.
import Link from 'next/link';
import {useEffect,useLayoutEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react';
import {AccessFrame,Alert,errorText,portalPost} from '../portal-kit';

const UFS=['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
const GENERIC='Não foi possível concluir o cadastro com estes dados.';
const EMPTY={cnpj:'',legalName:'',tradeName:'',companyPhone:'',city:'',uf:'',personName:'',jobTitle:'',personPhone:'',email:'',website:''};
type Form=typeof EMPTY;

/** Normaliza o que foi digitado ou colado: tira o rótulo "CNPJ:", separadores e símbolos; maiúsculas; letras só até a 12ª posição (as duas últimas são números). */
function cnpjChars(v:string){
 const raw=v.replace(/^\s*CNPJ\s*:?/i,'').toUpperCase().replace(/[^0-9A-Z]/g,'');
 let out='';
 for(const c of raw){if(out.length>=14)break;if(out.length>=12&&!/\d/.test(c))continue;out+=c;}
 return out;
}

/** Máscara do CNPJ enquanto digita (numérico ou alfanumérico): 12.ABC.345/01DE-35. */
function maskCnpj(v:string){
 return cnpjChars(v).replace(/^(.{2})(.)/,'$1.$2').replace(/^(.{2}\..{3})(.)/,'$1.$2').replace(/^(.{2}\..{3}\..{3})(.)/,'$1/$2').replace(/^(.{2}\..{3}\..{3}\/.{4})(.)/,'$1-$2');
}

/** Posição do cursor no texto mascarado depois de `n` caracteres úteis (letras e números). */
function caretAfter(masked:string,n:number){
 if(n<=0)return 0;
 let seen=0;
 for(let i=0;i<masked.length;i++){if(/[0-9A-Z]/.test(masked[i])&&++seen===n)return i+1;}
 return masked.length;
}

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

 // Editar no meio não leva o cursor para o fim: depois da máscara, recoloca-o depois do mesmo número de caracteres úteis.
 function onCnpj(ev:ChangeEvent<HTMLInputElement>){
  const el=ev.target,pos=el.selectionStart??el.value.length;
  caret.current=cnpjChars(el.value.slice(0,pos)).length;
  setF(s=>({...s,cnpj:maskCnpj(el.value)}));
 }
 useLayoutEffect(()=>{
  const el=cnpjRef.current;
  if(caret.current===null||!el||document.activeElement!==el)return;
  const p=caretAfter(f.cnpj,caret.current);
  el.setSelectionRange(p,p);caret.current=null;
 },[f.cnpj]);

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
     <label>Site<input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1} autoComplete="off"/></label>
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
