// Notificações: catálogo dos 18 tipos (rótulo, módulo, gravidade), padrão por perfil e regra de quem recebe e para
// onde o aviso leva. Sem dependências de servidor (usa só as regras puras de `access.ts`): usado nas telas e no servidor.
import {AppError} from './domain';
import {canCommercial,canPlan,canRecord,canSeeOrders,effectiveCaps,has,isManager,modules,type Member,type Profile} from './access';

export type AlertType='nc_critica'|'corretiva_aberta'|'equipamento_bloqueado'|'equipamento_liberado'|'preventiva_atrasada'|'os_lancada'|'os_cancelada'|'os_impacto'|'os_atraso'|'os_impacto_apontado'|'abast_solicitacao'|'abast_agendado'|'estoque_minimo'|'doc_vencendo'|'doc_vencido'|'portal_cadastro'|'portal_pedido'|'portal_resposta';
export type AlertSeverity='critico'|'atencao'|'info'|'ok';
export type AlertModule='manutencao'|'os'|'abastecimento'|'comercial';
/** Ids de que o link precisa e ids do item cuja situação define a causa do aviso (a checagem de causa aberta usa `occurrence`, `appointment`, `request`, `signup` e `booking`). */
export type AlertRefs={os?:string;registro?:string;equipment?:string;impediment?:string;occurrence?:string;appointment?:string;request?:string;signup?:string;booking?:string;filtro?:'vencendo'|'vencido'};
export type AlertLink={view:string;os?:string;registro?:string;filtro?:string};

/** `repeats`: o aviso volta de hora em hora até a causa ser resolvida, só para quem resolve (`canResolve`, desenho 7.9). */
export const ALERT_TYPES:Record<AlertType,{label:string;module:AlertModule;severity:AlertSeverity;repeats:boolean}>={
 nc_critica:{label:'NC crítica',module:'manutencao',severity:'critico',repeats:true},
 corretiva_aberta:{label:'Corretiva aberta',module:'manutencao',severity:'atencao',repeats:true},
 equipamento_bloqueado:{label:'Equipamento bloqueado',module:'manutencao',severity:'atencao',repeats:false},
 equipamento_liberado:{label:'Equipamento liberado',module:'manutencao',severity:'ok',repeats:false},
 preventiva_atrasada:{label:'Preventiva atrasada',module:'manutencao',severity:'atencao',repeats:true},
 os_lancada:{label:'OS lançada',module:'os',severity:'info',repeats:false},
 os_cancelada:{label:'OS cancelada',module:'os',severity:'atencao',repeats:false},
 os_impacto:{label:'Impacto que pausa a OS',module:'os',severity:'critico',repeats:true},
 os_atraso:{label:'Etapa ou OS em atraso',module:'os',severity:'atencao',repeats:false},
 os_impacto_apontado:{label:'Impacto apontado na OS',module:'os',severity:'atencao',repeats:false},
 abast_solicitacao:{label:'Nova solicitação de abastecimento',module:'abastecimento',severity:'info',repeats:true},
 abast_agendado:{label:'Abastecimento agendado',module:'abastecimento',severity:'info',repeats:false},
 estoque_minimo:{label:'Estoque mínimo',module:'abastecimento',severity:'atencao',repeats:true},
 doc_vencendo:{label:'Documento vencendo',module:'manutencao',severity:'atencao',repeats:false},
 doc_vencido:{label:'Documento vencido',module:'manutencao',severity:'critico',repeats:false},
 portal_cadastro:{label:'Cadastro do portal em análise',module:'comercial',severity:'info',repeats:true},
 portal_pedido:{label:'Novo pedido do portal',module:'comercial',severity:'info',repeats:true},
 portal_resposta:{label:'Proposta respondida pelo cliente',module:'comercial',severity:'info',repeats:true}
};
/** Ordem da tabela de tipos (desenho 7.1): é a ordem da tela e das listas gravadas. */
export const ALERT_ORDER:AlertType[]=['nc_critica','corretiva_aberta','equipamento_bloqueado','equipamento_liberado','preventiva_atrasada','os_lancada','os_cancelada','os_impacto','os_atraso','os_impacto_apontado','abast_solicitacao','abast_agendado','estoque_minimo','doc_vencendo','doc_vencido','portal_cadastro','portal_pedido','portal_resposta'];
export const MODULE_LABEL:Record<AlertModule,string>={manutencao:'Manutenção',os:'OS',abastecimento:'Abastecimento',comercial:'Comercial'};

/** Padrão por perfil (desenho 7.2). As sementes de `0041_notificacoes.sql` são iguais; o teste da migração confere. */
export const DEFAULT_PROFILE_TYPES:Record<Profile,AlertType[]>={
 manager:['nc_critica','corretiva_aberta','equipamento_bloqueado','equipamento_liberado','preventiva_atrasada','os_cancelada','os_impacto','os_atraso','os_impacto_apontado','abast_solicitacao','estoque_minimo','doc_vencendo','doc_vencido','portal_cadastro','portal_pedido','portal_resposta'],
 planner:['nc_critica','equipamento_bloqueado','equipamento_liberado','os_cancelada','os_impacto','os_atraso','os_impacto_apontado','abast_solicitacao'],
 operator:['nc_critica','equipamento_bloqueado','equipamento_liberado','os_lancada','os_cancelada','os_atraso'],
 maintainer:['nc_critica','corretiva_aberta','equipamento_liberado','preventiva_atrasada','doc_vencendo','doc_vencido'],
 fueler:['abast_agendado'],
 almoxarife:[]
};

/** Avisos do Comercial: quem tem o acesso `comercial` os recebe por padrão, seja qual for o perfil (padrão por acesso). */
export const COMMERCIAL_TYPES:AlertType[]=['portal_cadastro','portal_pedido','portal_resposta'];

const isType=(v:unknown):v is AlertType=>typeof v==='string'&&(ALERT_ORDER as string[]).includes(v);
const inOrder=(list:unknown[])=>ALERT_ORDER.filter(t=>list.includes(t));

/** Padrão de quem tem estes acessos: o do perfil mais os do Comercial quando há o acesso `comercial` (acessos gravados, sem o que o perfil já dá).
 * Na ordem do catálogo e sem repetição. A Gestão não passa por aqui: os três vêm no padrão do perfil, e editá-lo vale (a lista personalizada da pessoa vence sempre). */
export function defaultTypesFor(profileDefaults:string[],capabilities:string[]):AlertType[]{
 return inOrder(capabilities.includes('comercial')?[...profileDefaults,...COMMERCIAL_TYPES]:profileDefaults);
}

/** Tela de destino: a primeira da lista que a pessoa pode abrir; `null` quando ela não pode receber o tipo.
 * Telas por pessoa: `modules` já tira as telas retiradas (members.hidden_screens), então quem não vê nenhuma tela de
 * destino do tipo não o recebe nem o lê no sino (mesma regra dos avisos por e-mail, lib/notifications.ts). */
export function targetFor(type:AlertType,a:Member,refs:AlertRefs):AlertLink|null{
 const open=new Set(modules(a));
 const first=(...views:string[])=>views.find(v=>open.has(v));
 let view:string|undefined;
 switch(type){
  case 'nc_critica':case 'equipamento_bloqueado':case 'equipamento_liberado':
   if(!(has(a,'manutencao')||has(a,'planejamento')||has(a,'operacao')))return null;
   view=first('man-corretivas','op-painel','painel');break;
  case 'corretiva_aberta':if(!has(a,'manutencao'))return null;view=first('man-corretivas');break;
  case 'preventiva_atrasada':if(!has(a,'manutencao'))return null;view=first('man-painel');break;
  case 'os_lancada':case 'os_cancelada':case 'os_impacto':case 'os_atraso':case 'os_impacto_apontado':if(!canSeeOrders(a))return null;view=first('op-os','plan-os');break;
  case 'abast_solicitacao':if(!canPlan(a))return null;view=first('solicitacoes');break;
  // Agendado: Solicitações e, para quem a retirou, Abastecimentos (onde registra), como no e-mail.
  case 'abast_agendado':if(!canRecord(a))return null;view=first('solicitacoes','abastecimentos');break;
  case 'estoque_minimo':if(!isManager(a))return null;view=first('alertas');break;
  case 'doc_vencendo':case 'doc_vencido':if(!has(a,'manutencao'))return null;view=first('man-documentos');break;
  case 'portal_cadastro':if(!canCommercial(a))return null;view=first('com-clientes');break;
  case 'portal_pedido':case 'portal_resposta':if(!canCommercial(a))return null;view=first('com-pedidos');break;
 }
 if(!view)return null;
 const link:AlertLink={view};
 if(view==='man-corretivas'&&refs.registro)link.registro=refs.registro;
 if(view==='op-os'&&refs.os)link.os=refs.os;
 if(view==='man-documentos'&&refs.filtro)link.filtro=refs.filtro;
 if(type==='portal_cadastro')link.filtro='cadastros';
 return link;
}

/** Quem resolve a causa (e por isso é lembrado). Tabela simples por tipo: o que não repete não tem quem resolva. A Gestão passa por `has`. */
const RESOLVERS:Partial<Record<AlertType,(a:Member)=>boolean>>={
 nc_critica:a=>has(a,'manutencao'),corretiva_aberta:a=>has(a,'manutencao'),preventiva_atrasada:a=>has(a,'manutencao'),
 os_impacto:a=>has(a,'planejamento'),abast_solicitacao:canPlan,estoque_minimo:isManager,
 portal_cadastro:canCommercial,portal_pedido:canCommercial,portal_resposta:canCommercial
};
export const canResolve=(type:AlertType,a:Member):boolean=>ALERT_TYPES[type].repeats&&!!RESOLVERS[type]?.(a);

/** Tipos de uma pessoa: a lista personalizada (mesmo vazia) vence; nula segue o padrão do perfil. */
export function effectiveTypes(custom:string[]|null|undefined,profileDefaults:string[]):AlertType[]{
 return inOrder(custom??profileDefaults);
}

/** Valida a lista enviada pela tela: `null`/`undefined` = seguir o perfil; senão, sem repetição e na ordem do catálogo. */
export function cleanTypes(value:unknown):AlertType[]|null{
 if(value==null)return null;
 if(!Array.isArray(value)||!value.every(isType))throw new AppError('Tipo de notificação inválido.');
 return inOrder(value);
}

/** Tipos que o cadastro mostra para um perfil e acessos (ainda no formulário): os que a pessoa poderia abrir, na ordem do catálogo. */
export function visibleTypes(profile:string,capabilities:string[],orgScope:string[],hiddenScreens:string[]=[]):AlertType[]{
 const m:Member={id:'',name:'',profile:profile as Profile,capabilities:effectiveCaps(profile,capabilities),org_scope:orgScope,hidden_screens:profile==='manager'?[]:hiddenScreens};
 return ALERT_ORDER.filter(t=>targetFor(t,m,{}));
}

/** Liga ou desliga um tipo numa lista efetiva, na ordem do catálogo e sem repetição. */
export function withType(list:AlertType[],type:AlertType,on:boolean):AlertType[]{
 return inOrder(on?[...list,type]:list.filter(t=>t!==type));
}

/** Duas listas têm os mesmos tipos (a ordem de entrada não importa; compara na ordem do catálogo). */
export function sameTypes(a:string[],b:string[]):boolean{
 const x=inOrder(a),y=inOrder(b);
 return x.length===y.length&&x.every((t,i)=>t===y[i]);
}
