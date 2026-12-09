# Nautilus · contexto geral (para levar a um projeto novo)

Atualizado em 09/12/2026. Este é o resumo de tudo o que foi construído e de tudo o que está na fila. O que vale é o que está no repositório; este arquivo aponta onde cada coisa está.

## 1. O que é o Nautilus
- **O que é:** sistema web de operação portuária e logística da base (OCP / Base Açu).
- **Módulos:** Abastecimento, Planejamento (OS, programação do dia D+1), Operação (apontamentos das OS), Manutenção, Financeiro (recobráveis), Ferramentaria, Comercial/Portal do cliente (berços), Avaliações e Cadastros gerais. Há também um Painel central.
- **Tecnologia:**
  - Next.js 16.3 e React 19, em TypeScript;
  - postgres.js sobre Postgres/Supabase, com um schema por ambiente;
  - deploy na Vercel.
- **Repositório:** `Ahadi01072003/Nautilus_Abastecimento` guarda tudo: app, desenhos, planos, memória e migrações. É o único que o projeto usa. O repositório `Ahadi01072003/Nautilus` não foi usado neste trabalho.

## 2. Regras permanentes do usuário
- **Conversa e decisões:**
  - Conversar sempre em português.
  - Validar o desenho e as decisões com o usuário (perguntas de múltipla escolha) **antes** de mexer no código.
- **Antes de agir, perguntar:**
  - antes de aplicar migração em **produção** e antes de fazer merge de PR;
  - antes de cada passo externo: migração no `nautilus_teste`, push para o ramo `teste` e mudança de variável na Vercel.
- **Git e PRs:**
  - Sem force-push: integrar com merge e depois um push normal.
  - Os PRs são squash.
  - Não citar o identificador do modelo em commits nem em PRs.
- **Segredos:** nunca descriptografar variáveis de ambiente da Vercel (a senha do banco de teste é sensível).
- **Ordem dos ambientes:** testar primeiro no ambiente de teste (ramo `teste`, schema `nautilus_teste`) e só depois em produção (schema `nautilus`).
- **Economia:** o usuário prefere economizar consumo:
  - agentes implementadores e revisores no modelo médio, e o mais caro só na revisão final;
  - telas conferidas em 4 larguras (320, 390, 820, 1280).

  Ainda falta ele confirmar essa preferência.

## 3. Ambientes
- **Teste:**
  - ramo `teste`, schema `nautilus_teste`, papel `nautilus_teste_app`;
  - Supabase, projeto `jmcghnptoagvjcgugzlf`;
  - site https://nautilus-abastecimentos-git-teste-thiagoathaide6-8092.vercel.app;
  - Vercel: projeto `prj_2zWRkr5RTtNZfUCOjuGHUAP6sFRD`, time `team_EAzpT0nFAjzMPJX8UqjfcBVL`.
- **Produção:** ramo `main`, schema `nautilus`. Hoje o `teste` está 117 commits à frente do `main`.
- **Migração no teste pelo Supabase `execute_sql`:**
  ```sql
  BEGIN; SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste;
  <arquivo da migração>
  INSERT INTO schema_migrations(name, applied_at) VALUES ('<arquivo>', now());
  COMMIT;
  ```
  - Antes, conferir que o dono das tabelas e funções é `nautilus_teste_app`.
  - Última migração aplicada no teste: `0039_manutencao_base.sql`.
- **Testes locais:**
  1. Suba o Postgres local na porta 55432:
     `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/nautilus-test -o '-p 55432' -l /tmp/pg-nautilus.log start -w"`.
  2. Rode `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`. Hoje são 518 testes.
  3. Rode também `npm run typecheck` e `npm run lint`. O lint já tem um erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`.
  4. A flake conhecida é `tests/finance.test.ts` "banco: uso não é apagado…".
- **Telas locais:**
  - banco `nautilus_ui`, com login `uiteste` / `Primeiro@2026`;
  - `npm run build` e depois `next start -p 3137`;
  - conferência de layout: `scripts/ui/check-telas.cjs`, com as opções `--checks` e `--dialogs`.
  - Numa nuvem nova, crie o `nautilus_ui` do zero: migrar, criar o usuário e carregar a simulação. Antes da simulação, crie os 8 tipos de equipamento que ela exige (lista em `projetos/manutencao.md`).
- **Ambiente de nuvem:** é descartável. O que não estiver em commit e push se perde.

## 4. Como o trabalho é feito
- **Fluxo de cada entrega:**
  1. Conversa com perguntas.
  2. Desenho aprovado em `docs/superpowers/specs/AAAA-MM-DD-<assunto>-design.md`.
  3. Plano em `docs/superpowers/plans/`.
  4. Execução por tarefa, com implementador e revisor, e uma revisão final.
  5. Publicação no teste com o ok do usuário.
- **Memória entre sessões:** `.claude/memoria/` tem um índice no `README.md`.
  - Use `/retomar <assunto>` para continuar um assunto.
  - Use `/fim-de-sessao` para gravar o resumo da sessão.

## 5. Situação de cada frente

### 5.1 Operação · Apontamento v2 — no teste, falta a produção
- **Documentos:** desenho `docs/superpowers/specs/2026-12-08-apontamento-v2-design.md` e plano `docs/superpowers/plans/2026-12-08-apontamento-v2.md`.
- **O que entrega:**
  - linha do tempo da OS com contador;
  - faixa de ações;
  - "impacto que pausa a OS" (migração 0038), com o botão "Finalizar impacto";
  - celular com barra fixa, formulário rápido e "Trocar OS".
- **Para o usuário decidir:**
  - esconder "Apontamento tardio" na OS cancelada (o servidor recusa);
  - limitar a 2 linhas o nome longo na barra do celular;
  - levar o "Trocar OS" para o tablet.
- **Antes da produção:**
  - ordem do teclado no celular;
  - histórico quando o encerramento ou o cancelamento finaliza um impacto.

### 5.2 Manutenção · Entrega 1 (base) — no teste desde 09/12, com a simulação carregada (resumo em `projetos/manutencao.md`)
- **Documentos:** desenho `docs/superpowers/specs/2026-12-08-manutencao-base-design.md` e plano `docs/superpowers/plans/2026-12-08-manutencao-base.md`.
- **O que entrega:**
  - **tipo macro:** Empilhadeiras, Guindastes treliçados, Guindastes de apoio, Ponte rolante, PEMT e PTA;
  - **valor/hora** por tipo de equipamento;
  - **checklist do equipamento fora da OS, com horímetro:** a não conformidade crítica impede o equipamento na hora e abre a corretiva ao concluir o checklist;
  - **"Não conformidades em aberto":** agrupadas por equipamento e item, com "Abrir corretiva" ou "Sem ação";
  - **corretiva:** origem, parada (da falha até a liberação), custos de peças e de mão de obra, lucro cessante congelado e "Lançar custos" depois de concluída;
  - **diálogo "Valor/hora por tipo".**
- **Decisões do usuário:**
  - a não conformidade crítica repetida é uma falha nova;
  - a parada vai da falha até a liberação;
  - custos podem ser lançados depois;
  - a remoção da simulação mantém a configuração;
  - a hora parada sobreposta fica com a corretiva **concluída primeiro**;
  - o Acompanhamento **interno** (sem limite de organização) consulta os checklists, e o cliente externo não;
  - a simulação fica só em equipamentos `SIM-`;
  - os modelos pré-uso são opcionais, sem exigência na OS.
- **Simulação:** são 27 equipamentos `SIM-` e 6 meses de checklists, corretivas e preventivas.
  - O gerador é `npx tsx scripts/sim/manutencao-sim.ts --out <pasta> --today <AAAA-MM-DD> --skip-real all`.
  - Ele gera `apply-01..04.sql`, cerca de 4,4 MB, que o usuário roda no SQL Editor do Supabase envolvidos em `BEGIN; SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste; … COMMIT;`.
  - O `remove.sql` apaga só o simulado.
  - O teste tem 3 equipamentos reais com horímetro de abastecimento (ED-16-02, EG-4,5-01 e PTA-001), então eles ficam sempre de fora.
- **Antes da produção:**
  - corrigir a disputa de travas entre `finish` ou `void` e `condition/release`;
  - enviar o código logo depois da migração e conferir;
  - ensaiar o `remove.sql` com ROLLBACK;
  - na produção os tipos começam "sem tipo macro" e os modelos pré-uso só entram com o ok do usuário.
- **Fora desta entrega:** algumas telas antigas têm botões menores que 44 px no celular (plan-os, cad-equipamentos, op-os, man-painel, visao).

- **Ajuste visual (09/12, PR #43, no teste):** no Painel de preventivas, o check fica centrado e a linha liga os marcos passados até a leitura atual. A leitura atual virou texto sem fundo.

### 5.3 Manutenção · Entregas 2, 3 e 4 — próximas, nesta ordem
- **Entrega 2 · Tela de KPIs** (no módulo Manutenção).
  - **Indicadores:**
    - MTBF;
    - MTTR;
    - disponibilidade;
    - confiabilidade;
    - "núcleo cessante", ou seja, o valor financeiro das corretivas: custo de peças, mais mão de obra, mais lucro cessante;
    - principais não conformidades por equipamento ("se tenho 45 checklists de uma empilhadeira, quais são as principais inconformidades dela?").
  - **Interação e visual:**
    - filtro por tipo macro, em que cada clique filtra todos os visuais;
    - cartões auxiliares e ilustrações dos equipamentos;
    - animação de entrada.
  - **Inspirações do usuário:**
    - um painel claro de ativo, no estilo "EquipFlow", com barras de utilização, custo acumulado, alocação atual e lista de manutenções;
    - um vídeo de painel escuro, no estilo "Spectra": cartões entram em sequência subindo e aparecendo aos poucos, números contam até o valor final, barras crescem, um anel de percentual se completa e um cartão em destaque tem ilustração.
  - **Notas para o desenho:**
    - pelo spec, o MTBF conta todas as corretivas, inclusive as abertas por não conformidade comum;
    - o MTTR não está definido para a corretiva sem parada;
    - na disponibilidade, a parada é a união dos intervalos, sem contar as anuladas;
    - as fórmulas exatas de disponibilidade e de confiabilidade ainda serão decididas com o usuário.
- **Entrega 3 · Notificações por perfil.**
  - No cadastro de usuários, vincular o perfil a tipos de notificação.
  - O pop-up é dinâmico, aparece no canto superior direito com fade e movimento vertical, e traz as informações básicas do alerta.
  - Clicar leva direto à tela: OS, Manutenção, Agendamento e outras.
- **Entrega 4 · Documentações por equipamento.**
  - Cada equipamento tem seus documentos, cada um com prazo de vencimento.
  - A partir de 3 dias antes do vencimento, o sistema gera um alerta diário de proximidade.
  - Depois da data, gera um alerta de vencido até alguém atualizar. Atualizar é anexar o certificado novo e definir a nova data.
  - Cada equipamento mostra o compilado dos seus documentos.
  - Já existe uma rotina diária às 08h (cron `/api/cron/notifications`) e anexos em bytea de até 4 MB (PDF, JPG e PNG), usados hoje no Financeiro e na Ferramentaria.

### 5.4 Portal/Comercial v2 — desenhado e aprovado, não construído
- **Documento:** `docs/superpowers/specs/2026-12-08-portal-comercial-v2-design.md`.
- **Parte A:** cadastro próprio do cliente; classes Spot, Recorrente e Fixo; tabelas de preço por serviço e por tipo de equipamento.
- **Parte B:** pedido livre, documentos, recursos, conflitos e dados de demonstração (B9).
- Vem depois da Manutenção, por decisão do usuário.

### 5.5 Outras pendências antigas (sem resposta do usuário)
- Planejamento, Parte P: ir para a produção e as decisões abertas 1 a 4.
- Integração do portal enxuto: merge local, PR ou manter.
- Merge do PR #42.
- Remover `PORTAL_TOTP_KEY` no painel da Vercel.
- Planejamento P4 (chamada das 08h e designação do dia) e P5 (fechamento do dia, rolagem automática e indicadores).
- Módulo marítimo, M1 (fundação): desenho e plano estão no ramo `claude/modest-sagan-wn22pp` (`docs/superpowers/plans/2026-12-04-maritimo-m1-fundacao.md`).

## 6. Onde continuar
- **Código mais novo:** o ramo `teste` (último commit `200f6d6`, com o ajuste dos marcadores do Painel de preventivas).
- **Simulação:** já está carregada no teste e foi conferida em 09/12: 27 equipamentos `SIM-`, 2.571 checklists, 243 corretivas (3 abertas) e 21 preventivas.
- **Próximo passo:** começar a conversa da Entrega 2 (KPIs).
- **Lembrete combinado com o usuário:** sempre lembrá-lo de dizer "fim de sessão" ao terminar e de começar o chat novo com `/retomar <assunto>`. Ele não quer que isso seja automático.
