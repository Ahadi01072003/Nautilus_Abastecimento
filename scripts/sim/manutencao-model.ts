// Simulação da Manutenção (Entrega 1): modelo puro e determinístico do histórico simulado do teste, de 08/06/2026
// até o "hoje" da geração. Mesma semente e mesmo "hoje" dão o mesmo resultado. Gera:
// - a frota: os equipamentos reais do teste (citados pela tag) e os SIM-, de 4 a 6 por tipo macro; o real deixado de
//   fora (--skip-real, por exemplo porque já tem horímetro registrado) é trocado por um SIM- do mesmo tipo;
// - pessoas SIM (operadores e manutentores) e os colaboradores correspondentes;
// - um checklist pré-uso por dia de uso (segunda a sábado, com pausas), com horímetro que vira leitura;
// - NC com itens crônicos por equipamento e equipamentos bons e problemáticos;
// - corretivas por NC crítica (impedimento nc_critica) e por falha na operação, com parada, custos e lucro cessante
//   congelado na ordem de conclusão (lib/maintenance-cost.ts), 2 ou 3 ainda abertas hoje;
// - o tratamento das NC comuns antigas (corretiva ou sem ação, como em "Não conformidades em aberto"), deixando de
//   10 a 25 grupos em aberto hoje;
// - um plano preventivo por horímetro por equipamento, executado perto do vencimento, com uma mistura de em dia,
//   pendente e atrasada hoje (ciclos de lib/maintenance-cycle.ts).
// Faixas do Anexo B do spec; itens do checklist do Anexo A. Nada aqui toca o banco: o SQL sai de manutencao-sql.ts.
import {exclusiveHours,lostCents} from '../../lib/maintenance-cost';
import {DEFAULT_JORNADA} from '../../lib/maintenance-jornada';
import {computeCycle,markLabel,localDay,type CyclePlan,type CycleRecord} from '../../lib/maintenance-cycle';
import {MACRO_TYPES,MACRO_LABEL,type MacroType} from '../../lib/maintenance-macro';

/* ───────────── faixas e textos ───────────── */

export type MacroSpec={
 /** Código do modelo de checklist pré-uso do macro. */
 code:string,
 /** Horas de uso por dia de uso (Anexo B). */
 hours:[number,number],
 /** Preventiva por horímetro: intervalo e tolerância em horas (Anexo B). */
 interval:number,tolerance:number,
 /** Corretiva: duração em horas e custo de peças + mão de obra em reais (Anexo B). */
 repair:[number,number],cost:[number,number],
 /** Valor/hora do lucro cessante, em centavos (Anexo B). */
 hourly:number,
 /** Horímetro no início do histórico, em horas. */
 meter:[number,number],
 tasks:string[],failures:string[],
 /** Itens do checklist (Anexo A): texto e crítico. */
 items:[string,boolean][],
};

export const MACROS:Record<MacroType,MacroSpec>={
 empilhadeira:{code:'PRE-EMP',hours:[3,8],interval:250,tolerance:25,repair:[2,12],cost:[300,6000],hourly:18000,meter:[1500,9000],
  tasks:['Trocar óleo do motor e filtros','Lubrificar mastro, correntes e garfos','Inspecionar freios e direção','Conferir bateria/GLP, conexões e fixação'],
  failures:['Perda de força no mastro durante a elevação','Motor desligando sob carga','Direção pesada durante a operação','Vazamento hidráulico no cilindro de elevação'],
  items:[['Freio de serviço',true],['Freio de estacionamento',true],['Garfos e correntes, sem trinca ou desgaste',true],['Vazamento hidráulico',false],['Buzina e alarme de ré',true],['Pneus',false],
   ['Luzes e giroflex',false],['Cinto de segurança',true],['Nível de óleo',false],['Bateria/GLP, conexões e fixação',false],['Extintor',false],['Direção',false]]},
 guindaste_trelicado:{code:'PRE-GTR',hours:[4,9],interval:500,tolerance:50,repair:[6,30],cost:[2000,45000],hourly:150000,meter:[4000,18000],
  tasks:['Inspecionar e lubrificar cabos de aço','Testar o limitador de momento de carga (LMI)','Trocar óleo hidráulico e filtros','Inspecionar lança, treliças e soldas','Revisar freios do guincho'],
  failures:['Limitador de momento travando o içamento','Vazamento no comando do guincho','Alarme de sobrecarga intermitente','Falha no giro da superestrutura'],
  items:[['Limitador de momento de carga (LMI)',true],['Cabos de aço',true],['Moitão e gancho com trava',true],['Lança e treliças, sem empeno ou solda trincada',true],['Freios do guincho',true],
   ['Patolas ou esteiras',false],['Vazamentos',false],['Nível de óleo e combustível',false],['Anemômetro',false],['Alarmes e buzina',false],['Extintor',false],['Cabine e comunicação',false]]},
 guindaste_apoio:{code:'PRE-GAP',hours:[3,8],interval:500,tolerance:50,repair:[4,20],cost:[1000,20000],hourly:65000,meter:[2000,12000],
  tasks:['Trocar óleo do motor e filtros','Inspecionar cabo de aço e gancho','Testar o limitador de carga','Revisar patolas e sistema hidráulico'],
  failures:['Patola sem travar na extensão','Vazamento na bomba hidráulica','Limitador de carga sem leitura','Perda de pressão no comando da lança'],
  items:[['Limitador de carga',true],['Cabo de aço',true],['Gancho e trava',true],['Patolas e sapatas',true],['Sistema hidráulico, vazamentos',false],['Pneus',false],
   ['Freios do veículo',true],['Luzes e sinalização',false],['Nível de óleo',false],['Extintor',false],['Alarme de ré',false]]},
 ponte_rolante:{code:'PRE-PTR',hours:[4,9],interval:400,tolerance:40,repair:[3,16],cost:[800,15000],hourly:50000,meter:[3000,20000],
  tasks:['Inspecionar cabo de aço e tambor','Testar fim de curso e freio de elevação','Trocar óleo do redutor','Revisar rodas, trilhos e batentes'],
  failures:['Botoeira sem resposta na translação','Fim de curso desarmando a elevação','Ruído forte no redutor','Freio de elevação patinando com carga'],
  items:[['Fim de curso de elevação',true],['Freio de elevação',true],['Cabo de aço e tambor',true],['Gancho e trava',true],['Botoeira e parada de emergência',true],
   ['Trilhos e batentes',false],['Sirene e giroflex',false],['Redutor, ruído e vazamento',false],['Rodas e truques',false]]},
 pemt:{code:'PRE-PEMT',hours:[2,6],interval:250,tolerance:25,repair:[2,10],cost:[300,5000],hourly:15000,meter:[500,4000],
  tasks:['Testar descida e parada de emergência','Inspecionar bateria e carregador','Lubrificar articulações da tesoura','Testar sensor de inclinação'],
  failures:['Plataforma sem subir com carga','Bateria sem carga no meio da jornada','Tesoura descendo sozinha','Comando da plataforma intermitente'],
  items:[['Parada de emergência',true],['Comando de descida de emergência',true],['Guarda-corpo e portinhola',true],['Sensor de inclinação',true],['Pneus',false],
   ['Bateria e carregador',false],['Vazamentos hidráulicos',false],['Alarme de movimento',false],['Ponto de ancoragem do cinto',true],['Placa de capacidade',false]]},
 pta:{code:'PRE-PTA',hours:[2,7],interval:250,tolerance:25,repair:[2,12],cost:[400,8000],hourly:25000,meter:[800,6000],
  tasks:['Testar descida e parada de emergência','Inspecionar lança e articulações','Trocar óleo hidráulico e filtros','Testar sensor de inclinação e limitador de carga'],
  failures:['Lança sem movimento de giro','Comando superior intermitente','Vazamento no cilindro da lança','Motor falhando em aclive'],
  items:[['Parada de emergência',true],['Descida de emergência',true],['Cesto e guarda-corpo',true],['Ponto de ancoragem',true],['Sensor de inclinação e limitador de carga',true],
   ['Patolas',false],['Lança e articulações',false],['Vazamentos',false],['Pneus',false],['Comandos inferiores e superiores',false],['Alarme',false]]},
};

/** Os 13 equipamentos reais do teste e o tipo de cada um. */
export type Real={tag:string,typeName:string};
export const REAL_TESTE:Real[]=[
 {tag:'ED-16-02',typeName:'Empilhadeira'},{tag:'EG-4,5-01',typeName:'Empilhadeira'},{tag:'EL-2,5-01',typeName:'Empilhadeira'},{tag:'EMP-10-OIL',typeName:'Empilhadeira'},{tag:'EMP-12-BPAE',typeName:'Empilhadeira'},
 {tag:'GR-100T',typeName:'Guindaste'},{tag:'GR-160T',typeName:'Guindaste'},{tag:'GR-250T',typeName:'Guindaste'},
 {tag:'POR-001',typeName:'Pórtico'},{tag:'POR-002',typeName:'Pórtico'},{tag:'PTR-130',typeName:'Ponte 130t'},{tag:'PTR-50',typeName:'Ponte 50t'},
 {tag:'PTA-001',typeName:'PTA'},
];
/** Tipo macro dos tipos de equipamento (spec 7.1), incluindo os dois tipos que a simulação cria se faltarem. */
export const TYPE_MACRO:Record<string,MacroType>={'Empilhadeira':'empilhadeira','Guindaste':'guindaste_trelicado','Guindaste de apoio':'guindaste_apoio',
 'Pórtico':'ponte_rolante','Ponte 130t':'ponte_rolante','Ponte 50t':'ponte_rolante','PEMT':'pemt','PTA':'pta'};
const CREATED_TYPES:Record<string,string>={'Guindaste de apoio':'tipo-guindaste-apoio','PEMT':'tipo-pemt'};

/** Equipamentos simulados (spec 7.6): completam de 4 a 6 por tipo macro. */
const SIM_FLEET:{tag:string,typeName:string,description:string,capacity:string}[]=[
 {tag:'SIM-EMP-01',typeName:'Empilhadeira',description:'Empilhadeira elétrica 2,5 t (simulado)',capacity:'2,5 t'},
 {tag:'SIM-GR-80T',typeName:'Guindaste',description:'Guindaste treliçado sobre esteiras 80 t (simulado)',capacity:'80 t'},
 {tag:'SIM-GA-01',typeName:'Guindaste de apoio',description:'Caminhão guindauto 15 t (simulado)',capacity:'15 t'},
 {tag:'SIM-GA-02',typeName:'Guindaste de apoio',description:'Guindaste sobre rodas 30 t (simulado)',capacity:'30 t'},
 {tag:'SIM-GA-03',typeName:'Guindaste de apoio',description:'Guindaste articulado 12 t (simulado)',capacity:'12 t'},
 {tag:'SIM-GA-04',typeName:'Guindaste de apoio',description:'Guindaste sobre rodas 50 t (simulado)',capacity:'50 t'},
 {tag:'SIM-POR-003',typeName:'Pórtico',description:'Pórtico rolante 40 t (simulado)',capacity:'40 t'},
 {tag:'SIM-PEMT-01',typeName:'PEMT',description:'Plataforma tesoura elétrica 8 m (simulado)',capacity:'8 m'},
 {tag:'SIM-PEMT-02',typeName:'PEMT',description:'Plataforma tesoura elétrica 10 m (simulado)',capacity:'10 m'},
 {tag:'SIM-PEMT-03',typeName:'PEMT',description:'Plataforma tesoura elétrica 12 m (simulado)',capacity:'12 m'},
 {tag:'SIM-PEMT-04',typeName:'PEMT',description:'Plataforma tesoura a diesel 15 m (simulado)',capacity:'15 m'},
 {tag:'SIM-PTA-002',typeName:'PTA',description:'Plataforma articulada 16 m (simulado)',capacity:'16 m'},
 {tag:'SIM-PTA-003',typeName:'PTA',description:'Plataforma telescópica 20 m (simulado)',capacity:'20 m'},
 {tag:'SIM-PTA-004',typeName:'PTA',description:'Plataforma articulada 26 m (simulado)',capacity:'26 m'},
];
/** SIM- que entram no lugar dos reais deixados de fora, pelo tipo (um por real do tipo). */
const FILLERS:Record<string,{tag:string,description:string,capacity:string}[]>={
 'Empilhadeira':[{tag:'SIM-EMP-02',description:'Empilhadeira a combustão 4 t (simulado)',capacity:'4 t'},{tag:'SIM-EMP-03',description:'Empilhadeira elétrica 1,6 t (simulado)',capacity:'1,6 t'},
  {tag:'SIM-EMP-04',description:'Empilhadeira a GLP 2,5 t (simulado)',capacity:'2,5 t'},{tag:'SIM-EMP-05',description:'Empilhadeira a combustão 10 t (simulado)',capacity:'10 t'},
  {tag:'SIM-EMP-06',description:'Empilhadeira a combustão 12 t (simulado)',capacity:'12 t'}],
 'Guindaste':[{tag:'SIM-GR-120T',description:'Guindaste treliçado sobre esteiras 120 t (simulado)',capacity:'120 t'},{tag:'SIM-GR-200T',description:'Guindaste treliçado sobre esteiras 200 t (simulado)',capacity:'200 t'},
  {tag:'SIM-GR-300T',description:'Guindaste treliçado sobre esteiras 300 t (simulado)',capacity:'300 t'}],
 'Pórtico':[{tag:'SIM-POR-004',description:'Pórtico rolante 25 t (simulado)',capacity:'25 t'},{tag:'SIM-POR-005',description:'Pórtico rolante 60 t (simulado)',capacity:'60 t'}],
 'Ponte 130t':[{tag:'SIM-PTR-131',description:'Ponte rolante 130 t (simulado)',capacity:'130 t'}],
 'Ponte 50t':[{tag:'SIM-PTR-51',description:'Ponte rolante 50 t (simulado)',capacity:'50 t'}],
 'PTA':[{tag:'SIM-PTA-005',description:'Plataforma articulada 20 m (simulado)',capacity:'20 m'}],
};
const PEOPLE:[string,'operator'|'maintainer'][]=[['Carlos Andrade','operator'],['Juliana Prado','operator'],['Marcos Teixeira','operator'],['Renata Lopes','operator'],
 ['Eduardo Farias','maintainer'],['Patrícia Nunes','maintainer'],['Rogério Bastos','maintainer']];
/** Observação da NC pelo assunto do item. */
const NC_NOTES:[RegExp,string[]][]=[
 [/freio/i,['Pedal sem resposta firme','Ruído ao frear','Freio puxando para um lado']],
 [/vazamento|hidráulic/i,['Gotejamento na mangueira','Óleo no piso embaixo do equipamento']],
 [/pneu/i,['Desgaste irregular na banda','Corte na lateral','Calibragem abaixo do indicado']],
 [/luz|giroflex|sinaliza/i,['Lâmpada queimada','Giroflex sem funcionar']],
 [/buzina|alarme|sirene/i,['Sem som ao acionar','Funcionando com falha']],
 [/cinto|ancoragem/i,['Fivela travando','Ponto de fixação com folga']],
 [/cabo/i,['Fios rompidos em um trecho','Amassamento visível']],
 [/gancho|moitão|trava/i,['Trava sem mola','Desgaste na garganta do gancho']],
 [/extintor/i,['Carga vencida','Lacre rompido']],
 [/óleo|combustível/i,['Nível abaixo do mínimo']],
 [/bateria/i,['Terminal com oxidação','Carga baixa no início do turno']],
 [/emergência|botoeira|comando/i,['Acionamento com atraso','Botão travando']],
 [/garfo|corrente|lança|treliça|patola|sapata|esteira/i,['Desgaste acima do limite','Trinca aparente']],
 [/limitador|sensor|fim de curso|anemômetro/i,['Não atuou no teste','Leitura instável']],
 [/guarda-corpo|portinhola|cesto/i,['Portinhola sem travar','Fixação solta']],
 [/rodas|truques|trilhos|batentes|redutor/i,['Ruído anormal','Desgaste acima do limite']],
 [/direção/i,['Folga no volante']],
 [/placa/i,['Placa ilegível']],
 [/cabine|comunicação/i,['Rádio sem comunicação']],
];
const REPAIRS=['componente substituído','ajuste e regulagem','reparo e reaperto','limpeza, lubrificação e ajuste'];
/** Motivo do "Sem ação" no tratamento das NC comuns. */
const DISMISS_REASONS=['Item ajustado na própria inspeção.','Desgaste dentro do limite do fabricante; acompanhar.','Reaperto feito pelo operador.',
 'Peça substituída na preventiva seguinte.','Limpeza e ajuste feitos no turno.','Verificado pela manutenção; sem risco para a operação.'];

/* ───────────── linhas ───────────── */

export type Profile='bom'|'normal'|'problematico';
export type FinalStatus='em_dia'|'pendente'|'atrasada';
export type FleetItem={tag:string,macro:MacroType,typeName:string,real:boolean,id:string|null,profile:Profile,
 /** Posições dos itens crônicos do checklist. */
 chronic:number[],lowUse:boolean,openCorrective:boolean,status:FinalStatus};
export type TypeConfig={name:string,macro:MacroType,hourlyCents:number,
 /** Id do tipo criado quando falta (só os novos); null para os tipos reais, ajustados pelo nome. */
 id:string|null};
export type TemplateConfig={id:string,code:string,versionId:string,macro:MacroType,title:string,instructions:string,questions:{id:string,position:number,text:string,critical:boolean}[]};
export type EquipmentRow={id:string,tag:string,description:string,type_name:string,capacity:string};
export type MemberRow={id:string,username:string,name:string,profile:'operator'|'maintainer',capabilities:string[],created_at:string};
export type OperatorRow={id:string,name:string,member_id:string};
export type PlanRow={id:string,equipment_tag:string,name:string,interval_value:number,tolerance_value:number,anchor_reading:number,tasks:string[],estimated_minutes:number,created_at:string,created_by:string};
export type ReadingRow={id:string,equipment_tag:string,value:number,read_at:string,registered_at:string,source:'checklist'|'manutencao',record_id:string,note:string,author_id:string,author_name:string};
export type InstanceRow={id:string,equipment_tag:string,version_id:string,hourmeter:number,created_at:string,created_by:string,created_by_name:string,
 completed_at:string,completed_by:string,completed_by_name:string,reading_id:string,operation_key:string};
export type AnswerRow={instance_id:string,version_id:string,question_id:string,answer:'C'|'NC',note:string,answered_at:string,answered_by:string,answered_by_name:string};
export type ImpedimentRow={id:string,equipment_tag:string,kind:'nc_critica'|'manutencao',reason:string,source_ref:string,opened_at:string,opened_by:string,opened_by_name:string,
 released_at:string|null,released_by:string|null,released_by_name:string|null,release_reason:string|null,release_evidence:string|null};
export type RecordRow={id:string,kind:'preventiva'|'corretiva',equipment_tag:string,plan_id:string|null,cycle:number|null,due_label:string,status:'em_andamento'|'concluida',
 started_at:string,ended_at:string|null,responsible_id:string,responsible_name:string,team_ids:string[],reading:number|null,reading_kind:'horimetro'|null,
 items:{text:string,done?:boolean}[],nonconformities:string[],notes:string,failure:string,stopped:0|1,impediment_id:string|null,late:0,operation_key:string,
 created_at:string,created_by:string,created_by_name:string,closed_at:string|null,closed_by:string|null,closed_by_name:string|null,
 origin:'checklist'|'operacao'|'outro',checklist_instance_id:string|null,checklist_question_id:string|null,downtime_start:string|null,downtime_end:string|null,
 parts_cents:number|null,labor_cents:number|null,lost_hours:number|null,lost_cents:number|null};
export type ClosureRow={id:string,equipment_tag:string,template_id:string,
 /** Texto do item; o SQL grava item_key como lower(btrim(texto)), a mesma chave de openNcGroups. */
 item_text:string,action:'corretiva'|'sem_acao',reason:string,record_id:string|null,closed_at:string,closed_by:string,closed_by_name:string,operation_key:string};
export type Sim={today:string,seed:number,
 /** Todos os reais do teste (espelho e configuração) e os deixados de fora da simulação (--skip-real). */
 real:Real[],skipped:string[],
 /** Início do histórico e último instante simulado (antes da meia-noite de "hoje" em São Paulo). */
 startIso:string,endIso:string,
 fleet:FleetItem[],types:TypeConfig[],templates:TemplateConfig[],
 equipment:EquipmentRow[],members:MemberRow[],operators:OperatorRow[],plans:PlanRow[],
 readings:ReadingRow[],instances:InstanceRow[],answers:AnswerRow[],impediments:ImpedimentRow[],records:RecordRow[],closures:ClosureRow[]};

/** Lista do --skip-real: tags reais separadas por vírgula (a tag pode ter vírgula, como EG-4,5-01) ou "all". */
export function parseSkipReal(value:string,real:Real[]):string[]{
 if(value.trim().toLowerCase()==='all')return real.map(r=>r.tag);
 const tags=[...real.map(r=>r.tag)].sort((a,b)=>b.length-a.length),out:string[]=[];
 let rest=value.trim();
 while(rest){
  const tag=tags.find(t=>rest.startsWith(t)&&(rest.length===t.length||rest[t.length]===','));
  if(!tag)throw new Error(`--skip-real: tag real desconhecida "${rest.split(',')[0]}". Use tags de ${real.map(r=>r.tag).join(' ')} ou "all".`);
  if(!out.includes(tag))out.push(tag);
  rest=rest.slice(tag.length).replace(/^,\s*/,'');
 }
 return out;
}

/* ───────────── tempo e sorteio ───────────── */

const MIN=60000,HOUR=60*MIN,DAY=24*HOUR;
export const START_DATE='2026-06-08';
const dayOf=(date:string)=>Math.floor(Date.parse(date+'T00:00:00Z')/DAY);
/** Instante `minutes` depois da meia-noite do dia em São Paulo (UTC−3, sem horário de verão). */
const spAt=(day:number,minutes:number)=>day*DAY+3*HOUR+minutes*MIN;
const iso=(ms:number)=>new Date(ms).toISOString();
const weekday=(day:number)=>new Date(day*DAY).getUTCDay();

type Rng=()=>number;
export function rngOf(seed:number,label:string):Rng{
 let h=2166136261;for(const c of label){h^=c.codePointAt(0)!;h=Math.imul(h,16777619);}
 let a=(h^seed)>>>0;
 return ()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
}
const int=(r:Rng,lo:number,hi:number)=>lo+Math.floor(r()*(hi-lo+1));
const pick=<T,>(r:Rng,list:readonly T[])=>list[Math.floor(r()*list.length)];
function shuffle<T>(r:Rng,list:readonly T[]){const out=[...list];for(let i=out.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;}
const pad=(n:number,size:number)=>String(n).padStart(size,'0');

/* ───────────── perfis de NC ───────────── */

const P_ITEM:Record<Profile,number>={bom:0.002,normal:0.006,problematico:0.015};
const P_CHRONIC:Record<Profile,number>={bom:0.03,normal:0.07,problematico:0.13};
const P_FAILURE:Record<Profile,number>={bom:0.004,normal:0.008,problematico:0.018};
/** Item crítico falha menos que o comum (a NC crítica para o equipamento). */
const CRITICAL_FACTOR=0.3;
/** Tratamento das NC comuns: grupo cuja última NC passou desta janela antes de hoje é tratado de 1 a 7 dias depois dela
 * (a janela encurta, se preciso, para sobrarem até MAX_OPEN grupos); cerca de 40% viram corretiva. */
const CLOSE_WINDOWS=[21,17,14,10,7,5,3],MIN_OPEN=10,MAX_OPEN=25,OLD_OPEN=3,P_CLOSE_CORRECTIVE=0.4,P_CLOSE_STOPPED=0.5;

/* ───────────── modelo ───────────── */

type Person={memberId:string,operatorId:string,name:string};
type Stop={rec:RecordRow,start:number,end:number|null,afterUsage:boolean};
type Entry={day:number,inst:InstanceRow,answers:AnswerRow[],reading:ReadingRow,
 /** Uso do dia em décimos de hora: null = a distribuir; 0 = parado por NC crítica; >0 = já fixado (falha na operação). */
 usage:number|null,value:number,stops:Stop[]};

export function buildSimulation(o:{today:string,seed:number,real:Real[],skip?:string[]}):Sim{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(o.today)||!Number.isFinite(dayOf(o.today)))throw new Error(`Data de hoje inválida: ${o.today}.`);
 const startDay=dayOf(START_DATE),lastDay=dayOf(o.today)-1;
 if(lastDay-startDay<60)throw new Error('O histórico precisa de ao menos 60 dias depois de 08/06/2026.');
 const seed=o.seed>>>0,R=(label:string)=>rngOf(seed,label);
 const startMs=spAt(startDay,0),endMs=spAt(lastDay+1,0)-10*MIN;

 // Configuração: tipos (macro e valor/hora) e um modelo pré-uso por macro, ligado a cada tipo do macro.
 for(const r of o.real)if(!TYPE_MACRO[r.typeName])throw new Error(`Tipo real sem tipo macro conhecido: ${r.typeName}.`);
 const skipped=o.real.filter(r=>o.skip?.includes(r.tag)).map(r=>r.tag);
 for(const tag of o.skip??[])if(!skipped.includes(tag))throw new Error(`--skip-real: ${tag} não é um equipamento real do teste.`);
 const used=o.real.filter(r=>!skipped.includes(r.tag));
 // Um SIM- do mesmo tipo no lugar de cada real deixado de fora: o macro continua com o mesmo número de equipamentos.
 const fillers=Object.entries(FILLERS).flatMap(([typeName,list])=>list.slice(0,o.real.filter(r=>r.typeName===typeName&&skipped.includes(r.tag)).length).map(f=>({...f,typeName})));
 const simFleet=[...SIM_FLEET,...fillers];
 const typeNames=[...new Set([...o.real.map(r=>r.typeName),...SIM_FLEET.map(s=>s.typeName)])];
 const types:TypeConfig[]=typeNames.map(name=>({name,macro:TYPE_MACRO[name],hourlyCents:MACROS[TYPE_MACRO[name]].hourly,id:o.real.some(r=>r.typeName===name)?null:CREATED_TYPES[name]??null}));
 const templates:TemplateConfig[]=MACRO_TYPES.map(macro=>{
  const s=MACROS[macro],id=s.code.toLowerCase(),versionId=`${id}-v1`;
  return {id,code:s.code,versionId,macro,title:`Pré-uso · ${MACRO_LABEL[macro]}`,
   instructions:'Antes do primeiro uso do dia: informe o horímetro e responda todos os itens. Item crítico não conforme impede o equipamento até a liberação técnica.',
   questions:s.items.map(([text,critical],i)=>({id:`${versionId}-${pad(i+1,2)}`,position:i+1,text,critical}))};
 });
 const templateOf=(m:MacroType)=>templates.find(t=>t.macro===m)!;

 // Pessoas SIM: usuários sem senha utilizável e os colaboradores correspondentes.
 const members:MemberRow[]=PEOPLE.map(([name,profile],i)=>({id:`sim-u${i+1}`,name:`SIM ${name}`,profile,capabilities:[profile==='operator'?'operacao':'manutencao'],created_at:iso(spAt(startDay,6*60)),
  username:'sim.'+name.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/ /g,'.')}));
 const operators:OperatorRow[]=members.map((m,i)=>({id:`sim-col${i+1}`,name:m.name,member_id:m.id}));
 const person=(i:number):Person=>({memberId:members[i].id,operatorId:operators[i].id,name:members[i].name});
 const opsPeople=members.flatMap((m,i)=>m.profile==='operator'?[person(i)]:[]),techPeople=members.flatMap((m,i)=>m.profile==='maintainer'?[person(i)]:[]);

 // Frota: reais primeiro, depois os SIM-, na ordem dos tipos macro. Por macro, um bom e um problemático.
 const fleet:FleetItem[]=[];
 const equipment:EquipmentRow[]=[];
 for(const macro of MACRO_TYPES){
  const list=[...used.filter(r=>TYPE_MACRO[r.typeName]===macro).map(r=>({tag:r.tag,typeName:r.typeName,real:true})),
   ...simFleet.filter(s=>TYPE_MACRO[s.typeName]===macro).map(s=>({tag:s.tag,typeName:s.typeName,real:false}))];
  const order=shuffle(R('perfil:'+macro),list.map((_,i)=>i));
  list.forEach((e,i)=>{
   const r=R('cronicos:'+e.tag),items=MACROS[macro].items;
   const common=shuffle(r,items.flatMap(([,c],p)=>c?[]:[p+1])),others=shuffle(r,items.map((_,p)=>p+1)).filter(p=>p!==common[0]);
   const chronic=[common[0],...others.slice(0,int(r,1,2))].sort((a,b)=>a-b);
   const sim=simFleet.find(s=>s.tag===e.tag);
   const id=sim?`sim-eq${pad(equipment.length+1,2)}`:null;
   if(sim)equipment.push({id:id!,tag:sim.tag,description:sim.description,type_name:sim.typeName,capacity:sim.capacity});
   fleet.push({tag:e.tag,macro,typeName:e.typeName,real:e.real,id,profile:i===order[0]?'bom':i===order[1]?'problematico':'normal',chronic,lowUse:false,openCorrective:false,status:'em_dia'});
  });
 }
 // Baixo uso (uns 45 checklists): uma empilhadeira real (ou SIM-, se as reais ficaram de fora), boa. O "bom" do macro passa a ser ela.
 const realForklifts=fleet.filter(e=>e.macro==='empilhadeira'&&e.real);
 const forklifts=realForklifts.length?realForklifts:fleet.filter(e=>e.macro==='empilhadeira');
 const low=pick(R('baixo-uso'),forklifts);
 const formerGood=fleet.find(e=>e.macro==='empilhadeira'&&e.profile==='bom')!;
 if(formerGood!==low){formerGood.profile=low.profile==='problematico'?'problematico':'normal';low.profile='bom';}
 low.lowUse=true;
 if(!fleet.some(e=>e.macro==='empilhadeira'&&e.profile==='problematico'))fleet.find(e=>e.macro==='empilhadeira'&&e.profile==='normal')!.profile='problematico';
 // 2 ou 3 corretivas abertas hoje, em macros diferentes; e uma parada dupla (duas NC críticas no mesmo checklist).
 const rOpen=R('abertas');
 const openMacros=shuffle(rOpen,MACRO_TYPES).slice(0,rOpen()<0.5?2:3);
 // Só em equipamento SIM-: o impedimento aberto travaria reservas e etapas de equipamento real no ambiente compartilhado.
 for(const m of openMacros)pick(rOpen,fleet.filter(e=>e.macro===m&&!e.lowUse&&!e.real)).openCorrective=true;
 const doubleNc=pick(R('dupla'),fleet.filter(e=>e.profile==='problematico'&&!e.openCorrective&&!e.lowUse));

 // Dias de calendário e cortes do histórico.
 const calendar:number[]=[];for(let d=startDay;d<=lastDay;d++)calendar.push(d);

 let nInst=0,nRead=0,nImp=0,nRec=0;
 const newRecord=(base:Partial<RecordRow>&Pick<RecordRow,'kind'|'equipment_tag'|'status'|'started_at'|'created_at'>,by:Person,creator:Person):RecordRow=>{
  const id=`sim-mn${pad(++nRec,4)}`;
  return {id,plan_id:null,cycle:null,due_label:'',ended_at:null,responsible_id:by.operatorId,responsible_name:by.name,team_ids:[],reading:null,reading_kind:'horimetro',
   items:[],nonconformities:[],notes:'',failure:'',stopped:0,impediment_id:null,late:0,operation_key:'sim:'+id.slice(4),created_by:creator.memberId,created_by_name:creator.name,
   closed_at:null,closed_by:null,closed_by_name:null,origin:'outro',checklist_instance_id:null,checklist_question_id:null,downtime_start:null,downtime_end:null,
   parts_cents:null,labor_cents:null,lost_hours:null,lost_cents:null,...base};
 };
 const impediments:ImpedimentRow[]=[];
 /** Duração do reparo (Anexo B, mais curtas que longas), sem passar do fim do histórico. */
 const repairHours=(r:Rng,s:MacroSpec,start:number)=>Math.min(s.repair[0]+(s.repair[1]-s.repair[0])*Math.pow(r(),1.6),(endMs-40*MIN-start)/HOUR);
 /** Conclui a corretiva: fim do trabalho (e da parada, quando parada), liberação técnica, pontos e custos. */
 const conclude=(rec:RecordRow,imp:ImpedimentRow|null,r:Rng,s:MacroSpec,start:number,hours:number,tech:Person,points:string[])=>{
  const ended=start+Math.round(hours*60)*MIN,closed=ended+int(r,3,30)*MIN;
  const share=(hours-s.repair[0])/(s.repair[1]-s.repair[0]);
  const total=Math.round(s.cost[0]+(s.cost[1]-s.cost[0])*Math.min(1,0.55*share+0.45*r()*r()));
  const parts=Math.round(total*(0.45+0.3*r()));
  Object.assign(rec,{status:'concluida',ended_at:iso(ended),closed_at:iso(closed),closed_by:tech.memberId,closed_by_name:tech.name,downtime_end:rec.stopped?iso(ended):null,
   items:points.map(text=>({text})),parts_cents:parts*100,labor_cents:(total-parts)*100});
  if(imp)Object.assign(imp,{released_at:iso(closed),released_by:tech.memberId,released_by_name:tech.name,release_reason:'Fim da manutenção corretiva',release_evidence:`Registro de manutenção ${rec.id}`});
  return ended;
 };

 // 1ª passada: dias de uso, checklists, NC e corretivas (o horímetro vem depois).
 const entriesOf=new Map<string,Entry[]>();
 for(const e of fleet){
  const s=MACROS[e.macro],t=templateOf(e.macro),r=R('dias:'+e.tag),rn=R('nc:'+e.tag),rf=R('falha:'+e.tag);
  const main=opsPeople[fleet.indexOf(e)%opsPeople.length],backup=opsPeople[(fleet.indexOf(e)+1)%opsPeople.length];
  // Pausas de 4 a 12 dias, longe do fim; amostra dos dias de segunda a sábado.
  const paused=new Set<number>();
  if(!e.lowUse)for(let k=int(r,1,2);k>0;k--){const from=int(r,startDay,lastDay-20),len=int(r,4,12);for(let d=from;d<from+len;d++)paused.add(d);}
  const candidates=calendar.filter(d=>weekday(d)!==0&&!paused.has(d));
  let days=shuffle(r,candidates).slice(0,e.lowUse?47:Math.min(int(r,60,140),candidates.length-2)).sort((a,b)=>a-b);
  let forcedDay:number|null=null;
  if(e.openCorrective){
   // Último checklist nos últimos dias, depois de 2 dias sem uso (nenhuma parada anterior chega até ele).
   forcedDay=pick(r,calendar.filter(d=>d>lastDay-4&&weekday(d)!==0));
   days=[...days.filter(d=>d<forcedDay!-2),forcedDay];
  }
  const doubleAt=e===doubleNc?Math.floor(days.length*0.4):-1;
  let busyUntil=-Infinity,doubleDone=false;
  const entries:Entry[]=[];
  for(const [n,day] of days.entries()){
   const t0=spAt(day,6*60+30+int(r,0,120))+int(r,0,59)*1000;
   if(t0<busyUntil+30*MIN)continue;
   const who=r()<0.8?main:backup;
   const forced=day===forcedDay,double=!doubleDone&&doubleAt>=0&&n>=doubleAt;
   const criticalPositions=t.questions.filter(q=>q.critical).map(q=>q.position);
   const forcedNc=new Set<number>();
   if(forced)forcedNc.add(e.chronic.find(p=>criticalPositions.includes(p))??pick(rn,criticalPositions));
   if(double){doubleDone=true;for(const p of shuffle(rn,criticalPositions).slice(0,2))forcedNc.add(p);}
   const inst:InstanceRow={id:`sim-ck${pad(++nInst,5)}`,equipment_tag:e.tag,version_id:t.versionId,hourmeter:0,created_at:iso(t0),created_by:who.memberId,created_by_name:who.name,
    completed_at:'',completed_by:who.memberId,completed_by_name:who.name,reading_id:'',operation_key:''};
   inst.operation_key='sim:'+inst.id.slice(4);
   let at=t0+int(rn,20,60)*1000;
   const answers:AnswerRow[]=t.questions.map(q=>{
    const p=(e.chronic.includes(q.position)?P_CHRONIC:P_ITEM)[e.profile]*(q.critical?CRITICAL_FACTOR:1);
    const draw=rn()<p;
    const nc=forcedNc.has(q.position)||(draw&&!(forced&&q.critical));
    at+=int(rn,12,40)*1000+(nc?int(rn,25,70)*1000:0);
    const note=nc?pick(rn,(NC_NOTES.find(([re])=>re.test(q.text))?.[1])??['Fora do padrão, precisa de ajuste']):'';
    return {instance_id:inst.id,version_id:t.versionId,question_id:q.id,answer:nc?'NC':'C',note,answered_at:iso(at),answered_by:who.memberId,answered_by_name:who.name};
   });
   const completed=at+int(rn,20,60)*1000;
   inst.completed_at=iso(completed);
   const reading:ReadingRow={id:`sim-lt${pad(++nRead,5)}`,equipment_tag:e.tag,value:0,read_at:inst.completed_at,registered_at:inst.completed_at,source:'checklist',record_id:inst.id,note:`Checklist: ${t.title}`,author_id:who.memberId,author_name:who.name};
   inst.reading_id=reading.id;
   const entry:Entry={day,inst,answers,reading,usage:null,value:0,stops:[]};
   const critical=answers.filter(a=>a.answer==='NC'&&t.questions.find(q=>q.id===a.question_id)!.critical);
   if(critical.length){
    // NC crítica: impede na resposta; a corretiva abre na conclusão do checklist, parada desde a resposta.
    entry.usage=0;
    for(const a of critical){
     const q=t.questions.find(x=>x.id===a.question_id)!,tech=pick(rf,techPeople),start=Date.parse(a.answered_at);
     const rec=newRecord({kind:'corretiva',equipment_tag:e.tag,status:'em_andamento',started_at:a.answered_at,created_at:inst.completed_at,stopped:1,origin:'checklist',
      checklist_instance_id:inst.id,checklist_question_id:q.id,downtime_start:a.answered_at,failure:`${q.text}: ${a.note}`.slice(0,1000)},tech,who);
     const imp:ImpedimentRow={id:`sim-im${pad(++nImp,4)}`,equipment_tag:e.tag,kind:'nc_critica',reason:`NC crítica: “${q.text}” (checklist do equipamento)`,source_ref:`checklist:${inst.id}:${q.id}`,
      opened_at:a.answered_at,opened_by:who.memberId,opened_by_name:who.name,released_at:null,released_by:null,released_by_name:null,release_reason:null,release_evidence:null};
     rec.impediment_id=imp.id;impediments.push(imp);
     const end=forced?null:conclude(rec,imp,rf,s,start,repairHours(rf,s,start),tech,[`${q.text}: ${pick(rf,REPAIRS)}`,'Teste funcional após o reparo']);
     entry.stops.push({rec,start,end,afterUsage:false});
     busyUntil=Math.max(busyUntil,end??Infinity);
    }
   }else if(rf()<P_FAILURE[e.profile]){
    // Falha na operação no fim do uso do dia: o equipamento para até a corretiva terminar.
    const u=int(rf,s.hours[0]*10,s.hours[1]*10),tf=completed+30*MIN+Math.round(u/10*1.2*60)*MIN+int(rf,0,20)*MIN;
    if(tf+s.repair[0]*HOUR<=endMs-40*MIN){
     entry.usage=u;
     const tech=pick(rf,techPeople),failure=pick(rf,s.failures),created=tf+int(rf,5,25)*MIN;
     const rec=newRecord({kind:'corretiva',equipment_tag:e.tag,status:'em_andamento',started_at:iso(tf),created_at:iso(created),stopped:1,origin:'operacao',downtime_start:iso(tf),failure},tech,tech);
     const imp:ImpedimentRow={id:`sim-im${pad(++nImp,4)}`,equipment_tag:e.tag,kind:'manutencao',reason:`Em manutenção corretiva: ${failure}`.slice(0,300),source_ref:rec.id,
      opened_at:iso(created),opened_by:tech.memberId,opened_by_name:tech.name,released_at:null,released_by:null,released_by_name:null,release_reason:null,release_evidence:null};
     rec.impediment_id=imp.id;impediments.push(imp);
     const end=conclude(rec,imp,rf,s,tf,repairHours(rf,s,tf),tech,['Diagnóstico da falha',`${failure}: ${pick(rf,REPAIRS)}`]);
     entry.stops.push({rec,start:tf,end,afterUsage:true});
     busyUntil=end;
    }
   }
   entries.push(entry);
  }
  entriesOf.set(e.tag,entries);
 }

 // Situação final das preventivas: cada equipamento recebe um alvo de horas no histórico que cai na janela da
 // situação. Pendente e atrasada vão para os equipamentos cujo uso natural já está mais perto da janela.
 type Usage={free:number[],sampled:number[],locked:number,min:number,max:number,natural:number};
 const usageOf=new Map<string,Usage>();
 for(const e of fleet){
  const s=MACROS[e.macro],entries=entriesOf.get(e.tag)!,r=R('uso:'+e.tag);
  // Conta o uso até o último checklist (a leitura final); o uso do último dia não chega a ser lido.
  const free=entries.slice(0,-1).flatMap((x,i)=>x.usage==null?[i]:[]);
  const sampled=free.map(()=>int(r,s.hours[0]*10,s.hours[1]*10));
  const locked=entries.slice(0,-1).reduce((n,x)=>n+(x.usage??0),0);
  usageOf.set(e.tag,{free,sampled,locked,min:locked+free.length*s.hours[0]*10,max:locked+free.length*s.hours[1]*10,natural:locked+sampled.reduce((a,b)=>a+b,0)});
 }
 const targetFor=(e:FleetItem,status:FinalStatus)=>{
  const s=MACROS[e.macro],u=usageOf.get(e.tag)!,I=s.interval*10,T=s.tolerance*10;
  const windows=(m:number):[number,number]|null=>status==='em_dia'?(m===0?[0,I-1]:[Math.ceil(0.35*I),Math.floor(0.92*I)])
   :m===0?null:status==='pendente'?[Math.ceil(0.2*T),Math.floor(0.8*T)]:[Math.ceil(1.4*T),Math.floor(0.45*I)];
  let best:number|null=null;
  for(let m=0;m*I<=u.max;m++){
   const w=windows(m);if(!w)continue;
   const lo=Math.max(u.min,m*I+w[0]),hi=Math.min(u.max,m*I+w[1]);if(lo>hi)continue;
   const x=Math.min(hi,Math.max(lo,u.natural));
   if(best==null||Math.abs(x-u.natural)<Math.abs(best-u.natural))best=x;
  }
  return best;
 };
 const eligible=fleet.filter(e=>!e.lowUse&&!e.openCorrective);
 const nearest=(status:FinalStatus,list:FleetItem[])=>list.map(e=>({e,x:targetFor(e,status)})).filter(c=>c.x!=null)
  .sort((a,b)=>Math.abs(a.x!-usageOf.get(a.e.tag)!.natural)/usageOf.get(a.e.tag)!.natural-Math.abs(b.x!-usageOf.get(b.e.tag)!.natural)/usageOf.get(b.e.tag)!.natural);
 for(const c of nearest('pendente',eligible).slice(0,3))c.e.status='pendente';
 for(const c of nearest('atrasada',eligible.filter(e=>e.status==='em_dia')).slice(0,R('atrasadas')()<0.5?2:3))c.e.status='atrasada';
 const targetOf=new Map<string,number>();
 for(const e of fleet)targetOf.set(e.tag,targetFor(e,e.status)??usageOf.get(e.tag)!.natural);

 // Distribui o uso dos dias livres (décimos de hora, dentro da faixa do macro) até o alvo e calcula o horímetro.
 for(const e of fleet){
  const s=MACROS[e.macro],entries=entriesOf.get(e.tag)!,u=usageOf.get(e.tag)!,r=R('ajuste:'+e.tag);
  const usage=[...u.sampled],lo=s.hours[0]*10,hi=s.hours[1]*10;
  let delta=targetOf.get(e.tag)!-u.natural;
  const order=shuffle(r,usage.map((_,i)=>i));
  while(delta!==0&&order.length){
   let moved=false;
   for(const i of order){
    if(delta>0&&usage[i]<hi){usage[i]++;delta--;moved=true;}else if(delta<0&&usage[i]>lo){usage[i]--;delta++;moved=true;}
    if(delta===0)break;
   }
   if(!moved)break;
  }
  u.free.forEach((i,k)=>{entries[i].usage=usage[k];});
  const last=entries.at(-1)!;if(last.usage==null)last.usage=int(r,lo,hi);
  let value=int(R('horimetro:'+e.tag),s.meter[0]*10,s.meter[1]*10);
  for(const x of entries){
   x.value=value;x.inst.hourmeter=value/10;x.reading.value=value/10;
   for(const st of x.stops)st.rec.reading=(st.afterUsage?value+x.usage!:value)/10;
   value+=x.usage!;
  }
 }

 // Tratamento das NC comuns (corretiva ou sem ação), por equipamento + item, como na lista "Não conformidades em aberto":
 // uma NC de checklist concluído depois do tratamento abre grupo novo. Sorteios feitos antes de escolher a janela.
 type Nc={entry:Entry,answer:AnswerRow,at:number,closeAt:number,draw:{action:number,stopped:number}};
 const series:{e:FleetItem,q:TemplateConfig['questions'][number],ncs:Nc[]}[]=[];
 for(const e of fleet){
  const t=templateOf(e.macro),entries=entriesOf.get(e.tag)!;
  for(const q of t.questions.filter(x=>!x.critical)){
   const r=R(`tratamento:${e.tag}:${q.position}`);
   const ncs=entries.flatMap(entry=>entry.answers.filter(a=>a.question_id===q.id&&a.answer==='NC').map(answer=>({entry,answer,at:Date.parse(entry.inst.completed_at),
    closeAt:spAt(entry.day+int(r,1,7),8*60+int(r,0,540))+int(r,0,59)*1000,draw:{action:r(),stopped:r()}})));
   if(ncs.length)series.push({e,q,ncs});
  }
 }
 /** Última NC de cada grupo tratado: o grupo fecha se a última NC é anterior à janela, o tratamento cai até a véspera do
  * fim do histórico e a próxima NC vem depois dele. */
 const closingAt=(days:number)=>series.map(x=>x.ncs.filter((nc,i)=>nc.at<endMs-days*DAY&&nc.closeAt<=endMs-DAY&&!(x.ncs[i+1]&&x.ncs[i+1].at<=nc.closeAt)));
 /** Grupos em aberto: séries com NC depois do último tratamento. */
 const openCount=(closing:Nc[][])=>series.filter((x,i)=>x.ncs.at(-1)!==closing[i].at(-1)).length;
 let closing:Nc[][]=[];
 for(const days of CLOSE_WINDOWS){closing=closingAt(days);if(openCount(closing)+OLD_OPEN<=MAX_OPEN)break;}
 // Alguns grupos antigos ficam em aberto de propósito: o último tratamento de séries sem NC depois dele.
 const recentOpen=openCount(closing);
 const oldCandidates=shuffle(R('abertos-antigos'),series.map((_,i)=>i).filter(i=>closing[i].length&&series[i].ncs.at(-1)===closing[i].at(-1)));
 const keepOld=Math.max(0,Math.min(MAX_OPEN-recentOpen,Math.max(OLD_OPEN,MIN_OPEN-recentOpen)));
 for(const i of oldCandidates.slice(0,keepOld))closing[i]=closing[i].slice(0,-1);
 const closures:ClosureRow[]=[],extraStops=new Map<string,Stop[]>(fleet.map(e=>[e.tag,[]]));
 let nClo=0;
 const plannedClosures=series.flatMap((x,i)=>closing[i].map(nc=>({...x,nc}))).sort((a,b)=>fleet.indexOf(a.e)-fleet.indexOf(b.e)||a.nc.closeAt-b.nc.closeAt);
 for(const {e,q,nc} of plannedClosures){
  const s=MACROS[e.macro],t=templateOf(e.macro),r=R(`tratamento:${nc.answer.instance_id}:${q.position}`),tech=pick(r,techPeople),at=nc.closeAt;
  const id=`sim-tn${pad(++nClo,4)}`,base={id,equipment_tag:e.tag,template_id:t.id,item_text:q.text,closed_at:iso(at),closed_by:tech.memberId,closed_by_name:tech.name,operation_key:'sim:'+id.slice(4)};
  if(nc.draw.action>=P_CLOSE_CORRECTIVE){closures.push({...base,action:'sem_acao',reason:pick(r,DISMISS_REASONS),record_id:null});continue;}
  // Corretiva do grupo: dados da última NC e o horímetro dela; parada só quando cabe sem encostar em uso ou outra parada.
  const hours=repairHours(r,s,at),end=at+Math.round(hours*60)*MIN;
  const busy=[...entriesOf.get(e.tag)!.map(x=>({start:Date.parse(x.inst.created_at)-30*MIN,end:Date.parse(x.inst.completed_at)+(90+Math.round((x.usage??0)/10*1.2*60))*MIN})),
   ...entriesOf.get(e.tag)!.flatMap(x=>x.stops),...extraStops.get(e.tag)!.filter(st=>st.rec.stopped)];
  const stopped=nc.draw.stopped<P_CLOSE_STOPPED&&!busy.some(b=>at<(b.end??Infinity)&&end>b.start);
  const failure=`${q.text}: ${nc.answer.note}`.slice(0,1000);
  const rec=newRecord({kind:'corretiva',equipment_tag:e.tag,status:'em_andamento',started_at:iso(at),created_at:iso(at),stopped:stopped?1:0,origin:'checklist',
   checklist_instance_id:nc.answer.instance_id,checklist_question_id:q.id,downtime_start:stopped?iso(at):null,failure,reading:nc.entry.inst.hourmeter},tech,tech);
  let imp:ImpedimentRow|null=null;
  if(stopped){
   imp={id:`sim-im${pad(++nImp,4)}`,equipment_tag:e.tag,kind:'manutencao',reason:`Em manutenção corretiva: ${failure.slice(0,200)}`,source_ref:rec.id,
    opened_at:iso(at),opened_by:tech.memberId,opened_by_name:tech.name,released_at:null,released_by:null,released_by_name:null,release_reason:null,release_evidence:null};
   rec.impediment_id=imp.id;impediments.push(imp);
  }
  conclude(rec,imp,r,s,at,hours,tech,[`${q.text}: ${pick(r,REPAIRS)}`,'Teste funcional após o reparo']);
  extraStops.get(e.tag)!.push({rec,start:at,end:stopped?end:at,afterUsage:false});
  closures.push({...base,action:'corretiva',reason:'',record_id:rec.id});
 }

 // 2ª passada: um plano por horímetro por equipamento e as preventivas, em dia sem uso e sem parada, perto do
 // vencimento (algumas com atraso). Pendente e atrasada param antes do último marco vencido.
 const plans:PlanRow[]=[],preventiveReadings=new Map<string,ReadingRow[]>(),preventives=new Map<string,RecordRow[]>();
 for(const [idx,e] of fleet.entries()){
  const s=MACROS[e.macro],entries=entriesOf.get(e.tag)!,r=R('preventiva:'+e.tag),I=s.interval*10,T=s.tolerance*10,A0=entries[0].value;
  const plan:PlanRow={id:`sim-pl${pad(idx+1,2)}`,equipment_tag:e.tag,name:`Preventiva ${s.interval} h`,interval_value:s.interval,tolerance_value:s.tolerance,anchor_reading:A0/10,
   tasks:s.tasks,estimated_minutes:60*int(r,3,6),created_at:iso(Date.parse(entries[0].reading.read_at)+HOUR+int(r,0,50)*MIN),created_by:techPeople[0].memberId};
  plans.push(plan);
  const cycle:CyclePlan={method:'horimetro',interval:s.interval,tolerance:s.tolerance,anchorReading:A0/10,cycleMode:'fixo'};
  const stops=[...entries.flatMap(x=>x.stops),...extraStops.get(e.tag)!.filter(st=>st.rec.stopped)];
  const used=new Set(entries.map(x=>x.day)),lastUse=entries.at(-1)!.day;
  const done:CycleRecord[]=[],recs:RecordRow[]=[],reads:ReadingRow[]=[];
  const skip=e.status==='em_dia'?Infinity:Math.floor(targetOf.get(e.tag)!/I);
  for(let k=1;k<skip;){
   // Limiar de execução do marco: em geral um pouco antes ou logo depois do vencimento; às vezes passa da tolerância.
   const lag=r()<0.15?(1.1+0.7*r())*T:-0.1*I+r()*(0.1*I+0.2*T);
   const j=entries.findIndex((x,i)=>i<entries.length-1&&x.value>=A0+k*I+lag);
   if(j<0)break;
   let slot:{day:number,start:number,end:number}|null=null;
   for(let d=entries[j].day+1;d<lastUse&&!slot;d++){
    if(used.has(d))continue;
    const start=spAt(d,7*60+30+int(r,0,90))+int(r,0,59)*1000,end=start+int(r,120,360)*MIN;
    if(!stops.some(st=>start<(st.end??Infinity)&&end>st.start))slot={day:d,start,end};
   }
   if(!slot)break;
   const before=entries.filter(x=>x.day<slot!.day).at(-1)!,after=entries.find(x=>x.day>slot!.day)!;
   const target=computeCycle(cycle,done,{current:before.value/10,today:localDay(slot.start)}).target;
   const tech=pick(r,techPeople),mate=pick(r,techPeople.filter(p=>p!==tech));
   const closed=slot.end+int(r,5,30)*MIN;
   const rec=newRecord({kind:'preventiva',equipment_tag:e.tag,plan_id:plan.id,cycle:target,due_label:markLabel('horimetro',(A0+target*I)/10),status:'concluida',
    started_at:iso(slot.start),ended_at:iso(slot.end),created_at:iso(slot.start+int(r,1,4)*MIN),closed_at:iso(closed),closed_by:tech.memberId,closed_by_name:tech.name,
    team_ids:r()<0.5?[mate.operatorId]:[],reading:after.value/10,items:s.tasks.map(text=>({text,done:true}))},tech,tech);
   recs.push(rec);
   reads.push({id:`sim-lt${pad(++nRead,5)}`,equipment_tag:e.tag,value:after.value/10,read_at:rec.ended_at!,registered_at:rec.closed_at!,source:'manutencao',record_id:rec.id,
    note:`Preventiva: ${plan.name}`,author_id:tech.memberId,author_name:tech.name});
   done.push({id:rec.id,cycle:target,status:'concluida',endedAt:rec.ended_at,reading:after.value/10});
   k=target+1;
  }
  preventives.set(e.tag,recs);preventiveReadings.set(e.tag,reads);
  const final=computeCycle(cycle,done,{current:entries.at(-1)!.value/10,today:localDay(endMs)}).status;
  if(final==='sem_leitura')throw new Error(`${e.tag}: preventiva sem leitura.`);
  e.status=final;
 }
 for(const s of ['em_dia','pendente','atrasada'] as FinalStatus[])if(!fleet.some(e=>e.status===s))throw new Error(`Simulação sem preventiva ${s} hoje: troque a semente.`);

 // Lucro cessante congelado na ordem de conclusão: cada corretiva desconta as paradas já congeladas do equipamento.
 for(const e of fleet){
  const hourly=MACROS[e.macro].hourly,frozen:{id:string,start:string,end:string}[]=[];
  const done=[...entriesOf.get(e.tag)!.flatMap(x=>x.stops),...extraStops.get(e.tag)!].map(st=>st.rec).filter(x=>x.status==='concluida'&&x.stopped).sort((a,b)=>Date.parse(a.closed_at!)-Date.parse(b.closed_at!));
  for(const rec of done){
   const own={id:rec.id,start:rec.downtime_start!,end:rec.downtime_end!};
   rec.lost_hours=exclusiveHours(own,frozen,rec.closed_at!,DEFAULT_JORNADA);rec.lost_cents=lostCents(rec.lost_hours,hourly);
   frozen.push(own);
  }
 }

 // Linhas por tabela, em ordem cronológica por equipamento.
 const byTime=(a:string,b:string)=>Date.parse(a)-Date.parse(b);
 const out:Sim={today:o.today,seed:o.seed,real:o.real,skipped,startIso:iso(startMs),endIso:iso(endMs),fleet,types,templates,equipment,members,operators,plans,
  readings:[],instances:[],answers:[],impediments:[],records:[],closures:[]};
 for(const e of fleet){
  const entries=entriesOf.get(e.tag)!;
  out.instances.push(...entries.map(x=>x.inst));
  out.answers.push(...entries.flatMap(x=>x.answers));
  out.readings.push(...[...entries.map(x=>x.reading),...preventiveReadings.get(e.tag)!].sort((a,b)=>byTime(a.read_at,b.read_at)));
  out.impediments.push(...impediments.filter(x=>x.equipment_tag===e.tag).sort((a,b)=>byTime(a.opened_at,b.opened_at)));
  out.records.push(...[...entries.flatMap(x=>x.stops.map(st=>st.rec)),...extraStops.get(e.tag)!.map(st=>st.rec),...preventives.get(e.tag)!].sort((a,b)=>byTime(a.started_at,b.started_at)||a.id.localeCompare(b.id)));
  out.closures.push(...closures.filter(c=>c.equipment_tag===e.tag));
 }
 return out;
}
