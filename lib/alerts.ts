// Notificações: grava o aviso e os destinatários na mesma transação da ação (`emitAlert`) e serve o sino
// (lista, consulta de novos, marcar como lido). O acesso é reconferido a cada leitura (cadastro atual), nunca só na emissão.
import {AppError} from './domain';
import {db,type Executor,type Row} from './db';
import {loadAccess,effectiveCaps,requireProfile,profiles,type Member,type Profile} from './permissions';
import {audit} from './registry';
import {ALERT_TYPES,cleanTypes,targetFor,effectiveTypes,type AlertType,type AlertSeverity,type AlertModule,type AlertRefs,type AlertLink} from './alert-types';

export type AlertInput={type:AlertType;dedupeKey:string;title:string;detail?:string;refs?:AlertRefs;orgId?:string|null;actorId?:string|null;at?:string};
export type AlertItem={id:string;type:AlertType;severity:AlertSeverity;module:AlertModule;title:string;detail:string;createdAt:string;read:boolean;link:AlertLink};
export type AlertFeed={unread:number;items:AlertItem[];cursor:string};
const KEEP_DAYS=90,POLL_MAX=10,LIST_MAX=50,READ_MAX=200;

const cut=(s:string,max:number)=>s.length>max?s.slice(0,max-1)+'…':s;
/** Escopo de organizações: aviso sem organização, ou pessoa sem escopo, vale para todos. */
const inScope=(orgId:string|null,scope:string[]|null|undefined)=>!orgId||!scope?.length||scope.includes(orgId);

/** Grava o aviso e um recibo por destinatário. Devolve o id, ou `null` se a `dedupeKey` já existia. */
export async function emitAlert(tx:Executor,input:AlertInput):Promise<string|null>{
 const id=crypto.randomUUID(),at=input.at||new Date().toISOString(),refs=input.refs||{};
 const row=await tx.first<{id:string}>('INSERT INTO alerts(id,type,severity,title,detail,refs,org_id,dedupe_key,actor_id,created_at) VALUES(?,?,?,?,?,?::text::jsonb,?,?,?,?) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id',
  id,input.type,ALERT_TYPES[input.type].severity,cut(input.title,160),cut(input.detail||'',240),JSON.stringify(refs),input.orgId??null,input.dedupeKey,input.actorId??null,at);
 if(!row)return null;
 const members=await tx.all<Row>('SELECT id,profile,capabilities,org_scope,alert_types FROM members WHERE active=1');
 const defaults=new Map((await tx.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults')).map(d=>[d.profile,d.types]));
 const to=members.filter(m=>m.id!==input.actorId
  &&effectiveTypes(m.alert_types,defaults.get(m.profile)||[]).includes(input.type)
  &&inScope(input.orgId??null,m.org_scope)
  &&targetFor(input.type,{id:m.id,profile:m.profile,name:'',capabilities:effectiveCaps(m.profile,m.capabilities),org_scope:m.org_scope||[]} as Member,refs)!==null).map(m=>m.id);
 if(to.length)await tx.run('INSERT INTO alert_receipts(alert_id,member_id,created_at) SELECT ?,unnest(?::text[]),?',id,to,at);
 return id;
}

/** Avisos que a pessoa ainda pode ver hoje (acesso e escopo atuais), do mais novo ao mais antigo. Só colunas leves: texto e refs vêm depois, só da página (`build`). */
async function visible(member:Member){
 const me=await loadAccess(member) as Member&{org_scope:string[]};
 const since=new Date(Date.now()-KEEP_DAYS*86400000).toISOString();
 const rows=await db().all<Row>('SELECT a.id,a.type,a.org_id,r.created_at,r.read_at FROM alert_receipts r JOIN alerts a ON a.id=r.alert_id WHERE r.member_id=? AND r.created_at>=?',me.id,since);
 // Ordem em JS (mesma comparação do cursor), não na collation do banco. As refs só mudam o link, não a decisão de ver.
 return {me,rows:rows.sort((x,y)=>cursorOf(y)<cursorOf(x)?-1:1).filter(r=>r.type in ALERT_TYPES&&inScope(r.org_id,me.org_scope)&&targetFor(r.type,me,{})!==null)};
}
const cursorOf=(r:Row)=>r.created_at+'|'+r.id;

/** Monta os itens da página (linhas leves); título, detalhe e refs vêm numa consulta só. NC crítica e equipamento liberado sem registro apontam a corretiva do impedimento (outra consulta). */
async function build(me:Member,light:Row[]):Promise<AlertItem[]>{
 if(!light.length)return [];
 const full=new Map((await db().all<Row>('SELECT id,severity,title,detail,refs FROM alerts WHERE id=ANY(?::text[])',light.map(r=>r.id))).map(a=>[a.id,a]));
 const rows=light.map(r=>({...r,...full.get(r.id)}));
 const imps=[...new Set(rows.filter(r=>!r.refs?.registro&&r.refs?.impediment&&['nc_critica','equipamento_liberado'].includes(r.type)).map(r=>r.refs.impediment as string))];
 const byImp=new Map<string,string>();
 if(imps.length)for(const x of await db().all<{id:string;impediment_id:string}>("SELECT id,impediment_id FROM maintenance_records WHERE kind='corretiva' AND impediment_id=ANY(?::text[]) ORDER BY created_at DESC",imps))if(!byImp.has(x.impediment_id))byImp.set(x.impediment_id,x.id);
 return rows.map(r=>{
  const refs:AlertRefs={...r.refs};if(!refs.registro&&refs.impediment&&byImp.has(refs.impediment))refs.registro=byImp.get(refs.impediment);
  const t=ALERT_TYPES[r.type as AlertType];
  return {id:r.id,type:r.type,severity:r.severity,module:t.module,title:r.title,detail:r.detail,createdAt:r.created_at,read:!!r.read_at,link:targetFor(r.type,me,refs)!};
 });
}

const OVERLAP_MS=60000;
/**
 * Sem cursor (`null`): só o contador e o cursor do aviso mais novo (`''` se não há nenhum).
 * Com cursor (inclusive `''`, em que tudo o que existe é novo): os 10 avisos MAIS NOVOS com (created_at, id) acima do
 * cursor recuado 60 s, do mais antigo ao mais novo, e o cursor do mais novo devolvido (ou o mesmo, se nada vier).
 * A sobreposição de 60 s cobre transações que confirmam depois de outra mais nova; a tela descarta os ids já mostrados.
 */
export async function pollAlerts(member:Member,afterCursor:string|null):Promise<AlertFeed>{
 const {me,rows}=await visible(member),unread=rows.filter(r=>!r.read_at).length;
 if(afterCursor===null)return {unread,items:[],cursor:rows[0]?cursorOf(rows[0]):''};
 const ms=Date.parse(afterCursor.split('|')[0]),floor=Number.isNaN(ms)?afterCursor:new Date(ms-OVERLAP_MS).toISOString()+'|';
 const news=rows.filter(r=>cursorOf(r)>floor).slice(0,POLL_MAX).reverse();
 return {unread,items:await build(me,news),cursor:news.length?cursorOf(news[news.length-1]):afterCursor};
}
/** Os 50 mais recentes, do mais novo ao mais antigo. */
export async function listAlerts(member:Member):Promise<AlertFeed>{
 const {me,rows}=await visible(member);
 return {unread:rows.filter(r=>!r.read_at).length,items:await build(me,rows.slice(0,LIST_MAX)),cursor:rows[0]?cursorOf(rows[0]):''};
}
/** Marca como lidos só os recibos da própria pessoa; ids de outras pessoas ou inexistentes são ignorados. */
export async function markAlertsRead(member:Member,body:Row):Promise<{ok:true;unread:number}>{
 const now=new Date().toISOString();
 if(body.all===true)await db().run('UPDATE alert_receipts SET read_at=? WHERE member_id=? AND read_at IS NULL',now,member.id);
 else{
  const ids=body.ids;
  if(!Array.isArray(ids)||ids.length>READ_MAX||!ids.every(i=>typeof i==='string'))throw new AppError('Lista de avisos inválida.');
  if(ids.length)await db().run('UPDATE alert_receipts SET read_at=? WHERE member_id=? AND read_at IS NULL AND alert_id=ANY(?::text[])',now,member.id,ids);
 }
 return {ok:true,unread:(await visible(member)).rows.filter(r=>!r.read_at).length};
}

/** Padrão de tipos de cada perfil (sem perfil gravado = nada) e quantos ativos o seguem (`alert_types` nulo). Sem checagem de acesso: quem chama decide. */
export async function readProfileDefaults(){
 const defaults=Object.fromEntries(profiles.map(p=>[p,[] as AlertType[]])) as Record<Profile,AlertType[]>;
 const followers=Object.fromEntries(profiles.map(p=>[p,0])) as Record<Profile,number>;
 for(const d of await db().all<{profile:Profile;types:string[]}>('SELECT profile,types FROM alert_profile_defaults'))if(d.profile in defaults)defaults[d.profile]=effectiveTypes(d.types,[]);
 for(const f of await db().all<{profile:Profile;n:number}>('SELECT profile,count(*)::int n FROM members WHERE active=1 AND alert_types IS NULL GROUP BY profile'))if(f.profile in followers)followers[f.profile]=f.n;
 return {defaults,followers};
}
/** Só a Gestão. */
export async function profileDefaults(a:Member){requireProfile(a,['manager']);return readProfileDefaults();}
/** Só a Gestão: grava o padrão do perfil; quem não foi personalizado acompanha na próxima emissão. */
export async function saveProfileDefaults(a:Member,body:Row):Promise<{ok:true}>{
 requireProfile(a,['manager']);
 if(!profiles.includes(body.profile))throw new AppError('Perfil inválido.');
 const profile=body.profile as Profile,types=cleanTypes(body.types);
 if(!types)throw new AppError('Tipo de notificação inválido.');
 await db().tx(async tx=>{
  const old=await tx.first<{types:string[]}>('SELECT types FROM alert_profile_defaults WHERE profile=? FOR UPDATE',profile);
  await tx.run('INSERT INTO alert_profile_defaults(profile,types,updated_at,updated_by) VALUES(?,?::text[],?,?) ON CONFLICT (profile) DO UPDATE SET types=EXCLUDED.types,updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by',profile,types,new Date().toISOString(),a.id);
  await audit(tx,a,'Notificações do perfil atualizadas',profile,{profile,before:old?.types??[],after:types});
 });
 return {ok:true};
}
