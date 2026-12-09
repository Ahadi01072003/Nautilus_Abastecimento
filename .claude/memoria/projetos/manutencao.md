# Manutenção · reformulação (Entregas 1 a 4)

## Status
- **Entrega 1 (base):** no teste desde 09/12/2026, com a simulação carregada no `nautilus_teste`. Falta a produção.
- **Ajuste dos marcadores do Painel de preventivas:** no teste desde 09/12/2026 (PR #43).
- **Entrega 2 (Indicadores/KPIs):** publicada no teste em 09/12/2026 (PR #45, squash `0c00ce0`; migração 0040 aplicada; lucro cessante da simulação refeito pela jornada). Falta a produção.
- **Entrega 3 (notificações por perfil): PAUSADA em 09/12/2026 a pedido do usuário** (economia de tokens). Desenho aprovado e plano prontos; tarefas 1 a 3 de 8 prontas e revisadas; tarefa 4 implementada com a correção de concorrência, faltando a re-revisão. Tudo no ramo `claude/project-thread-fdgeao` (não está no `teste`; migração 0041 não aplicada em nenhum ambiente). Detalhes em "Entrega 3 · onde parou", abaixo.
- **Próximas:** terminar a Entrega 3, depois a Entrega 4 (documentações com vencimento) e o Comercial v2.

## Onde está o código
- `Ahadi01072003/Nautilus_Abastecimento`, ramo `teste` (último `0c00ce0`). Nada disso está em `main`.
- Entrega 1: `docs/superpowers/specs/2026-12-08-manutencao-base-design.md` e o plano de mesmo nome.
- Entrega 2: `docs/superpowers/specs/2026-12-09-manutencao-kpis-design.md` e `docs/superpowers/plans/2026-12-09-manutencao-kpis.md`.
- Site de teste: https://nautilus-abastecimentos-git-teste-thiagoathaide6-8092.vercel.app (Manutenção › Indicadores é a primeira aba).
- Migrações no `nautilus_teste`: até `0040_manutencao_kpis.sql`.

## Decidido · Entrega 1
- 6 tipos macro fixos (Empilhadeiras, Guindastes treliçados, Guindastes de apoio, Ponte rolante, PEMT, PTA) e valor/hora por tipo de equipamento.
- Checklist do equipamento fora da OS, com horímetro obrigatório. NC crítica impede na hora e abre a corretiva ao concluir; NC repetida é falha nova. NC comum vai para "em aberto" ("Abrir corretiva" ou "Sem ação" com motivo).
- Parada = da falha até a liberação. Lucro cessante congelado na conclusão; hora sobreposta fica com a corretiva concluída primeiro. Custos podem ser lançados depois.
- Simulação só em `SIM-`; a configuração fica se a simulação sair. Produção: classificar tipos e criar modelos só com o ok do usuário.

## Decidido · Entrega 2 (Indicadores)
- Para o gestor: principais ofensores, saúde da frota num período livre e os principais problemas de cada equipamento.
- **Jornada da base:** 08h–20h todos os dias (12 h), editável pela Manutenção (tabela `maintenance_settings`, id `frota`). O lucro cessante conta só horas dentro da jornada (corrige a Entrega 1).
- Falha = corretiva com parada. Preventiva para o equipamento e conta na disponibilidade.
- Fórmulas: MTBF = horas de operação ÷ falhas; MTTR = horas de reparo ÷ reparos; disponibilidade = (jornada − paradas) ÷ jornada; confiabilidade = e^(−12/MTBF). Amostra pequena (< 3 falhas no período atual ou no anterior) mostra o número bruto, sem % nem cor.
- Ranking com chave R$ / horas paradas / falhas (abre em R$) e "Ver todos". Visual claro; ilustração por tipo macro (tipo novo herda; sem macro = "Outros").
- O servidor manda um bloco somável por equipamento e a tela soma por tipo macro.
- As 15 decisões tomadas na implementação estão em `/mnt/project-files/manutencao-kpis/decisoes-entrega2.md` (arquivo do projeto do Claude), para o usuário revisar.

## Peças técnicas
- Entrega 1: `lib/maintenance.ts`, `lib/maintenance-cost.ts` (`exclusiveHours`, `lostCents`, `lostOf`, `frozenOf`), `lib/equipment-checklist.ts`, `lib/maintenance-macro.ts`; telas `app/equipment-checklist.tsx`, `app/nc-open.tsx`, `app/maintenance.tsx`.
- Entrega 2: `lib/maintenance-jornada.ts`, `lib/maintenance-kpis-calc.ts`, `lib/maintenance-kpis.ts`, `lib/maintenance-kpis-nc.ts`; rotas GET `maint/kpis`, `maint/kpis/equipment` e POST `maint/jornada`; telas `app/maintenance-kpis*.tsx`, `app/kpi-visuals.tsx`, `app/kpis.css` (tudo sob `.kpi`).
- Testes: 597 em 09/12. Telas conferidas em 320/390/820/1280 com `scripts/ui/check-telas.cjs --modules man-kpis --dialogs "man-kpis:Jornada"`.
- **Simulação:** `npx tsx scripts/sim/manutencao-sim.ts --out <pasta> --today <data> --skip-real all` (semente 20261208). O teste foi carregado com `--today 2026-12-09` (264 manutenções SIM). Em 09/12 o lucro cessante das 82 corretivas que mudaram com a jornada foi atualizado direto no teste (trava `maintenance_guard` desligada só dentro da transação): total 754,76 h e R$ 441.569,30.
- **Banco local de telas (nuvem nova):** Postgres 16 já instalado; `initdb` na porta 55432; `migrate.mjs` no `nautilus_ui`; `create-admin.mjs uiteste` e `must_change_password=0`; criar em `equipment_types` Empilhadeira, Guindaste, Guindaste de apoio, Pórtico, Ponte 130t, Ponte 50t, PEMT e PTA; gerar a simulação e aplicar `apply-*.sql` com `psql --single-transaction`.

## Pendências
- **Antes da produção (Entregas 1 e 2):** corrigir a disputa de travas entre concluir/anular corretiva e liberação técnica; migração antes do código (0039, depois 0040) e conferir; ensaiar `remove.sql` com ROLLBACK.
- **Limitações conhecidas da Entrega 2:** mudar a jornada não recalcula corretivas já congeladas; o diálogo da jornada não aceita 24:00 como fim; filtro e período voltam ao padrão (30 dias, todos) ao sair e voltar.
- **Menores adiados (Entrega 1):** mensagem de conclusão do checklist duplicada; parada curta como "0 h"; aviso de NC crítica cobre o X no celular; corretiva anulada mostra parada "em curso"; toque duplo devolve 409.
- **Entrega 3 · onde parou (09/12/2026):**
  - Desenho `docs/superpowers/specs/2026-12-09-notificacoes-design.md` (aprovado) e plano `docs/superpowers/plans/2026-12-09-notificacoes.md` (8 tarefas), no ramo `claude/project-thread-fdgeao`.
  - Prontas e revisadas: T1 migração 0041 e catálogo (`lib/alert-types.ts`; regras puras de acesso movidas para `lib/access.ts`), T2 emitir/listar/marcar (`lib/alerts.ts`, folha: não importa `registry`), T3 padrões por perfil e ajuste por pessoa (`lib/alert-defaults.ts`, `lib/alert-config.ts`, salvar usuário com `alertTypes`).
  - T4 (ganchos da Manutenção) implementada em `55cc611` e corrigida em `139992f`: liberação serializada por equipamento, ordem equipamento → registro → impedimento. Isso também resolve a pendência antiga "disputa de travas entre finish/void e condition/release". **Falta a re-revisão desta correção.**
  - **Próximo passo:** re-revisar `55cc611..139992f`, depois T5 (OS e Abastecimento), T6 (rotina das 08h; no teste roda na 1ª consulta do sino, porque a Vercel só roda cron na produção), T7 (sino e pop-up), T8 (cadastro), revisão final, migração 0041 no `nautilus_teste` e PR para o `teste`, cada passo externo com o ok do usuário.
  - Registro do executor (ledger, briefs, relatórios e achados adiados): `/mnt/project-files/notificacoes/sdd/` (arquivos do projeto do Claude). A pasta `.superpowers/` do repositório é ignorada pelo git.
- **Entrega 4 · documentações:** documentos por equipamento com vencimento; alerta diário a partir de 3 dias antes e de vencido até trocar o certificado.
- Contexto completo: `projetos/nautilus-contexto-geral.md`.
