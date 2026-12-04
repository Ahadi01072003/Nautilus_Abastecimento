'use client';
// Convite do Comercial: mostra quem foi convidado e para qual cliente, define a senha e segue para entrar.
import {use} from 'react';
import {DefinirSenha} from '../../definir-senha';

export default function ConvitePage({params}:{params:Promise<{token:string}>}){
 const {token}=use(params);
 return <DefinirSenha token={token} mode="convite"/>;
}
