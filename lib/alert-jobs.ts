// Rotinas diárias das notificações. Fica no topo do grafo de imports (importa alerts e maintenance; só as rotas importam este arquivo).
import {db,type Executor,type Row} from './db';
import {dayOf,isDayBoundary,lastDay,dayText} from './days';
import {osNumber} from './os-number';
import {emitAlert,orderContext,brShort,labels,reminderCandidates,build,REPEATING,KEEP_DAYS,REMIND_MS,type AlertItem,type Access} from './alerts';
import {ALERT_TYPES,type AlertType,type AlertRefs} from './alert-types';
import {preventiveRows} from './maintenance';
import {expiryStatus} from './document-status';
import type {Member} from './permissions';

const SWEEP_HOUR=8,SWEEP_LOCK=7420901,RETRY_MS=600000,REMIND_MAX=20;
let lastFailure=0,sweptDay='';
/** Só para teste: zera o freio de falha e o dia em memória de sweepIfDue. */
export function resetSweepBrake(){lastFailure=0;sweptDay='';}
const hourBR=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'});

/** "AAAA-MM-DD" → "DD/MM", ou "DD/MM/AAAA" quando o ano difere do ano de `day` (sem fuso). */
const ddmm=(ymd:string,day:string)=>ymd.slice(8,10)+'/'+ymd.slice(5,7)+(ymd.slice(0,4)===day.slice(0,4)?'':'/'+ymd.slice(0,4));

/** Avisos de documento (7.6): um de vencendo e um de vencido por dia, só com documento ativo, de tipo e equipamento ativos, pela versão mais recente.
 * O vencendo vai do mais próximo ao mais distante; o vencido, do mais antigo; empate por TAG e nome do tipo. `null` do `emitAlert` desfaz a transação inteira. */
export async function documentAlerts(tx:Executor,now:Date):Promise<{expiring:number;expired:number}>{
 const day=dayOf(now),at=now.toISOString();
 const rows=await tx.all<{tag:string;name:string;alert_days:number;expires_on:string}>(`SELECT e.tag,t.name,t.alert_days,v.expires_on
  FROM equipment_documents d
  JOIN document_types t ON t.id=d.document_type_id AND t.active=1 AND t.has_expiry
  JOIN equipment e ON e.id=d.equipment_id AND e.active=1
  JOIN LATERAL (SELECT expires_on FROM equipment_document_versions WHERE document_id=d.id ORDER BY created_at DESC,id DESC LIMIT 1) v ON true
  WHERE d.status='ativo' AND v.expires_on IS NOT NULL`);
 const groups={vencendo:[] as typeof rows,vencido:[] as typeof rows};
 for(const r of rows){
  const s=expiryStatus({hasExpiry:true,expiresOn:r.expires_on,alertDays:r.alert_days},day).status;
  if(s==='vencendo'||s==='vencido')groups[s].push(r);
 }
 const cmp=(a:typeof rows[number],b:typeof rows[number])=>a.expires_on<b.expires_on?-1:a.expires_on>b.expires_on?1:a.tag.localeCompare(b.tag,'pt-BR')||a.name.localeCompare(b.name,'pt-BR');
 const emit=async(filtro:'vencendo'|'vencido',list:typeof rows)=>{
  if(!list.length)return 0;
  list.sort(cmp);
  const n=list.length,items=list.map(r=>`${r.tag} ${r.name} (${filtro==='vencido'?'venceu '+ddmm(r.expires_on,day):r.expires_on===day?'hoje':ddmm(r.expires_on,day)})`);
  const id=await emitAlert(tx,{type:filtro==='vencendo'?'doc_vencendo':'doc_vencido',dedupeKey:`${filtro==='vencendo'?'doc_vencendo':'doc_vencido'}:${day}`,
   title:filtro==='vencendo'?(n===1?'1 documento vencendo':`${n} documentos vencendo`):(n===1?'1 documento vencido':`${n} documentos vencidos`),detail:labels(items),refs:{filtro},at});
  if(!id)throw new Error(`Aviso de documentos ${filtro==='vencendo'?'vencendo':'vencidos'} não gravado.`);
  return n;
 };
 return {expiring:await emit('vencendo',groups.vencendo),expired:await emit('vencido',groups.vencido)};
}

/** Rotina do dia (Brasília): um aviso com as preventivas que ficaram atrasadas desde a última vez e limpeza dos avisos com mais de 90 dias.
 * Tudo numa transação: o dia só fica reservado se a rotina inteira confirmar. Quem não pega a trava consultiva sai na hora (ran:false), sem esperar nem segurar conexão. */
export async function runDailySweep(now=new Date()):Promise<{ran:boolean;overdue:number}>{
 const day=dayOf(now),at=now.toISOString();
 return db().tx(async tx=>{
  if(!(await tx.first<{ok:boolean}>('SELECT pg_try_advisory_xact_lock(?) ok',SWEEP_LOCK))?.ok)return {ran:false,overdue:0};
  if(!await tx.first('INSERT INTO alert_sweeps(day,ran_at) VALUES(?,?) ON CONFLICT (day) DO NOTHING RETURNING day',day,at))return {ran:false,overdue:0};
  const late=(await preventiveRows(tx)).filter(r=>r.status==='atrasada');
  const seen=new Set((await tx.all<{plan_id:string;cycle:number}>('SELECT plan_id,cycle FROM alert_preventive_seen')).map(s=>s.plan_id+'|'+s.cycle));
  const fresh=late.filter(r=>!seen.has(r.planId+'|'+r.target));
  if(fresh.length){
   const tags=[...new Set(fresh.map(r=>r.tag as string))];
   const alertId=await emitAlert(tx,{type:'preventiva_atrasada',dedupeKey:'preventiva_atrasada:'+day,
    title:fresh.length===1?'1 preventiva atrasada':`${fresh.length} preventivas atrasadas`,detail:labels(tags),refs:{},at});
   // `null` = o ponto de salvamento engoliu um erro (ou a chave já existia): não marca as preventivas como vistas; a transação inteira desfaz e o dia não fica reservado.
   if(!alertId)throw new Error('Aviso das preventivas atrasadas não gravado.');
   for(const r of fresh)await tx.run('INSERT INTO alert_preventive_seen(plan_id,cycle,alert_id,created_at) VALUES(?,?,?,?) ON CONFLICT (plan_id,cycle) DO NOTHING',r.planId,r.target,alertId,at);
  }
  await documentAlerts(tx,now);
  await checkIn(tx,now);
  // A guarda de 90 dias poupa o aviso que repete e ainda tem causa aberta (`resolved_at` nulo).
  await tx.run('DELETE FROM alerts WHERE created_at<? AND NOT (type=ANY(?::text[]) AND resolved_at IS NULL)',new Date(now.getTime()-KEEP_DAYS*86400000).toISOString(),REPEATING);
  return {ran:true,overdue:fresh.length};
 });
}

/** Roda a rotina na primeira consulta depois das 08h de Brasília, se o dia ainda não rodou. Falha vai para o log, nunca derruba a consulta;
 * depois de uma falha esta instância espera 10 minutos antes de tentar de novo (o cron não usa o freio). */
export async function sweepIfDue(now=new Date()):Promise<void>{
 try{
  const day=dayOf(now);
  // O dia que já rodou fica em memória por instância: a consulta ao banco só acontece até o dia constar (uma vez por instância e por dia).
  if(sweptDay===day||Number(hourBR.format(now))<SWEEP_HOUR||now.getTime()-lastFailure<RETRY_MS)return;
  if(await db().first('SELECT 1 FROM alert_sweeps WHERE day=?',day)){sweptDay=day;return;}
  if((await runDailySweep(now)).ran)sweptDay=day;
 }catch(e){lastFailure=now.getTime();console.error('[alertas] rotina diária falhou:',e instanceof Error?e.message:e);}
}

const LATE_LOCK=7420902,LATE_EVERY_MS=300000,LATE_BATCH=50,LATE_STALE_MS=86400000,LATE_STATUS:Record<string,string>={nao_iniciada:'não iniciada',em_execucao:'em execução',pausada:'pausada',bloqueada:'bloqueada'};
let lateLastRun=0,lateFailure=0;
/** Só para teste: zera o intervalo e o freio de falha de lateCheckIfDue. */
export function resetLateBrake(){lateLastRun=0;lateFailure=0;}

/** Etapa ou OS em atraso (7.3): passou do fim planejado sem concluir (`now<=fim` ainda não é atraso, como na linha do tempo da OS). Um aviso por etapa e fim planejado
 * (`alert_step_late_seen`; a revisão troca a etapa do plano e um novo fim vencido avisa de novo). Atraso de mais de 24 h na primeira vez que a checagem o vê só fica marcado (estreia sem rajada).
 * Numa transação, com trava consultiva (quem não pega sai na hora); no máximo 50 etapas por rodada, do fim mais antigo ao mais novo. Erro numa etapa desfaz a rodada inteira. */
export async function runLateCheck(now=new Date()):Promise<{ran:boolean;alerted:number;skipped:number}>{
 const at=now.toISOString();
 return db().tx(async tx=>{
  if(!(await tx.first<{ok:boolean}>('SELECT pg_try_advisory_xact_lock(?) ok',LATE_LOCK))?.ok)return {ran:false,alerted:0,skipped:0};
  const rows=await tx.all<{id:string;status:string;name:string;planned_end:string;wo:string;number:number;org_id:string;free:number}>(`SELECT s.id,s.status,p.name,p.planned_end,w.id wo,w.number,w.org_id,t.system free
   FROM os_steps s JOIN work_orders w ON w.id=s.work_order_id AND w.status IN ('programada','em_andamento') AND w.origin='planejada'
   JOIN plan_steps p ON p.id=s.plan_step_id JOIN activity_types t ON t.id=w.activity_type_id
   WHERE s.status IN ('nao_iniciada','em_execucao','pausada','bloqueada') AND p.planned_end IS NOT NULL AND p.planned_end<?
   AND NOT EXISTS (SELECT 1 FROM alert_step_late_seen l WHERE l.os_step_id=s.id AND l.planned_end=p.planned_end)
   ORDER BY p.planned_end,s.id LIMIT ?`,at,LATE_BATCH);
  let alerted=0,skipped=0;
  for(const r of rows){
   const mark=(alertId:string|null)=>tx.run('INSERT INTO alert_step_late_seen(os_step_id,planned_end,alert_id,created_at) VALUES(?,?,?,?) ON CONFLICT (os_step_id,planned_end) DO NOTHING',r.id,r.planned_end,alertId,at);
   if(now.getTime()-Date.parse(r.planned_end)>LATE_STALE_MS){await mark(null);skipped++;continue;}
   const key='os_atraso:'+r.id+':'+r.planned_end,until=isDayBoundary(r.planned_end)?dayText(lastDay(r.planned_end)).slice(0,5):brShort(r.planned_end);
   const id=await emitAlert(tx,{type:'os_atraso',dedupeKey:key,title:r.free?`${osNumber(r.number)} em atraso`:`Etapa “${r.name}” da ${osNumber(r.number)} em atraso`,
    detail:`${await orderContext(tx,r.wo)} · previsto até ${until} · ${LATE_STATUS[r.status]}`,refs:{os:r.wo},orgId:r.org_id,at});
   // `null` = erro engolido pelo ponto de salvamento ou chave já existente: com a chave em `alerts` só falta o visto; sem ela, desfaz a rodada.
   const prior=id?null:await tx.first<{id:string}>('SELECT id FROM alerts WHERE dedupe_key=?',key);
   if(!id&&!prior)throw new Error('Aviso de atraso não gravado.');
   await mark(id??prior!.id);alerted+=id?1:0;
  }
  return {ran:true,alerted,skipped};
 });
}

/** Roda a checagem de atraso no máximo a cada 5 min por instância (memória). Falha vai para o log, nunca derruba a consulta; depois de uma falha espera 10 minutos (o cron não usa o freio). */
export async function lateCheckIfDue(now=new Date()):Promise<void>{
 const t=now.getTime();
 if(t-lateLastRun<LATE_EVERY_MS||t-lateFailure<RETRY_MS)return;
 lateLastRun=t;
 try{await runLateCheck(now);}
 catch(e){lateFailure=t;console.error('[alertas] checagem de atraso falhou:',e instanceof Error?e.message:e);}
}

/** Causa de cada tipo que repete: a tabela e a condição que a mantêm aberta, e a ref do aviso que a aponta. Sem ref ou sem linha = resolvida (7.9).
 * Equipamento inativo (nc_critica, corretiva_aberta, abast_solicitacao) e combustível inativo (estoque_minimo) também encerram a causa; a ocorrência não depende de nenhum dos dois. */
const CAUSES:Partial<Record<AlertType,{ref:keyof AlertRefs;sql:string}>>={
 nc_critica:{ref:'impediment',sql:'SELECT i.id FROM equipment_impediments i JOIN equipment e ON e.id=i.equipment_id AND e.active=1 WHERE i.id=ANY(?::text[]) AND i.released_at IS NULL'},
 corretiva_aberta:{ref:'registro',sql:"SELECT m.id FROM maintenance_records m JOIN equipment e ON e.id=m.equipment_id AND e.active=1 WHERE m.id=ANY(?::text[]) AND m.status='em_andamento'"},
 os_impacto:{ref:'occurrence',sql:"SELECT id FROM occurrences WHERE id=ANY(?::text[]) AND pauses_os=1 AND status='aberto'"},
 abast_solicitacao:{ref:'appointment',sql:"SELECT a.id FROM appointments a JOIN equipment e ON e.id=a.equipment_id AND e.active=1 WHERE a.id=ANY(?::text[]) AND a.status='requested'"},
 estoque_minimo:{ref:'request',sql:"SELECT r.id FROM requests r JOIN fuels f ON f.id=r.fuel_id AND f.active=1 WHERE r.id=ANY(?::text[]) AND r.status IN ('open','purchasing','partial')"},
 portal_cadastro:{ref:'signup',sql:"SELECT id FROM portal_signups WHERE id=ANY(?::text[]) AND status='em_analise'"},
 portal_pedido:{ref:'booking',sql:"SELECT id FROM berth_bookings WHERE id=ANY(?::text[]) AND status='em_validacao'"},
 portal_resposta:{ref:'booking',sql:"SELECT id FROM berth_bookings WHERE id=ANY(?::text[]) AND status='aceita'"}
};

/** Os ids dos avisos cuja causa continua aberta: uma consulta por tipo (`id IN`). A preventiva atrasada fica aberta enquanto alguma das do aviso
 * (`alert_preventive_seen`) segue atrasada no mesmo marco (o `target` da linha é o `cycle`); plano ou equipamento inativo sai de `preventiveRows` e conta como resolvido. */
export async function openCauses(ex:Executor,alerts:{id:string;type:AlertType;refs:AlertRefs}[]):Promise<Set<string>>{
 const open=new Set<string>();
 for(const [type,c] of Object.entries(CAUSES) as [AlertType,{ref:keyof AlertRefs;sql:string}][]){
  const mine=alerts.filter(a=>a.type===type&&a.refs?.[c.ref]);
  if(!mine.length)continue;
  const live=new Set((await ex.all<{id:string}>(c.sql,[...new Set(mine.map(a=>a.refs[c.ref] as string))])).map(r=>r.id));
  for(const a of mine)if(live.has(a.refs[c.ref] as string))open.add(a.id);
 }
 const prev=alerts.filter(a=>a.type==='preventiva_atrasada');
 if(prev.length){
  const seen=await ex.all<{alert_id:string;plan_id:string;cycle:number}>('SELECT alert_id,plan_id,cycle FROM alert_preventive_seen WHERE alert_id=ANY(?::text[])',prev.map(a=>a.id));
  if(seen.length){
   const late=new Set((await preventiveRows(ex)).filter(r=>r.status==='atrasada').map(r=>r.planId+'|'+r.target));
   for(const s of seen)if(late.has(s.plan_id+'|'+s.cycle))open.add(s.alert_id);
  }
 }
 return open;
}

const markResolved=(ex:Executor,ids:string[],at:string)=>ids.length?ex.run('UPDATE alerts SET resolved_at=? WHERE resolved_at IS NULL AND id=ANY(?::text[])',at,ids):Promise.resolve(0);

async function checkIn(ex:Executor,now:Date):Promise<number>{
 const list=await ex.all<{id:string;type:AlertType;refs:AlertRefs}>('SELECT id,type,refs FROM alerts WHERE type=ANY(?::text[]) AND resolved_at IS NULL',REPEATING);
 const open=await openCauses(ex,list);
 return markResolved(ex,list.filter(a=>!open.has(a.id)).map(a=>a.id),now.toISOString());
}
/** Confere a causa de todos os avisos que repetem e ainda sem `resolved_at`; grava `resolved_at` nos resolvidos. Devolve quantos encerrou. */
export const checkOpenCauses=(now=new Date())=>checkIn(db(),now);

/** Lembretes vencidos da pessoa (7.9): confere a causa dos candidatos (resolvida grava `resolved_at` e sai) e "pega" cada um com um UPDATE condicional em `shown_at`,
 * de modo que duas consultas simultâneas (duas abas) entreguem o lembrete uma vez. Crítico primeiro, depois do mais antigo ao mais novo; no máximo 20.
 * `reminder` diz que o aviso já tinha sido mostrado antes. */
export async function dueReminders(member:Member,now=new Date(),loaded?:Access):Promise<AlertItem[]>{
 const {me,rows}=await reminderCandidates(member,now,loaded);
 if(!rows.length)return [];
 const full=await db().all<Row>('SELECT id,type,refs FROM alerts WHERE id=ANY(?::text[])',rows.map(r=>r.id));
 const open=await openCauses(db(),full as {id:string;type:AlertType;refs:AlertRefs}[]);
 await markResolved(db(),rows.filter(r=>!open.has(r.id)).map(r=>r.id),now.toISOString());
 const crit=(t:AlertType)=>ALERT_TYPES[t].severity==='critico'?0:1;
 const due=rows.filter(r=>open.has(r.id)).sort((x,y)=>crit(x.type)-crit(y.type)||(x.created_at<y.created_at?-1:x.created_at>y.created_at?1:0)).slice(0,REMIND_MAX);
 if(!due.length)return [];
 const iso=now.toISOString();
 const won=new Set((await db().all<{alert_id:string}>('UPDATE alert_receipts SET shown_at=?,hidden=false WHERE member_id=? AND alert_id=ANY(?::text[]) AND (shown_at IS NULL OR shown_at<=?) RETURNING alert_id',
  iso,me.id,due.map(r=>r.id),new Date(now.getTime()-REMIND_MS).toISOString())).map(r=>r.alert_id));
 const mine=due.filter(r=>won.has(r.id));
 const items=await build(me,mine);
 return items.map(i=>({...i,reminder:mine.find(r=>r.id===i.id)!.shown_at!=null}));
}
