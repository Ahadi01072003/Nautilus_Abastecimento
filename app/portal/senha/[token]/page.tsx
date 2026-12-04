'use client';
// Nova senha pelo link enviado por e-mail (vale 1 hora, uma única vez).
import {use} from 'react';
import {DefinirSenha} from '../../definir-senha';

export default function NovaSenhaPage({params}:{params:Promise<{token:string}>}){
 const {token}=use(params);
 return <DefinirSenha token={token} mode="senha"/>;
}
