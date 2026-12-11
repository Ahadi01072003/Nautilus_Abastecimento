// Notificações: grava o aviso e os destinatários na mesma transação da ação (`emitAlert`) e serve o sino
// (lista, consulta de novos, marcar como lido). O acesso é reconferido a cada leitura (cadastro atual), nunca só na emissão.
import {AppError} from './domain';
import {osNumber} from './os-number';
import {db,type Executor,type Row} from './db';
import {loadAccess,effectiveCaps,isManager,type Member} from './permissions';
import {ALERT_TYPES,ALERT_ORDER,targetFor,canResolve,effectiveTypes,defaultTypesFor,type AlertType,type AlertSeverity,type AlertModule,type AlertRefs,type AlertLink} from './alert-types';

export type AlertInput={type:AlertType;dedupeKey:string;title:string;detail?:string;refs?:AlertRefs;orgId?:string|null;actorId?:string|null;at?:string;
 /** Quem também receberia este outro tipo (mesmos tipos efetivos, escopo e destino) fica só com ele: um pop-up por fato. */
 skipIfGets?:AlertType};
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
/** "A, B e C"; acima de `max` etiquetas (3), "A, B, C e mais k". */
export function labels(tags:string[],max=3):string{
 const shown=tags.slice(0,max),rest=tags.length-shown.length;
 const head=shown.length>1?shown.slice(0,-1).join(', ')+' e '+shown[shown.length-1]:shown[0];
 return rest>0?shown.join(', ')+' e mais '+rest:head;
}
const cut=(s:string,max:number)=>s.length>max?s.slice(0,max-1)+'…':s;
/** Escopo de organizações: aviso sem organização, ou pessoa sem escopo, vale para todos. */
const inScope=(orgId:string|null,me:{profile:string;org_scope?:string[]|null})=>!orgId||isManager(me as Member)||!me.org_scope?.length||me.org_scope.includes(orgId);

/** "Título · SIGLA" da OS, para o detalhe dos avisos de OS (o pop-up diz de quem é a OS, inclusive para a Gestão, que vê todas as organizações). */
export async function orderContext(ex:Executor,workOrderId:string):Promise<string>{
 const w=await ex.first<{name:string|null;acronym:string|null}>("SELECT coalesce(nullif(w.title,''),t.name) name,o.acronym FROM work_orders w JOIN activity_types t ON t.id=w.activity_type_id LEFT JOIN requester_orgs o ON o.id=w.org_id WHERE w.id=?",workOrderId);
 return `${w?.name??''} · ${w?.acronym??'—'}`;
}

/** Grava o aviso e um recibo por destinatário. Devolve o id, ou `null` se a `dedupeKey` já existia.
 * Quem fez a ação não recebe o pop-up; mas, se o tipo repete e ele resolve a causa, ganha o recibo oculto (`hidden`), já lido e já "mostrado":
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
 // Telas retiradas lidas via to_jsonb: sem a coluna (migração 0046 ainda não aplicada) vale "nenhuma retirada".
 const members=await tx.all<Row>("SELECT id,profile,capabilities,org_scope,alert_types,to_jsonb(members)->'hidden_screens' hidden_screens FROM members WHERE active=1");
 const defaults=new Map((await tx.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults')).map(d=>[d.profile,d.types]));
 const getsType=(m:Row,type:AlertType)=>effectiveTypes(m.alert_types,defaultTypesFor(defaults.get(m.profile)||[],m.capabilities||[])).includes(type)
  &&inScope(input.orgId??null,m as {profile:string;org_scope:string[]|null})
  &&targetFor(type,asMember(m),refs)!==null;
 const gets=(m:Row)=>getsType(m,input.type);
 const to=members.filter(m=>m.id!==input.actorId&&gets(m)&&!(input.skipIfGets&&getsType(m,input.skipIfGets))).map(m=>m.id);
 if(to.length)await tx.run('INSERT INTO alert_receipts(alert_id,member_id,created_at) SELECT ?,unnest(?::text[]),?',id,to,at);
 const author=members.find(m=>m.id===input.actorId);
 if(author&&gets(author)&&canResolve(input.type,asMember(author)))await tx.run('INSERT INTO alert_receipts(alert_id,member_id,created_at,read_at,shown_at,hidden) VALUES(?,?,?,?,?,true)',id,author.id,at,at,at);
 return id;
}
const asMember=(m:Row)=>({id:m.id,profile:m.profile,name:'',capabilities:effectiveCaps(m.profile,m.capabilities),org_scope:m.org_scope||[],hidden_screens:m.profile==='manager'?[]:m.hidden_screens||[]}) as Member;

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

/** Equipamento bloqueado (impedimento manual ou parada por manutenção). O detalhe abre com as OS lançadas afetadas (reservas não liberadas que terminam no futuro, as mesmas da tela de Condição técnica),
 * para o corte dos 240 caracteres não as esconder. `skipIfGets`: na corretiva com parada, quem já recebe "Corretiva aberta" fica só com ela.
 * As leituras também rodam num ponto de salvamento: se falharem, registra e segue sem aviso, a ação nunca cai por causa dele. */
export async function equipmentBlocked(tx:Executor,a:Member,equipmentId:string,impedimentId:string,reason:string,skipIfGets?:AlertType):Promise<void>{
 let tag:string,itens:string[];
 try{({tag,itens}=await tx.savepoint(async sp=>{
  const e=await sp.first<{tag:string}>('SELECT tag FROM equipment WHERE id=?',equipmentId);
  if(!e)return {tag:'',itens:[]};
  const os=await sp.all<{number:number;step_name:string}>(`SELECT DISTINCT w.number,s.name step_name FROM reservations r JOIN plan_steps s ON s.id=r.plan_step_id AND s.plan_id=r.plan_id
   JOIN work_orders w ON w.current_plan_id=r.plan_id WHERE r.equipment_id=? AND r.status<>'liberada' AND r.end_at::timestamptz>now() AND w.status IN ('programada','em_andamento') ORDER BY w.number,s.name`,equipmentId);
  return {tag:e.tag,itens:os.map(r=>`${osNumber(r.number)} (${r.step_name})`)};
 }))}catch(e){console.error('[alertas] aviso não gravado:','equipamento_bloqueado',impedimentId,e instanceof Error?e.message:e);return}
 if(!tag)return;
 await emitAlert(tx,{type:'equipamento_bloqueado',dedupeKey:'equipamento_bloqueado:'+impedimentId,title:`${tag} bloqueado`,detail:`${itens.length?`Afeta ${labels(itens,2)} · `:''}${reason} · por ${a.name}`,
  refs:{equipment:equipmentId,impediment:impedimentId},actorId:a.id,skipIfGets});
}

export type Access=Member&{org_scope:string[]};
/** Tipos que a pessoa pode abrir hoje (cadastro atual): `targetFor` é a regra única de acesso, na emissão, na leitura e no cadastro. */
const openTypes=(me:Access)=>ALERT_ORDER.filter(t=>targetFor(t,me,{})!==null);
/** Condições 1, 3 e 4 do desenho 7.2, conferidas a cada consulta no SQL: recibo da pessoa (fora o oculto do autor, salvo `withHidden`), tipo que o acesso atual abre e escopo de organizações atual (a Gestão passa por cima). */
function readable(me:Access,types:AlertType[],withHidden=false){
 const scope=isManager(me)?[]:me.org_scope;
 return {sql:(withHidden?'':'NOT r.hidden AND ')+'r.member_id=? AND a.type=ANY(?::text[]) AND (a.org_id IS NULL OR cardinality(?::text[])=0 OR a.org_id=ANY(?::text[]))',args:[me.id,types,scope,scope] as unknown[]};
}
const sinceIso=()=>new Date(Date.now()-KEEP_DAYS*86400000).toISOString();
const FROM='FROM alert_receipts r JOIN alerts a ON a.id=r.alert_id WHERE ';
// Ordem do cursor (`created_at|id`) no banco: bytes, como a comparação de texto do JavaScript, e não a collation do banco.
const ORDER='ORDER BY r.created_at DESC, a.id COLLATE "C" DESC';
const CURSOR='(r.created_at||\'|\'||a.id) COLLATE "C"';
const COLS='a.id,a.type,a.org_id,a.severity,a.title,a.detail,a.refs,r.created_at,r.read_at,r.shown_at';
/** Cadastro atual da pessoa (perfil, acessos e escopo); a rota lê uma vez por requisição e passa a `pollAlerts` e `dueReminders`. */
export const alertAccess=async(member:Member)=>await loadAccess(member) as Access;
const access=async(member:Member,me?:Access)=>me??await alertAccess(member);

/** Candidatos a lembrete (7.9): recibos da pessoa de tipo que repete, aviso sem `resolved_at`, mostrado há 1 h ou mais (ou nunca), visíveis pela mesma regra do sino
 * e ainda com o tipo marcado (lista da pessoa ou padrão do perfil) e `canResolve`. Sem a guarda de 90 dias: aviso com causa aberta continua lembrando. */
export async function reminderCandidates(member:Member,now:Date,loaded?:Access){
 const me=await access(member,loaded);
 const mine=await db().first<{alert_types:string[]|null;types:string[]|null;capabilities:string[]|null}>('SELECT m.alert_types,m.capabilities,d.types FROM members m LEFT JOIN alert_profile_defaults d ON d.profile=m.profile WHERE m.id=?',me.id);
 const marked=new Set(effectiveTypes(mine?.alert_types,defaultTypesFor(mine?.types||[],mine?.capabilities||[])));
 const types=openTypes(me).filter(t=>marked.has(t)&&REPEATING.includes(t)&&canResolve(t,me));
 const q=readable(me,types,true);// o recibo oculto do autor também volta como lembrete (e então deixa de ser oculto)
 const rows=await db().all<Row>(`SELECT a.id,a.type,a.org_id,r.created_at,r.read_at,r.shown_at,r.hidden ${FROM}${q.sql} AND a.resolved_at IS NULL AND (r.shown_at IS NULL OR r.shown_at<=?)`,
  ...q.args,new Date(now.getTime()-REMIND_MS).toISOString());
 return {me,rows};
}
const cursorOf=(r:Row)=>r.created_at+'|'+r.id;

/** Monta os itens da página; título, detalhe e refs vêm na própria linha, ou numa consulta só para as linhas leves. NC crítica e equipamento liberado sem registro apontam a corretiva do impedimento (outra consulta). */
export async function build(me:Member,light:Row[]):Promise<AlertItem[]>{
 if(!light.length)return [];
 // Linhas da página já trazem o texto; só as dos lembretes (leves) buscam.
 const need=light.filter(r=>r.title===undefined).map(r=>r.id);
 const full=new Map((need.length?await db().all<Row>('SELECT id,severity,title,detail,refs FROM alerts WHERE id=ANY(?::text[])',need):[]).map(a=>[a.id,a]));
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
/** `more`: quantos avisos novos além dos 10 devolvidos (a tela fecha a fila com "e mais k no sino"). */
export type PollFeed=AlertFeed&{more?:number};
/**
 * Sem cursor (`null`): só o contador e o cursor do aviso mais novo (`''` se não há nenhum).
 * Com cursor (inclusive `''`, em que tudo o que existe é novo): os 10 avisos MAIS NOVOS com (created_at, id) acima do
 * cursor recuado 60 s, do mais antigo ao mais novo, e o cursor do mais novo devolvido (ou o mesmo, se nada vier); `more` conta os que ficaram de fora.
 * A sobreposição de 60 s cobre transações que confirmam depois de outra mais nova; a tela descarta os ids já mostrados.
 * `loaded`: o cadastro já lido nesta requisição (um `loadAccess` só por requisição).
 */
export async function pollAlerts(member:Member,afterCursor:string|null,loaded?:Access):Promise<PollFeed>{
 const me=await access(member,loaded),q=readable(me,openTypes(me)),since=sinceIso();
 if(afterCursor===null){
  const r=(await db().first<{unread:number;cursor:string|null}>(`SELECT (count(*) FILTER (WHERE r.read_at IS NULL))::int unread, max(${CURSOR}) cursor ${FROM}${q.sql} AND r.created_at>=?`,...q.args,since))!;
  return {unread:r.unread,items:[],cursor:r.cursor??''};
 }
 const unread=(await db().first<{n:number}>(`SELECT count(*)::int n ${FROM}${q.sql} AND r.created_at>=? AND r.read_at IS NULL`,...q.args,since))!.n;
 const ms=Date.parse(afterCursor.split('|')[0]),floor=Number.isNaN(ms)?afterCursor:new Date(ms-OVERLAP_MS).toISOString()+'|';
 const from=!Number.isNaN(ms)&&floor.slice(0,-1)>since?floor.slice(0,-1):since;
 // `fresh`: os realmente novos (acima do cursor, e não só da sobreposição de 60 s); os que o corte deixou de fora viram `more`.
 const rows=await db().all<Row>(`SELECT ${COLS},(count(*) FILTER (WHERE ${CURSOR}>?) OVER ())::int fresh ${FROM}${q.sql} AND r.created_at>=? AND ${CURSOR}>? ${ORDER} LIMIT ${POLL_MAX}`,afterCursor,...q.args,from,floor);
 const news=rows.reverse();
 const items=await build(me,news);
 // Os novos devolvidos contam como mostrados: o lembrete deles só vence 1 h depois (a sobreposição de 60 s não renova a hora).
 if(news.length)await db().run('UPDATE alert_receipts SET shown_at=? WHERE member_id=? AND shown_at IS NULL AND alert_id=ANY(?::text[])',new Date().toISOString(),me.id,news.map(r=>r.id));
 const more=news.length?news[0].fresh-news.filter(r=>cursorOf(r)>afterCursor).length:0;
 return {unread,items,cursor:news.length?cursorOf(news[news.length-1]):afterCursor,...(more>0?{more}:{})};
}
/** Desconta de `more` os avisos cortados que voltam como lembrete na mesma resposta (nunca mostrados, acima do cursor): a tela não os conta duas vezes. */
export function discountMore<T extends PollFeed>(feed:T,remind:AlertItem[],after:string|null):T{
 if(!feed.more||after===null)return feed;
 const more=feed.more-remind.filter(i=>!i.reminder&&i.createdAt+'|'+i.id>after).length;
 return {...feed,more:more>0?more:undefined};
}
/** Os 50 mais recentes, do mais novo ao mais antigo. */
export async function listAlerts(member:Member):Promise<AlertFeed>{
 const me=await access(member),q=readable(me,openTypes(me));
 const rows=await db().all<Row>(`SELECT ${COLS},(count(*) FILTER (WHERE r.read_at IS NULL) OVER ())::int unread ${FROM}${q.sql} AND r.created_at>=? ${ORDER} LIMIT ${LIST_MAX}`,...q.args,sinceIso());
 if(!rows.length)return {unread:await unreadOf(me),items:[],cursor:''};
 return {unread:rows[0].unread,items:await build(me,rows),cursor:cursorOf(rows[0])};
}
const unreadOf=async(me:Access)=>{const q=readable(me,openTypes(me));return (await db().first<{n:number}>(`SELECT count(*)::int n ${FROM}${q.sql} AND r.created_at>=? AND r.read_at IS NULL`,...q.args,sinceIso()))!.n;};
/** Marca como lidos só os recibos da própria pessoa; ids de outras pessoas ou inexistentes são ignorados. */
export async function markAlertsRead(member:Member,body:Row):Promise<{ok:true;unread:number}>{
 const now=new Date().toISOString();
 if(body.all===true)await db().run('UPDATE alert_receipts SET read_at=? WHERE member_id=? AND read_at IS NULL',now,member.id);
 else{
  const ids=body.ids;
  if(!Array.isArray(ids)||ids.length>READ_MAX||!ids.every(i=>typeof i==='string'))throw new AppError('Lista de avisos inválida.');
  if(ids.length)await db().run('UPDATE alert_receipts SET read_at=? WHERE member_id=? AND read_at IS NULL AND alert_id=ANY(?::text[])',now,member.id,ids);
 }
 return {ok:true,unread:await unreadOf(await access(member))};
}
