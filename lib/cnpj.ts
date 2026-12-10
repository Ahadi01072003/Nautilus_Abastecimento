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

/** Maiúsculas só em ASCII (a-z → A-Z): `ß` não vira `SS`. */
const upperAscii=(s:string):string=>s.replace(/[a-z]/g,c=>c.toUpperCase());

/** Aceita máscara, espaços, minúsculas e o rótulo "CNPJ:" colado; devolve os 14 caracteres normalizados ou `AppError('CNPJ inválido.')`. */
export function cnpjDigits(v:unknown):string{
 const t=upperAscii(String(v??'').trim());
 const strip=(s:string)=>s.replace(/[.\-/\s]/g,'');
 // O rótulo só é tirado se o texto como veio não for um CNPJ (uma raiz pode começar com CNPJ).
 for(const c of [strip(t),strip(t.replace(/^CNPJ\s*:?/,''))])if(isValidCnpj(c))return c;
 throw new AppError('CNPJ inválido.');
}

/** Raiz do CNPJ (8 primeiros caracteres): identifica o grupo (matriz e filiais). */
export const cnpjRoot=(d:string):string=>d.slice(0,8);

/** 12.ABC.345/01DE-35 */
export const formatCnpj=(d:string):string=>d.replace(/^([0-9A-Z]{2})([0-9A-Z]{3})([0-9A-Z]{3})([0-9A-Z]{4})(\d{2})$/,'$1.$2.$3/$4-$5');

// --- Máscara do campo (puras, sem React) ---

/** Caracteres úteis do que foi digitado ou colado: maiúsculas ASCII, sem símbolos, no máximo 14, letra só até a 12ª posição (as duas últimas são números). O rótulo "CNPJ" só sai se houver `:` ou se o que sobra já formar um CNPJ completo (uma raiz pode começar com CNPJ). */
export function cnpjChars(v:string):string{
 const clean=(s:string)=>upperAscii(s).replace(/[^0-9A-Z]/g,'');
 let raw=clean(v);
 if(/^\s*CNPJ\s*:/i.test(v))raw=clean(v.replace(/^\s*CNPJ\s*:/i,''));
 else{const r=clean(v.replace(/^\s*CNPJ/i,''));if(/^[0-9A-Z]{12}\d{2}$/.test(r))raw=r;}
 let out='';
 for(const c of raw){if(out.length>=14)break;if(out.length>=12&&!/\d/.test(c))continue;out+=c;}
 return out;
}

/** Máscara enquanto digita (numérico ou alfanumérico): 12.ABC.345/01DE-35. */
export function maskCnpjInput(raw:string):string{
 return cnpjChars(raw).replace(/^(.{2})(.)/,'$1.$2').replace(/^(.{2}\..{3})(.)/,'$1.$2').replace(/^(.{2}\..{3}\..{3})(.)/,'$1/$2').replace(/^(.{2}\..{3}\..{3}\/.{4})(.)/,'$1-$2');
}

/** Posição do cursor no texto mascarado de `raw` quando, no texto cru, havia `caret` caracteres antes dele: fica depois do mesmo número de caracteres úteis (e passa os separadores seguintes se ainda vem caractere útil). */
export function cnpjCaret(raw:string,caret:number):number{
 const n=cnpjChars(raw.slice(0,caret)).length,m=maskCnpjInput(raw);
 if(n<=0)return 0;
 let seen=0,i=0;
 for(;i<m.length;i++)if(/[0-9A-Z]/.test(m[i])&&++seen===n)break;
 if(i>=m.length)return m.length;
 let j=i+1;
 while(j<m.length&&!/[0-9A-Z]/.test(m[j]))j++;
 return j<m.length?j:i+1;
}

/** Edição completa do campo: `prev` é o valor mascarado antes da tecla, `raw` o que o navegador deixou, `caret` a posição dele em `raw`. Apagar (`back`: Backspace, `forward`: Delete) que só levou um separador, sem mexer em caractere útil, apaga o caractere útil vizinho em vez de ficar preso no separador. */
export function cnpjEdit(prev:string,raw:string,caret:number,deleting:'back'|'forward'|null=null):{value:string;caret:number}{
 if(deleting&&cnpjChars(raw)===cnpjChars(prev)){
  const chars=cnpjChars(raw),n=cnpjChars(raw.slice(0,caret)).length,k=deleting==='back'?n-1:n;
  if(k>=0&&k<chars.length){
   const next=chars.slice(0,k)+chars.slice(k+1),v=maskCnpjInput(next);
   return {value:v,caret:cnpjCaret(next,k)};
  }
 }
 return {value:maskCnpjInput(raw),caret:cnpjCaret(raw,caret)};
}
