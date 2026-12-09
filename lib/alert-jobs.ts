// Rotinas diárias das notificações. Fica no topo do grafo de imports (importa alerts e maintenance; só as rotas importam este arquivo).
import {db} from './db';
import {dayOf} from './days';
import {emitAlert} from './alerts';
import {preventiveRows} from './maintenance';

const KEEP_DAYS=90,SWEEP_HOUR=8,LABELS=3,SWEEP_LOCK=7420901,RETRY_MS=600000;
let lastFailure=0;
/** Só para teste: zera o freio de falha de sweepIfDue. */
export function resetSweepBrake(){lastFailure=0;}
const hourBR=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'});

/** "A, B e C"; acima de 3 etiquetas, "A, B, C e mais k". */
function labels(tags:string[]){
 const shown=tags.slice(0,LABELS),rest=tags.length-shown.length;
 const head=shown.length>1?shown.slice(0,-1).join(', ')+' e '+shown[shown.length-1]:shown[0];
 return rest>0?shown.join(', ')+' e mais '+rest:head;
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
   for(const r of fresh)await tx.run('INSERT INTO alert_preventive_seen(plan_id,cycle,alert_id,created_at) VALUES(?,?,?,?) ON CONFLICT (plan_id,cycle) DO NOTHING',r.planId,r.target,alertId,at);
  }
  await tx.run('DELETE FROM alerts WHERE created_at<?',new Date(now.getTime()-KEEP_DAYS*86400000).toISOString());
  return {ran:true,overdue:fresh.length};
 });
}

/** Roda a rotina na primeira consulta depois das 08h de Brasília, se o dia ainda não rodou. Falha vai para o log, nunca derruba a consulta;
 * depois de uma falha esta instância espera 10 minutos antes de tentar de novo (o cron não usa o freio). */
export async function sweepIfDue(now=new Date()):Promise<void>{
 try{
  if(Number(hourBR.format(now))<SWEEP_HOUR||now.getTime()-lastFailure<RETRY_MS)return;
  if(await db().first('SELECT 1 FROM alert_sweeps WHERE day=?',dayOf(now)))return;
  await runDailySweep(now);
 }catch(e){lastFailure=now.getTime();console.error('[alertas] rotina diária falhou:',e instanceof Error?e.message:e);}
}
