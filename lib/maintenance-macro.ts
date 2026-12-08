// Manutenção: tipo macro do tipo de equipamento (lista fixa, o usuário não edita), origem da corretiva e horas no
// formato pt-BR. Sem dependências de servidor: usado nas telas e no servidor.
import {AppError} from './domain';

export const MACRO_TYPES=['empilhadeira','guindaste_trelicado','guindaste_apoio','ponte_rolante','pemt','pta'] as const;
export type MacroType=typeof MACRO_TYPES[number];
export const MACRO_LABEL:Record<MacroType,string>={empilhadeira:'Empilhadeiras',guindaste_trelicado:'Guindastes treliçados',guindaste_apoio:'Guindastes de apoio',ponte_rolante:'Ponte rolante',pemt:'PEMT',pta:'PTA'};

/** Tipo macro enviado pela tela: vazio vira "sem tipo macro" (null); valor fora da lista é recusado. */
export function macroOf(v:unknown):MacroType|null{
 if(v===''||v==null)return null;
 if(typeof v!=='string'||!(MACRO_TYPES as readonly string[]).includes(v))throw new AppError('Tipo macro inválido.');
 return v as MacroType;
}

export type Origin='checklist'|'operacao'|'inspecao'|'outro';
export const ORIGIN_LABEL:Record<Origin,string>={checklist:'Checklist',operacao:'Falha na operação',inspecao:'Inspeção',outro:'Outro'};

const HOURS=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
/** Horas no formato pt-BR, com até 1 casa decimal: 1230 → "1.230"; 1230,5 → "1.230,5". */
export function fmtHours(v:number):string{return HOURS.format(v);}
