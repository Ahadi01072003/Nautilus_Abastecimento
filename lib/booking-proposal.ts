// Proposta por linha do Comercial: valida o que a tela manda (linhas, equipamentos incluídos, período proposto) e monta o plano de gravação.
// Nada aqui grava: `proposeBooking` aplica o plano na mesma transação do UPDATE do pedido.
import type {Executor} from './db';
import {AppError} from './domain';
import {MAX_UNITS,lineCents} from './booking-lines';
import {equipmentPriceFor} from './commercial-prices';
import {hourRange,bookingWindow} from './berths';

const MAX_CENTS=100_000_000_000;
export const CHANGED='Este pedido mudou. Atualize a tela.';
const BAD_LINES='Linhas da proposta inválidas.';
const NO_EQUIPMENT='Equipamento indisponível. Escolha outro tipo.';
const asObject=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;

/** Linha como a tela manda: só `id` e `included` são conferidos aqui; o resto, depois, conforme o tipo da linha. */
export type ProposalLineInput={id:string;included:boolean;quantity:unknown;hours:unknown;cents:unknown};
export type ProposalAddedInput={typeId:string;quantity:unknown;hours:unknown;cents:unknown};

export function parseProposalLines(v:unknown):ProposalLineInput[]{
 if(!Array.isArray(v)||v.length>100)throw new AppError(BAD_LINES);
 return v.map(item=>{
  const o=asObject(item);
  if(!o||typeof o.id!=='string'||!o.id||o.id.length>100||typeof o.included!=='boolean')throw new AppError(BAD_LINES);
  return {id:o.id,included:o.included,quantity:o.quantity,hours:o.hours,cents:o.cents};
 });
}

/** Equipamentos que o Comercial inclui (tipo que o cliente não pediu). Ausente = nenhum. */
export function parseProposalAdded(v:unknown):ProposalAddedInput[]{
 if(v===undefined||v===null)return [];
 if(!Array.isArray(v)||v.length>50)throw new AppError(BAD_LINES);
 return v.map(item=>{
  const o=asObject(item);
  if(!o||typeof o.typeId!=='string'||!o.typeId||o.typeId.length>100)throw new AppError(NO_EQUIPMENT);
  return {typeId:o.typeId,quantity:o.quantity,hours:o.hours,cents:o.cents};
 });
}

/** Período proposto: nulo (ausente, nulo ou igual ao atual) ou hora cheia, a partir de agora e dentro do horizonte, como no envio do pedido. */
export function parseProposalPeriod(v:unknown,currentStartsAt:string,currentEndsAt:string,nowMs:number):{starts:Date;ends:Date;hours:number}|null{
 if(v===undefined||v===null)return null;
 const o=asObject(v);
 if(!o)throw new AppError('Período inválido.');
 const r=hourRange(o.startsAt as string,o.endsAt as string);
 if(r.starts.valueOf()===Date.parse(currentStartsAt)&&r.ends.valueOf()===Date.parse(currentEndsAt))return null;
 const win=bookingWindow(nowMs);
 if(r.starts.valueOf()<win.from||r.ends.valueOf()>win.until)throw new AppError('Escolha um período a partir da próxima hora e em até 90 dias.');
 return r;
}

function centsOf(v:unknown):number{
 if(typeof v!=='number'||!Number.isInteger(v)||v<0)throw new AppError('Valor da linha inválido.');
 if(v>MAX_CENTS)throw new AppError('Valor muito alto: confira quantidade e horas.');
 return v;
}
function unitsOf(v:unknown):number{
 if(typeof v!=='number'||!Number.isInteger(v)||v<1||v>MAX_UNITS)throw new AppError(`Quantidade inválida: de 1 a ${MAX_UNITS}.`);
 return v;
}
function hoursOf(v:unknown,periodHours:number):number{
 if(typeof v!=='number'||!Number.isInteger(v)||v<1||v>periodHours)throw new AppError('Horas de uso inválidas: de 1 até as horas do período.');
 return v;
}

export type CurrentLine={id:string;kind:'servico'|'equipamento';origin:'cliente'|'comercial';equipment_type_id:string|null};
export type ProposalPlan={
 /** Linhas que ficam na proposta, com os valores propostos. */
 keep:{id:string;quantity:number;hours:number;cents:number}[];
 /** Linhas do cliente que saem da proposta (ficam no pedido com in_proposal=0). */
 exclude:string[];
 /** Linhas incluídas antes pelo Comercial que saem: são apagadas. */
 remove:string[];
 /** Linhas novas (origem Comercial), com o valor/hora de hoje do cliente. */
 add:{typeId:string;quantity:number;hours:number;hourlyCents:number;source:'classe'|'especial';computedCents:number;cents:number}[];
};

/** Confere as linhas enviadas contra as atuais do pedido e valida cada uma (limites, serviço sempre dentro, um tipo por linha).
 * Linha desconhecida, de outro pedido, repetida ou faltando = 409 (a tela está velha). Serviço: quantidade 1 e as horas do período, o que a tela mandar é ignorado. */
export async function planProposal(tx:Executor,orgId:string,current:CurrentLine[],periodHours:number,lines:ProposalLineInput[],added:ProposalAddedInput[]):Promise<ProposalPlan>{
 if(lines.length!==current.length||new Set(lines.map(l=>l.id)).size!==lines.length)throw new AppError(CHANGED,409);
 const byId=new Map(lines.map(l=>[l.id,l]));
 if(!current.every(c=>byId.has(c.id)))throw new AppError(CHANGED,409);
 const plan:ProposalPlan={keep:[],exclude:[],remove:[],add:[]};
 let total=0;
 for(const c of current){
  const l=byId.get(c.id)!;
  if(c.kind==='servico'){
   if(!l.included)throw new AppError('O serviço não sai da proposta.');
   const cents=centsOf(l.cents);
   plan.keep.push({id:c.id,quantity:1,hours:periodHours,cents});total+=cents;
  }else if(!l.included){
   (c.origin==='comercial'?plan.remove:plan.exclude).push(c.id);
  }else{
   const quantity=unitsOf(l.quantity),hours=hoursOf(l.hours,periodHours),cents=centsOf(l.cents);
   plan.keep.push({id:c.id,quantity,hours,cents});total+=cents;
  }
 }
 const types=new Set(current.map(c=>c.equipment_type_id).filter((t):t is string=>!!t));
 for(const a of added){
  if(types.has(a.typeId))throw new AppError('Esse tipo já está no pedido: use a linha dele.');
  types.add(a.typeId);
  const quantity=unitsOf(a.quantity),hours=hoursOf(a.hours,periodHours),cents=centsOf(a.cents);
  const price=await equipmentPriceFor(tx,orgId,a.typeId);
  if(!price)throw new AppError(NO_EQUIPMENT);
  plan.add.push({typeId:a.typeId,quantity,hours,hourlyCents:price.hourlyCents,source:price.source,computedCents:lineCents(quantity,hours,price.hourlyCents),cents});
  total+=cents;
 }
 if(total>MAX_CENTS)throw new AppError('Valor muito alto: confira quantidade e horas.');
 return plan;
}
