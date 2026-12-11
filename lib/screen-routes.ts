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
/** Apresentação (TV) e telas que mostram OS lançadas. */
export const OS_VIEW=['plan-os','op-painel','op-os'];
const RECORD=['man-painel','man-corretivas'];

export const ROUTE_SCREENS:Record<string,readonly string[]>={
 // ── Leituras ──
 'GET state':[ANY_SCREEN],
 'GET central':['painel'],
 'GET export':['exportacao'],'GET export/preview':['exportacao'],'GET export/refs':['exportacao'],
 'GET registry':REG,'GET registry/checklist-versions':['cad-checklists'],
 'GET flows':['plan-fluxos'],'GET flows/version':['plan-fluxos'],
 'GET maint/panel':['man-painel'],'GET maint/criteria':['man-criterios'],'GET maint/record':RECORD,
 'GET maint/records':['man-corretivas'],'GET maint/readings':['man-leituras'],
 'GET planning':['plan-atividade','plan-os'],'GET planning?mode=realizada':['op-registro'],
 'GET planning/plan':EDITOR,'GET planning/availability':EDITOR,'GET planning/validate':EDITOR,'GET planning/recoverable':DRAFT,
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
 'GET quiz/export':['ava-respostas'],'GET quiz/pdf-zip':['ava-respostas'],'GET quiz/pdf':['ava-respostas'],'GET quiz/attempts':['ava-respostas'],'GET quiz/attempt':['ava-respostas'],
 'GET quiz/pdf-sample':['ava-questionarios'],'GET quiz/logo':['ava-questionarios'],'GET quiz/detail':['ava-questionarios'],'GET quiz/list':['ava-questionarios','ava-respostas'],
 // ── Ações ──
 // Abastecimento
 'POST appointments':['solicitacoes'],'POST appointments/schedule':['solicitacoes'],'POST appointments/cancel':['solicitacoes'],
 'POST supplies':['abastecimentos'],'POST supplies/cancel':['abastecimentos'],
 'POST stock':['visao','estoque','alertas'],'POST fuels':['estoque'],'POST requests/status':['alertas'],'POST holidays':['alertas'],
 'POST emails/test':['alertas'],'POST emails/retry':['alertas'],
 // Usuários (Cadastros gerais › Colaboradores e funções)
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
 // Operação
 'POST ops/start':['op-os'],'POST ops/block':['op-os'],'POST ops/note':['op-os'],'POST ops/finish':['op-os'],'POST ops/resolve':['op-os'],'POST ops/dispense':['op-os'],
 'POST ops/pause':['op-os','op-painel'],'POST ops/resume':['op-os','op-painel'],
 'POST ops/checklist/start':['op-os'],'POST ops/checklist/answer':['op-os'],'POST ops/checklist/complete':['op-os'],
 // Manutenção
 'POST maint/plan':['man-criterios'],'POST maint/start':['man-painel'],'POST maint/corrective':['man-corretivas'],
 'POST maint/update':RECORD,'POST maint/note':RECORD,'POST maint/finish':RECORD,'POST maint/void':RECORD,
 'POST maint/reading':['man-painel','man-leituras'],'POST maint/reading/void':['man-leituras'],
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
 // Avaliações
 'POST quiz/save':['ava-questionarios'],'POST quiz/publish':['ava-questionarios'],'POST quiz/status':['ava-questionarios'],
 'POST quiz/regenerate-token':['ava-questionarios'],'POST quiz/logo-remove':['ava-questionarios'],'POST quiz/logo':['ava-questionarios'],
 'POST quiz/anonymize':['ava-respostas'],'POST quiz/pdf-zip':['ava-respostas'],
};

/** Páginas fora do menu: seguem a tela de onde são abertas. */
export const PAGE_SCREENS:Record<string,readonly string[]>={
 '/apresentacao':OS_VIEW,          // Lista de OS e Painel central (este só mostra o botão a quem vê uma tela de OS)
 '/agenda':['op-painel'],           // Painel de OS › Agenda em PDF
 '/agenda/recursos':AGENDA,         // Lista de OS (recursos) e Painel de OS
 '/relatorio':['op-os'],            // Apontamentos › Relatório da OS
 '/recobravel':['fin-solicitacoes'],// Solicitação de recobráveis › relatório para o cliente
 '/ferramentaria/emprestimo':['fer-emprestimos'], // Termo de empréstimo
 '/avaliacoes/qr':['ava-questionarios'],          // Cartaz de QR do questionário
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
 if(!screens||!screens.some(s=>visible.includes(s)))throw new AppError('Seu acesso não inclui esta tela.',403,'FORBIDDEN_SCREEN');
}
/** Trava das páginas fora do menu (relatórios, termos, agenda em PDF, TV). */
export async function requirePage(member:Member,page:keyof typeof PAGE_SCREENS){
 const current=await loadAccess(member);
 if(!isManager(current)&&!PAGE_SCREENS[page].some(s=>modules(current).includes(s)))throw new AppError('Seu acesso não inclui a tela de onde esta página é aberta.',403,'FORBIDDEN_SCREEN');
 return current;
}
