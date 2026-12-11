// Pedido livre do portal: regras puras das linhas (serviço + equipamentos) e dos documentos do serviço. Sem banco: servidor e telas.
import {AppError} from './domain';
import {jornadaHours} from './maintenance-jornada';
import type {Jornada} from './maintenance-jornada';

export const MAX_UNITS=10;
export const MAX_DOCS=20;
const MAX_CENTS=100_000_000_000;
const HOUR=3600000;

/** 409 do envio quando a lista de documentos do serviço mudou depois de o cliente marcar o ciente (a mesma frase que a tela confere). */
export const DOCS_CHANGED='A documentação deste serviço mudou. Confira e marque de novo.';
/** Para onde vai a falha do envio do pedido: 'docs' (só o 409 da documentação: desmarca o ciente e recarrega o serviço) ou 'error' (qualquer outra,
 * inclusive o 409 de embarcação repetida: a mensagem aparece junto do botão de enviar). */
export const submitFailure=(status:number|null|undefined,message:string):'docs'|'error'=>status===409&&message===DOCS_CHANGED?'docs':'error';

export type ServiceDocument={name:string;description:string};

/** Lista de documentos vinda de fora (corpo de requisição): array de {name,description}, espaços das pontas tirados. */
export function normalizeDocuments(v:unknown):ServiceDocument[]{
 if(!Array.isArray(v))throw new AppError('Documentos inválidos.');
 if(v.length>MAX_DOCS)throw new AppError(`Até ${MAX_DOCS} documentos por serviço.`);
 return v.map(item=>{
  if(typeof item!=='object'||item===null||Array.isArray(item))throw new AppError('Documentos inválidos.');
  const o=item as Record<string,unknown>;
  if(o.name!==undefined&&typeof o.name!=='string'||o.description!==undefined&&typeof o.description!=='string')throw new AppError('Documentos inválidos.');
  const name=((o.name as string|undefined)??'').trim(),description=((o.description as string|undefined)??'').trim();
  if(!name)throw new AppError('Informe o nome de cada documento.');
  if(name.length>120||description.length>300)throw new AppError('Documento com texto longo demais.');
  return {name,description};
 });
}

/** Valor da linha em centavos: quantidade × horas por unidade × valor/hora. */
export function lineCents(quantity:number,hours:number,hourlyCents:number):number{
 const c=quantity*hours*hourlyCents;
 if(!Number.isSafeInteger(c)||c>MAX_CENTS)throw new AppError('Valor muito alto: confira quantidade e horas.');
 return c;
}

/** Horas cheias do período (ISO). */
export function periodHoursOf(startsAt:string,endsAt:string):number{
 return Math.round((Date.parse(endsAt)-Date.parse(startsAt))/HOUR);
}

/** Horas sugeridas de equipamento: as do período dentro da jornada (arredondadas para baixo); se der 0, as do período; mínimo 1. */
export function suggestedHours(startsAt:string,endsAt:string,j:Jornada):number{
 const inside=Math.floor(jornadaHours(Date.parse(startsAt),Date.parse(endsAt),j));
 return Math.max(1,inside>0?inside:periodHoursOf(startsAt,endsAt));
}

/** Dica do que falta para enviar o pedido livre, com o verbo certo por item. Vazia quando nada falta. */
export function sendHint(m:{choose:readonly string[];onboard:boolean;ack:boolean}):string{
  const parts=[...(m.choose.length?[`escolha ${joinList(m.choose)}`]:[]),...(m.onboard?['informe o responsável a bordo']:[]),...(m.ack?['marque o ciente da documentação']:[])];
  return parts.length?`Para enviar, ${joinList(parts)}.`:'';
}
const joinList=(xs:readonly string[])=>xs.length<2?xs.join(''):`${xs.slice(0,-1).join(', ')} e ${xs[xs.length-1]}`;
