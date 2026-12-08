import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {mutate} from '../lib/service';
import {registryMutate} from '../lib/registry';
import {flowsMutate} from '../lib/flows';
import {planningMutate,planDetail,availability} from '../lib/planning';
import {conditionMutate} from '../lib/condition';
import {cancelOrder} from '../lib/cancel';
import {orderDetail,operationMutate,startCheck} from '../lib/operation';
import {opsBoard,opsDashboard} from '../lib/board';
import {orderReport,orderWorkbook} from '../lib/reports';
import {exportData,exportPreview} from '../lib/exports';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,planner:Member,operator:Member,viewer:Member;
let flow:string,org:string,loc:string,catBlock:string,catOcc:string,catImpact:string;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{if(status)assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const pgRejects=(p:Promise<unknown>,pattern:RegExp)=>assert.rejects(p,(e:{message:string})=>{assert.match(e.message,pattern);return true;});
const at=(day:number,h:number,m=0)=>new Date(Date.UTC(2031,1,day,h+3,m)).toISOString();
const key=()=>crypto.randomUUID();
const set=async(who:Member,caps:string[],profile='fueler')=>{const m=await db.first('SELECT * FROM members WHERE id=?',who.id);await mutate('members',{id:who.id,username:m!.username,name:m!.name,role:profile,capabilities:caps},manager);return {...who,profile,capabilities:caps} as Member;};
const ops=(path:string,b:Row,who:Member=operator)=>operationMutate('ops/'+path,{operationKey:key(),...b},who) as Promise<Row>;
const q=(c:string)=>({text:c,required:true,critical:false,target:'atividade',allowNa:true,noteOn:['NC']});

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 planner=await set(await addMember(db,'planner'),['planejamento'],'planner');
 operator=await set(await addMember(db,'operator'),[],'operator');
 viewer=await set(await addMember(db,'fueler'),['acompanhamento'],'fueler');
 const reg=(p:string,b:Row)=>registryMutate('registry/'+p,b,manager) as Promise<{id:string}>;
 org=(await reg('orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'})).id;
 loc=(await reg('locations',{kind:'unidade',name:'Base Açu'})).id;
 const type=(await reg('equipment-types',{name:'Empilhadeira'})).id;
 await db.run("UPDATE equipment SET type_id=? WHERE id IN ('eq1','eq2')",type);
 catBlock=(await reg('categories',{kind:'bloqueio',name:'Chuva'})).id;
 catOcc=(await reg('categories',{kind:'ocorrencia',name:'Observação'})).id;
 catImpact=(await reg('categories',{kind:'impacto',name:'Atraso de material'})).id;
 flow=(await flowsMutate('flows/save',{code:'MOV',name:'Movimentação',steps:[
  {key:'prep-0001',name:'Preparação'},
  {key:'insp-0001',name:'Inspeção',needs:[{equipmentTypeId:type,quantity:1}]},
  {key:'move-0001',name:'Movimentação',dependsOn:['prep-0001','insp-0001']},
 ]},manager) as {id:string}).id;
 await reg('checklists',{code:'CK-ATV',title:'Liberação da área',moment:'pre_atividade',mandatory:true,links:{activityTypeIds:[flow]},questions:[q('Área isolada?'),{...q('Risco de queda?'),critical:true}]});
 await reg('checklists',{code:'CK-EQ',title:'Pré-uso empilhadeira',moment:'pre_uso',mandatory:false,links:{equipmentTypeIds:[type]},questions:[{...q('Freios?'),critical:true,target:'equipamento',allowNa:false}]});
 await reg('checklists',{code:'CK-POS',title:'Encerramento',moment:'pos_atividade',mandatory:true,links:{activityTypeIds:[flow]},questions:[q('Área limpa?')]});
});
after(async()=>{await ctx.drop();});

/** Cria e lança uma OS completa com o equipamento na Inspeção. */
async function launch(day:number,eq='eq1'){
 const {id}=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,id)).plan;
 const times:Record<string,[string,string]>={'prep-0001':[at(day,8),at(day,10)],'insp-0001':[at(day,8),at(day,10)],'move-0001':[at(day,10),at(day,12)]};
 await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(day,7),plannedEnd:at(day,18),steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:times[s.step_key][0],plannedEnd:times[s.step_key][1],needs:s.needs.map((n:Row)=>({equipmentTypeId:n.equipment_type_id,functionId:n.function_id,quantity:n.quantity})),equipmentIds:s.step_key==='insp-0001'?[eq]:[],operatorIds:[]}))},planner);
 const v=(await planDetail(planner,id)).plan.version;
 const r=await planningMutate('planning/launch',{id,version:v,launchKey:key()},planner) as {workOrderId:string};
 return r.workOrderId;
}
const detail=(wo:string,who:Member=operator)=>orderDetail(who,wo);
const step=async(wo:string,k:string)=>(await detail(wo)).steps.find((s:Row)=>s.step_key===k)!;
async function fill(wo:string,code:string,answers:Record<string,{answer:string,note?:string}>,extra:Row={}){
 const d=await detail(wo);
 const req=d.requirements.find((r:Row)=>r.code===code&&(!extra.equipmentId||r.equipment_id===extra.equipmentId))!;
 const {id}=await ops('checklist/start',{workOrderId:wo,requirementId:req.id});
 const qs=(await detail(wo)).questions.filter((x:Row)=>x.version_id===req.version_id);
 for(const x of qs){const a=answers[x.text];if(a)await ops('checklist/answer',{instanceId:id,questionId:x.id,...a,...extra});}
 return {id,questions:qs};
}

test('acesso: só quem tem Operação executa; acompanhamento consulta',async()=>{
 const wo=await launch(3);
 const d=await detail(wo,viewer);
 assert.equal(d.can.execute,false);assert.equal(d.requirements.length,3,'atividade (2) + equipamento eq1 (1)');
 const s=d.steps.find((x:Row)=>x.step_key==='prep-0001')!;void s;
 await rejects(ops('start',{stepId:s.id},viewer),403);
 await rejects(ops('start',{stepId:s.id},planner),403);
});

test('execução: checklist pré-atividade, paralelismo, dependência, idempotência e corrida',async()=>{
 const wo=await launch(5);
 const prep=await step(wo,'prep-0001'),insp=await step(wo,'insp-0001'),move=await step(wo,'move-0001');
 assert.match((await startCheck(operator,prep.id)).blockers.join(' '),/Checklist obrigatório pendente: Liberação da área/);
 await rejects(ops('start',{stepId:prep.id}),409,/Liberação da área/);
 const ck=await fill(wo,'CK-ATV',{'Área isolada?':{answer:'NC'},'Risco de queda?':{answer:'C'}});
 await rejects(ops('checklist/complete',{instanceId:ck.id}),409,/observação obrigatória para NC/);
 await ops('checklist/answer',{instanceId:ck.id,questionId:ck.questions[0].id,answer:'C'});
 await ops('checklist/complete',{instanceId:ck.id});
 await rejects(ops('checklist/answer',{instanceId:ck.id,questionId:ck.questions[0].id,answer:'NC',note:'x'}),409,/concluído/);
 await pgRejects(db.run("UPDATE checklist_answers SET answer='NA' WHERE instance_id=?",ck.id),/concluído/);
 const k=key();
 await operationMutate('ops/start',{operationKey:k,stepId:prep.id},operator);
 assert.equal((await operationMutate('ops/start',{operationKey:k,stepId:prep.id},operator) as Row).repeated,true);
 assert.equal((await db.all("SELECT * FROM execution_events WHERE os_step_id=? AND kind='inicio'",prep.id)).length,1);
 const r=await Promise.allSettled([ops('start',{stepId:insp.id}),ops('start',{stepId:insp.id})]);
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1,'duas tentativas simultâneas: um só início');
 assert.equal((await db.first('SELECT status FROM work_orders WHERE id=?',wo))!.status,'em_andamento');
 await rejects(ops('start',{stepId:move.id}),409,/Aguardando a conclusão de “Preparação”.*Aguardando a conclusão de “Inspeção”/);
 await pgRejects(db.run("UPDATE execution_events SET kind='termino' WHERE os_step_id=?",prep.id),/não pode ser alterado/);
 await pgRejects(db.run('DELETE FROM audits'),/Auditoria não pode ser alterada/);
 await ops('finish',{stepId:prep.id});await ops('finish',{stepId:insp.id});
});

test('impacto: mesmo registro do apontamento, sem bloqueio; fim opcional e solução registrada depois com o fim',async()=>{
 const wo=await launch(23,'eq2');
 const prep=await step(wo,'prep-0001');
 const t0=new Date(Date.now()-3*3600000).toISOString(),t1=new Date(Date.now()-2*3600000).toISOString();
 // Sem fim: fica em aberto, sem severidade nem bloqueio; o início é o "quando ocorreu".
 const open=await ops('note',{stepId:prep.id,kind:'impacto',categoryId:catImpact,description:'Caminhão do material atrasou',occurredAt:t0,severity:'alta',equipmentId:'eq2'});
 let o=(await db.first('SELECT * FROM occurrences WHERE id=?',open.id))!;
 assert.deepEqual([o.status,o.blocking,o.severity,o.equipment_id,o.impact_start,o.impact_end],['aberto',0,null,null,t0,null]);
 assert.equal((await step(wo,'prep-0001')).status,'nao_iniciada','impacto não bloqueia a etapa');
 // Solução depois: exige como foi resolvido e o fim (não antes do início, não no futuro).
 await rejects(ops('resolve',{id:open.id,resolution:'Chegou',impactEnd:new Date(Date.now()-4*3600000).toISOString()}),400,/antes do início/);
 await rejects(ops('resolve',{id:open.id,resolution:'Chegou',impactEnd:new Date(Date.now()+3600000).toISOString()}),400,/futuro/);
 // Fim igual ao início é aceito (solução registrada no mesmo minuto da abertura).
 const quick=await ops('note',{stepId:prep.id,kind:'impacto',description:'Portão travou',occurredAt:t1});
 await ops('resolve',{id:quick.id,resolution:'Destravado na hora',impactEnd:t1});
 await ops('resolve',{id:open.id,resolution:'Material chegou e foi descarregado',impactEnd:t1});
 o=(await db.first('SELECT * FROM occurrences WHERE id=?',open.id))!;
 assert.deepEqual([o.status,o.impact_end,o.resolution],['resolvido',t1,'Material chegou e foi descarregado']);
 // Com o fim informado no registro: já nasce encerrado.
 const closed=await ops('note',{stepId:prep.id,kind:'impacto',description:'Vento acima do limite',occurredAt:t0,impactEnd:t1});
 o=(await db.first('SELECT * FROM occurrences WHERE id=?',closed.id))!;
 assert.deepEqual([o.status,o.impact_start,o.impact_end],['resolvido',t0,t1]);
 await rejects(ops('note',{stepId:prep.id,kind:'impacto',description:'Fim antes do início',occurredAt:t1,impactEnd:t0}),400,/antes do início/);
});

test('bloqueios: dois bloqueios exigem duas resoluções; ocorrência e impacto não param o relógio',async()=>{
 const wo=await launch(7,'eq2');
 const ck=await fill(wo,'CK-ATV',{'Área isolada?':{answer:'C'},'Risco de queda?':{answer:'C'}});await ops('checklist/complete',{instanceId:ck.id});
 const prep=await step(wo,'prep-0001');
 await ops('start',{stepId:prep.id});
 await ops('note',{stepId:prep.id,kind:'ocorrencia',categoryId:catOcc,description:'Visita da fiscalização'});
 assert.equal((await step(wo,'prep-0001')).status,'em_execucao');
 await rejects(ops('block',{stepId:prep.id,description:'Sem categoria'}),400,/categoria/);
 const b1=await ops('block',{stepId:prep.id,categoryId:catBlock,description:'Chuva forte'});
 // Impacto sem marcar "bloqueia" é só apontamento: não para o relógio.
 await ops('note',{stepId:prep.id,kind:'impacto',blocking:false,categoryId:catImpact,description:'Guindaste atrasou'});
 const b2=await ops('block',{stepId:prep.id,categoryId:catBlock,description:'Material atrasou'});
 const d=await detail(wo);
 assert.equal(d.steps.find((s:Row)=>s.id===prep.id)!.status,'bloqueada');
 const iv=d.intervals.filter((i:Row)=>i.os_step_id===prep.id);
 assert.deepEqual(iv.map((i:Row)=>[i.kind,!!i.end_at]),[['ativo',true],['interrompido',false]],'um só intervalo de parada para bloqueios sobrepostos');
 await ops('resolve',{id:b1.id,resolution:'Chuva passou'});
 await rejects(ops('resume',{stepId:prep.id}),409,/bloqueio aberto/);
 await ops('resolve',{id:b2.id,resolution:'Material chegou'});
 await ops('resume',{stepId:prep.id});
 await ops('pause',{stepId:prep.id,reason:'Almoço'});
 await ops('resume',{stepId:prep.id});
 const iv2=(await detail(wo)).intervals.filter((i:Row)=>i.os_step_id===prep.id);
 assert.deepEqual(iv2.map((i:Row)=>i.kind),['ativo','interrompido','ativo','interrompido','ativo']);
 await pgRejects(db.run("UPDATE occurrences SET description='x' WHERE id=?",b1.id),/não pode ser alterado/);
 await ops('block',{stepId:prep.id,categoryId:catBlock,description:'Chuva de novo'});
 await rejects(ops('finish',{stepId:prep.id}),400,/informe como o impedimento foi resolvido/);
 await ops('finish',{stepId:prep.id,resolution:'Encerrada sob chuva fraca, área coberta'});
 assert.equal((await step(wo,'prep-0001')).status,'concluida');
 // Registro tardio permitido após o término, identificado.
 const late=await ops('note',{stepId:prep.id,kind:'ocorrencia',description:'Esquecido: lona rasgada',occurredAt:new Date(Date.now()-3600000).toISOString()});
 assert.equal((await db.first('SELECT late FROM occurrences WHERE id=?',late.id))!.late,1);
});

/** OS em andamento com Preparação e Inspeção em execução (nenhuma das duas depende de outra etapa).
 * Inspeção com EMP-02: a NC crítica do teste seguinte, em EMP-01, conta só a etapa dela. */
async function running(day:number,eq='eq2'){
 const wo=await launch(day,eq);
 const ck=await fill(wo,'CK-ATV',{'Área isolada?':{answer:'C'},'Risco de queda?':{answer:'C'}});await ops('checklist/complete',{instanceId:ck.id});
 const prep=await step(wo,'prep-0001'),insp=await step(wo,'insp-0001'),move=await step(wo,'move-0001');
 await ops('start',{stepId:prep.id});await ops('start',{stepId:insp.id});
 return {wo,prep,insp,move};
}
const pausing=(stepId:string,b:Row={})=>ops('note',{stepId,kind:'impacto',pausesOs:true,categoryId:catImpact,description:'Material não chegou',...b});
const intervalsOf=(stepId:string)=>db.all('SELECT * FROM step_intervals WHERE os_step_id=? ORDER BY start_at,end_at NULLS LAST',stepId);
const statuses=async(wo:string)=>[(await step(wo,'prep-0001')).status,(await step(wo,'insp-0001')).status];

// Dias abaixo de 21/02 para OS iniciadas: o teste de exportação conta, nesse dia, as OS iniciadas que terminariam depois dele.
test('impacto não bloqueia mais a etapa: a pergunta é se pausa a OS',async()=>{
 const {wo,prep}=await running(1);
 await rejects(ops('note',{stepId:prep.id,kind:'impacto',blocking:true,categoryId:catImpact,description:'Guindaste quebrou'}),400,/pausa a OS/);
 assert.equal((await step(wo,'prep-0001')).status,'em_execucao');
 // Impacto com bloqueio aberto antes da mudança: segue até a solução e o Retomar, como antes.
 const t0=new Date().toISOString(),ev=key(),oid=key();
 await db.run("INSERT INTO execution_events(id,work_order_id,os_step_id,kind,occurred_at,registered_at,author_id,author_name,operation_key) VALUES(?,?,?,'bloqueio',?,?,?,?,?)",ev,wo,prep.id,t0,t0,operator.id,operator.name,key());
 await db.run('UPDATE step_intervals SET end_at=?,end_event_id=? WHERE os_step_id=? AND end_at IS NULL',t0,ev,prep.id);
 await db.run("INSERT INTO step_intervals(id,os_step_id,kind,start_at,start_event_id) VALUES(?,?,'interrompido',?,?)",key(),prep.id,t0,ev);
 await db.run("UPDATE os_steps SET status='bloqueada' WHERE id=?",prep.id);
 await db.run("INSERT INTO occurrences(id,work_order_id,os_step_id,kind,blocking,category_id,description,impact_start,occurred_at,registered_at,author_id,author_name,operation_key) VALUES(?,?,?,'impacto',1,?,?,?,?,?,?,?,?)",oid,wo,prep.id,catImpact,'Guindaste quebrou',t0,t0,t0,operator.id,operator.name,key());
 await rejects(ops('resume',{stepId:prep.id}),409,/bloqueio aberto/);
 assert.match((await ops('resolve',{id:oid,resolution:'Guindaste reserva'})).message,/Retomar/);
 await ops('resume',{stepId:prep.id});
 assert.equal((await step(wo,'prep-0001')).status,'em_execucao');
});

test('impacto que pausa a OS: pausa as etapas em execução desde a hora informada',async()=>{
 const {wo,prep}=await running(2);
 await rejects(ops('note',{stepId:prep.id,kind:'impacto',pausesOs:true,description:'Sem categoria'}),400,/categoria/);
 await rejects(pausing(prep.id,{categoryId:catBlock}),400,/outro tipo/);
 await rejects(pausing(prep.id,{impactEnd:new Date().toISOString()}),400,/Finalizar impacto/);
 const start=(await intervalsOf(prep.id))[0].start_at as string;
 const occurredAt=new Date(Date.parse(start)+5).toISOString();
 assert.ok(Date.parse(occurredAt)<Date.now());
 const r=await pausing(prep.id,{occurredAt});
 assert.match(r.message,/2 etapa/);
 assert.deepEqual(await statuses(wo),['pausada','pausada']);
 assert.deepEqual((await intervalsOf(prep.id)).map(i=>[i.kind,i.start_at,i.end_at]),[['ativo',start,occurredAt],['interrompido',occurredAt,null]]);
 const o=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.deepEqual([o.pauses_os,o.blocking,o.impact_start,o.impact_end,o.status],[1,0,occurredAt,null,'aberto']);
 const ev=await db.all("SELECT * FROM execution_events WHERE work_order_id=? AND kind='pausa'",wo);
 assert.equal(ev.length,2);
 for(const e of ev)assert.deepEqual([e.detail.impact,e.detail.reason],[r.id,'Impacto: Atraso de material']);
 assert.equal(ev.find(e=>e.os_step_id===prep.id)!.occurred_at,occurredAt);
});

test('pausa por impacto não muda trecho fechado',async()=>{
 const {prep}=await running(4);
 await ops('pause',{stepId:prep.id,reason:'Almoço'});await ops('resume',{stepId:prep.id});
 const before=await intervalsOf(prep.id);
 assert.equal(before.length,3);
 await pausing(prep.id,{occurredAt:new Date(Date.now()-3600000).toISOString()});
 const after=await intervalsOf(prep.id);
 assert.deepEqual(after.slice(0,2),before.slice(0,2),'trechos fechados antes continuam iguais');
 const current=before[2].start_at;
 assert.deepEqual(after.slice(2).map(i=>[i.kind,i.start_at,i.end_at]),[['ativo',current,current],['interrompido',current,null]],'a pausa começa no início do trecho atual');
 assert.equal((await db.first("SELECT occurred_at FROM execution_events WHERE os_step_id=? AND kind='pausa' AND detail->>'impact' IS NOT NULL",prep.id))!.occurred_at,current);
});

test('com a OS pausada por impacto, Iniciar e Retomar são recusados',async()=>{
 const {prep,move}=await running(6);
 await pausing(prep.id);
 await rejects(ops('resume',{stepId:prep.id}),409,/OS pausada por impacto/);
 // Movimentação ainda espera Preparação e Inspeção: a pausa por impacto é conferida antes.
 await rejects(ops('start',{stepId:move.id}),409,/OS pausada por impacto/);
});

test('finalizar o impacto retoma só as etapas que ele pausou',async()=>{
 const {wo,prep,insp}=await running(8);
 await ops('pause',{stepId:insp.id,reason:'Troca de turno'});
 const r=await pausing(prep.id);
 assert.match(r.message,/1 etapa/);
 const done=await ops('impact/finish',{id:r.id});
 assert.match(done.message,/1 etapa\(s\) retomada/);
 assert.deepEqual(await statuses(wo),['em_execucao','pausada']);
 const o=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.equal(o.status,'resolvido');assert.ok(o.impact_end);
 assert.equal(o.impact_end,o.resolved_at);assert.equal(o.resolution,null);
 const back=await db.all("SELECT * FROM execution_events WHERE work_order_id=? AND kind='retomada'",wo);
 assert.deepEqual(back.map(e=>[e.os_step_id,e.detail.impact]),[[prep.id,r.id]]);
});

test('dois impactos que pausam: a OS só volta ao finalizar o último',async()=>{
 const {wo,prep,insp}=await running(10);
 const first=await pausing(prep.id);
 // Nenhuma etapa em execução, mas a OS já está pausada: o novo impacto se junta à pausa.
 const second=await pausing(insp.id,{description:'Guindaste parado'});
 assert.match(second.message,/continua pausada/);
 assert.match((await ops('impact/finish',{id:first.id})).message,/continua pausada/);
 assert.deepEqual(await statuses(wo),['pausada','pausada']);
 assert.match((await ops('impact/finish',{id:second.id,resolution:'Guindaste reserva'})).message,/2 etapa\(s\) retomada/);
 assert.deepEqual(await statuses(wo),['em_execucao','em_execucao']);
 assert.equal((await db.first('SELECT resolution FROM occurrences WHERE id=?',second.id))!.resolution,'Guindaste reserva');
});

test('impacto que pausa exige etapa em execução ou OS já pausada',async()=>{
 // OS lançada sem nada iniciado (fora do dia 21/02, que a exportação conta).
 const wo=await launch(25);
 await rejects(pausing((await step(wo,'prep-0001')).id),409,/Nenhuma etapa em execução/);
});

test('retomada barrada ao finalizar: a etapa fica pausada e a mensagem diz por quê',async()=>{
 const {wo,prep,insp}=await running(12);
 const r=await pausing(prep.id);
 const imp=await conditionMutate('condition/open',{equipmentId:'eq2',reason:'Pneu furado'},manager) as {id:string};
 try{
  const done=await ops('impact/finish',{id:r.id});
  assert.match(done.message,/1 etapa\(s\) retomada/);
  assert.match(done.message,/Inspeção/);assert.match(done.message,/continua pausada/);
  assert.equal((await db.first('SELECT status FROM occurrences WHERE id=?',r.id))!.status,'resolvido');
  assert.deepEqual(await statuses(wo),['em_execucao','pausada']);
 }finally{await conditionMutate('condition/release',{id:imp.id,reason:'Pneu trocado',evidence:'OM 81'},manager);}
 // Depois da liberação técnica, o Retomar de sempre volta a valer.
 await ops('resume',{stepId:insp.id});
 assert.deepEqual(await statuses(wo),['em_execucao','em_execucao']);
});

test('ops/resolve num impacto que pausa também retoma',async()=>{
 const {wo,prep}=await running(15);
 const r=await pausing(prep.id);
 await rejects(ops('resolve',{id:r.id}),400,/Como foi resolvido/);
 const before=Date.now();
 // O fim informado é ignorado (aqui seria antes do início): vale a hora atual.
 const done=await ops('resolve',{id:r.id,resolution:'ok',impactEnd:new Date(Date.now()-86400000).toISOString()});
 assert.match(done.message,/2 etapa\(s\) retomada/);
 assert.deepEqual(await statuses(wo),['em_execucao','em_execucao']);
 const o=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.deepEqual([o.status,o.resolution,o.impact_end],['resolvido','ok',o.resolved_at]);
 assert.ok(Date.parse(o.impact_end)>=before);
});

test('toque duplo não duplica',async()=>{
 const {wo,prep}=await running(16);
 const body={operationKey:key(),stepId:prep.id,kind:'impacto',pausesOs:true,categoryId:catImpact,description:'Material não chegou'};
 const r=await operationMutate('ops/note',body,operator) as Row;
 assert.equal((await operationMutate('ops/note',body,operator) as Row).repeated,true);
 const count=async(kind:string)=>(await db.all('SELECT count(*)::int n FROM execution_events WHERE work_order_id=? AND kind=? GROUP BY os_step_id',wo,kind)).map(x=>x.n);
 assert.deepEqual(await count('pausa'),[1,1]);
 const finish={operationKey:key(),id:r.id};
 await operationMutate('ops/impact/finish',finish,operator);
 assert.equal((await operationMutate('ops/impact/finish',finish,operator) as Row).repeated,true);
 assert.equal((await ops('impact/finish',{id:r.id})).repeated,true);
 assert.deepEqual(await count('retomada'),[1,1]);
});

test('hora informada no futuro (tolerância do relógio): a pausa não começa depois do registro',async()=>{
 const {wo,prep}=await running(19);
 const r=await pausing(prep.id,{occurredAt:new Date(Date.now()+30000).toISOString()});
 const o=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.ok(Date.parse(o.impact_start)<=Date.parse(o.registered_at),'o impacto que pausa começa no máximo no registro');
 for(const i of await db.all("SELECT i.* FROM step_intervals i JOIN os_steps s ON s.id=i.os_step_id WHERE s.work_order_id=? AND i.kind='interrompido'",wo))
  assert.ok(Date.parse(i.start_at)<=Date.parse(o.registered_at),'a pausa da etapa começa no máximo no registro');
 await ops('impact/finish',{id:r.id});
 const done=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.ok(Date.parse(done.impact_end)>=Date.parse(done.impact_start));
 const negative=await db.all('SELECT i.* FROM step_intervals i JOIN os_steps s ON s.id=i.os_step_id WHERE s.work_order_id=? AND i.end_at IS NOT NULL AND i.end_at::timestamptz < i.start_at::timestamptz',wo);
 assert.deepEqual(negative,[],'nenhum trecho termina antes de começar');
});

test('impacto de outra pausa não retoma etapa que ele não pausou',async()=>{
 // Dia 3 com EMP-02: o mesmo do teste antigo de impacto que bloqueia (o dia 20 vai até a 0 h do dia 21).
 const {wo,prep}=await running(3);
 const a=await pausing(prep.id);
 const imp=await conditionMutate('condition/open',{equipmentId:'eq2',reason:'Freio com folga'},manager) as {id:string};
 try{assert.match((await ops('impact/finish',{id:a.id})).message,/Inspeção.*continua pausada/);}
 finally{await conditionMutate('condition/release',{id:imp.id,reason:'Freio ajustado',evidence:'OM 82'},manager);}
 // Liberado, mas ninguém retomou a Inspeção. Um impacto novo pausa só a Preparação.
 assert.deepEqual(await statuses(wo),['em_execucao','pausada']);
 const b=await pausing(prep.id,{description:'Guindaste parado'});
 assert.match(b.message,/1 etapa/);
 assert.match((await ops('impact/finish',{id:b.id})).message,/1 etapa\(s\) retomada/);
 assert.deepEqual(await statuses(wo),['em_execucao','pausada'],'a Inspeção continua esperando o Retomar');
});

test('pauses_os não pode ser alterado',async()=>{
 const {prep}=await running(18);
 const r=await pausing(prep.id);
 await pgRejects(db.run("UPDATE occurrences SET status='resolvido',resolved_at=?,pauses_os=0 WHERE id=?",new Date().toISOString(),r.id),/não pode ser alterado/);
});

test('NC crítica de equipamento: bloqueio global imediato, interrupção, sem liberação por resposta C',async()=>{
 const wo=await launch(9,'eq1');
 const ck=await fill(wo,'CK-ATV',{'Área isolada?':{answer:'C'},'Risco de queda?':{answer:'C'}});await ops('checklist/complete',{instanceId:ck.id});
 const insp=await step(wo,'insp-0001');
 await ops('start',{stepId:insp.id});
 const eqck=await fill(wo,'CK-EQ',{},{equipmentId:'eq1'});
 await rejects(ops('checklist/answer',{instanceId:eqck.id,questionId:eqck.questions[0].id,answer:'NA'}),400,/não aceita N\/A/);
 const r=await ops('checklist/answer',{instanceId:eqck.id,questionId:eqck.questions[0].id,answer:'NC',note:'Pedal sem resposta'});
 assert.match(r.message,/bloqueado em todo o sistema.*1 etapa/);
 assert.equal((await step(wo,'insp-0001')).status,'bloqueada');
 const imp=await db.first("SELECT * FROM equipment_impediments WHERE equipment_id='eq1' AND released_at IS NULL");
 assert.equal(imp!.kind,'nc_critica');
 // Responder C depois não libera; resolver o bloqueio local também não.
 await ops('checklist/answer',{instanceId:eqck.id,questionId:eqck.questions[0].id,answer:'C'});
 assert.ok(await db.first("SELECT 1 FROM equipment_impediments WHERE equipment_id='eq1' AND released_at IS NULL"));
 const local=(await detail(wo)).occurrences.find((o:Row)=>o.impediment_id===imp!.id)!;
 const msg=await ops('resolve',{id:local.id,resolution:'Operador ciente'});
 assert.match(msg.message,/continua bloqueado/);
 await rejects(ops('resume',{stepId:insp.id}),409,/continua bloqueado/);
 // Outro planejamento não consegue reservar o equipamento.
 await rejects(launch(11,'eq1'),409,/bloqueado por impedimento técnico/);
 await conditionMutate('condition/release',{id:imp!.id,reason:'Freio regulado',evidence:'OM 77'},manager);
 await ops('resume',{stepId:insp.id});
 assert.equal((await step(wo,'insp-0001')).status,'em_execucao');
});

test('encerramento: pendente sem checklist pós-atividade; automático e único depois; equipamento ocupado até o último dia previsto da etapa',async()=>{
 const wo=await launch(13,'eq2');
 const ck=await fill(wo,'CK-ATV',{'Área isolada?':{answer:'C'},'Risco de queda?':{answer:'C'}});await ops('checklist/complete',{instanceId:ck.id});
 const prep=await step(wo,'prep-0001'),insp=await step(wo,'insp-0001'),move=await step(wo,'move-0001');
 await ops('start',{stepId:insp.id});
 // Etapa em execução: o equipamento fica ocupado nos dias previstos da etapa (13/02, o dia todo) e
 // não por tempo indeterminado.
 const other=await planningMutate('planning/create',{activityTypeId:flow},planner) as {id:string};
 const p=(await planDetail(planner,other.id)).plan;
 const save=(a:string,b:string)=>planningMutate('planning/save',{id:other.id,version:p.version,steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:s.step_key==='insp-0001'?a:null,plannedEnd:s.step_key==='insp-0001'?b:null,needs:[],equipmentIds:s.step_key==='insp-0001'?['eq2']:[],operatorIds:[]}))},planner);
 await rejects(save(at(13,9,30),at(13,11)),409);
 const later=await availability(planner,new URL(`http://x/?start=${encodeURIComponent(at(14,8))}&end=${encodeURIComponent(at(14,9))}`)) as Row;
 assert.equal(later.equipment.find((e:Row)=>e.id==='eq2').status,'livre','depois do último dia previsto da etapa, o equipamento pode ser planejado');
 await ops('start',{stepId:prep.id});
 await ops('finish',{stepId:prep.id});await ops('finish',{stepId:insp.id});
 await ops('start',{stepId:move.id});
 const r=await ops('finish',{stepId:move.id});
 assert.equal(r.closure,'encerramento_pendente');
 const w1=await db.first('SELECT * FROM work_orders WHERE id=?',wo);
 assert.equal(w1!.status,'encerramento_pendente');assert.ok(w1!.actual_end,'término físico preservado');
 const pos=await fill(wo,'CK-POS',{'Área limpa?':{answer:'C'}});
 const done=await ops('checklist/complete',{instanceId:pos.id});
 assert.equal(done.closure,'concluida');
 const w2=await db.first('SELECT * FROM work_orders WHERE id=?',wo);
 assert.equal(w2!.status,'concluida');assert.equal(w2!.actual_end,w1!.actual_end,'encerramento administrativo não altera o término operacional');
 assert.equal((await db.all("SELECT * FROM execution_events WHERE work_order_id=? AND kind='encerramento'",wo)).length,1);
 // Apontamento complementar após o encerramento continua possível (registro tardio identificado).
 await ops('note',{stepId:move.id,kind:'ocorrencia',description:'Conferência posterior'});
});

test('dispensa formal pelo Planejamento libera dependentes e reservas',async()=>{
 const wo=await launch(17,'eq2');
 const insp=await step(wo,'insp-0001');
 await rejects(operationMutate('ops/dispense',{stepId:insp.id,reason:'x'},operator),403);
 await operationMutate('ops/dispense',{stepId:insp.id,reason:'Equipamento inspecionado ontem'},planner);
 assert.equal((await step(wo,'insp-0001')).status,'dispensada');
 assert.equal((await db.all("SELECT * FROM reservations r JOIN os_steps o ON o.plan_step_id=r.plan_step_id WHERE o.id=? AND r.status<>'liberada'",insp.id)).length,0);
 assert.ok(!(await startCheck(operator,(await step(wo,'move-0001')).id)).blockers.some((b:string)=>/Inspeção/.test(b)));
});

test('painel de OS, planilha, relatório e exportação: escopo, tempo efetivo sem dupla contagem e auditoria',async()=>{
 const wo=await launch(21,'eq2');
 const ck=await fill(wo,'CK-ATV',{'Área isolada?':{answer:'C'},'Risco de queda?':{answer:'C'}});await ops('checklist/complete',{instanceId:ck.id});
 const prep=await step(wo,'prep-0001'),insp=await step(wo,'insp-0001');
 await ops('start',{stepId:prep.id});await ops('start',{stepId:insp.id});
 await ops('note',{stepId:insp.id,kind:'ocorrencia',categoryId:catOcc,description:'=CMD()'});
 await ops('pause',{stepId:prep.id,reason:'Aguardando material'});await ops('finish',{stepId:insp.id});
 // Horários fixos: Preparação 08:00–09:00 (parada 09:00–09:30) e Inspeção 08:30–10:00, em paralelo.
 await db.run('ALTER TABLE step_intervals DISABLE TRIGGER interval_guard');
 try{
  await db.run("UPDATE step_intervals SET start_at=?,end_at=? WHERE os_step_id=? AND kind='ativo'",at(21,8),at(21,9),prep.id);
  await db.run("UPDATE step_intervals SET start_at=?,end_at=? WHERE os_step_id=? AND kind='interrompido'",at(21,9),at(21,9,30),prep.id);
  await db.run("UPDATE step_intervals SET start_at=?,end_at=? WHERE os_step_id=?",at(21,8,30),at(21,10),insp.id);
 }finally{await db.run('ALTER TABLE step_intervals ENABLE TRIGGER interval_guard');}
 const url=(q:string)=>new URL('http://x/api/'+q);

 const board=await opsBoard(viewer,url('ops/board?group=andamento'));
 const card=board.orders.find(o=>o.id===wo)!;
 assert.ok(card,'OS em andamento no painel');assert.equal(card.steps.length,3);assert.equal(card.intervals.length,3);assert.equal(card.occurrences.length,1);
 assert.ok(board.counts.andamento>=1);assert.equal(board.canExecute,false);
 assert.ok((await opsBoard(viewer,url('ops/board?group=todas&q=mov'))).orders.some(o=>o.id===wo),'busca pelo código da atividade');
 await rejects(opsBoard(viewer,url('ops/board?group=qualquer')),400);
 assert.ok((await opsDashboard(operator)).kpis.running>=1);

 assert.equal((await orderReport(operator,wo)).effective,120*60000,'união dos intervalos ativos: 2h, não 2h30');

 const book=await orderWorkbook(viewer,wo);
 assert.match(book.headers.get('Content-Type')||'',/spreadsheetml/);assert.match(book.headers.get('Content-Disposition')||'',/OS-\d{6}_/);
 assert.equal(new TextDecoder().decode(new Uint8Array(await book.arrayBuffer()).slice(0,2)),'PK');
 assert.ok(await db.first("SELECT 1 FROM audits WHERE action='Exportação: planilha da OS' AND entity_id=? AND author_id=?",wo,viewer.id));

 const n=(await db.first('SELECT number FROM work_orders WHERE id=?',wo))!.number;
 const osCsv=await (await exportData(viewer,url('export?sets=os&format=csv'))).text();
 const line=osCsv.split('\r\n').find(l=>l.startsWith(`"OS ${String(n).padStart(6,'0')}"`))!;
 assert.ok(line.includes(';120;30;'),'tempo efetivo 120 min e parado 30 min');
 const notes=await (await exportData(viewer,url('export?sets=apontamentos&format=csv'))).text();
 assert.ok(notes.includes(`"'=CMD()"`),'fórmula neutralizada');
 const zipped=await exportData(viewer,url('export?sets=os,etapas,periodos&format=csv'));
 assert.equal(zipped.headers.get('Content-Type'),'application/zip');
 const all=await exportData(viewer,url('export?sets=os,etapas,periodos,apontamentos,checklists&format=xlsx&start=2031-02-21&end=2031-02-21'));
 assert.equal(new TextDecoder().decode(new Uint8Array(await all.arrayBuffer()).slice(0,2)),'PK');
 assert.ok(await db.first("SELECT 1 FROM audits WHERE action='Exportação: planilha de dados' AND author_id=?",viewer.id));
 assert.equal((await exportPreview(viewer,url('export/preview?sets=os&start=2031-02-21&end=2031-02-21'))).counts.os,1);
 await rejects(exportData(viewer,url('export?sets=supplies')),403);
 await rejects(exportData(viewer,url('export?sets=os,qualquer')),400);
 await rejects(exportData(viewer,url('export?sets=os&start=2031-02-22&end=2031-02-21')),400);

 // Escopo: quem só vê outra organização não enxerga a OS em nenhuma saída.
 const other=(await registryMutate('registry/orgs',{name:'Cliente B',acronym:'CLB',category:'cliente',color:'#F47A04'},manager) as {id:string}).id;
 const scoped=await addMember(db,'operator');const m=await db.first('SELECT * FROM members WHERE id=?',scoped.id);
 await mutate('members',{id:scoped.id,username:m!.username,name:m!.name,role:'fueler',capabilities:['acompanhamento'],orgScope:[other]},manager);
 assert.ok(!(await opsBoard(scoped,url('ops/board?group=todas'))).orders.some(o=>o.id===wo));
 await rejects(orderWorkbook(scoped,wo),404);
 assert.equal((await exportPreview(scoped,url('export/preview?sets=os,apontamentos'))).counts.os,0);
 await rejects(exportData(scoped,url(`export?sets=os&org=${org}`)),403);
 // A auditoria só aceita exportação de quem consulta OS (gatilho no banco, além do servidor).
 const fuelOnly=await addMember(db,'fueler');
 await pgRejects(db.run("INSERT INTO audits(id,action,entity_id,author_id,author_name,created_at,detail) VALUES(?,?,?,?,?,?,?)",key(),'Exportação: forjada',wo,fuelOnly.id,'x',new Date().toISOString(),'{}'),/Auditoria sem autorização/);
 await rejects(opsBoard(viewer,url('ops/board?group=constructor')),400);
 assert.equal((await opsBoard(viewer,url('ops/board?group=todas&q=99999999999'))).orders.length,0);
});

// Depois do teste de exportação: a OS cancelada (iniciada) contaria no dia 21/02.
test('cancelar a OS encerra o impacto que pausa',async()=>{
 const {wo,prep}=await running(26);
 const r=await pausing(prep.id);
 const w=(await db.first('SELECT version FROM work_orders WHERE id=?',wo))!;
 await cancelOrder({workOrderId:wo,version:w.version,reason:'Cliente desistiu'},planner);
 const o=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 const c=(await db.first('SELECT cancelled_at FROM work_orders WHERE id=?',wo))!;
 assert.deepEqual([o.status,o.impact_end,o.resolved_at,o.resolution],['resolvido',c.cancelled_at,c.cancelled_at,'OS cancelada: Cliente desistiu']);
});

// Ordem das travas: OS primeiro, apontamento depois (a de checkClosure e do cancelamento). Com a OS travada por outra
// transação, finalizar/resolver espera na OS sem ter travado o apontamento: se tivesse, o NOWAIT abaixo falharia.
for(const [path,body] of [['impact/finish',{}],['resolve',{resolution:'ok'}]] as [string,Row][])test(`ops/${path}: trava a OS antes do apontamento (sem deadlock com encerramento e cancelamento)`,async()=>{
 const {wo,prep}=await running(path==='resolve'?28:27);
 const r=await pausing(prep.id);
 let release=()=>{};const held=new Promise<void>(res=>{release=res});let locked=()=>{};const ready=new Promise<void>(res=>{locked=res});
 const holder=db.tx(async tx=>{await tx.first('SELECT id FROM work_orders WHERE id=? FOR UPDATE',wo);locked();await held;});
 await ready;
 const run=ops(path,{id:r.id,...body});run.catch(()=>{});
 try{
  let waiting=false;
  for(let i=0;i<100&&!waiting;i++){waiting=!!(await db.first("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%FROM work_orders%FOR UPDATE%' AND pid<>pg_backend_pid()"));if(!waiting)await new Promise(res=>setTimeout(res,20));}
  assert.ok(waiting,'a operação deveria estar esperando a trava da OS');
  const free=await db.tx(async tx=>tx.first('SELECT id FROM occurrences WHERE id=? FOR UPDATE NOWAIT',r.id));
  assert.equal(free?.id,r.id,'esperando a OS, o apontamento ainda não pode estar travado');
 }finally{release();await holder;}
 const done=await run;
 assert.match(done.message,/retomada/);
 assert.equal((await db.first('SELECT status FROM occurrences WHERE id=?',r.id))!.status,'resolvido');
});

test('ops/impact/finish e ops/resolve: 404 sem apontamento; repetir devolve repeated, sem mudar nada',async()=>{
 const {prep}=await running(29);
 const r=await pausing(prep.id);
 await rejects(ops('impact/finish',{id:crypto.randomUUID()}),404,/Impacto não encontrado\./);
 await rejects(ops('resolve',{id:crypto.randomUUID()}),404,/Apontamento não encontrado\./);
 await ops('impact/finish',{id:r.id});
 const o1=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.equal((await ops('impact/finish',{id:r.id})).repeated,true);
 assert.equal((await ops('resolve',{id:r.id,resolution:'x'})).repeated,true);
 assert.deepEqual((await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!,o1);
});

// Depois do teste de exportação (OS iniciada no dia 24).
test('OS que encerra com impacto que pausa aberto: o impacto termina com a OS; o que não pausa segue aberto',async()=>{
 const {wo,prep,insp,move}=await running(24);
 const other=await ops('note',{stepId:insp.id,kind:'impacto',categoryId:catImpact,description:'Chuva fina, sem parar'});
 const r=await pausing(prep.id);
 assert.deepEqual(await statuses(wo),['pausada','pausada']);
 // Finalizar etapa pausada por impacto é permitido; a Movimentação é dispensada pelo Planejamento e a OS encerra.
 await ops('finish',{stepId:prep.id});await ops('finish',{stepId:insp.id});
 const d=await operationMutate('ops/dispense',{stepId:move.id,reason:'Não será necessária'},planner) as Row;
 assert.equal(d.closure,'encerramento_pendente');
 const o=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.equal(o.status,'resolvido');assert.ok(o.impact_end);
 assert.deepEqual([o.impact_end,o.resolved_by,o.resolved_by_name,o.resolution],[o.resolved_at,planner.id,planner.name,'Etapas encerradas: impacto finalizado com a OS.']);
 assert.equal((await db.first('SELECT status FROM occurrences WHERE id=?',other.id))!.status,'aberto','impacto que não pausa segue em aberto');
 // Encerramento definitivo depois (checklist pós-atividade): o impacto já finalizado não muda.
 const pos=await fill(wo,'CK-POS',{'Área limpa?':{answer:'C'}});
 assert.equal((await ops('checklist/complete',{instanceId:pos.id})).closure,'concluida');
 const again=(await db.first('SELECT * FROM occurrences WHERE id=?',r.id))!;
 assert.deepEqual([again.resolved_at,again.impact_end,again.resolved_by],[o.resolved_at,o.impact_end,o.resolved_by]);
 assert.equal((await db.first('SELECT status FROM occurrences WHERE id=?',other.id))!.status,'aberto');
});
