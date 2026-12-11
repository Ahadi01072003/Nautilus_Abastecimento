import {AppError} from './domain';
import {db} from './db';
import {effectiveCaps,isManager,modules,type Capability,type Member,type Profile} from './access';
export * from './access';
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
 const current=await db().first("SELECT m.profile,m.active,m.capabilities,m.org_scope,m.planning_bars,to_jsonb(m)->'hidden_screens' hidden_screens FROM members m WHERE m.id=?",a.id);
 if(!current?.active)throw new AppError('Seu acesso mudou. Atualize a tela.',403);
 // Capacidades efetivas: o módulo principal do perfil já vem incluído.
 return {...a,profile:current.profile,capabilities:effectiveCaps(current.profile,current.capabilities),org_scope:current.org_scope||[],planning_bars:current.planning_bars||[],hidden_screens:current.profile==='manager'?[]:current.hidden_screens||[]} as Member&{capabilities:string[],org_scope:string[],planning_bars:string[],hidden_screens:string[]};
}
/** A pessoa (com o cadastro já lido) vê a tela? O gestor vê todas. */
export function hasScreen(a:Member,id:string){return isManager(a)||modules(a).includes(id);}
/** Basta uma das telas. Relê o cadastro: telas retiradas valem na hora, sem derrubar a sessão. */
export async function requireScreen(a:Member,ids:readonly string[]){
 const current=await loadAccess(a);
 if(!isManager(current)&&!ids.some(id=>modules(current).includes(id)))throw new AppError('Seu acesso não inclui esta tela.',403,'FORBIDDEN_SCREEN');
 return current;
}
