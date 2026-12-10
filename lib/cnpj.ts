// CNPJ do cadastro do cliente: só 14 dígitos guardados; a raiz (8 primeiros) liga matriz e filiais. Sem dependências de servidor.
import {AppError} from './domain';

const WEIGHTS=[6,5,4,3,2,9,8,7,6,5,4,3,2];

/** Dígito verificador de um prefixo de CNPJ (módulo 11, pesos 5..2,9..2 alinhados pela direita). */
function check(base:string):number{
 const w=WEIGHTS.slice(WEIGHTS.length-base.length);
 const sum=[...base].reduce((s,c,i)=>s+Number(c)*w[i],0)%11;
 return sum<2?0:11-sum;
}

/** Confere 14 dígitos: recusa os repetidos (11111111111111 passa no cálculo ingênuo) e os verificadores errados. */
export function isValidCnpj(d:string):boolean{
 if(!/^\d{14}$/.test(d)||/^(\d)\1{13}$/.test(d))return false;
 const a=check(d.slice(0,12));
 return a===Number(d[12])&&check(d.slice(0,12)+a)===Number(d[13]);
}

/** Aceita máscara, espaços e texto colado; devolve os 14 dígitos ou `AppError('CNPJ inválido.')`. */
export function cnpjDigits(v:unknown):string{
 const d=String(v??'').replace(/\D/g,'');
 if(!isValidCnpj(d))throw new AppError('CNPJ inválido.');
 return d;
}

/** Raiz do CNPJ (8 primeiros dígitos): identifica o grupo (matriz e filiais). */
export const cnpjRoot=(d:string):string=>d.slice(0,8);

/** 12.345.678/0001-90 */
export const formatCnpj=(d:string):string=>d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5');
