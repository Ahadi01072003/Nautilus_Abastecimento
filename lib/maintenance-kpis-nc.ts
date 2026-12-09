// Manutenção · Indicadores: principais não conformidades da frota (seção 7.5 do desenho). Puro e sem banco, seguro para a tela:
// soma as linhas (equipamento × item) do filtro por tipo macro e item, e devolve as mais frequentes.
import type {MacroType} from './maintenance-macro';

/** Linha do servidor: um item de checklist de um equipamento no período, com as corretivas ligadas à pergunta. */
export type NcInput={equipmentId:string,itemKey:string,itemText:string,critical:boolean,nc:number,answered:number,correctives:number,valueCents:number};
/** Equipamento do filtro atual: só os dele entram. */
export type NcEquipment={id:string,tag:string,macro:MacroType|null};
export type NcView={key:string,text:string,critical:boolean,nc:number,answered:number,correctives:number,valueCents:number,tags:string[]};

/** Soma as linhas dos equipamentos do filtro por (tipo macro, item) e devolve as 6 com mais não conformidades. Equipamento fora do
 * filtro não entra. A corretiva ligada de um equipamento sem NC no período soma no item (o valor é do item); o grupo só aparece com NC. */
export function ncTop(ncs:NcInput[],equipment:NcEquipment[],limit=6):NcView[]{
 const eq=new Map(equipment.map(e=>[e.id,e]));
 const by=new Map<string,NcView&{tagSet:Set<string>}>();
 for(const n of ncs){
  const e=eq.get(n.equipmentId);if(!e)continue;
  const k=`${e.macro??''}\u0000${n.itemKey}`;
  let v=by.get(k);
  if(!v){v={key:k,text:n.itemText,critical:false,nc:0,answered:0,correctives:0,valueCents:0,tags:[],tagSet:new Set()};by.set(k,v);}
  v.nc+=n.nc;v.answered+=n.answered;v.correctives+=n.correctives;v.valueCents+=n.valueCents;v.critical=v.critical||n.critical;
  if(n.nc>0)v.tagSet.add(e.tag);
 }
 return [...by.values()].filter(v=>v.nc>0).map(({tagSet,...v})=>({...v,tags:[...tagSet]}))
  .sort((a,b)=>b.nc-a.nc||b.valueCents-a.valueCents||a.text.localeCompare(b.text,'pt-BR')).slice(0,limit);
}
