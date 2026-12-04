'use client';
// Cadastro do app autenticador: QR code e a chave em texto, para quem não consegue ler o QR.
import {useState} from 'react';

export type TotpSetup={secret:string;uri:string;qrSvg:string};

export function TotpEnroll({setup,compact}:{setup:TotpSetup;compact?:boolean}){
 const [copied,setCopied]=useState(false);
 const groups=setup.secret.match(/.{1,4}/g)?.join(' ')||setup.secret;
 async function copy(){
  try{await navigator.clipboard.writeText(setup.secret);setCopied(true);}catch{setCopied(false);}
 }
 return <div className="t-enroll" style={compact?{gridTemplateColumns:'minmax(0,1fr)'}:undefined}>
  <div className="t-qr">
   {/* eslint-disable-next-line @next/next/no-img-element -- QR code gerado pelo servidor, em data URI */}
   <img src={'data:image/svg+xml;utf8,'+encodeURIComponent(setup.qrSvg)} alt="QR code para cadastrar o portal no app autenticador" width={184} height={184}/>
  </div>
  <div style={{display:'grid',gap:14,minWidth:0}}>
   <ol className="t-steps">
    <li>Abra um app autenticador no celular (Google Authenticator, Microsoft Authenticator ou similar).</li>
    <li>Leia o QR code ou digite a chave abaixo.</li>
    <li>Informe o código de 6 dígitos que o app mostrar.</li>
   </ol>
   <div>
    <span className="p-label" id="totp-key">Chave para digitar no app</span>
    <p className="t-secret" aria-labelledby="totp-key" data-secret={setup.secret}>{groups}</p>
    <button type="button" className="p-btn p-btn-quiet p-btn-sm" onClick={copy} style={{marginTop:6,paddingLeft:0}}>{copied?'Chave copiada':'Copiar chave'}</button>
   </div>
  </div>
 </div>;
}
