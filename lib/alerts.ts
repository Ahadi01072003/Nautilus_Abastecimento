// Notificações: grava o aviso e os destinatários na mesma transação da ação (`emitAlert`) e serve o sino
// (lista, consulta de novos, marcar como lido). O acesso é reconferido a cada leitura (cadastro atual), nunca só na emissão.
import {AppError} from './domain';
import {db,type Executor,type Row} from './db';
import {loadAccess,effectiveCaps,isManager,type Member} from './permissions';
import {ALERT_TYPES,ALERT_ORDER,targetFor,canResolve,effectiveTypes,type AlertType,type AlertSeverity,type AlertModule,type AlertRefs,type AlertLink} from './alert-types';

export type AlertInput={type:AlertType;dedupeKey:string;title:string;detail?:string;refs?:AlertRefs;orgId?:string|null;actorId?:string|null;at?:string};
export type AlertItem={id:string;type:AlertType;severity:AlertSeverity;module:AlertModule;title:string;detail:string;createdAt:string;read:boolean;link:AlertLink;reminder?:boolean};
export type AlertFeed={unread:number;items:AlertItem[];cursor:string};
/** Guarda de 90 dias do sino e da limpeza; intervalo do lembrete (1 h). Um lugar só: a rotina e o sino têm de concordar. */
export const KEEP_DAYS=90,REMIND_MS=3600000;
const POLL_MAX=10,LIST_MAX=50,READ_MAX=200;
/** Tipos que repetem (lembrete até resolver a causa). */
export const REPEATING=ALERT_ORDER.filter(t=>ALERT_TYPES[t].repeats);

const SHORT=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
/** Data e hora curtas (dd/mm HH:mm) no horário de Brasília, para o detalhe dos avisos. */
export function brShort(iso:string){const p=Object.fromEntries(SHORT.formatToParts(new Date(iso)).map(x=>[x.type,x.value]));return `${p.day}/${p.month} ${p.hour}:${p.minute}`;}
const cut=(s:string,max:number)=>s.length>max?s.slice(0,max-1)+'…':s;
/** Escopo de organizações: aviso sem organização, ou pessoa sem escopo, vale para todos. */
const inScope=(orgId:string|null,me:{profile:string;org_scope?:string[]|null})=>!orgId||isManager(me as Member)||!me.org_scope?.length||me.org_scope.includes(orgId);

/** "Título · SIGLA" da OS, para o detalhe dos avisos de OS (o pop-up diz de quem é a OS, inclusive para a Gestão, que vê todas as organizações). */
export async function orderContext(ex:Executor,workOrderId:string):Promise<string>{
 const w=await ex.first<{name:string|null;acronym:string|null}>("SELECT coalesce(nullif(w.title,''),t.name) name,o.acronym FROM work_orders w JOIN activity_types t ON t.id=w.activity_type_id LEFT JOIN requester_orgs o ON o.id=w.org_id WHERE w.id=?",workOrderId);
 return `${w?.name??''} · ${w?.acronym??'—'}`;
}

/** Grava o aviso e um recibo por destinatário. Devolve o id, ou `null` se a `dedupeKey` já existia.
 * Quem fez a ação não recebe o pop-up; mas, se o tipo repete e ele resolve a causa, ganha o recibo já lido e já "mostrado" (`shown_at` = `created_at`):
 * não aparece na hora, nem no sino, e volta como lembrete 1 h depois se a causa seguir aberta (7.9). */
export async function emitAlert(tx:Executor,input:AlertInput):Promise<string|null>{
 // Ponto de salvamento: um erro do aviso (tabela ausente, trava, tempo limite) não pode abortar a transação da ação (anti-objetivo 4 do desenho).
 try{return await tx.savepoint(sp=>insertAlert(sp,input))}
 catch(e){console.error('[alertas] aviso não gravado:',input.type,input.dedupeKey,e instanceof Error?e.message:e);return null}
}
async function insertAlert(tx:Executor,input:AlertInput):Promise<string|null>{
 const id=crypto.randomUUID(),at=input.at||new Date().toISOString(),refs=input.refs||{};
 const row=await tx.first<{id:string}>('INSERT INTO alerts(id,type,severity,title,detail,refs,org_id,dedupe_key,actor_id,created_at) VALUES(?,?,?,?,?,?::text::jsonb,?,?,?,?) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id',
  id,input.type,ALERT_TYPES[input.type].severity,cut(input.title,160),cut(input.detail||'',240),JSON.stringify(refs),input.orgId??null,input.dedupeKey,input.actorId??null,at);
 if(!row)return null;
 const members=await tx.all<Row>('SELECT id,profile,capabilities,org_scope,alert_types FROM members WHERE active=1');
 const defaults=new Map((await tx.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults')).map(d=>[d.profile,d.types]));
 const gets=(m:Row)=>effectiveTypes(m.alert_types,defaults.get(m.profile)||[]).includes(input.type)
  &&inScope(input.orgId??null,m as {profile:string;org_scope:string[]|null})
  &&targetFor(input.type,asMember(m),refs)!==null;
 const to=members.filter(m=>m.id!==input.actorId&&gets(m)).map(m=>m.id);
 if(to.length)await tx.run('INSERT INTO alert_receipts(alert_id,member_id,created_at) SELECT ?,unnest(?::text[]),?',id,to,at);
 const author=members.find(m=>m.id===input.actorId);
 if(author&&gets(author)&&canResolve(input.type,asMember(author)))await tx.run('INSERT INTO alert_receipts(alert_id,member_id,created_at,read_at,shown_at) VALUES(?,?,?,?,?)',id,author.id,at,at,at);
 return id;
}
const asMember=(m:Row)=>({id:m.id,profile:m.profile,name:'',capabilities:effectiveCaps(m.profile,m.capabilities),org_scope:m.org_scope||[]}) as Member;

/** Liberação de um impedimento: avisa "equipamento liberado" só quando, nesta transação, não sobra impedimento aberto (liberação em lote avisa uma vez, na última).
 * Ordem de travas de todo caminho que libera: equipamento → registro → impedimento. A trava do equipamento (já tida pelo chamador, aqui é no-op) faz
 * a última liberação a confirmar enxergar zero aberto; sem ela, duas liberações simultâneas contariam o impedimento uma da outra e nenhuma avisaria. */
export async function equipmentReleased(tx:Executor,a:Member,equipmentId:string,impedimentId:string,reason:string):Promise<void>{
 await tx.run('SELECT 1 FROM equipment WHERE id=? FOR UPDATE',equipmentId);
 const open=await tx.first<{n:number}>('SELECT count(*)::int n FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL',equipmentId);
 if(open!.n)return;
 const e=await tx.first<{tag:string}>('SELECT tag FROM equipment WHERE id=?',equipmentId);
 if(!e)return;
 await emitAlert(tx,{type:'equipamento_liberado',dedupeKey:'equipamento_liberado:'+impedimentId,title:`${e.tag} liberado`,detail:`Liberado por ${a.name}: ${reason}`,refs:{equipment:equipmentId,impediment:impedimentId},actorId:a.id});
}

/** O que a pessoa pode ver hoje no cadastro atual: tipo conhecido, organização no escopo e tela de destino aberta. */
const seeable=(me:Member&{org_scope:string[]})=>(r:Row)=>r.type in ALERT_TYPES&&inScope(r.org_id,me)&&targetFor(r.type,me,{})!==null;
/** Recibo do autor que resolve (ver `emitAlert`): fica fora do sino e da consulta até o primeiro lembrete (que muda `shown_at`). */
const hidden=(r:Row)=>r.shown_at===r.created_at&&r.read_at===r.created_at;

/** Avisos que a pessoa ainda pode ver hoje (acesso e escopo atuais), do mais novo ao mais antigo. Só colunas leves: texto e refs vêm depois, só da página (`build`). */
async function visible(member:Member){
 const me=await loadAccess(member) as Member&{org_scope:string[]};
 const since=new Date(Date.now()-KEEP_DAYS*86400000).toISOString();
 const rows=await db().all<Row>('SELECT a.id,a.type,a.org_id,r.created_at,r.read_at,r.shown_at FROM alert_receipts r JOIN alerts a ON a.id=r.alert_id WHERE r.member_id=? AND r.created_at>=?',me.id,since);
 // Ordem em JS (mesma comparação do cursor), não na collation do banco. As refs só mudam o link, não a decisão de ver.
 return {me,rows:rows.sort((x,y)=>cursorOf(y)<cursorOf(x)?-1:1).filter(r=>seeable(me)(r)&&!hidden(r))};
}

/** Candidatos a lembrete (7.9): recibos da pessoa de tipo que repete, aviso sem `resolved_at`, mostrado há 1 h ou mais (ou nunca), visíveis pela mesma regra do sino
 * e ainda com o tipo marcado (lista da pessoa ou padrão do perfil) e `canResolve`. Sem a guarda de 90 dias: aviso com causa aberta continua lembrando. */
export async function reminderCandidates(member:Member,now:Date){
 const me=await loadAccess(member) as Member&{org_scope:string[]};
 const [mine,def]=await Promise.all([db().first<{alert_types:string[]|null}>('SELECT alert_types FROM members WHERE id=?',me.id),db().first<{types:string[]}>('SELECT types FROM alert_profile_defaults WHERE profile=?',me.profile)]);
 const marked=new Set(effectiveTypes(mine?.alert_types,def?.types||[]));
 const rows=await db().all<Row>('SELECT a.id,a.type,a.org_id,r.created_at,r.read_at,r.shown_at FROM alert_receipts r JOIN alerts a ON a.id=r.alert_id WHERE r.member_id=? AND a.resolved_at IS NULL AND a.type=ANY(?::text[]) AND (r.shown_at IS NULL OR r.shown_at<=?)',
  me.id,REPEATING,new Date(now.getTime()-REMIND_MS).toISOString());
 return {me,rows:rows.filter(r=>marked.has(r.type)&&seeable(me)(r)&&canResolve(r.type,me))};
}
const cursorOf=(r:Row)=>r.created_at+'|'+r.id;

/** Monta os itens da página (linhas leves); título, detalhe e refs vêm numa consulta só. NC crítica e equipamento liberado sem registro apontam a corretiva do impedimento (outra consulta). */
export async function build(me:Member,light:Row[]):Promise<AlertItem[]>{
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
 const items=await build(me,news);
 // Os novos devolvidos contam como mostrados: o lembrete deles só vence 1 h depois (a sobreposição de 60 s não renova a hora).
 if(news.length)await db().run('UPDATE alert_receipts SET shown_at=? WHERE member_id=? AND shown_at IS NULL AND alert_id=ANY(?::text[])',new Date().toISOString(),me.id,news.map(r=>r.id));
 return {unread,items,cursor:news.length?cursorOf(news[news.length-1]):afterCursor};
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
