# Nautilus · contexto geral (para levar a um projeto novo)

Atualizado em 11/12/2026, depois da publicação do Comercial v2 Entrega 2 (pedido livre) no teste. Este é o resumo de tudo o que foi construído e de tudo o que está na fila. O que vale é o que está no repositório; este arquivo aponta onde cada coisa está.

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
  - site https://nautilus-abastecimentos-git-teste-thiagoathaide6-8092.vercel.app (desde 11/12/2026 pede login na Vercel, como todas as prévias);
  - Vercel: projeto `prj_2zWRkr5RTtNZfUCOjuGHUAP6sFRD`, time `team_EAzpT0nFAjzMPJX8UqjfcBVL`.
- **Produção:** ramo `main`, schema `nautilus`. O site entra no banco com `DATABASE_USER`/`DATABASE_PASSWORD` (só no alvo Production); fora da produção, sem usuário próprio, o código recusa conectar (`lib/db-url.mjs`). Hoje o `teste` está 120 commits à frente do `main`.
- **Migração no teste pelo Supabase `execute_sql`:**
  ```sql
  BEGIN; SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste;
  <arquivo da migração>
  INSERT INTO schema_migrations(name, applied_at) VALUES ('<arquivo>', now());
  COMMIT;
  ```
  - Antes, conferir que o dono das tabelas e funções é `nautilus_teste_app`.
  - Última migração aplicada no teste: `0045_comercial_pedido_livre.sql` (com as listas sugeridas de documentos). Depois dela, `0046_telas_por_pessoa.sql` (varredura do Abastecimento, também na produção). Próxima livre: 0047.
  - Uma correção de dados em linha protegida (corretiva concluída) usa `ALTER TABLE … DISABLE TRIGGER maintenance_guard` e `ENABLE` dentro da mesma transação, como a migração 0039 e a simulação fazem.
- **Testes locais:**
  1. Suba o Postgres local na porta 55432:
     `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/nautilus-test -o '-p 55432' -l /tmp/pg-nautilus.log start -w"`.
  2. Rode `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`. Hoje são 757 testes (com os novos alertas).
  3. Rode também `npm run typecheck` e `npm run lint`. O lint já tem um erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`.
  4. A flake conhecida é `tests/finance.test.ts` "banco: uso não é apagado…".
- **Telas locais:**
  - banco `nautilus_ui`, com login `uiteste` / `Primeiro@2026`;
  - `npm run build` e depois `next start -p 3137`;
  - conferência de layout: `scripts/ui/check-telas.cjs`, com as opções `--checks` e `--dialogs`.
  - Numa nuvem nova, crie o `nautilus_ui` do zero: migrar, criar o usuário e carregar a simulação. Antes da simulação, crie os 8 tipos de equipamento que ela exige (lista em `projetos/manutencao.md`).
  - Para o sino e o cadastro de notificações a simulação não é necessária: `scripts/ui/seed-alerts.ts base` cria o mínimo (o `check-cadastro.cjs` exige também os usuários de teste listados em `projetos/manutencao.md`).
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
  - No projeto do Claude (com coordenador), cada entrega ou ajuste tem a sua thread. Quando a entrega é publicada, a própria thread atualiza a memória do repositório e este arquivo, sem pedir "fim de sessão" (decidido em 09/12/2026).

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
  - O teste foi carregado com `--today 2026-12-09`. Em 09/12, com a Entrega 2, o lucro cessante das corretivas simuladas foi refeito pela jornada 08h–20h (82 corretivas mudaram; total 754,76 h e R$ 441.569,30).
- **Antes da produção:**
  - corrigir a disputa de travas entre `finish` ou `void` e `condition/release`;
  - enviar o código logo depois da migração e conferir;
  - ensaiar o `remove.sql` com ROLLBACK;
  - na produção os tipos começam "sem tipo macro" e os modelos pré-uso só entram com o ok do usuário.
- **Fora desta entrega:** algumas telas antigas têm botões menores que 44 px no celular (plan-os, cad-equipamentos, op-os, man-painel, visao).

- **Ajuste visual (09/12, PR #43, no teste):** no Painel de preventivas, o check fica centrado e a linha liga os marcos passados até a leitura atual. A leitura atual virou texto sem fundo.

### 5.3 Manutenção · Entrega 2 (Indicadores) — no teste desde 09/12, falta a produção (resumo em `projetos/manutencao.md`)
- **Documentos:** desenho `docs/superpowers/specs/2026-12-09-manutencao-kpis-design.md` e plano `docs/superpowers/plans/2026-12-09-manutencao-kpis.md`. PR #45 (squash `0c00ce0`), migração `0040_manutencao_kpis.sql`.
- **O que entrega:** aba Manutenção › Indicadores (a primeira), para o gestor:
  - MTBF, MTTR, disponibilidade, confiabilidade e valor das corretivas (peças + mão de obra + lucro cessante), com comparação ao período anterior;
  - ranking de ofensores com chave R$ / horas paradas / falhas (abre em R$) e "Ver todos";
  - principais não conformidades e página de cada equipamento com seus problemas e manutenções do período;
  - filtro por tipo macro que filtra todos os visuais, período livre, ilustrações por tipo macro e animação de entrada; visual claro.
- **Decisões do usuário:** jornada da base 08h–20h todos os dias (12 h), editável pela Manutenção; lucro cessante só na jornada (corrige a Entrega 1); falha = corretiva com parada; preventiva para o equipamento e conta na disponibilidade.
- **Decisões da implementação para o usuário revisar:** `/mnt/project-files/manutencao-kpis/decisoes-entrega2.md` (15 itens e limitações conhecidas).
- **Antes da produção:** aplicar a 0040 depois da 0039 e antes do código; as mesmas pendências da Entrega 1.

### 5.4 Manutenção · Entregas 3 e 4 e novos alertas — no teste, falta a produção
- **Entrega 3 · Notificações por perfil.** Publicada no teste em 10/12/2026 (PR #47, squash `df64fc6`; migração 0041 aplicada; 683 testes). No teste a rotina diária roda na primeira consulta do sino depois das 08h (a Vercel só roda cron na produção). Mudança do usuário em 09/12: pop-ups todos em fila (5 s cada) e lembrete de hora em hora até resolver a causa, só para quem resolve. Decisões e pendências: `.claude/memoria/projetos/manutencao.md` e `/mnt/project-files/notificacoes/decisoes-entrega3.md`.
  - No cadastro de usuários, vincular o perfil a tipos de notificação.
  - O pop-up é dinâmico, aparece no canto superior direito com fade e movimento vertical, e traz as informações básicas do alerta.
  - Clicar leva direto à tela: OS, Manutenção, Agendamento e outras.
- **Entrega 4 · Documentações por equipamento.** Publicada no teste em 10/12/2026 (PR #49; migração 0042 aplicada; documentos simulados nos 27 `SIM-`; 727 testes). Decisões do usuário: tipos de documento num catálogo, exigidos por tipo de equipamento; vencido só alerta, não impede; prazo de aviso por tipo, padrão 3 dias. Aba Manutenção › Documentos. Decisões e pendências: `.claude/memoria/projetos/manutencao.md` e `/mnt/project-files/documentos/decisoes-entrega4.md`. O pedido original:
  - Cada equipamento tem seus documentos, cada um com prazo de vencimento.
  - A partir de 3 dias antes do vencimento, o sistema gera um alerta diário de proximidade.
  - Depois da data, gera um alerta de vencido até alguém atualizar. Atualizar é anexar o certificado novo e definir a nova data.
  - Cada equipamento mostra o compilado dos seus documentos.
  - Já existe uma rotina diária às 08h (cron `/api/cron/notifications`) e anexos em bytea de até 4 MB (PDF, JPG e PNG), usados hoje no Financeiro e na Ferramentaria.
- **Novos alertas · bloqueado, atraso e impacto apontado.** Publicados no teste em 10/12/2026 (PR #51; migração 0043 aplicada; 757 testes). Pedido do usuário: "Equipamento bloqueado" (Manutenção), "etapa da OS entrou em atraso" e "Impacto apontado na OS" (OS). Decisões do usuário: bloqueado = bloqueio manual + parada por manutenção (a NC crítica fica com o aviso dela); atraso = passou do fim planejado, por etapa (OS sem etapas avisa a OS); impacto = todo impacto apontado (quem recebe "Impacto que pausa" recebe só esse quando pausa); nenhum repete; carga inicial das pendências abertas feita no teste sem os `SIM-`. Decisões e pendências: `.claude/memoria/projetos/manutencao.md` e `/mnt/project-files/notificacoes/decisoes-novos-alertas.md`.

### 5.5 Portal/Comercial v2 — Entregas 1 e 2 no teste, falta a produção (resumo em `projetos/comercial-v2.md`)
- **Desenho geral:** `docs/superpowers/specs/2026-12-08-portal-comercial-v2-design.md`.
- **Entrega 1 · cadastro próprio, classes e preços.** Publicada no teste em 10/12/2026 (PR #52; migração 0044 aplicada; 840 testes).
  - Cadastro público em `/portal/cadastro`, com aprovação no Comercial › Clientes › Cadastros e senha por convite depois de aprovar.
  - Classes Spot, Recorrente e Fixo, com histórico, e preços especiais por cliente.
  - Uma tabela de preços só, no Comercial: o valor/hora da Manutenção virou o Spot.
  - O pedido guarda o preço e a classe do envio; a fila ordena pela classe de hoje.
  - Avisos no sino para a Gestão e o acesso `comercial`.
  - CNPJ alfanumérico aceito.
  - Decisões e pendências: `projetos/comercial-v2.md` e `/mnt/project-files/comercial-v2/decisoes-entrega1.md`.
- **Entrega 2 · pedido livre.** Publicada no teste em 11/12/2026 (PR #56; migração 0045 e listas sugeridas de documentos aplicadas; 917 testes).
  - Portal: qualquer hora livre (pedidos podem se sobrepor), equipamentos por linha (tipo, 1 a 10, horas), documentação com "ciente", responsável a bordo, valor estimado; Meus pedidos com as linhas da proposta e o outro horário.
  - Comercial: selo Conflito/Simultâneo e filtro "Em conflito", quadro de conflito, proposta por linha (tirar, incluir, tabela de hoje, outro período, total com desconto/acréscimo), revisão também depois do aceite partindo da proposta anterior (decisão do usuário).
  - Financeiro ignora as OS do portal (cobrança pelo Comercial).
  - Roteiro: `/mnt/project-files/comercial-v2/roteiro-entrega2.md`.
- **Link do portal mais fácil** (11/12/2026): faixa "Portal do cliente" na entrada do Nautilus, endereço curto `/cliente` (cliente logado vai direto ao portal) e faixa com o link e Copiar em Comercial › Clientes do portal (base pela APP_URL).
- **Próximas entregas propostas:** 3 · recursos (choques com a Manutenção, TAG, demonstração); 4 · Boletim de Medição.

### 5.6 Abastecimento · varredura de usabilidade — itens 1, 3, 4 e 6 na produção e no teste (resumo em `projetos/abastecimento-varredura.md`)
- O Abastecimento vai direto para a produção (decisão do usuário, 11/12/2026). Na produção: PRs #54, #55 (migração 0046 no schema `nautilus`) e #57; no teste, o mesmo porte com a 0046 no `nautilus_teste`.
- Item 1: "Ambos" no Ritmo (diesel verde em L à esquerda, gás azul em cilindros à direita). Item 3: tipo de abastecimento opcional; equipamento sem combustível some do Abastecimento. Item 6: registro sem agendamento sem o campo de vínculo e mensagem clara do horímetro. Data e hora do registro só com hora e minuto.
- Item 4: telas por pessoa. O gestor só retira telas do padrão do perfil (`members.hidden_screens`); o servidor bloqueia rota e página (`lib/screen-routes.ts`, toda rota nova precisa entrar no mapa ou o teste falha); sino, e-mail, Exportação e Painel central respeitam as telas.
- Faltam os itens 2 (solicitação por tipo macro) e 5 (tirar "Alertas e reposições"), que esperam a Manutenção e o sino na produção.

### 5.6b Segurança — trabalho em andamento desde 11/12/2026
- O repositório é público: avaliação, riscos e correções de segurança ficam **fora** dele, na pasta do projeto do Claude (`seguranca/`) e na memória do projeto. Não registrar detalhes de segurança aqui.
- Já no código: `lib/db-url.mjs` (PRs #61 no `main` e #62 no `teste`).

### 5.7 Outras pendências antigas (sem resposta do usuário)
- Planejamento, Parte P: ir para a produção e as decisões abertas 1 a 4.
- Integração do portal enxuto: merge local, PR ou manter.
- Merge do PR #42.
- Remover `PORTAL_TOTP_KEY` no painel da Vercel.
- Planejamento P4 (chamada das 08h e designação do dia) e P5 (fechamento do dia, rolagem automática e indicadores).
- Módulo marítimo, M1 (fundação): desenho e plano estão no ramo `claude/modest-sagan-wn22pp` (`docs/superpowers/plans/2026-12-04-maritimo-m1-fundacao.md`).

## 6. Onde continuar
- **Código mais novo:** o ramo `teste` (Comercial v2 Entrega 2, PR #56).
- **Simulação:** carregada no teste (27 equipamentos `SIM-`), com o lucro cessante pela jornada desde 09/12 e documentos desde 10/12.
- **Próximo passo:** o usuário testar a Entrega 2 do Comercial v2 pelo roteiro; a varredura de usabilidade do Abastecimento retoma na thread dela; depois, decidir entre a Entrega 3 do Comercial e levar a Manutenção e o Comercial para a produção.
- **Sessões:** no projeto do Claude, a thread de cada entrega atualiza a memória ao publicar. Fora dele, lembrar o usuário de dizer "fim de sessão" ao terminar e de começar o chat novo com `/retomar <assunto>`.
