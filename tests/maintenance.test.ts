import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {mutate} from '../lib/service';
import {registryMutate} from '../lib/registry';
import {maintenancePanel,maintenanceCriteria,maintenanceRecord,maintenanceRecords,maintenanceReadings,maintenanceMutate,openCorrective,endDowntime} from '../lib/maintenance';
import {conditionMutate} from '../lib/condition';
import {dateOf,localDay} from '../lib/maintenance-cycle';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,operator:Member,planner:Member,requester:Member,typeId:string;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{if(status)assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const key=()=>crypto.randomUUID();
const ago=(h:number)=>new Date(Date.now()-h*3600000).toISOString();
const today=()=>localDay(Date.now());
const set=async(who:Member,caps:string[],profile='fueler')=>{const m=await db.first('SELECT * FROM members WHERE id=?',who.id);await mutate('members',{id:who.id,username:m!.username,name:m!.name,role:profile,capabilities:caps},manager);return {...who,profile,capabilities:caps} as Member;};
const m=(path:string,b:Row,who:Member=tech)=>maintenanceMutate('maint/'+path,b,who) as Promise<Row>;
const panel=async(who:Member=tech)=>maintenancePanel(who,new URL('http://x/?periodo=30'));
const row=async(planId:string)=>(await panel()).rows.find((r:Row)=>r.planId===planId)!;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 // As horas congeladas aqui são relativas a "agora": jornada de 24 h para não depender da hora em que o teste roda (a jornada tem teste próprio em maintenance-kpis).
 await db.run("UPDATE maintenance_settings SET jornada_start='00:00',jornada_end='24:00' WHERE id='frota'");
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await set(await addMember(db,'maintainer'),[],'maintainer');
 operator=await set(await addMember(db,'operator'),[],'operator');
 planner=await set(await addMember(db,'planner'),['planejamento'],'planner');
 requester=await addMember(db,'fueler');// só Abastecimento: sem Manutenção, Planejamento nem Operação
 typeId=(await registryMutate('registry/equipment-types',{name:'Empilhadeira',hourlyValue:'180,00'},manager) as Row).id;
 await db.run("UPDATE equipment SET type_id=? WHERE id IN ('eq1','eq2')",typeId);
});
after(async()=>{await ctx.drop();});

const plan=(b:Row)=>m('plan',{tasks:['Trocar óleo','Verificar freios'],attention:['Vazamento no cilindro'],nonconformities:['Freio com folga'],cycleMode:'fixo',...b});

test('critério por dias: ciclo calculado, situação, início com parada e conclusão',async()=>{
 const {id}=await plan({equipmentId:'eq1',name:'Preventiva mensal',method:'dias',interval:30,tolerance:5,anchorDate:dateOf(today()-40)});
 let r=await row(id);
 assert.equal(r.status,'atrasada','venceu há 10 dias, além da abrangência de 5');assert.equal(r.remaining,-10);assert.equal(r.target,1);
 const p=await panel();
 assert.equal(p.cards.equipment,1);assert.equal(p.cards.atrasados,1);
 // Marco desatualizado é recusado; o início com parada bloqueia o equipamento.
 await rejects(m('start',{operationKey:key(),planId:id,cycle:2,startedAt:ago(3),responsibleId:'op1'}),409,/marcos mudaram/);
 const s=await m('start',{operationKey:key(),planId:id,cycle:1,startedAt:ago(3),responsibleId:'op1',teamIds:['op1'],stopped:true});
 assert.ok(await db.first("SELECT 1 FROM equipment_impediments WHERE equipment_id='eq1' AND kind='manutencao' AND released_at IS NULL"));
 await rejects(m('start',{operationKey:key(),planId:id,startedAt:ago(2),responsibleName:'Outro'}),409,/em andamento/);
 r=await row(id);assert.equal(r.openRecord!.id,s.id);
 await m('update',{id:s.id,items:[{done:true},{done:false}],nonconformities:['Freio com folga']});
 await m('note',{id:s.id,text:'Freio traseiro regulado'});
 await rejects(m('finish',{id:s.id,endedAt:ago(4)}),400,/depois do início/);
 const f=await m('finish',{id:s.id,endedAt:ago(1),items:[{done:true},{done:true}],nonconformities:['Freio com folga'],notes:'OK'});
 assert.equal(f.hours,2);
 assert.ok(!await db.first("SELECT 1 FROM equipment_impediments WHERE equipment_id='eq1' AND released_at IS NULL"),'fim da manutenção libera a parada');
 r=await row(id);
 assert.equal(r.status,'em_dia');assert.equal(r.firstOpen,2);assert.equal(r.remaining,20);assert.equal(r.lastDone!.cycle,1);
 const d=await maintenanceRecord(planner,s.id);
 assert.equal(d.record.hours,2);assert.equal(d.record.manHours,4);assert.equal(d.notes.length,1);assert.deepEqual((d.record as Row).items.map((x:Row)=>x.done),[true,true]);
 // Concluído não muda; só o gestor anula, e o marco volta a ficar em aberto.
 await rejects(m('update',{id:s.id,notes:'x'}),409);
 await rejects(m('void',{id:s.id,reason:'Engano'}),403);
 await m('void',{id:s.id,reason:'Registro em equipamento errado'},manager);
 r=await row(id);assert.equal(r.status,'atrasada');
 await assert.rejects(db.run("UPDATE maintenance_records SET notes='x' WHERE id=?",s.id),/não pode ser alterado/);
 await assert.rejects(db.run('DELETE FROM maintenance_records WHERE id=?',s.id),/não pode ser apagado/);
 assert.equal((await panel()).cards.hours.count,0,'anulado não conta horas');
});

test('leituras: nunca voltam, horímetro não anda mais que o tempo, abastecimento conta, operação registra',async()=>{
 await m('reading',{equipmentId:'eq2',kind:'horimetro',value:120,readAt:ago(10)},operator);
 await rejects(m('reading',{equipmentId:'eq2',kind:'horimetro',value:119,readAt:ago(5)}),409,/menor que a anterior/);
 await rejects(m('reading',{equipmentId:'eq2',kind:'horimetro',value:140,readAt:ago(5)}),409,/mais horas do que se passaram/);
 await rejects(m('reading',{equipmentId:'eq2',kind:'horimetro',value:121,readAt:ago(-2)}),400,/futuro/);
 await m('reading',{equipmentId:'eq2',kind:'horimetro',value:124.5,readAt:ago(5)});
 await rejects(m('reading',{equipmentId:'eq2',kind:'horimetro',value:130,readAt:ago(8)}),409,/maior que uma leitura registrada depois/);
 await rejects(m('reading',{equipmentId:'eq2',kind:'horimetro',value:130,readAt:ago(1)},planner),403);
 // Abastecimento com horímetro entra como leitura.
 await db.run("UPDATE fuels SET stock_milli=10000,provisional=0 WHERE id='gas'");
 await db.run("INSERT INTO supplies(id,operation_key,fuel_id,equipment_id,operator_id,quantity_milli,occurred_at,created_at,author_id,author_name,equipment_tag,equipment_name,operator_name,fuel_name,unit,hourmeter_milli,notes) VALUES('s1','k-s1','gas','eq2','op1',2000,?,?,?,'Gestor','EMP-02','Empilhadeira a gás','Operador Um','Gás','cilindros',127000,'Teste')",ago(2),ago(2),manager.id);
 const list=await maintenanceReadings(operator,new URL('http://x/?equipment=eq2'));
 const e=list.equipment.find((x:Row)=>x.id==='eq2')!;
 assert.equal(e.horimetro!.value,127);assert.equal(e.horimetro!.source,'abastecimento');
 assert.deepEqual(list.history.map((h:Row)=>h.source),['abastecimento','manual','manual']);
 // Anulação de leitura: só gestor, com motivo.
 const manual=list.history.find((h:Row)=>h.manual&&h.value===124.5)!;
 await rejects(m('reading/void',{id:manual.id,reason:'Digitação'}),403);
 await m('reading/void',{id:manual.id,reason:'Digitação'},manager);
 await assert.rejects(db.run('UPDATE equipment_readings SET value=1 WHERE id=?',manual.id),/não pode ser alterada/);
});

test('critério por horímetro: previsão pelo ritmo, leitura obrigatória no fim e regra do ciclo com motivo',async()=>{
 const {id}=await plan({equipmentId:'eq2',name:'Preventiva 50 h',method:'horimetro',interval:50,tolerance:10,anchorReading:100});
 let r=await row(id);
 assert.equal(r.current,127);assert.equal(r.status,'em_dia');assert.equal(r.remaining,23);assert.equal(r.firstOpenLabel,'150 h');
 const s=await m('start',{operationKey:key(),planId:id,startedAt:ago(1.5),responsibleName:'Mecânico terceirizado'});
 await rejects(m('finish',{id:s.id,endedAt:ago(0.5)}),400,/Leitura do horímetro/);
 await m('finish',{id:s.id,endedAt:ago(0.5),reading:127.5});
 r=await row(id);assert.equal(r.firstOpen,2);assert.equal(r.current,127.5);
 // Mudar a regra do ciclo exige motivo; mudar o método com registros é recusado.
 const c=(await maintenanceCriteria(tech)).plans.find((x:Row)=>x.id===id)!;
 const base={id,version:c.version,equipmentId:'eq2',name:c.name,method:'horimetro',interval:50,tolerance:10,anchorReading:100,tasks:c.tasks};
 await rejects(m('plan',{...base,interval:60}),400,/Motivo/);
 await m('plan',{...base,interval:60,reason:'Recomendação do fabricante'});
 await rejects(m('plan',{...base,version:c.version+1,method:'dias',anchorDate:'2030-01-01',reason:'x'}),409,/método não muda/);
 await rejects(m('plan',{...base,version:c.version+1,name:'Preventiva mensal 2',tolerance:70,interval:60,reason:'x'}),400,/abrangência/);
 const audit=await db.first("SELECT detail FROM audits WHERE action='Manutenção: critério atualizado' AND entity_id=?",id);
 assert.match(JSON.stringify(audit!.detail),/Recomendação do fabricante/);
 await rejects(plan({equipmentId:'eq2',name:'preventiva 50 H',method:'dias',interval:10,anchorDate:'2030-01-01'}),409,/mesmo nome|já tem um critério/);
});

test('corretivas: registro completo, em andamento com parada, liberação técnica de impedimento, cartões e acesso',async()=>{
 await rejects(m('corrective',{operationKey:key(),equipmentId:'eq1',startedAt:ago(5),endedAt:ago(4),responsibleId:'op1',points:[]}),400,/ponto manutenido/);
 const done=await m('corrective',{operationKey:key(),equipmentId:'eq1',startedAt:ago(50),endedAt:ago(49),responsibleId:'op1',points:['Troca da mangueira hidráulica'],failure:'Vazamento',notes:'Peça do estoque'});
 assert.equal((await db.first('SELECT late FROM maintenance_records WHERE id=?',done.id))!.late,1,'registrado mais de 24 h depois: tardio');
 // NC crítica aberta é liberada na corretiva, com justificativa.
 const imp=await conditionMutate('condition/open',{equipmentId:'eq1',reason:'Freio sem eficiência'},tech) as Row;
 const open=await m('corrective',{operationKey:key(),equipmentId:'eq1',startedAt:ago(3),responsibleName:'Oficina',stopped:true,failure:'Freio'});
 assert.equal((await db.all("SELECT id FROM equipment_impediments WHERE equipment_id='eq1' AND released_at IS NULL")).length,2);
 const detail=await maintenanceRecord(tech,open.id);
 assert.deepEqual(detail.impediments.map((i:Row)=>i.id),[imp.id],'mostra os outros impedimentos para liberar');
 await rejects(m('finish',{id:open.id,endedAt:ago(1),items:['Regulagem do freio'],releaseImpedimentIds:[imp.id]}),400,/Justificativa/);
 await m('finish',{id:open.id,endedAt:ago(1),items:['Regulagem do freio'],releaseImpedimentIds:[imp.id],releaseReason:'Freio regulado e testado'});
 assert.equal((await db.all("SELECT id FROM equipment_impediments WHERE equipment_id='eq1' AND released_at IS NULL")).length,0);
 const repeated=await m('corrective',{operationKey:key(),equipmentId:'eq1',startedAt:ago(2),endedAt:ago(1.5),responsibleId:'op1',points:['Aperto de parafusos']});
 const list=await maintenanceRecords(tech,new URL('http://x/?periodo=30'));
 assert.equal(list.cards.total,3,'o tardio de 50 h atrás também está no período de 30 dias');
 assert.ok(list.records.some((r:Row)=>r.id===repeated.id));
 assert.equal(list.cards.open,0);assert.equal(list.cards.top.tag,'EMP-01');
 const all=await maintenanceRecords(tech,new URL('http://x/?periodo=todos'));
 assert.equal(all.cards.total,3);assert.equal(all.cards.hours,3.5);
 // Acesso: consulta do painel para Planejamento/Operação; corretivas e critérios só para Manutenção.
 await panel(planner);await panel(operator);
 await rejects(panel(requester),403);
 await rejects(maintenanceRecords(planner,new URL('http://x/')),403);
 await rejects(maintenanceCriteria(operator),403);
 await rejects(m('corrective',{operationKey:key(),equipmentId:'eq1',startedAt:ago(1),responsibleName:'x'},planner),403);
});

/* ───────────── corretiva: origem, parada, lucro cessante e custos ───────────── */

/** Equipamento novo (cada teste de parada usa o seu, para as paradas de um teste não cobrirem as de outro). */
const equip=async(id:string,type:string|null=typeId)=>{await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,?,'Empilhadeira',?,ARRAY['diesel'],1)",id,id.toUpperCase(),'Empilhadeira '+id,type);return id;};
const rec=(id:string)=>db.first('SELECT *,lost_hours::float8 lost_hours FROM maintenance_records WHERE id=?',id) as Promise<Row>;
const impediment=(id:string)=>db.first('SELECT * FROM equipment_impediments WHERE id=?',id) as Promise<Row>;
const inMinutes=(n:number)=>new Date(Date.now()+n*60000).toISOString();

test('corretiva parada: parada começa na falha informada, termina na conclusão e o lucro cessante congela',async()=>{
 const eq=await equip('eq-falha'),failedAt=ago(5);
 const s=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(4),downtimeStart:failedAt,responsibleName:'Oficina',stopped:true,failure:'Mangueira rompida'});
 let r=await rec(s.id);
 assert.deepEqual([r.stopped,r.downtime_start,r.downtime_end,r.lost_hours,r.lost_cents],[1,failedAt,null,null,null],'a parada começa na falha, antes do início do trabalho');
 assert.equal((await impediment(r.impediment_id)).released_at,null,'equipamento impedido enquanto parado');
 const open=(await maintenanceRecord(tech,s.id)).record as Row;
 assert.ok(open.downtimeHours>=5&&open.downtimeHours<5.1,`parada aberta conta até agora (${open.downtimeHours})`);
 const endedAt=ago(1);
 await m('finish',{id:s.id,endedAt,items:['Troca da mangueira']});
 r=await rec(s.id);
 assert.deepEqual([r.downtime_end,r.lost_hours,r.lost_cents],[endedAt,4,72000],'4 h × R$ 180,00');
 assert.ok((await impediment(r.impediment_id)).released_at,'a conclusão libera o equipamento');
 // Mudar o valor/hora do tipo depois não muda o lucro cessante já congelado.
 await m('equipment-type',{id:typeId,hourlyValue:'250,00'});
 try{
  const d=(await maintenanceRecord(tech,s.id)).record as Row;
  assert.deepEqual([d.downtimeHours,d.lost_hours,d.lost_cents,d.hourly_cents,d.origin],[4,4,72000,25000,'outro']);
 }finally{await m('equipment-type',{id:typeId,hourlyValue:'180,00'});}
 const listed=(await maintenanceRecords(tech,new URL('http://x/?periodo=todos&equipment='+eq))).records[0];
 assert.deepEqual([listed.downtime_start,listed.downtime_end,listed.downtimeHours,listed.lost_hours,listed.lost_cents,listed.hourly_cents,listed.parts_cents,listed.labor_cents,listed.checklist_instance_id],
  [failedAt,endedAt,4,4,72000,18000,null,null,null]);
});

test('liberação técnica avulsa encerra a parada sem concluir a corretiva',async()=>{
 const eq=await equip('eq-liberada');
 const s=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(3),responsibleName:'Oficina',stopped:true,failure:'Freio'});
 let r=await rec(s.id);
 assert.equal(r.downtime_start,r.started_at,'sem a hora da falha, a parada começa no início');
 const stoppedNow=async()=>(await maintenanceRecords(tech,new URL('http://x/?periodo=todos&equipment='+eq))).cards.stopped;
 assert.equal(await stoppedNow(),1);
 await conditionMutate('condition/release',{id:r.impediment_id,reason:'Freio regulado',evidence:'Teste de frenagem'},tech);
 r=await rec(s.id);
 const releasedAt=(await impediment(r.impediment_id)).released_at;
 assert.deepEqual([r.downtime_end,r.status],[releasedAt,'em_andamento']);
 assert.equal(await stoppedNow(),0,'em andamento, mas o equipamento já voltou a operar: não conta como parado');
 // Concluir depois mantém o fim da parada na liberação, que veio primeiro.
 await m('finish',{id:s.id,endedAt:inMinutes(2),items:['Regulagem do freio']});
 r=await rec(s.id);
 assert.deepEqual([r.status,r.downtime_end,r.lost_hours,r.lost_cents],['concluida',releasedAt,3,54000]);
 assert.notEqual(r.ended_at,releasedAt);
});

test('paradas sobrepostas do mesmo equipamento: a hora em comum conta uma vez só, para a corretiva congelada primeiro',async()=>{
 const sum=async(...ids:string[])=>{let n=0;for(const id of ids)n+=(await rec(id)).lost_hours;return Math.round(n*100)/100;};
 // (a) A que começou antes congela primeiro; depois, a posterior desconta a hora em comum.
 const eq=await equip('eq-sobreposta');
 const a=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(6),responsibleName:'Oficina',stopped:true,failure:'Motor'});
 const b=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(4),responsibleName:'Oficina',stopped:true,failure:'Hidráulico'});
 // A conclusão da corretiva A faz a liberação técnica do impedimento da B: a parada da B termina ali, com a B aberta.
 const bImpediment=(await rec(b.id)).impediment_id;
 await m('finish',{id:a.id,endedAt:ago(3),items:['Motor revisado'],releaseImpedimentIds:[bImpediment],releaseReason:'Hidráulico testado junto com o motor'});
 let rb=await rec(b.id);
 assert.deepEqual([rb.status,rb.downtime_end],['em_andamento',(await impediment(bImpediment)).released_at]);
 // A B é concluída com o fim informado antes da liberação: a parada termina no que veio primeiro.
 const endedAt=ago(1);
 await m('finish',{id:b.id,endedAt,items:['Vedação trocada']});
 const ra=await rec(a.id);rb=await rec(b.id);
 assert.deepEqual([ra.lost_hours,ra.lost_cents],[3,54000],'A: 6 h → 3 h atrás, nada congelado antes dela');
 assert.deepEqual([rb.downtime_end,rb.lost_hours,rb.lost_cents],[endedAt,2,36000],'B: 4 h → 1 h atrás, menos a 1 h já congelada na A');
 assert.equal(await sum(a.id,b.id),5,'a soma bate com a união das paradas (6 h → 1 h atrás)');
 // (b) A posterior congela primeiro (5 h → 1 h atrás = 4 h); depois entra, registrada depois do fato, a que começou
 // antes (parada de 6 h → 3 h atrás): ela cede as 2 h em comum e fica com 1 h.
 const eqB=await equip('eq-sobreposta-b');
 const later=await m('corrective',{operationKey:key(),equipmentId:eqB,startedAt:ago(5),responsibleName:'Oficina',stopped:true,failure:'Motor'});
 await m('finish',{id:later.id,endedAt:ago(1),items:['Motor revisado']});
 const earlier=await m('corrective',{operationKey:key(),equipmentId:eqB,startedAt:ago(6),endedAt:ago(3),responsibleId:'op1',points:['Correia trocada'],stopped:true,downtimeStart:ago(6),downtimeEnd:ago(3)});
 assert.deepEqual([(await rec(later.id)).lost_hours,(await rec(earlier.id)).lost_hours,(await rec(earlier.id)).lost_cents],[4,1,18000]);
 assert.equal(await sum(later.id,earlier.id),5,'a soma bate com a união (6 h → 1 h atrás), e não 7 h');
 // (c) Corretiva aberta com a falha no passado, antes de uma parada já congelada: também cede a hora em comum.
 const eqC=await equip('eq-sobreposta-c');
 const frozen=await m('corrective',{operationKey:key(),equipmentId:eqC,startedAt:ago(5),responsibleName:'Oficina',stopped:true,failure:'Freio'});
 await m('finish',{id:frozen.id,endedAt:ago(1),items:['Freio regulado']});
 const past=await m('corrective',{operationKey:key(),equipmentId:eqC,startedAt:ago(2),downtimeStart:ago(6),responsibleName:'Oficina',stopped:true,failure:'Pneu'});
 await m('finish',{id:past.id,endedAt:ago(0.5),items:['Pneu trocado']});
 assert.deepEqual([(await rec(frozen.id)).lost_hours,(await rec(past.id)).lost_hours],[4,1.5]);
 assert.equal(await sum(frozen.id,past.id),5.5,'a soma bate com a união (6 h → 0,5 h atrás)');
});

test('conclusões simultâneas no mesmo equipamento não contam a hora em comum duas vezes',async()=>{
 const eq=await equip('eq-simultanea');
 const a=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(6),responsibleName:'Oficina',stopped:true,failure:'Motor'});
 const b=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(4),responsibleName:'Oficina',stopped:true,failure:'Hidráulico'});
 await Promise.all([m('finish',{id:a.id,endedAt:ago(2),items:['Motor revisado']}),m('finish',{id:b.id,endedAt:ago(1),items:['Vedação trocada']})]);
 const ra=await rec(a.id),rb=await rec(b.id);
 assert.equal(Math.round((ra.lost_hours+rb.lost_hours)*100)/100,5,`a soma (${ra.lost_hours} + ${rb.lost_hours}) bate com a união (6 h → 1 h atrás)`);
 // A: 6 h → 2 h atrás (4 h); B: 4 h → 1 h atrás (3 h); em comum, 2 h, que ficam com quem congelou primeiro.
 assert.ok([[4,1],[2,3]].some(([x,y])=>x===ra.lost_hours&&y===rb.lost_hours),`a hora em comum fica com quem congelou primeiro (${ra.lost_hours}, ${rb.lost_hours})`);
});

test('corretiva registrada depois do fato com início e fim da parada',async()=>{
 const eq=await equip('eq-depois'),downtimeStart=ago(32),downtimeEnd=ago(26);
 const body={equipmentId:eq,startedAt:ago(30),endedAt:ago(26),responsibleId:'op1',points:['Troca do alternador'],stopped:true,downtimeStart,origin:'inspecao'};
 await rejects(m('corrective',{...body,operationKey:key()}),400,/^Fim da parada: informe data e hora\.$/);
 await rejects(m('corrective',{...body,operationKey:key(),downtimeStart:undefined,downtimeEnd}),400,/^Início da parada: informe data e hora\.$/);
 await rejects(m('corrective',{...body,operationKey:key(),downtimeEnd:downtimeStart}),400,/^O fim da parada deve ser depois do início\.$/);
 const c=await m('corrective',{...body,operationKey:key(),downtimeEnd});
 const r=await rec(c.id);
 assert.deepEqual([r.status,r.stopped,r.impediment_id,r.origin,r.downtime_start,r.downtime_end,r.lost_hours,r.lost_cents],['concluida',1,null,'inspecao',downtimeStart,downtimeEnd,6,108000]);
 assert.equal(await db.first('SELECT 1 FROM equipment_impediments WHERE equipment_id=?',eq),null,'registrada depois: nenhum impedimento');
 // Sem "parado", nada de parada nem de lucro cessante, mesmo com as horas informadas.
 const plain=await m('corrective',{...body,operationKey:key(),stopped:false,downtimeEnd});
 const p=await rec(plain.id);
 assert.deepEqual([p.stopped,p.downtime_start,p.downtime_end,p.lost_hours,p.lost_cents],[0,null,null,null,null]);
 assert.equal((await maintenanceRecord(tech,plain.id)).record.downtimeHours,null);
});

test('custos lançados depois da conclusão, com auditoria; nada mais muda',async()=>{
 const eq=await equip('eq-custos');
 const s=await m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(3),responsibleName:'Oficina',failure:'Pneu furado',partsCost:'80,00'});
 await rejects(m('costs',{id:s.id,partsCost:'100,00'}),409,/^Custos só se lançam em corretiva concluída\.$/);
 await rejects(m('finish',{id:s.id,endedAt:ago(1),items:['Pneu trocado'],laborCost:'20.000.000,01'}),400,/^Custo de mão de obra: valor acima do limite\.$/);
 await m('finish',{id:s.id,endedAt:ago(1),items:['Pneu trocado'],laborCost:'300,00'});
 let r=await rec(s.id);
 assert.deepEqual([r.parts_cents,r.labor_cents],[8000,30000],'custos ao concluir; peças informadas na abertura continuam');
 await rejects(m('costs',{id:s.id}),400,/^Informe o custo de peças ou de mão de obra\.$/);
 await rejects(m('costs',{id:s.id,partsCost:'',laborCost:null}),400,/^Informe o custo de peças ou de mão de obra\.$/);
 await rejects(m('costs',{id:s.id,partsCost:'20.000.000,01'}),400,/^Custo de peças: valor acima do limite\.$/);
 await rejects(m('costs',{id:s.id,partsCost:'abc'}),400,/^Custo de peças: informe o valor em reais\.$/);
 await rejects(m('costs',{id:s.id,partsCost:'1.200,00'},operator),403);
 const res=await m('costs',{id:s.id,partsCost:'1.200,00'});
 assert.equal(res.message,'Custos lançados.');
 r=await rec(s.id);
 assert.deepEqual([r.parts_cents,r.labor_cents],[120000,30000],'campo ausente fica como estava');
 const log=await db.first("SELECT author_id,detail FROM audits WHERE action='Manutenção: custos lançados' AND entity_id=?",s.id);
 assert.equal(log!.author_id,tech.id);
 assert.deepEqual(JSON.parse(log!.detail),{tag:'EQ-CUSTOS',before:{parts:8000,labor:30000},after:{parts:120000,labor:30000}});
 // O gestor também lança; o teto vale até R$ 20.000.000,00.
 await m('costs',{id:s.id,laborCost:'20.000.000,00'},manager);
 assert.equal((await rec(s.id)).labor_cents,2000000000);
 // Nada mais muda na corretiva concluída.
 await rejects(m('update',{id:s.id,notes:'x'}),409);
 await assert.rejects(db.run("UPDATE maintenance_records SET failure='x' WHERE id=?",s.id),/concluído não pode ser alterado/);
 // Só corretiva concluída: preventiva concluída e registro anulado são recusados.
 const preventive=await db.first("SELECT id FROM maintenance_records WHERE kind='preventiva' AND status='concluida' LIMIT 1");
 await rejects(m('costs',{id:preventive!.id,partsCost:'10,00'}),409,/^Custos só se lançam em corretiva concluída\.$/);
 await m('void',{id:s.id,reason:'Registro em equipamento errado'},manager);
 await rejects(m('costs',{id:s.id,partsCost:'10,00'}),409,/^Custos só se lançam em corretiva concluída\.$/);
 assert.equal((await db.first("SELECT count(*)::int n FROM audits WHERE action='Manutenção: custos lançados' AND entity_id=?",s.id))!.n,2);
});

test('tipo sem valor/hora: lucro cessante em branco',async()=>{
 const bare=(await registryMutate('registry/equipment-types',{name:'Ponte rolante'},manager) as Row).id;
 const body=(equipmentId:string)=>({operationKey:key(),equipmentId,startedAt:ago(5),endedAt:ago(2),responsibleId:'op1',points:['Cabo de aço trocado'],stopped:true,downtimeStart:ago(5),downtimeEnd:ago(2)});
 for(const eq of [await equip('eq-sem-valor',bare),await equip('eq-sem-tipo',null)]){
  const c=await m('corrective',body(eq));
  const r=await rec(c.id);
  assert.deepEqual([r.lost_hours,r.lost_cents],[3,null],eq);
  const d=(await maintenanceRecord(tech,c.id)).record as Row;
  assert.deepEqual([d.downtimeHours,d.lost_cents,d.hourly_cents],[3,null,null],eq);
 }
});

test('origem: padrão outro, aceita operacao e inspecao, recusa checklist',async()=>{
 const eq=await equip('eq-origem');
 const create=(o:Row)=>m('corrective',{operationKey:key(),equipmentId:eq,startedAt:ago(2),endedAt:ago(1),responsibleId:'op1',points:['Ajuste'],...o});
 const plain=await create({}),operation=await create({origin:'operacao'}),inspection=await create({origin:'inspecao'});
 assert.deepEqual([(await rec(plain.id)).origin,(await rec(operation.id)).origin,(await rec(inspection.id)).origin],['outro','operacao','inspecao']);
 await rejects(create({origin:'checklist'}),400,/^Origem inválida\.$/);
 await rejects(create({origin:'planilha'}),400,/^Origem inválida\.$/);
 const list=await maintenanceRecords(tech,new URL('http://x/?periodo=todos&origin=inspecao&equipment='+eq));
 assert.deepEqual(list.records.map((r:Row)=>[r.id,r.origin]),[[inspection.id,'inspecao']]);
});

test('openCorrective: a chave impedimentId adota o valor (mesmo nulo), sem a chave abre impedimento; endDowntime encerra a parada',async()=>{
 const eq=await equip('eq-aberta');
 const base={equipmentId:eq,failure:'Freio de serviço',reading:1250,stopped:true};
 // Sem a chave: abre um impedimento de manutenção novo; o início do trabalho e da parada é agora.
 const fresh=await db.tx(tx=>openCorrective(tx,tech,{...base,origin:'operacao',operationKey:key()}));
 let r=await rec(fresh);
 const imp=await impediment(r.impediment_id);
 assert.deepEqual([r.status,r.origin,r.stopped,r.responsible_name,Number(r.reading),r.reading_kind,r.downtime_start,imp.kind,imp.released_at],
  ['em_andamento','operacao',1,tech.name,1250,'horimetro',r.started_at,'manutencao',null]);
 assert.equal((await db.first("SELECT 1 n FROM audits WHERE action='Manutenção: corretiva iniciada' AND entity_id=?",fresh))!.n,1);
 // endDowntime: encerra a parada das corretivas abertas daquele impedimento, uma vez só.
 const at=new Date().toISOString();
 assert.equal(await db.tx(tx=>endDowntime(tx,r.impediment_id,at)),1);
 assert.equal(await db.tx(tx=>endDowntime(tx,r.impediment_id,new Date().toISOString())),0,'parada já encerrada não muda');
 assert.equal((await rec(fresh)).downtime_end,at);
 // Com a chave nula (impedimento já liberado): parada com início e fim informados e nenhum impedimento novo.
 const templateId=(await registryMutate('registry/checklists',{code:'PRE-ABERTA',title:'Pré-uso',moment:'pre_uso',generalUse:true,
  questions:[{text:'Freio de serviço',required:true,critical:true,target:'equipamento',allowNa:false,noteOn:['NC']}]},manager) as Row).id;
 const version=await db.first('SELECT v.id,q.id question_id FROM checklist_versions v JOIN checklist_questions q ON q.version_id=v.id WHERE v.template_id=?',templateId);
 await db.run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,created_at,created_by,created_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?)','ci-aberta',version!.id,eq,1250,ago(3),operator.id,operator.name,key());
 const before=(await db.first('SELECT count(*)::int n FROM equipment_impediments WHERE equipment_id=?',eq))!.n;
 const answeredAt=ago(3),releasedAt=ago(2);
 const nc=await db.tx(tx=>openCorrective(tx,operator,{...base,origin:'checklist',downtimeStart:answeredAt,downtimeEnd:releasedAt,impedimentId:null,
  checklistInstanceId:'ci-aberta',checklistQuestionId:version!.question_id,operationKey:'nccor:ci-aberta:'+version!.question_id,trigger:'nc_critica'}));
 r=await rec(nc);
 assert.deepEqual([r.origin,r.started_at,r.downtime_start,r.downtime_end,r.impediment_id,r.checklist_instance_id,r.checklist_question_id,r.responsible_name,r.operation_key],
  ['checklist',answeredAt,answeredAt,releasedAt,null,'ci-aberta',version!.question_id,operator.name,'nccor:ci-aberta:'+version!.question_id]);
 assert.equal((await db.first('SELECT count(*)::int n FROM equipment_impediments WHERE equipment_id=?',eq))!.n,before,'nenhum impedimento novo');
 assert.equal((await db.first("SELECT author_id FROM audits WHERE action='Manutenção: corretiva aberta por NC crítica' AND entity_id=?",nc))!.author_id,operator.id);
 // Com a chave e um impedimento aberto: adota o impedimento; sem parada, nada de parada nem de impedimento.
 const manual=await conditionMutate('condition/open',{equipmentId:eq,reason:'Vazamento de óleo'},tech) as Row;
 const adopted=await db.tx(tx=>openCorrective(tx,tech,{...base,origin:'inspecao',impedimentId:manual.id,operationKey:key()}));
 assert.equal((await rec(adopted)).impediment_id,manual.id);
 const running=await db.tx(tx=>openCorrective(tx,tech,{...base,stopped:false,reading:null,origin:'outro',operationKey:key()}));
 r=await rec(running);
 assert.deepEqual([r.stopped,r.impediment_id,r.downtime_start,r.reading,r.reading_kind],[0,null,null,null,null]);
});
