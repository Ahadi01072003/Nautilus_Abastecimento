// Classes de cliente do Comercial (Spot, Recorrente, Fixo) e preços derivados do Spot. Regras puras, sem `db` em tempo de execução:
// usadas nas telas e no servidor. O SQL da migração 0044 (`round(x*0.9/1000.0)*1000`) tem de dar o mesmo resultado; o teste confere.
import {AppError} from './domain';

export type ClientClass='spot'|'recorrente'|'fixo';
/** Ordem de exibição. */
export const CLIENT_CLASSES:ClientClass[]=['spot','recorrente','fixo'];
export const CLASS_LABEL:Record<ClientClass,string>={spot:'Spot',recorrente:'Recorrente',fixo:'Fixo'};
/** Prioridade na fila (menor passa na frente): Fixo > Recorrente > Spot; o desempate é quem pediu primeiro. */
export const CLASS_RANK:Record<ClientClass,number>={fixo:0,recorrente:1,spot:2};
export const isClientClass=(v:unknown):v is ClientClass=>typeof v==='string'&&(CLIENT_CLASSES as string[]).includes(v);

export type PriceTriple={spotCents:number;recorrenteCents:number;fixoCents:number};

const MAX_CENTS=100000000;

/** Recorrente = Spot × 0,9 e Fixo = Spot × 0,8, na dezena de reais (múltiplo de 1000 centavos, meio para cima). Só aritmética inteira. */
export function derivedPrices(spotCents:number):{recorrenteCents:number;fixoCents:number}{
 return {recorrenteCents:Math.round(spotCents*9/10000)*1000,fixoCents:Math.round(spotCents*8/10000)*1000};
}

export const classPrice=(t:PriceTriple,c:ClientClass):number=>c==='fixo'?t.fixoCents:c==='recorrente'?t.recorrenteCents:t.spotCents;

/** Valida os três valores/hora (centavos inteiros de 0 a 100.000.000). */
export function priceTriple(input:{spotCents:unknown;recorrenteCents:unknown;fixoCents:unknown}):PriceTriple{
 const one=(v:unknown)=>{
  if(typeof v!=='number'||!Number.isInteger(v)||v<0||v>MAX_CENTS)throw new AppError('Valor por hora inválido.');
  return v;
 };
 return {spotCents:one(input.spotCents),recorrenteCents:one(input.recorrenteCents),fixoCents:one(input.fixoCents)};
}
