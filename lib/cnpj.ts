// CNPJ do cadastro do cliente: 14 caracteres guardados em maiúsculas e sem máscara (`^[0-9A-Z]{12}[0-9]{2}$`); desde julho de 2026 a Receita emite CNPJ alfanumérico. A raiz (8 primeiros) liga matriz e filiais. Sem dependências de servidor.
import {AppError} from './domain';

const WEIGHTS=[6,5,4,3,2,9,8,7,6,5,4,3,2];

/** Valor do caractere no cálculo: código ASCII menos 48 ('0'→0 … '9'→9, 'A'→17 … 'Z'→42); numérico dá o mesmo do cálculo antigo. */
const value=(c:string):number=>c.charCodeAt(0)-48;

/** Dígito verificador de um prefixo de CNPJ (módulo 11, pesos 5..2,9..2 alinhados pela direita). */
function check(base:string):number{
 const w=WEIGHTS.slice(WEIGHTS.length-base.length);
 const sum=[...base].reduce((s,c,i)=>s+value(c)*w[i],0)%11;
 return sum<2?0:11-sum;
}

/** Os dois verificadores (texto de 2 dígitos) das 12 primeiras posições, já normalizadas (maiúsculas, `0-9A-Z`). */
export function cnpjCheckDigits(base12:string):string{
 if(!/^[0-9A-Z]{12}$/.test(base12))throw new AppError('CNPJ inválido.');
 const a=check(base12);
 return `${a}${check(base12+a)}`;
}

/** Confere o CNPJ já normalizado: 12 posições `0-9A-Z` + 2 dígitos; recusa os de caractere repetido (11111111111111 passa no cálculo ingênuo) e os verificadores errados. */
export function isValidCnpj(d:string):boolean{
 if(!/^[0-9A-Z]{12}[0-9]{2}$/.test(d)||/^(.)\1{13}$/.test(d))return false;
 return cnpjCheckDigits(d.slice(0,12))===d.slice(12);
}

/** Aceita máscara, espaços, minúsculas e o rótulo "CNPJ:" colado; devolve os 14 caracteres normalizados ou `AppError('CNPJ inválido.')`. */
export function cnpjDigits(v:unknown):string{
 const t=String(v??'').trim().toUpperCase();
 const strip=(s:string)=>s.replace(/[.\-/\s]/g,'');
 // O rótulo só é tirado se o texto como veio não for um CNPJ (uma raiz pode começar com CNPJ).
 for(const c of [strip(t),strip(t.replace(/^CNPJ\s*:?/,''))])if(isValidCnpj(c))return c;
 throw new AppError('CNPJ inválido.');
}

/** Raiz do CNPJ (8 primeiros caracteres): identifica o grupo (matriz e filiais). */
export const cnpjRoot=(d:string):string=>d.slice(0,8);

/** 12.ABC.345/01DE-35 */
export const formatCnpj=(d:string):string=>d.replace(/^([0-9A-Z]{2})([0-9A-Z]{3})([0-9A-Z]{3})([0-9A-Z]{4})(\d{2})$/,'$1.$2.$3/$4-$5');
