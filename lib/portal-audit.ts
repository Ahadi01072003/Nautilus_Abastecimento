import type {Executor} from './db';

export type AuditActor={kind:'membro'|'portal'|'sistema';id:string|null;name:string};

/** Linha na auditoria do portal (somente inclusão). Nunca receba senha, código, segredo ou token em before/after. */
export async function portalAudit(ex:Executor,actor:AuditActor,e:{orgId:string|null;entity:string;entityId:string;action:string;before?:unknown;after?:unknown;ip?:string|null}){
 const json=(v:unknown)=>v===undefined||v===null?null:JSON.stringify(v);
 await ex.run('INSERT INTO portal_audits(id,actor_kind,actor_id,actor_name,org_id,entity,entity_id,action,before,after,ip,created_at) VALUES(?,?,?,?,?,?,?,?,?::text::jsonb,?::text::jsonb,?,?)',
  crypto.randomUUID(),actor.kind,actor.id,actor.name,e.orgId,e.entity,e.entityId,e.action,json(e.before),json(e.after),e.ip??null,new Date().toISOString());
}
