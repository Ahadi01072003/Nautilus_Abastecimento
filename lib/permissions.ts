import {AppError} from './domain';
import {db} from './db';
import {effectiveCaps,visibleScreens,PROFILE_MODULE as SCREEN_PROFILE_MODULE} from './screens';
export {effectiveCaps};

/** Perfil do usuário: define o módulo principal. O gestor tem todos os módulos. */
export type Profile='fueler'|'planner'|'operator'|'maintainer'|'almoxarife'|'manager';
/** Acessos adicionais (outros módulos), acumuláveis com o módulo principal do perfil. */
export type Capability='abastecimento'|'planejamento'|'operacao'|'manutencao'|'cadastros'|'acompanhamento'|'financeiro'|'ferramentaria'|'avaliacoes';
export const capabilities:Capability[]=['abastecimento','planejamento','operacao','manutencao','cadastros','acompanhamento','financeiro','ferramentaria','avaliacoes'];
export type Member={id:string;profile:Profile;active?:number|boolean;name:string;capabilities?:string[];hidden_screens?:string[];[key:string]:unknown};
export const profiles:Profile[]=['fueler','planner','operator','maintainer','almoxarife','manager'];
/** Módulo principal concedido por cada perfil (não precisa ser marcado nos acessos adicionais). */
export const PROFILE_MODULE:Record<Exclude<Profile,'manager'>,Capability>=SCREEN_PROFILE_MODULE;
export function isManager(a:Member){return a.profile==='manager';}
export function has(a:Member,c:Capability){return isManager(a)||effectiveCaps(a.profile,a.capabilities).includes(c);}
/** Abastecimento: solicitar é de quem tem o módulo; agendar é do planejador com o módulo; registrar é do abastecedor. */
export function canRequest(a:Member){return has(a,'abastecimento');}
export function canPlan(a:Member){return isManager(a)||(a.profile==='planner'&&has(a,'abastecimento'));}
export function canRecord(a:Member){return a.profile==='fueler'||isManager(a);}
/** Cancelar OS: só perfil Planejador ou Gestão (acesso adicional ao Planejamento não basta). */
export function canCancelOrders(a:Member){return a.profile==='planner'||isManager(a);}
export function requireProfile(a:Member,allowed:Profile[]){if(!allowed.includes(a.profile))throw new AppError('Seu perfil não permite esta ação.',403);}
/** Reconfere no cadastro atual (não na sessão): revogações valem na hora. */
export async function requireCapability(a:Member,c:Capability){
 return requireAny(a,[c]);
}
/** Basta um dos acessos. Devolve o cadastro atual, com o escopo de organizações. */
export async function requireAny(a:Member,list:Capability[]){
 const current=await loadAccess(a);
 if(!isManager(current)&&!list.some(c=>current.capabilities.includes(c)))throw new AppError('Seu acesso não permite esta ação.',403,'FORBIDDEN');
 return current;
}
/** Cadastro atual (perfil, acessos, escopo e telas retiradas), sem exigir um acesso específico. */
export async function loadAccess(a:Member){
 // to_jsonb: sem a coluna hidden_screens (migração 0046 ainda não aplicada) a leitura dá nulo e vale "nenhuma tela retirada".
 const current=await db().first("SELECT m.profile,m.active,m.capabilities,m.org_scope,to_jsonb(m)->'hidden_screens' hidden_screens FROM members m WHERE m.id=?",a.id);
 if(!current?.active)throw new AppError('Seu acesso mudou. Atualize a tela.',403);
 // Capacidades efetivas: o módulo principal do perfil já vem incluído.
 return {...a,profile:current.profile,capabilities:effectiveCaps(current.profile,current.capabilities),org_scope:current.org_scope||[],hidden_screens:current.profile==='manager'?[]:current.hidden_screens||[]} as Member&{capabilities:string[],org_scope:string[],hidden_screens:string[]};
}
/** A pessoa (com o cadastro já lido) vê a tela? O gestor vê todas. */
export function hasScreen(a:Member,id:string){return isManager(a)||modules(a).includes(id);}
/** Basta uma das telas. Relê o cadastro: telas retiradas valem na hora, sem derrubar a sessão. */
export async function requireScreen(a:Member,ids:readonly string[]){
 const current=await loadAccess(a);
 if(!isManager(current)&&!ids.some(id=>modules(current).includes(id)))throw new AppError('Seu acesso não inclui esta tela.',403,'FORBIDDEN_SCREEN');
 return current;
}
/** Telas liberadas: o padrão do perfil (módulo principal e módulos dos acessos adicionais) sem as telas
 * retiradas da pessoa; o gestor vê todas. Painel central sempre; Exportação quando há conjunto a
 * exportar. A regra fica em lib/screens.ts; o servidor revalida cada consulta e comando por tela. */
export function modules(a:Member){
 return visibleScreens(a.profile,effectiveCaps(a.profile,a.capabilities),isManager(a)?[]:a.hidden_screens);
}
/** Pode consultar OS lançadas (respeitando o escopo de organizações). */
export function canSeeOrders(a:Member){return has(a,'planejamento')||has(a,'acompanhamento')||has(a,'operacao');}
