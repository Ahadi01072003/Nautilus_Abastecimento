// Somente desenvolvimento: cria cenários da tela de Apontamentos (Operação › OS) no banco da interface.
// Uso: DATABASE_URL=postgres://postgres@127.0.0.1:55432/nautilus_ui npx tsx scripts/ui/seed-apontamento.ts
// Imprime {<cenário>: <workOrderId>}. Cada execução cria fluxos e OS novos. Age como o primeiro gestor ativo.
// O Planejamento grava dias inteiros: no rascunho, antes de lançar, o script troca as datas por horários (SQL).
//
// Os horários reais (início, pausa, término) são gravados pelas mesmas funções da tela, que usam a hora do
// servidor. Para ter etapas iniciadas há horas, o script atrasa o relógio deste processo (travel) antes de cada
// ação: eventos, trechos e horários reais ficam coerentes entre si, sem mexer nas travas do banco.
import {db,type Row} from '../../lib/db';
import {flowsMutate} from '../../lib/flows';
import {planningMutate,planDetail} from '../../lib/planning';
import {operationMutate} from '../../lib/operation';
import {cancelOrder} from '../../lib/cancel';
import {registryMutate} from '../../lib/registry';
import type {Member} from '../../lib/permissions';

const url=process.env.DATABASE_URL||'';
if(!/\/nautilus_ui(\?|$)/.test(url)){console.error('Use DATABASE_URL do banco nautilus_ui (somente desenvolvimento).');process.exit(1);}

const MIN=60_000,REAL=Date,N=REAL.now();
let offset=0;
class Clock extends REAL{
 constructor(...a:ConstructorParameters<typeof Date>|[]){if(a.length)super(...(a as ConstructorParameters<typeof Date>));else super(REAL.now()+offset);}
 static now(){return REAL.now()+offset;}
}
globalThis.Date=Clock as DateConstructor;
/** Relógio deste processo `min` minutos antes (negativo) ou depois do início do script. */
const travel=(min:number)=>{offset=N+min*MIN-REAL.now();};
/** Instante relativo ao início do script, no minuto cheio (+7 s para nunca cair em dia inteiro). */
const at=(min:number)=>new REAL(Math.floor((N+min*MIN)/MIN)*MIN+7000).toISOString();
const key=()=>crypto.randomUUID();
const tag=Math.random().toString(36).slice(2,6).toUpperCase();

type Plan={start:number,end:number};
type StepPlan={name:string}&Plan;

async function main(){
 const manager=await db().first<Member>("SELECT * FROM members WHERE profile='manager' AND active=1 ORDER BY created_at LIMIT 1");
 if(!manager)throw new Error('Crie um gestor com scripts/create-admin.mjs.');
 const me:Member=manager;
 const org=(await db().first("SELECT id FROM requester_orgs WHERE active=1 ORDER BY created_at LIMIT 1"))?.id
  ??(await registryMutate('registry/orgs',{name:'Operação',acronym:'OPS',category:'interna',color:'#103B52'},me) as Row).id;
 const loc=(await db().first("SELECT id FROM locations WHERE active=1 AND kind='unidade' ORDER BY created_at LIMIT 1"))?.id
  ??(await registryMutate('registry/locations',{kind:'unidade',name:'Base Açu'},me) as Row).id;
 const impact=(await db().first("SELECT id FROM occurrence_categories WHERE active=1 AND kind='impacto' ORDER BY created_at LIMIT 1"))?.id
  ??(await registryMutate('registry/categories',{kind:'impacto',name:'Falta de material'},me) as Row).id;
 const ops=(path:string,b:Row)=>operationMutate('ops/'+path,{operationKey:key(),...b},me) as Promise<Row>;
 let flows=0;

 /** Fluxo novo com as etapas (sem dependências), planejado e lançado. Devolve a OS e as etapas na ordem. */
 async function flowOrder(name:string,os:Plan,steps:StepPlan[]){
  const code=`UI-${tag}-${++flows}`;
  const typeId=(await flowsMutate('flows/save',{code,name:`${name} · ${tag}`,steps:steps.map((s,i)=>({key:`s${i+1}-${tag.toLowerCase()}`,name:s.name}))},me) as Row).id;
  const {id}=await planningMutate('planning/create',{activityTypeId:typeId},me) as Row;
  const p=(await planDetail(me,id)).plan;
  await planningMutate('planning/save',{id,version:p.version,orgId:org,locationId:loc,plannedStart:at(os.start),plannedEnd:at(os.end),
   steps:p.steps.map((s:Row,i:number)=>({key:s.step_key,included:true,plannedStart:at(steps[i].start),plannedEnd:at(steps[i].end),needs:[],equipmentIds:[],operatorIds:[]}))},me);
  await exact(id,os,p.steps.map((s:Row,i:number)=>[s.step_key,steps[i]]));
  return launch(id);
 }
 /** OS sem fluxo (etapa única), com início e fim pelas datas da OS. */
 async function freeOrder(title:string,os:Plan){
  const {id}=await planningMutate('planning/create-free',{},me) as Row;
  const p=(await planDetail(me,id)).plan;
  await planningMutate('planning/save',{id,version:p.version,title,orgId:org,locationId:loc,plannedStart:at(os.start),plannedEnd:at(os.end),
   steps:p.steps.map((s:Row)=>({key:s.step_key,included:true,plannedStart:null,plannedEnd:null,needs:[],equipmentIds:[],operatorIds:[]}))},me);
  await exact(id,os,p.steps.map((s:Row)=>[s.step_key,os]));
  return launch(id);
 }
 /** O Planejamento grava dias inteiros; no rascunho, por SQL, as datas viram horários para ter prazos de horas. */
 async function exact(planId:string,os:Plan,steps:[string,Plan][]){
  await db().run('UPDATE plans SET planned_start=?,planned_end=? WHERE id=?',at(os.start),at(os.end),planId);
  for(const [k,s] of steps)await db().run('UPDATE plan_steps SET planned_start=?,planned_end=? WHERE plan_id=? AND step_key=?',at(s.start),at(s.end),planId,k);
 }
 async function launch(planId:string){
  const v=(await planDetail(me,planId)).plan.version;
  const {workOrderId}=await planningMutate('planning/launch',{id:planId,version:v,launchKey:key()},me) as Row;
  const steps=await db().all<{id:string}>('SELECT s.id FROM os_steps s JOIN plan_steps p ON p.id=s.plan_step_id WHERE s.work_order_id=? ORDER BY p.position',workOrderId);
  return {wo:workOrderId as string,steps:steps.map(s=>s.id)};
 }
 const out:Record<string,string>={};

 // oito: uma etapa em cada estado.
 travel(-300);
 {const {wo,steps:s}=await flowOrder('Cenário: oito estados',{start:-390,end:600},[
   {name:'Mobilização da equipe',start:-300,end:20},
   {name:'Isolamento da área',start:-360,end:-120},
   {name:'Inspeção dos equipamentos',start:-60,end:240},
   {name:'Içamento da carga',start:-240,end:-90},
   {name:'Amarração no convés',start:-120,end:300},
   {name:'Conferência documental',start:-180,end:120},
   {name:'Desmobilização',start:300,end:540},
   {name:'Limpeza final',start:120,end:360},
  ]);
  travel(-270);await ops('start',{stepId:s[0]});await ops('start',{stepId:s[1]});
  travel(-240);await ops('start',{stepId:s[3]});
  travel(-180);await ops('dispense',{stepId:s[7],reason:'Área entregue limpa pelo cliente.'});
  travel(-120);await ops('start',{stepId:s[4]});
  travel(-70);await ops('finish',{stepId:s[1]});
  travel(-50);await ops('start',{stepId:s[2]});
  travel(-40);await ops('finish',{stepId:s[0]});
  travel(-25);await ops('pause',{stepId:s[4],reason:'Aguardando liberação do convés.'});
  out.oito=wo;}

 // cinco-nomes-longos: nomes de 60 a 70 caracteres; duas concluídas, uma em execução, duas não iniciadas.
 travel(-330);
 {const {wo,steps:s}=await flowOrder('Cenário: nomes longos',{start:-360,end:720},[
   {name:'Preparação e inspeção visual dos olhais de içamento da estrutura',start:-330,end:-200},
   {name:'Verificação documental das certificações de cabos e manilhas usados',start:-300,end:-150},
   {name:'Posicionamento do guindaste auxiliar com patolamento sobre pranchões',start:-150,end:120},
   {name:'Içamento controlado do módulo com acompanhamento do sinaleiro dedicado',start:60,end:300},
   {name:'Amarração definitiva no convés conforme plano de peação aprovado hoje',start:300,end:600},
  ]);
  travel(-320);await ops('start',{stepId:s[0]});await ops('start',{stepId:s[1]});
  travel(-210);await ops('finish',{stepId:s[0]});
  travel(-160);await ops('finish',{stepId:s[1]});await ops('start',{stepId:s[2]});
  out['cinco-nomes-longos']=wo;}

 // uma: uma etapa em execução.
 travel(-70);
 {const {wo,steps:s}=await flowOrder('Cenário: uma etapa',{start:-90,end:240},[{name:'Abastecimento da embarcação',start:-60,end:180}]);
  travel(-50);await ops('start',{stepId:s[0]});
  out.uma=wo;}

 // OS sem fluxo: não iniciada, em andamento e concluída depois do prazo.
 travel(0);
 out['sem-fluxo-nao-iniciada']=(await freeOrder('Cenário: sem fluxo não iniciada',{start:197,end:660})).wo;
 travel(-200);
 {const {wo,steps:s}=await freeOrder('Cenário: sem fluxo em andamento',{start:-180,end:300});
  travel(-160);await ops('start',{stepId:s[0]});
  out['sem-fluxo-andamento']=wo;}
 travel(-560);
 {const {wo,steps:s}=await freeOrder('Cenário: sem fluxo concluída atrasada',{start:-540,end:-60});
  travel(-500);await ops('start',{stepId:s[0]});
  travel(-240);await ops('pause',{stepId:s[0],reason:'Troca de turno.'});
  travel(-200);await ops('resume',{stepId:s[0]});
  travel(-40);await ops('finish',{stepId:s[0]});
  out['sem-fluxo-concluida-atrasada']=wo;}

 // pausada-impacto: duas etapas em execução pausadas por um impacto que pausa a OS, ainda aberto.
 travel(-170);
 {const {wo,steps:s}=await flowOrder('Cenário: pausada por impacto',{start:-240,end:360},[
   {name:'Descarga de tubos',start:-180,end:120},
   {name:'Inspeção de recebimento',start:-120,end:240},
  ]);
  travel(-150);await ops('start',{stepId:s[0]});
  travel(-110);await ops('start',{stepId:s[1]});
  travel(-35);await ops('note',{stepId:s[0],kind:'impacto',pausesOs:true,categoryId:impact,description:'Caminhão com os tubos restantes não chegou.',occurredAt:new Date().toISOString()});
  out['pausada-impacto']=wo;}

 // concluida: todas as etapas concluídas.
 travel(-500);
 {const {wo,steps:s}=await flowOrder('Cenário: concluída',{start:-480,end:-60},[
   {name:'Recebimento',start:-480,end:-360},
   {name:'Movimentação',start:-360,end:-200},
   {name:'Entrega',start:-200,end:-60},
  ]);
  travel(-470);await ops('start',{stepId:s[0]});
  travel(-370);await ops('finish',{stepId:s[0]});await ops('start',{stepId:s[1]});
  travel(-210);await ops('finish',{stepId:s[1]});await ops('start',{stepId:s[2]});
  travel(-80);await ops('finish',{stepId:s[2]});
  out.concluida=wo;}

 // cancelada: uma etapa iniciada e a OS cancelada.
 travel(-150);
 {const {wo,steps:s}=await flowOrder('Cenário: cancelada',{start:-180,end:300},[
   {name:'Preparação',start:-150,end:0},
   {name:'Execução',start:0,end:200},
   {name:'Encerramento',start:200,end:280},
  ]);
  travel(-120);await ops('start',{stepId:s[0]});
  travel(-60);await cancelOrder({workOrderId:wo,reason:'Cliente desistiu do serviço.'},me);
  out.cancelada=wo;}

 travel(0);
 console.log(JSON.stringify(out,null,1));
}

main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
