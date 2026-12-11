// Envio do pedido livre: validação do que o cliente manda (responsável a bordo, equipamentos) e cálculo das linhas.
// Quem chama valida tudo isto antes de reservar o número da OS: envio recusado não gasta número.
import type {Executor} from './db';
import {AppError,text} from './domain';
import {MAX_UNITS,lineCents} from './booking-lines';
import {equipmentPriceFor} from './commercial-prices';

const MAX_CENTS=100_000_000_000;
const NO_EQUIPMENT='Equipamento indisponível. Escolha outro tipo.';
const NO_ONBOARD='Informe o nome e o telefone do responsável a bordo.';
const BAD_PHONE='Telefone do responsável inválido.';
const asObject=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;

/** Responsável a bordo: nome (até 120) e telefone com 8 a 20 dígitos (máscara livre); o telefone é guardado aparado, como digitado. */
export function parseOnboard(v:unknown):{name:string;phone:string}{
 const o=asObject(v);
 if(!o||typeof o.name!=='string'||typeof o.phone!=='string')throw new AppError(NO_ONBOARD);
 const name=text(o.name,120),phone=o.phone.trim();
 if(!name||!phone)throw new AppError(NO_ONBOARD);
 const digits=phone.replace(/\D/g,'').length;
 if(phone.length>40||!/^[\d\s()+.\-]+$/.test(phone)||digits<8||digits>20)throw new AppError(BAD_PHONE);
 return {name,phone};
}

export type EquipmentRequest={typeId:string;quantity:number;hours:number};

/** Equipamentos pedidos: ausente = nenhum. Quantidade de 1 a MAX_UNITS, horas de 1 até as do período, um tipo por linha. */
export function parseEquipment(v:unknown,periodHours:number):EquipmentRequest[]{
 if(v===undefined||v===null)return [];
 if(!Array.isArray(v)||v.length>50)throw new AppError(NO_EQUIPMENT);
 const seen=new Set<string>(),out:EquipmentRequest[]=[];
 for(const item of v){
  const o=asObject(item);
  if(!o||typeof o.typeId!=='string'||!o.typeId||o.typeId.length>100)throw new AppError(NO_EQUIPMENT);
  const {quantity,hours}=o;
  if(typeof quantity!=='number'||!Number.isInteger(quantity)||quantity<1||quantity>MAX_UNITS)throw new AppError(`Quantidade inválida: de 1 a ${MAX_UNITS}.`);
  if(typeof hours!=='number'||!Number.isInteger(hours)||hours<1||hours>periodHours)throw new AppError('Horas de uso inválidas: de 1 até as horas do período.');
  if(seen.has(o.typeId))throw new AppError('Cada tipo de equipamento entra uma vez só. Ajuste a quantidade.');
  seen.add(o.typeId);
  out.push({typeId:o.typeId,quantity,hours});
 }
 return out;
}

export type PricedLine={kind:'servico'|'equipamento';typeId:string|null;quantity:number;hours:number;hourlyCents:number;source:'classe'|'especial';cents:number};

/** Linhas do pedido com o valor/hora de hoje do cliente: a do serviço primeiro (quantidade 1, horas do período), depois os equipamentos na ordem pedida.
 * Tipo inexistente, inativo ou sem preço, e valor acima do limite (linha ou total), recusam. */
export async function priceLines(tx:Executor,orgId:string,service:{hourlyCents:number;source:'classe'|'especial'},periodHours:number,equipment:EquipmentRequest[]):Promise<{lines:PricedLine[];total:number}>{
 const lines:PricedLine[]=[{kind:'servico',typeId:null,quantity:1,hours:periodHours,hourlyCents:service.hourlyCents,source:service.source,cents:lineCents(1,periodHours,service.hourlyCents)}];
 for(const e of equipment){
  const price=await equipmentPriceFor(tx,orgId,e.typeId);
  if(!price)throw new AppError(NO_EQUIPMENT);
  lines.push({kind:'equipamento',typeId:e.typeId,quantity:e.quantity,hours:e.hours,hourlyCents:price.hourlyCents,source:price.source,cents:lineCents(e.quantity,e.hours,price.hourlyCents)});
 }
 const total=lines.reduce((a,l)=>a+l.cents,0);
 if(total>MAX_CENTS)throw new AppError('Valor muito alto: confira quantidade e horas.');
 return {lines,total};
}
