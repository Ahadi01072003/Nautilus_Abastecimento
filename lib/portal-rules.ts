import {AppError,email} from './domain';

/** IMO opcional: vazio vira null; com valor, 7 dígitos e o último é a soma dos 6 primeiros ponderados por 7..2, módulo 10. */
export function imo(value:unknown):string|null{
 const bad='IMO inválido: confira os 7 dígitos.';
 const s=String(value??'').trim().replace(/^imo\s*/i,'');
 if(!s)return null;
 if(!/^\d{7}$/.test(s))throw new AppError(bad);
 const sum=[...s.slice(0,6)].reduce((a,d,i)=>a+Number(d)*(7-i),0);
 if(sum%10!==Number(s[6]))throw new AppError(bad);
 return s;
}
export const normalizeEmail=(value:unknown):string=>email(String(value??'').trim().toLowerCase());
