// Regras de acesso puras (sem banco): usadas pelo servidor e pelas telas. `lib/permissions.ts` reexporta tudo isto e
// acrescenta as conferências que consultam o cadastro atual. O catálogo de telas e o padrão por perfil ficam em
// `lib/screens.ts` (também puro).
import {effectiveCaps,visibleScreens,internalViewer,PROFILE_MODULE as SCREEN_PROFILE_MODULE} from './screens';
export {effectiveCaps};

/** Perfil do usuário: define o módulo principal. O gestor tem todos os módulos. */
export type Profile='fueler'|'planner'|'operator'|'maintainer'|'almoxarife'|'manager';
/** Acessos adicionais (outros módulos), acumuláveis com o módulo principal do perfil. */
export type Capability='abastecimento'|'planejamento'|'operacao'|'manutencao'|'cadastros'|'acompanhamento'|'financeiro'|'ferramentaria'|'comercial';
export const capabilities:Capability[]=['abastecimento','planejamento','operacao','manutencao','cadastros','acompanhamento','financeiro','ferramentaria','comercial'];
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
/** Comercial: gestor ou quem tem o acesso `comercial` (acesso único: pedidos, berços, serviços e clientes do portal). */
export function canCommercial(a:Member){return has(a,'comercial');}
/** Acompanhamento interno: sem Operação, Manutenção nem gestão e com o escopo de organizações conhecido e vazio. Só
 * consulta os checklists do equipamento. Escopo desconhecido (membro sem `org_scope`) não libera. */
export function isInternalViewer(a:Member){return internalViewer(a.profile,effectiveCaps(a.profile,a.capabilities),a.org_scope);}
/** Telas liberadas: o padrão do perfil (módulo principal e módulos dos acessos adicionais) sem as telas
 * retiradas da pessoa; o gestor vê todas. Painel central sempre; Exportação quando há conjunto a
 * exportar. A regra fica em lib/screens.ts; o servidor revalida cada consulta e comando por tela. */
export function modules(a:Member){
 return visibleScreens(a.profile,effectiveCaps(a.profile,a.capabilities),isManager(a)?[]:a.hidden_screens,Array.isArray(a.org_scope)?a.org_scope as string[]:null);
}
/** Pode consultar OS lançadas (respeitando o escopo de organizações). */
export function canSeeOrders(a:Member){return has(a,'planejamento')||has(a,'acompanhamento')||has(a,'operacao');}
