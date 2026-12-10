import {AppError} from './domain';
import {db} from './db';
import {effectiveCaps,isManager,type Capability,type Member,type Profile} from './access';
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
/** Cadastro atual (perfil, acessos e escopo), sem exigir um acesso específico. */
export async function loadAccess(a:Member){
 const current=await db().first('SELECT profile,active,capabilities,org_scope,planning_bars FROM members WHERE id=?',a.id);
 if(!current?.active)throw new AppError('Seu acesso mudou. Atualize a tela.',403);
 // Capacidades efetivas: o módulo principal do perfil já vem incluído.
 return {...a,profile:current.profile,capabilities:effectiveCaps(current.profile,current.capabilities),org_scope:current.org_scope||[],planning_bars:current.planning_bars||[]} as Member&{capabilities:string[],org_scope:string[],planning_bars:string[]};
}
