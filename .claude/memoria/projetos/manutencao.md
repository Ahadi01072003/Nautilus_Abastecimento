# Manutenção · reformulação (Entregas 1 a 4)

## Status
- **Entrega 1 (base):** concluída e no teste desde 09/12/2026, com a simulação carregada no `nautilus_teste`. Falta ir para a produção.
- **Ajuste visual do Painel de preventivas:** no teste desde 09/12/2026 (PR #43).
- **Entregas 2, 3 e 4:** não começaram. A próxima é a **Entrega 2 (KPIs)**.

## Onde está o código
- **Repositório e ramo:** `Ahadi01072003/Nautilus_Abastecimento`, ramo `teste`, último commit `200f6d6`. O código não está em `main`.
- **Documentos:** desenho `docs/superpowers/specs/2026-12-08-manutencao-base-design.md` e plano `docs/superpowers/plans/2026-12-08-manutencao-base.md`.
- **Site de teste:** https://nautilus-abastecimentos-git-teste-thiagoathaide6-8092.vercel.app. As telas ficam em Manutenção › Checklists, Não conformidades, Corretivas e Painel de preventivas.
- **Banco de teste:** a migração `0039_manutencao_base.sql` está aplicada no `nautilus_teste`.

## O que foi decidido (Entrega 1)
- **Tipos macro:** são 6, numa lista fixa: Empilhadeiras, Guindastes treliçados, Guindastes de apoio, Ponte rolante, PEMT e PTA. Cada tipo de equipamento também tem um **valor/hora**, que serve de base para o lucro cessante. Esse valor é editável pela Manutenção, no diálogo "Valor/hora por tipo".
- **Checklist do equipamento:** é feito fora da OS e o horímetro é obrigatório. A leitura do checklist atualiza a barra das preventivas por horas.
- **Não conformidade crítica:**
  - o equipamento fica impedido no momento;
  - a corretiva só abre quando o checklist é concluído;
  - quando a mesma não conformidade se repete, conta como falha nova.
- **Não conformidade comum:** aparece na lista "em aberto", agrupada por equipamento e item. Sai da lista com "Abrir corretiva" ou com "Sem ação" mais um motivo. Não conformidades de checklists feitos dentro da OS entram só no ranking.
- **Parada:** vai da falha até a liberação, que é a conclusão da corretiva ou a liberação técnica, o que vier primeiro.
- **Lucro cessante:** fica congelado quando a corretiva é concluída. Se duas paradas se sobrepõem, a hora em comum conta para a corretiva **concluída primeiro**.
- **Custos:** peças e mão de obra podem ser lançados depois da conclusão, com auditoria.
- **Quem vê os checklists:**
  - o Acompanhamento **interno**, sem limite de organização, só consulta;
  - o cliente externo não vê;
  - preenchem a Operação e a Manutenção.
- **Simulação:** usa só equipamentos `SIM-`, e os 13 equipamentos reais ficam intactos. A configuração continua mesmo se a simulação for removida. Os modelos pré-uso são opcionais.
- **Marcadores do Painel de preventivas (09/12):**
  - o check fica no centro do círculo (círculo e ícone no mesmo SVG);
  - a linha liga todos os marcos passados até a leitura atual: o trecho que termina num marco feito é verde, num perdido é cinza, e o resto tem a cor da situação;
  - um marco feito antes da hora fica ligado, mesmo à frente da leitura;
  - a leitura atual é texto sem fundo, centrado sobre a barra;
  - a área de toque do marco é 28 px (44 px no celular).
- **Produção:** a migração só cria a estrutura. Classificar os tipos e criar os modelos de checklist só acontece com o ok do usuário.

## Peças técnicas
- **Servidor:**
  - `lib/maintenance.ts`: corretiva, `openCorrective`, `endDowntime`, `maint/costs` e `maint/equipment-type`;
  - `lib/maintenance-cost.ts`: `exclusiveHours` e `lostCents`;
  - `lib/equipment-checklist.ts`: checklist do equipamento e as não conformidades em aberto (`openNcGroups`, `maint/nc/*`);
  - `lib/maintenance-macro.ts`.
- **Telas:** `app/equipment-checklist.tsx`, `app/nc-open.tsx` e `app/maintenance.tsx` (régua de preventivas: `Track` e `MarkGlyph`; estilos `.mt-track` em `app/sonar.css`).
- **Simulação:** `scripts/sim/manutencao-sim.ts --out <pasta> --today <data> --skip-real all`. Ela gera arquivos `apply-*.sql` grandes. O SQL Editor do Supabase recusa arquivos grandes, então foi usado `FILE_LIMIT` de cerca de 380 KB, que dá 16 partes. Isso foi feito com uma cópia temporária do código e não foi commitado. O `remove.sql` apaga só o que é simulado.
- **Carga no teste (09/12):**
  - 27 equipamentos SIM, 2.571 checklists, 243 corretivas (3 abertas) e 21 preventivas;
  - 327 não conformidades tratadas;
  - os 3 impedimentos abertos estão todos em equipamentos SIM.
- **Testes:** são 518 ao todo. As telas foram conferidas com `scripts/ui/check-telas.cjs`, que tem as opções `--checks` e `--dialogs`.
- **Banco local de telas (nuvem nova):** o Postgres 16 já vem instalado. Os passos são:
  1. `initdb` e subir na porta 55432;
  2. `migrate.mjs` no `nautilus_ui`;
  3. `create-admin.mjs uiteste` e zerar `must_change_password`;
  4. criar em `equipment_types` os tipos Empilhadeira, Guindaste, Guindaste de apoio, Pórtico, Ponte 130t, Ponte 50t, PEMT e PTA (o simulador exige);
  5. gerar a simulação e aplicar `apply-01..04.sql` com `psql --single-transaction`.

## Pendências
- **Antes da produção:**
  - corrigir a disputa de travas entre concluir ou anular uma corretiva e a liberação técnica;
  - enviar o código logo depois da migração;
  - ensaiar o `remove.sql` com ROLLBACK;
  - acompanhar a auditoria do impacto finalizado por encerramento ou cancelamento.
- **Problemas menores adiados:**
  - mensagem de conclusão do checklist aparece duas vezes;
  - parada curta aparece como "0 h";
  - o aviso de não conformidade crítica cobre o X do painel no celular;
  - corretiva anulada continua mostrando parada "em curso";
  - toque duplo na corretiva devolve 409.
- **Fora desta entrega:** botões menores que 44 px no celular em telas antigas (plan-os, cad-equipamentos, op-os, man-painel, visao). No man-painel, os marcadores já têm 44 px.
- **Entrega 2 · KPIs:**
  - indicadores: MTBF, MTTR, disponibilidade, confiabilidade, valor das corretivas (custos + lucro cessante) e principais não conformidades por equipamento;
  - filtro por tipo macro com filtragem cruzada, cartões, ilustrações e animação de entrada;
  - inspirações: painel "EquipFlow" e o vídeo "Spectra";
  - notas: o MTBF conta todas as corretivas; o MTTR não está definido quando não houve parada; a disponibilidade usa a união das paradas, sem as corretivas anuladas. As fórmulas ainda precisam ser decididas com o usuário.
- **Entrega 3 · notificações por perfil:** pop-up no canto superior direito que leva à tela. **Entrega 4 · documentações:** documentos com vencimento, alerta diário a partir de 3 dias antes, alerta de vencido até o certificado ser trocado.
- O contexto completo está em `projetos/nautilus-contexto-geral.md`.
