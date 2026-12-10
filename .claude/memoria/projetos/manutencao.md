# Manutenção · reformulação (Entregas 1 a 4)

## Status
- **Entrega 1 (base):** no teste desde 09/12/2026, com a simulação carregada no `nautilus_teste`. Falta a produção.
- **Ajuste dos marcadores do Painel de preventivas:** no teste desde 09/12/2026 (PR #43).
- **Entrega 2 (Indicadores/KPIs):** publicada no teste em 09/12/2026 (PR #45, squash `0c00ce0`; migração 0040 aplicada; lucro cessante da simulação refeito pela jornada). Falta a produção.
- **Entrega 3 (notificações por perfil):** pronta e revisada em 10/12/2026 no ramo `claude/project-thread-fdgeao`, com PR para o `teste` aguardando o ok do usuário para aplicar a migração 0041 no `nautilus_teste` e mesclar. Detalhes em "Entrega 3 · decisões e pendências", abaixo.
- **Próximas:** publicar a Entrega 3 no teste, depois a Entrega 4 (documentações com vencimento) e o Comercial v2.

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
- **Antes da produção (Entregas 1 e 2):** corrigir a disputa de travas entre concluir/anular corretiva e liberação técnica (resolvida no código da Entrega 3: ir junto com ela); migração antes do código (0039, depois 0040) e conferir; ensaiar `remove.sql` com ROLLBACK.
- **Limitações conhecidas da Entrega 2:** mudar a jornada não recalcula corretivas já congeladas; o diálogo da jornada não aceita 24:00 como fim; filtro e período voltam ao padrão (30 dias, todos) ao sair e voltar.
- **Menores adiados (Entrega 1):** mensagem de conclusão do checklist duplicada; parada curta como "0 h"; aviso de NC crítica cobre o X no celular; corretiva anulada mostra parada "em curso"; toque duplo devolve 409.
- **Entrega 3 · decisões e pendências (10/12/2026):**
  - Desenho `docs/superpowers/specs/2026-12-09-notificacoes-design.md` (aprovado; fila e lembretes mudaram em 09/12) e plano `docs/superpowers/plans/2026-12-09-notificacoes.md` (9 tarefas). Decisões tomadas na implementação: `/mnt/project-files/notificacoes/decisoes-entrega3.md`.
  - Mudança do usuário (09/12): pop-ups todos, um por vez, 5 s, contador "2 de 7" e "Pular"; lembrete de hora em hora até resolver a causa, só para quem resolve; corretiva repete sempre até concluir; OS pausada lembra Planejamento e Gestão (não a Operação).
  - Módulos: `lib/alert-types.ts` (catálogo, `targetFor`, `RESOLVERS`), `lib/alerts.ts` (folha: não importa `registry` nem `maintenance`), `lib/alert-jobs.ts` (rotina das 08h e lembretes; só as rotas importam), `lib/alert-queue.ts`, `app/alerts.tsx`, `app/alert-settings.tsx`. O `Executor` ganhou `savepoint(fn)`: erro no aviso nunca derruba a ação.
  - Liberação de impedimento serializada pela trava do equipamento (ordem equipamento → registro → impedimento), o que resolve a pendência antiga de travas.
  - Telas locais: banco `nautilus_ui`, `scripts/ui/seed-alerts.ts`, `check-alerts-fila.cjs`, `check-cadastro.cjs`, `check-final-fix.cjs` e `check-telas.cjs --alerts --reset`.
  - **Antes da produção:** conferir que o papel do app é dono de `members` e `maintenance_records` (a 0041 altera e indexa); `orderContext` fora do ponto de salvamento (risco pequeno); `EXPLAIN` com volume real; menores adiados ("e mais k" não atualiza numa segunda rajada, `readAll` sem tempo limite, folha do celular sem trava de rolagem). Teste instável antigo: `tests/maintenance-base.test.ts:152`.
- **Entrega 4 · documentações:** documentos por equipamento com vencimento; alerta diário a partir de 3 dias antes e de vencido até trocar o certificado.
- Contexto completo: `projetos/nautilus-contexto-geral.md`.
