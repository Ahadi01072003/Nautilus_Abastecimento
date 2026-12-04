# Planejamento · Programação do dia (D+1 por barras de HH)

**Status:** PAUSADO em 04/12/2026 a pedido do usuário. Está no ambiente de teste, ainda não foi para produção.
**Última sessão:** https://claude.ai/code/session_01PNBgLJZmtVoD1kz7FadVGt

## Onde está o código
- Repositório `ahadi01072003/nautilus_abastecimento`, ramo local `p1-teste`, publicado em `origin/teste` (último commit `b1d1e99`).
  - O push é feito com `git push origin HEAD:teste` (fast-forward).
  - **Não está em `main`.**
- Site de teste: https://nautilus-abastecimentos-git-teste-thiagoathaide6-8092.vercel.app
  - Projeto Vercel `prj_2zWRkr5RTtNZfUCOjuGHUAP6sFRD`, time `team_EAzpT0nFAjzMPJX8UqjfcBVL`.
- Spec aprovada: `docs/superpowers/specs/2026-11-17-programacao-do-dia-design.md` (§8: uma barra por equipe; §9: equipe no topo e expediente automático).
- Plano: `docs/superpowers/plans/2026-11-17-programacao-do-dia.md`.
- Manual (Claude Docs): https://claude.ai/artifact/1qLfAANeKbtAs2f9rgaKQy

## Como funciona (resumo do que o usuário aprovou)
- O planejamento é **D+1 por dia, sem horário**. Cada OS tem:
  - **duração estimada em horas por dia** (0,25 a 24);
  - **"Equipe da atividade"**: funções × quantidade, no topo do formulário, valendo para a OS inteira.
  - HH da OS no dia = duração × pessoas. Uma OS de vários dias consome a duração em cada dia.
- **Duas barras:**
  - **Equinor**: organizações Equinor, SIA e Technip FMC.
  - **OCP**.
  - Cada equipe vê e apresenta só a sua barra (seletor Equinor | OCP | Ambas; o padrão é a barra do planejador).
- **Planejadores:**
  - Ivo, Wilhan, Jorge e Kissila: Equinor.
  - Jefferson e Thiago Almeida: OCP.
- **HH disponível do dia:** soma das janelas de quem está presente.
  - Almoço: 1 h descontada (12–13).
  - Supervisor e TST ficam fora do cálculo.
  - O planejador pode ajustar o HH de um dia específico.
  - **Equinor ADM:** segunda a sexta 08–17; sábado 08–12.
  - **Equinor Turno 2x2:** 08–20 todos os dias. Âncora 19/11/2026 = Turno A (B trabalhou 17 e 18/11, A trabalha 19 e 20/11).
  - **OCP:** só ADM, segunda a sexta 08–17.
  - Thiago Almeida é OCP. Thiago de Souza é Equinor, Turno A.
- **Telas:**
  - duas barras no dia: HH (limite, com "Extra" acima do limite) e duração (informativa);
  - cards arrastáveis para definir a ordem;
  - selos: Emergencial, Rascunho, Sem duração.
- **Reunião das 16h:**
  - valida o quê, a ordem e os recursos;
  - **Consolidar** (por barra) gera um relatório PDF só para baixar (sem e-mail), em versões imutáveis.
- **Emergencial:** OS que chega depois da consolidação. Ocupa o espaço livre ou vai para "Extra" e aparece sempre destacada.
- **Indicadores** (aba): cumprimento, ocupação, precisão da estimativa e emergenciais, do dia e do mês. Exporta Excel.
- **Telas removidas:** Apresentação e Agenda de recursos. A TV está em `/programacao` e o relatório em `/programacao/relatorio`.

## Peças técnicas principais
- **Migrações** (nunca aplicadas em produção; reescritas na forma final):
  - `0030_planejamento_barras_equipes.sql`: `plan_bars.schedule` em jsonb, barra e escala do operador, `plan_day_staff`;
  - `0034_planejamento_d1.sql`: `plans.estimated_hours` e `plans.team`;
  - `0035_planejamento_publicacao.sql`: `plan_day_consolidations`, imutável.
- **Código:**
  - `lib/capacity.ts`: jornadas, janelas e `staffFor`;
  - `lib/d1.ts`: dia, cards, consolidação e emergencial;
  - `lib/day-indicators.ts`;
  - telas: `app/d1.tsx` com `app/d1.css`, `app/planning.tsx` (formulário da OS), `app/programacao/`.
- **Testes:** 239/239 passando. Para rodar:
  - Postgres local na porta 55432;
  - `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`.
- **Bancos:**
  - Banco de teste (schema `nautilus_teste` no Supabase `jmcghnptoagvjcgugzlf`) já está no formato final, com o cadastro da planilha de HH.
  - **Produção (schema `nautilus`) não foi tocada.**

## Pendências quando retomar
1. **Duração de OS de vários dias**, ainda sem decisão. O usuário digitou 72 h numa OS de 3 dias e o sistema recusou, porque o campo é **por dia** (máx. 24). Opções propostas:
   - (a) manter "horas por dia", com rótulo mais claro e o total ao lado (recomendado);
   - (b) digitar o total e o sistema divide pelos dias com expediente.
2. **OCP planejar sábado e domingo**, pedido feito e ainda sem decisão. Casos: serviço feito por terceirizada que a OCP acompanha, ou equipe que vem de hora extra. Proposta:
   - a barra começa em 0 HH e tudo vira "Extra", e o planejador ajusta o HH do dia se a equipe vier;
   - caixa "Executada por terceiros": selo, não consome HH, não exige equipe;
   - OS só de fim de semana entra no fim de semana; OS de sexta a segunda pula o fim de semana.
3. O usuário valida no site de teste.
4. Promoção para produção:
   - PR para `main`;
   - aplicar as migrações 0029, 0030, 0034 e 0035 no schema `nautilus`;
   - cadastro em produção: escalas, operador Thiago Almeida, Yan duplicado desativado, barras dos planejadores.
   - **Perguntar antes de migrar produção e antes do merge.**
