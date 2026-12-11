// Telas por pessoa: catálogo das telas de cada módulo e o padrão de cada perfil. Arquivo sem acesso ao
// banco, usado pelo servidor (menu, travas das rotas) e pela tela de cadastro do usuário (mesma regra).
// A pessoa só pode ter telas RETIRADAS do padrão (members.hidden_screens); nunca ganha tela além dele.

/** Telas de cada módulo, na ordem do menu. O id do módulo é o mesmo do acesso (capability). */
export const SCREEN_GROUPS=[
 {module:'abastecimento',screens:['visao','solicitacoes','abastecimentos','estoque','alertas']},
 {module:'planejamento',screens:['plan-fluxos','plan-atividade','plan-os','plan-d1']},
 {module:'operacao',screens:['op-painel','op-os','op-registro','op-checklist']},
 {module:'manutencao',screens:['man-kpis','man-painel','man-criterios','man-checklists','man-ncs','man-corretivas','man-documentos','man-leituras']},
 {module:'financeiro',screens:['fin-painel','fin-solicitacoes','fin-tarifas','fin-config']},
 {module:'ferramentaria',screens:['fer-painel','fer-inventario','fer-movimentar','fer-emprestimos','fer-cadastros']},
 {module:'comercial',screens:['com-pedidos','com-bercos','com-servicos','com-equipamentos','com-clientes']},
 {module:'cadastros',screens:['cad-solicitantes','cad-locais','cad-equipamentos','cad-colaboradores','cad-checklists','cad-categorias']},
] as const;
/** Telas que podem ser retiradas de alguém. Painel central e Exportação não entram: o painel é de
 * todos (cada bloco segue a tela de destino) e a Exportação segue as telas de origem dos conjuntos. */
export const HIDEABLE_SCREENS:string[]=SCREEN_GROUPS.flatMap(g=>[...g.screens]);
export const moduleOfScreen=(id:string)=>SCREEN_GROUPS.find(g=>(g.screens as readonly string[]).includes(id))?.module;

/** Módulo principal de cada perfil (o gestor tem todos). */
export const PROFILE_MODULE={fueler:'abastecimento',planner:'planejamento',operator:'operacao',maintainer:'manutencao',almoxarife:'ferramentaria'} as const;
/** Acessos efetivos: módulo principal do perfil + acessos adicionais gravados. */
export function effectiveCaps(profile:string,stored:readonly string[]|null|undefined):string[]{
 const main=PROFILE_MODULE[profile as keyof typeof PROFILE_MODULE];
 return [...new Set([...(main?[main]:[]),...(stored||[])])];
}
/** Acessos gravados a partir dos marcados no formulário (mesma regra do POST members): quem tem
 * Manutenção ganha Cadastros gerais (liberação técnica) e o módulo principal do perfil vai junto. */
export function storedCaps(profile:string,asked:readonly string[],all:readonly string[]):string[]{
 if(profile==='manager')return [];
 const set=new Set<string>(asked);
 if(set.has('manutencao')||profile==='maintainer')set.add('cadastros');
 const main=PROFILE_MODULE[profile as keyof typeof PROFILE_MODULE];if(main)set.add(main);
 return all.filter(c=>set.has(c));
}

/** Acompanhamento interno (sem Operação, Manutenção nem gestão e com o escopo de organizações conhecido e
 * vazio): consulta só os Checklists do equipamento. Escopo desconhecido (nulo/ausente) não libera.
 * Mesma regra de isInternalViewer (lib/access.ts). */
export function internalViewer(profile:string,caps:readonly string[],orgScope:unknown):boolean{
 return profile!=='manager'&&caps.includes('acompanhamento')&&!caps.includes('operacao')&&Array.isArray(orgScope)&&orgScope.length===0;
}

/** Telas do padrão do perfil com os acessos dados (sem Painel central e sem Exportação). É a lista
 * que vale hoje para cada pessoa; as telas retiradas saem dela. `orgScope` só pesa no acompanhamento
 * interno (Checklists da Manutenção); sem ele (nulo/ausente), essa tela não entra. */
export function defaultScreens(profile:string,caps:readonly string[],orgScope?:readonly string[]|null):string[]{
 const manager=profile==='manager',has=(c:string)=>manager||caps.includes(c);
 const group=(m:string)=>[...SCREEN_GROUPS.find(g=>g.module===m)!.screens] as string[];
 const list:string[]=[];
 // Abastecimento: o gestor vê tudo, o abastecedor solicita e registra, os demais só solicitam.
 if(has('abastecimento'))list.push(...(manager?group('abastecimento'):profile==='fueler'?['solicitacoes','abastecimentos']:['solicitacoes']));
 if(has('planejamento'))list.push(...group('planejamento'));
 // Operação: quem executa; "Acompanhamento" consulta o painel e os apontamentos.
 if(has('operacao'))list.push(...group('operacao'));
 else if(has('acompanhamento'))list.push('op-painel','op-os');
 if(has('manutencao'))list.push(...group('manutencao'));
 else if(internalViewer(profile,caps,orgScope))list.push('man-checklists');
 if(has('financeiro'))list.push(...group('financeiro'));
 if(has('ferramentaria'))list.push(...group('ferramentaria'));
 // Comercial: acesso único `comercial` (pedidos, berços, serviços, equipamentos e clientes do portal).
 if(has('comercial'))list.push(...group('comercial'));
 if(has('cadastros'))list.push(...group('cadastros'));
 return list;
}

/** Exportação: cada conjunto exige o acesso de hoje (grupo) E uma das telas de origem. */
export type ExportGroup='abastecimento'|'operacao'|'financeiro';
const OS_SCREENS=['plan-os','op-painel','op-os'];
export const DATASET_SCREENS:Record<string,{group:ExportGroup,screens:string[]}>={
 supplies:{group:'abastecimento',screens:['abastecimentos','visao']},
 movements:{group:'abastecimento',screens:['estoque']},
 requests:{group:'abastecimento',screens:['alertas']},
 os:{group:'operacao',screens:OS_SCREENS},etapas:{group:'operacao',screens:OS_SCREENS},periodos:{group:'operacao',screens:OS_SCREENS},
 apontamentos:{group:'operacao',screens:OS_SCREENS},equipamentos:{group:'operacao',screens:OS_SCREENS},usos_realizados:{group:'operacao',screens:OS_SCREENS},
 checklists:{group:'operacao',screens:OS_SCREENS},
 recobraveis_diarias:{group:'financeiro',screens:['fin-painel']},recobraveis_previsto:{group:'financeiro',screens:['fin-painel']},
 recobraveis_usos:{group:'financeiro',screens:['fin-painel']},recobraveis_atividades:{group:'financeiro',screens:['fin-solicitacoes']},
};
/** Conjuntos exportáveis com as telas visíveis. O grupo segue a regra de hoje: Abastecimento só o
 * gestor; Financeiro quem tem o acesso; Operação quem consulta OS (planejamento, acompanhamento ou operação). */
export function exportableSets(profile:string,caps:readonly string[],visible:readonly string[]):string[]{
 const manager=profile==='manager',has=(c:string)=>manager||caps.includes(c);
 const group=(g:ExportGroup)=>g==='abastecimento'?manager:g==='financeiro'?has('financeiro'):has('planejamento')||has('acompanhamento')||has('operacao');
 return Object.entries(DATASET_SCREENS).filter(([,d])=>group(d.group)&&(manager||d.screens.some(s=>visible.includes(s)))).map(([k])=>k);
}

/** Telas visíveis: Painel central, o padrão do perfil sem as retiradas (o gestor vê tudo) e a
 * Exportação quando sobra ao menos um conjunto para exportar. */
export function visibleScreens(profile:string,caps:readonly string[],hidden:readonly string[]|null|undefined,orgScope?:readonly string[]|null):string[]{
 const manager=profile==='manager',out=new Set(manager?[]:hidden||[]);
 const list=['painel',...defaultScreens(profile,caps,orgScope).filter(s=>!out.has(s))];
 if(exportableSets(profile,caps,list).length)list.push('exportacao');
 return list;
}
