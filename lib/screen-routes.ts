// Trava por tela no servidor: cada rota da API (e cada página fora do menu) diz de quais telas ela é.
// Basta a pessoa ver UMA delas; o gestor passa sempre. É a única lista: o teste
// tests/screens.test.ts confere que toda rota de app/api/[...path]/route.ts está aqui.
// As regras de cada módulo (perfil, acesso, escopo de organizações) continuam nas funções de lib/*;
// esta trava vem antes e só retira (nunca libera o que o módulo não libera).
import {AppError} from './domain';
import {type Member,isManager,loadAccess,modules} from './permissions';

/** Qualquer pessoa com sessão (o estado do Abastecimento traz o menu de todos; o conteúdo segue as telas). */
export const ANY_SCREEN='*';
const REG=['cad-solicitantes','cad-locais','cad-equipamentos','cad-colaboradores','cad-checklists','cad-categorias'];
/** Editor de planejamento (rascunho, OS lançada em consulta e registro de atividade realizada). */
const EDITOR=['plan-atividade','plan-os','op-registro'];
const DRAFT=['plan-atividade','op-registro'];
/** Recursos e reservas na agenda: Lista de OS e Painel de OS. */
const AGENDA=['plan-os','op-painel'];
/** Telas que mostram OS lançadas (rota da TV antiga, ainda no route.ts). */
export const OS_VIEW=['plan-os','op-painel','op-os'];
/** Programação consolidada do dia (TV, separação e relatório): Programação do dia e as telas de OS, de onde o
 * Painel central abre a Programação na TV (mesmo público de d1Consolidated: planejamento, operação e acompanhamento). */
export const PROGRAM_VIEW=['plan-d1',...OS_VIEW];
/** Quem teve a Programação do dia retirada também perde a TV, a separação e o relatório, que mostram os
 * mesmos dados, ainda que veja as telas de OS (decisão do usuário, 11/12/2026). */
export function programBlocked(a:Member){return !isManager(a)&&(a.hidden_screens||[]).includes('plan-d1');}
/** Registro de manutenção (RecordDialog): Painel de preventivas, Corretivas e Não conformidades. */
const RECORD=['man-painel','man-corretivas','man-ncs'];
/** Checklist do equipamento (fora da OS): as duas telas de checklist; o detalhe também abre do registro de manutenção. */
const EQ_CHECKLIST=['man-checklists','op-checklist'];
const COM_CLIENTS=['com-clientes'];

export const ROUTE_SCREENS:Record<string,readonly string[]>={
 // ── Leituras ──
 'GET state':[ANY_SCREEN],
 // Sino de notificações: no topo de todas as telas (o conteúdo segue as telas de destino, lib/alert-types.ts).
 'GET alerts/poll':[ANY_SCREEN],'GET alerts':[ANY_SCREEN],
 'GET alerts/profile-defaults':['cad-colaboradores'],
 'GET central':['painel'],
 'GET export':['exportacao'],'GET export/preview':['exportacao'],'GET export/refs':['exportacao'],
 'GET registry':REG,'GET registry/checklist-versions':['cad-checklists'],
 'GET flows':['plan-fluxos'],'GET flows/version':['plan-fluxos'],
 'GET maint/panel':['man-painel'],'GET maint/criteria':['man-criterios'],'GET maint/record':RECORD,
 'GET maint/records':['man-corretivas'],'GET maint/readings':['man-leituras'],
 'GET maint/kpis':['man-kpis'],'GET maint/kpis/equipment':['man-kpis'],
 'GET maint/checklists':EQ_CHECKLIST,'GET maint/checklist':[...EQ_CHECKLIST,...RECORD],'GET maint/ncs':['man-ncs'],
 'GET maint/documents':['man-documentos'],'GET maint/documents/download':['man-documentos'],'GET maint/documents/equipment':['man-documentos'],
 'GET planning':['plan-atividade','plan-os'],'GET planning?mode=realizada':['op-registro'],
 'GET planning/plan':EDITOR,'GET planning/availability':EDITOR,'GET planning/validate':EDITOR,'GET planning/recoverable':DRAFT,
 // Programação do dia: a tela, a barra de HH e o total por dia do editor de planejamento, e a TV.
 'GET planning/d1':['plan-d1',...EDITOR],'GET planning/d1/days':EDITOR,'GET planning/d1/preview':['plan-d1'],'GET planning/d1/consolidated':PROGRAM_VIEW,
 'GET planning/bars':['plan-d1'],'GET planning/indicators':['plan-d1'],'GET planning/indicators/export':['plan-d1'],
 'GET orders':['plan-os'],'GET orders/steps':['plan-os'],'GET orders/refs':['plan-os'],'GET orders/resources':AGENDA,
 'GET ops/board':['op-painel','op-os'],'GET ops/dashboard':['op-painel'],'GET ops/order.xlsx':['op-os'],'GET ops/order':['op-os'],'GET ops/start-check':['op-os'],
 'GET tv':OS_VIEW,
 'GET condition':['cad-equipamentos','man-corretivas'],
 'GET finance/rates':['fin-tarifas'],'GET finance/panel':['fin-painel'],'GET finance/config':['fin-config','fin-solicitacoes'],
 'GET finance/requests':['fin-solicitacoes'],'GET finance/request':['fin-solicitacoes'],'GET finance/attachment':['fin-solicitacoes'],
 'GET finance/order-uses':['op-os'],
 'GET tools/loan-file':['fer-emprestimos'],'GET tools/refs':['fer-inventario','fer-movimentar','fer-cadastros'],'GET tools/dashboard':['fer-painel'],
 'GET tools/items':['fer-inventario','fer-movimentar','fer-emprestimos'],'GET tools/item':['fer-inventario','fer-movimentar'],'GET tools/movements':['fer-inventario'],
 'GET tools/contractors':['fer-emprestimos','fer-cadastros'],'GET tools/loans':['fer-emprestimos'],'GET tools/loan':['fer-emprestimos'],'GET tools/contractor-position':['fer-emprestimos'],
 // Comercial (cada leitura pela tela que a usa; a ficha do cliente lê serviços e preços de equipamento)
 'GET commercial/clients':COM_CLIENTS,'GET commercial/portal-link':COM_CLIENTS,'GET commercial/client':COM_CLIENTS,'GET commercial/signups':COM_CLIENTS,'GET commercial/signup':COM_CLIENTS,
 'GET commercial/berths':['com-bercos'],'GET commercial/occupancy':['com-bercos'],
 'GET commercial/services':['com-servicos','com-clientes'],'GET commercial/equipment-prices':['com-equipamentos','com-clientes'],
 'GET commercial/bookings':['com-pedidos'],'GET commercial/booking':['com-pedidos'],'GET commercial/booking/free-berths':['com-pedidos'],
 'GET commercial/counts':['com-pedidos','com-clientes'],
 // ── Ações ──
 // Abastecimento
 'POST appointments':['solicitacoes'],'POST appointments/schedule':['solicitacoes'],'POST appointments/cancel':['solicitacoes'],
 'POST supplies':['abastecimentos'],'POST supplies/cancel':['abastecimentos'],
 'POST stock':['visao','estoque','alertas'],'POST fuels':['estoque'],'POST requests/status':['alertas'],'POST holidays':['alertas'],
 'POST emails/test':['alertas'],'POST emails/retry':['alertas'],
 // Usuários (Cadastros gerais › Colaboradores e funções)
 // Sino: marcar como lido (todas as telas); padrão por perfil (Usuários e acessos).
 'POST alerts/read':[ANY_SCREEN],'POST alerts/profile-defaults':['cad-colaboradores'],
 'POST members':['cad-colaboradores'],'POST members/reset-password':['cad-colaboradores'],'POST members/unlock':['cad-colaboradores'],
 // Cadastros gerais
 'POST registry/orgs':['cad-solicitantes'],'POST registry/people':['cad-solicitantes'],'POST registry/sectors':['cad-solicitantes'],
 'POST registry/locations':['cad-locais'],
 'POST registry/equipment-types':['cad-equipamentos'],'POST registry/equipment':['cad-equipamentos'],'POST registry/materials':['cad-equipamentos'],
 'POST condition/open':['cad-equipamentos'],'POST condition/release':['cad-equipamentos'],
 'POST registry/functions':['cad-colaboradores'],'POST registry/operators':['cad-colaboradores'],
 'POST registry/categories':['cad-categorias'],
 'POST registry/checklists':['cad-checklists'],'POST registry/checklists/status':['cad-checklists'],
 // Planejamento
 'POST flows/save':['plan-fluxos'],'POST flows/duplicate':['plan-fluxos'],'POST flows/status':['plan-fluxos'],
 'POST planning/create':['plan-atividade'],'POST planning/release':['plan-atividade'],'POST planning/create-free':DRAFT,
 'POST planning/save':DRAFT,'POST planning/launch':DRAFT,'POST planning/discard':DRAFT,'POST planning/change-type':DRAFT,'POST planning/realize':DRAFT,
 'POST planning/resource':[...DRAFT,'fin-solicitacoes'],
 'POST planning/revision/start':['plan-os','plan-atividade'],'POST planning/revision/launch':['plan-atividade','plan-os'],'POST planning/cancel':['plan-os','op-os'],
 'POST planning/d1/order':['plan-d1'],'POST planning/d1/staff':['plan-d1'],'POST planning/d1/postpone':['plan-d1'],'POST planning/d1/consolidate':['plan-d1'],
 'POST planning/bars/save':['plan-d1'],
 // Operação
 'POST ops/start':['op-os'],'POST ops/block':['op-os'],'POST ops/note':['op-os'],'POST ops/finish':['op-os'],'POST ops/resolve':['op-os'],'POST ops/dispense':['op-os'],'POST ops/impact/finish':['op-os'],
 'POST ops/pause':['op-os','op-painel'],'POST ops/resume':['op-os','op-painel'],
 'POST ops/checklist/start':['op-os'],'POST ops/checklist/answer':['op-os'],'POST ops/checklist/complete':['op-os'],
 // Manutenção
 'POST maint/plan':['man-criterios'],'POST maint/start':['man-painel'],'POST maint/corrective':['man-corretivas'],
 'POST maint/update':RECORD,'POST maint/note':RECORD,'POST maint/finish':RECORD,'POST maint/void':RECORD,
 'POST maint/reading':['man-painel','man-leituras'],'POST maint/reading/void':['man-leituras'],
 'POST maint/costs':RECORD,'POST maint/equipment-type':['man-corretivas'],'POST maint/jornada':['man-kpis'],
 'POST maint/checklist/start':EQ_CHECKLIST,'POST maint/checklist/answer':EQ_CHECKLIST,'POST maint/checklist/complete':EQ_CHECKLIST,
 'POST maint/nc/corrective':['man-ncs'],'POST maint/nc/dismiss':['man-ncs'],
 'POST maint/documents/file':['man-documentos'],'POST maint/documents/type':['man-documentos'],'POST maint/documents/close':['man-documentos'],
 // Financeiro
 'POST finance/rates':['fin-tarifas'],
 'POST finance/config/client':['fin-config'],'POST finance/config/rate':['fin-config'],'POST finance/suppliers':['fin-config'],
 'POST finance/requests/save':['fin-solicitacoes'],'POST finance/requests/send':['fin-solicitacoes'],'POST finance/requests/reopen':['fin-solicitacoes'],
 'POST finance/requests/authorize':['fin-solicitacoes'],'POST finance/requests/plan':['fin-solicitacoes'],'POST finance/requests/link':['fin-solicitacoes'],
 'POST finance/quotes':['fin-solicitacoes'],'POST finance/attachments':['fin-solicitacoes'],
 'POST finance/uses/start':['op-os'],'POST finance/uses/end':['op-os'],'POST finance/uses/correct':['op-os','fin-painel'],'POST finance/uses/confirm':['op-os','fin-painel'],
 // Ferramentaria
 'POST tools/items/save':['fer-movimentar'],'POST tools/move':['fer-movimentar'],
 'POST tools/units/save':['fer-cadastros'],'POST tools/categories/save':['fer-cadastros'],'POST tools/locations/save':['fer-cadastros'],
 'POST tools/contractors/save':['fer-cadastros'],'POST tools/contractor-people/save':['fer-cadastros'],
 'POST tools/loans/issue':['fer-emprestimos'],'POST tools/loans/sign':['fer-emprestimos'],'POST tools/loans/return':['fer-emprestimos'],'POST tools/loans/cancel':['fer-emprestimos'],
 'POST tools/loan-file':['fer-emprestimos'],
 // Comercial
 'POST commercial/clients/create':COM_CLIENTS,'POST commercial/clients/deactivate':COM_CLIENTS,'POST commercial/clients/reactivate':COM_CLIENTS,
 'POST commercial/users/create':COM_CLIENTS,'POST commercial/users/deactivate':COM_CLIENTS,'POST commercial/users/password-link':COM_CLIENTS,
 'POST commercial/clients/class':COM_CLIENTS,'POST commercial/client-prices/save':COM_CLIENTS,'POST commercial/client-prices/remove':COM_CLIENTS,
 'POST commercial/signups/approve':COM_CLIENTS,'POST commercial/signups/refuse':COM_CLIENTS,'POST commercial/signups/reopen':COM_CLIENTS,
 'POST commercial/berths/save':['com-bercos'],'POST commercial/blocks/add':['com-bercos'],'POST commercial/blocks/remove':['com-bercos'],
 'POST commercial/services/save':['com-servicos'],'POST commercial/equipment-prices/save':['com-equipamentos'],
 'POST commercial/bookings/propose':['com-pedidos'],'POST commercial/bookings/refuse':['com-pedidos'],'POST commercial/bookings/confirm':['com-pedidos'],'POST commercial/bookings/cancel':['com-pedidos'],'POST commercial/bookings/onboard':['com-pedidos'],
};

/** Páginas fora do menu: seguem a tela de onde são abertas. */
export const PAGE_SCREENS:Record<string,readonly string[]>={
 '/programacao':PROGRAM_VIEW,              // Programação na TV: Programação do dia e Painel central (só mostra o botão a quem vê uma destas telas)
 '/programacao/relatorio':PROGRAM_VIEW,    // Programação do dia › relatório da consolidação (mesmos dados da TV)
 '/separacao':PROGRAM_VIEW,                // Programação do dia › lista de separação (mesmos dados da TV)
 '/agenda':['op-painel'],           // Painel de OS › Agenda em PDF
 '/agenda/recursos':AGENDA,         // Lista de OS (recursos) e Painel de OS
 '/relatorio':['op-os'],            // Apontamentos › Relatório da OS
 '/recobravel':['fin-solicitacoes'],// Solicitação de recobráveis › relatório para o cliente
 '/ferramentaria/emprestimo':['fer-emprestimos'], // Termo de empréstimo
};

/** Chave da rota no mapa: método + caminho (+ variação por parâmetro, quando a mesma rota serve telas diferentes). */
export function routeKey(method:'GET'|'POST',path:string,params?:URLSearchParams){
 if(method==='GET'&&path==='planning'&&params?.get('mode')==='realizada')return 'GET planning?mode=realizada';
 return `${method} ${path}`;
}
export function routeScreens(method:'GET'|'POST',path:string,params?:URLSearchParams){return ROUTE_SCREENS[routeKey(method,path,params)];}

/** Trava da rota: relê o cadastro (telas retiradas valem na hora). Rota fora do mapa: só o gestor. */
export async function requireRoute(member:Member,method:'GET'|'POST',path:string,params?:URLSearchParams){
 const screens=routeScreens(method,path,params);
 if(screens?.includes(ANY_SCREEN))return;
 const current=await loadAccess(member);
 if(isManager(current))return;
 const visible=modules(current);
 if(!screens||!screens.some(s=>visible.includes(s))||(screens===PROGRAM_VIEW&&programBlocked(current)))throw new AppError('Seu acesso não inclui esta tela.',403,'FORBIDDEN_SCREEN');
}
/** Trava das páginas fora do menu (relatórios, termos, agenda em PDF, TV). */
export async function requirePage(member:Member,page:keyof typeof PAGE_SCREENS){
 const current=await loadAccess(member);
 if(!isManager(current)&&(!PAGE_SCREENS[page].some(s=>modules(current).includes(s))||(PAGE_SCREENS[page]===PROGRAM_VIEW&&programBlocked(current))))throw new AppError('Seu acesso não inclui a tela de onde esta página é aberta.',403,'FORBIDDEN_SCREEN');
 return current;
}
