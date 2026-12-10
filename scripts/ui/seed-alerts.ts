// Somente desenvolvimento: dados mínimos e avisos do sino/pop-up no banco da interface (conferência de telas da Tarefa 8).
// Uso: DATABASE_URL=postgres://postgres@127.0.0.1:55432/nautilus_ui npx tsx scripts/ui/seed-alerts.ts [base | emit <n>]
//  base (padrão): cria, se faltar, um equipamento, uma corretiva em andamento e uma OS lançada, e grava para o primeiro gestor
//    10 avisos não lidos (um de cada gravidade, mais os três novos: equipamento bloqueado, etapa ou OS em atraso e impacto apontado; um deles é lembrete vencido, mostrado há 2 h) e 1 já lido. Imprime {equipmentId,recordId,workOrderId}.
//  emit-type <tipo>: grava agora um aviso novo do tipo dado (um dos três novos) para ver o pop-up individual com a tela aberta.
//  emit <n>: grava agora n avisos novos (para ver a fila andar com a tela aberta; o poll os traz em até 30 s).
import {db,type Row} from '../../lib/db';
import {emitAlert} from '../../lib/alerts';
import {derivedPrices} from '../../lib/commercial-pricing';
import {registryMutate} from '../../lib/registry';
import {maintenanceMutate} from '../../lib/maintenance';
import {planningMutate,planDetail} from '../../lib/planning';
import {osNumber} from '../../lib/os-number';
import type {AlertType} from '../../lib/alert-types';
import type {Member} from '../../lib/permissions';

if(!/\/nautilus_ui(\?|$)/.test(process.env.DATABASE_URL||'')){console.error('Use DATABASE_URL do banco nautilus_ui (somente desenvolvimento).');process.exit(1);}
const MIN=60_000,iso=(minAgo:number)=>new Date(Date.now()-minAgo*MIN).toISOString(),key=()=>crypto.randomUUID();
type Ids={equipmentId:string;recordId:string;workOrderId:string};

/** OS livre lançada com o título dado (a conferência de telas usa duas: a aberta em Apontamentos e a do aviso). */
async function launchOs(me:Member,title:string):Promise<string>{
 const org=(await db().first<{id:string}>('SELECT id FROM requester_orgs WHERE active=1 ORDER BY created_at LIMIT 1'))?.id
  ??((await registryMutate('registry/orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'},me)) as Row).id;
 const loc=(await db().first<{id:string}>("SELECT id FROM locations WHERE active=1 AND kind='unidade' ORDER BY created_at LIMIT 1"))?.id
  ??((await registryMutate('registry/locations',{kind:'unidade',name:'Base Açu'},me)) as Row).id;
 const {id}=await planningMutate('planning/create-free',{},me) as Row;
 const p=(await planDetail(me,id)).plan,start=new Date(Date.now()-60*MIN),end=new Date(Date.now()+300*MIN);
 await planningMutate('planning/save',{id,version:p.version,title,orgId:org,locationId:loc,plannedStart:start.toISOString(),plannedEnd:end.toISOString(),
  steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:null,plannedEnd:null,needs:[],equipmentIds:[],operatorIds:[]}))},me);
 await db().run('UPDATE plans SET planned_start=?,planned_end=? WHERE id=?',start.toISOString(),end.toISOString(),id);
 await db().run('UPDATE plan_steps SET planned_start=?,planned_end=? WHERE plan_id=?',start.toISOString(),end.toISOString(),id);
 const v=(await planDetail(me,id)).plan.version;
 return ((await planningMutate('planning/launch',{id,version:v,launchKey:key()},me)) as Row).workOrderId;
}

async function ensure(me:Member):Promise<Ids>{
 let eq=await db().first<{id:string}>("SELECT id FROM equipment WHERE tag='ED-UI-01'");
 if(!eq){
  const typeId=(await db().first<{id:string}>("SELECT id FROM equipment_types WHERE name='Empilhadeira'"))?.id
   ??((await registryMutate('registry/equipment-types',{name:'Empilhadeira',macroType:'empilhadeira'},me)) as Row).id;
  // O preço do tipo é do Comercial: aqui (só desenvolvimento) grava Spot R$ 180,00 e os derivados direto, como o simulador.
  const d=derivedPrices(18000);
  await db().run('UPDATE equipment_types SET hourly_cents=18000,recorrente_cents=?,fixo_cents=? WHERE id=? AND hourly_cents IS NULL',d.recorrenteCents,d.fixoCents,typeId);
  const id=crypto.randomUUID();
  await db().run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'Empilhadeira da conferência de telas','Empilhadeira',?,ARRAY[]::text[],1)",id,'ED-UI-01',typeId);
  eq={id};
 }
 let rec=await db().first<{id:string}>("SELECT id FROM maintenance_records WHERE equipment_id=? AND kind='corretiva' AND status='em_andamento' ORDER BY created_at LIMIT 1",eq.id);
 if(!rec){
  const r=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:eq.id,origin:'outro',startedAt:iso(180),failure:'Vazamento no cilindro de elevação',responsibleName:'Carla Dias',stopped:false,points:[]},me) as Row;
  rec={id:r.id};
 }
 let wo=await db().first<{id:string}>("SELECT w.id FROM work_orders w WHERE w.title='OS da conferência de telas' LIMIT 1").catch(()=>null);
 if(!wo){
  wo={id:await launchOs(me,'OS da conferência de telas')};
 }
 return {equipmentId:eq.id,recordId:rec.id,workOrderId:wo.id};
}

async function emit(type:AlertType,tag:string,title:string,detail:string,refs:Row,minAgo:number){
 return db().tx(tx=>emitAlert(tx,{type,dedupeKey:`ui:${tag}`,title,detail,refs,at:iso(minAgo)}));
}

async function base(me:Member){
 const ids=await ensure(me),{equipmentId:equipment,recordId:registro,workOrderId:os}=ids,nv=await novos(me);
 await emit('nc_critica','nc','ED-UI-01 impedido por NC crítica','“Freio de estacionamento” · checklist de Ana Souza',{equipment,registro},10);
 await emit('os_impacto','imp','Impacto pausa a OS · falta de material','OS da conferência de telas aguarda peça do fornecedor',{os,occurrence:'ui'},25);
 // Os três novos, no formato dos emissores reais (equipmentBlocked, ops/note e runLateCheck) e com as mesmas refs.
 for(const [type,tag,min] of [['equipamento_bloqueado','bloq',5],['os_atraso','atr',15],['os_impacto_apontado','apont',35]] as const)await emit(type,tag,...nv[type]!.slice(0,2) as [string,string],nv[type]![2],min);
 await emit('os_cancelada','canc','OS cancelada','OS da conferência de telas · cancelada por Bruno Lima',{os},50);
 await emit('abast_solicitacao','sol','Nova solicitação de abastecimento','ED-UI-01 · Diesel · 80 L, para hoje',{appointment:'ui'},180);
 await emit('estoque_minimo','est','Estoque de Diesel abaixo do mínimo','Saldo 4.200 L; mínimo 5.000 L',{request:'ui'},26*60);
 await emit('equipamento_liberado','lib','ED-UI-01 liberado','Liberado por Carla Dias: freio ajustado e testado',{equipment,registro},3*24*60);
 await emit('preventiva_atrasada','prev','3 preventivas atrasadas','ED-UI-01, EG-4,5-01 e PTA-001',{equipment},2*24*60);
 // Lembrete vencido: a corretiva real (aviso do autor, que nasce lido e oculto) volta a ser não lida e foi mostrada há 2 h.
 await db().run("UPDATE alert_receipts SET read_at=NULL,shown_at=?,hidden=false WHERE alert_id IN (SELECT id FROM alerts WHERE type='corretiva_aberta' AND refs->>'registro'=?) AND member_id=?",iso(120),registro,me.id);
 // O resto já foi mostrado agora (não é lembrete); a leitura da preventiva fica de fora do contador.
 await db().run("UPDATE alert_receipts SET shown_at=? WHERE member_id=? AND shown_at IS NULL",iso(0),me.id);
 await db().run("UPDATE alert_receipts SET read_at=? WHERE member_id=? AND alert_id IN (SELECT id FROM alerts WHERE dedupe_key='ui:prev')",iso(0),me.id);
 const n=await db().first<{n:number}>('SELECT count(*)::int n FROM alert_receipts WHERE member_id=? AND read_at IS NULL',me.id);
 console.log(JSON.stringify({...ids,unread:n!.n}));
}

/** Textos e refs dos três avisos novos, no formato dos emissores reais. */
async function novos(me:Member):Promise<Partial<Record<AlertType,[string,string,Row]>>>{
 const {equipmentId:equipment,workOrderId:os}=await ensure(me),num=osNumber((await db().first<{number:number}>('SELECT number FROM work_orders WHERE id=?',os))!.number);
 return {
  equipamento_bloqueado:['ED-UI-01 bloqueado',`Afeta ${num} (Içamento) · Em manutenção corretiva: vazamento no cilindro de elevação · por Carla Dias`,{equipment,impediment:'ui'}],
  os_atraso:[`Etapa “Içamento” da ${num} em atraso`,'OS da conferência de telas · OPS · previsto até 10/12 · em execução',{os}],
  os_impacto_apontado:[`Impacto apontado na ${num}`,'OS da conferência de telas · OPS · em aberto · Falta de material: aguarda peça do fornecedor',{os,occurrence:'ui'}]};
}
async function liveType(me:Member,type:AlertType){
 const x=(await novos(me))[type];if(!x)throw new Error('Tipo sem texto na semente: '+type);
 await emit(type,`live:${Date.now().toString(36)}`,x[0],x[1],x[2],0);
 console.log(JSON.stringify({emitted:type}));
}

async function live(me:Member,n:number){
 const {equipmentId:equipment,recordId:registro,workOrderId:os}=await ensure(me),run=Date.now().toString(36);
 const all:[AlertType,string,string,Row][]=[
  ['os_impacto','Impacto pausa a OS · falta de material','OS da conferência de telas aguarda peça',{os,occurrence:'ui'}],
  ['corretiva_aberta','Corretiva aberta · ED-UI-01','Vazamento no cilindro de elevação',{equipment,registro}],
  ['os_cancelada','OS cancelada','OS da conferência de telas · cancelada',{os}],
  ['abast_solicitacao','Nova solicitação de abastecimento','EG-4,5-01 · Gás · 2 cilindros',{appointment:'ui'}],
  ['equipamento_liberado','ED-UI-01 liberado','Freio ajustado e testado',{equipment,registro}],
  ['estoque_minimo','Estoque de Gás no mínimo','Saldo 6 cilindros; mínimo 6',{request:'ui'}],
  ['preventiva_atrasada','2 preventivas atrasadas','ED-UI-01 e PTA-001',{equipment}]];
 for(let i=0;i<n;i++){const [t,title,detail,refs]=all[i%all.length];await emit(t,`live:${run}:${i}`,title,detail,refs,0);}
 console.log(JSON.stringify({emitted:n}));
}

/** Segunda OS ("OS B") e, de uma vez, um aviso de OS cancelada que aponta para ela. */
async function osB(me:Member){
 const title='OS B da conferência de telas';
 let wo=await db().first<{id:string}>("SELECT id FROM work_orders WHERE title=? LIMIT 1",title);
 if(!wo)wo={id:await launchOs(me,title)};
 const first=await db().first<{id:string}>("SELECT id FROM work_orders WHERE title='OS da conferência de telas' LIMIT 1");
 console.log(JSON.stringify({a:first?.id,b:wo.id}));
}
/** Aviso novo de OS cancelada para a OS dada. */
async function emitOs(me:Member,os:string){
 await emit('os_cancelada',`live:os:${Date.now().toString(36)}`,'OS B cancelada','OS B da conferência de telas · cancelada',{os},0);
 console.log(JSON.stringify({emitted:1,for:me.id}));
}

(async()=>{
 const me=await db().first<Member>("SELECT * FROM members WHERE profile='manager' AND active=1 ORDER BY created_at LIMIT 1");
 if(!me)throw new Error('Crie um gestor com scripts/create-admin.mjs.');
 if(process.argv[2]==='emit')await live(me,Number(process.argv[3]||7));
 else if(process.argv[2]==='emit-type')await liveType(me,process.argv[3] as AlertType);
 else if(process.argv[2]==='os-b')await osB(me);
 else if(process.argv[2]==='emit-os')await emitOs(me,process.argv[3]);
 else await base(me);
})().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
