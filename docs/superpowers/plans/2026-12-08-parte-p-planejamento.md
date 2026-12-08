# Parte P · Ajustes do Planejamento · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Duração da OS "por dia" com total visível, OCP planejável no sábado e domingo (barra 0 HH → Extra), caixa "Executada por terceiros" e o manual do Planejamento.

**Architecture:** O expediente do dia passa a valer também quando o planejador ajusta o HH de um dia sem jornada. A OS conta num dia sem expediente só se nenhum dia do período dela tem expediente. "Executada por terceiros" é uma coluna nova em `plans` (migração 0037) que zera o HH e a duração da OS na barra e aparece como selo em todas as telas do D+1. O total da duração vem de um endpoint que conta os dias com a mesma regra.

**Tech Stack:** Next.js 16.3 (ler `node_modules/next/dist/docs/` antes de mexer em telas), React 19, TypeScript, postgres.js (`db().first/all/run/tx`), node:test + tsx com Postgres local.

**Spec:** `docs/superpowers/specs/2026-12-08-portal-comercial-v2-design.md` §4 (Parte P). Contexto: `docs/superpowers/specs/2026-11-17-programacao-do-dia-design.md`.

## Global Constraints

- Tudo em português nas telas, mensagens e commits.
- Campo de duração: **horas por dia**, de 0,25 a 24, de quarto em quarto (regra atual de `estimatedOf` em `lib/planning.ts` não muda de faixa).
- Rótulo do campo: `Duração estimada por dia (h) *`.
- Total ao lado no formato `8 h/dia × 3 dias = 24 h` (vírgula decimal, como `hText` em `lib/capacity.ts`).
- Mensagem acima de 24 na tela: `Este campo é por dia. Para 72 h em 3 dias, use 24 h/dia.`, com os números reais (horas digitadas, dias contados, horas ÷ dias arredondado para baixo ao quarto de hora e limitado a 24). O sistema **não divide sozinho**.
- Selo da caixa: `Terceiros`. Rótulo da caixa: `Executada por terceiros`.
- Terceiros: **não consome HH** (hh = 0) **nem a barra de duração** (fica fora de `durationTotal` e do aviso de atividade longa). A equipe deixa de ser obrigatória para lançar. A duração continua obrigatória para lançar.
- Dia sem jornada na barra: HH 0, a não ser que o planejador ajuste o HH do dia (`plan_day_staff`). Com ajuste, o dia passa a ter expediente com o HH ajustado.
- Uma OS conta num dia sem expediente **só se** nenhum dia do período dela tem expediente (OS só de fim de semana). OS de sexta a segunda pula sábado e domingo, a não ser que o dia tenha HH ajustado.
- Equinor não muda.
- Migração nova: `db/migrations/0037_planejamento_terceiros.sql`, com `SET LOCAL lock_timeout='15s';` e o bloco final que fixa `search_path` das funções `nautilus_%`, como em `0034_planejamento_d1.sql`.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/<arquivo>.test.ts`. A suíte inteira (`npm test`) tem que ficar verde.
- Commits terminam com:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01PNBgLJZmtVoD1kz7FadVGt
  ```
- Banco de teste (`nautilus_teste`) e o push para o ramo `teste` só com o ok do usuário (Task 5).

## Review Focus

1. Ajuste de HH de um dia **útil** (já aberto) não pode mudar quais OS aparecem: só o HH. Teste em Task 2.
2. OS de terceiros com equipamento: o equipamento continua aparecendo nos recursos do dia com as horas da OS. Só HH e duração ficam zerados. Teste em Task 2.
3. Revisão de OS lançada (adiar ou revisar) mantém o "Executada por terceiros" da OS base. Teste em Task 1.
4. A consolidação muda (fingerprint) quando uma OS passa a ser de terceiros. Assim a reunião vê que algo mudou. Teste em Task 2.
5. Período só de sábado e domingo numa barra que trabalha em dias úteis: a contagem de dias do total dá os dias do fim de semana, não zero. Isso evita a divisão por zero na mensagem. Teste em Task 3.

---

### Task 1: Coluna "Executada por terceiros" no planejamento

**Files:**
- Create: `db/migrations/0037_planejamento_terceiros.sql`
- Modify: `lib/planning.ts`. Pontos:
  - `saveDraft` (~linha 749) aceita `b.thirdParty`;
  - a lista de mudanças da revisão (~linha 349) ganha a linha de terceiros;
  - o `UPDATE plans` em `saveDraft` (~linha 862) grava a coluna;
  - `loadPlan` devolve `third_party` como booleano.
- Modify: `lib/revision.ts:37-38` (copia `third_party` da OS base para o rascunho da revisão).
- Test: `tests/planning.test.ts`

**Interfaces:**
- Produces: coluna `plans.third_party smallint NOT NULL DEFAULT 0 CHECK (third_party IN (0,1))`. `planning/save` aceita `thirdParty: boolean` (omitido mantém o valor atual). `planDetail(...).plan.third_party` é `boolean`.

- [ ] **Step 1: Write the failing tests** in `tests/planning.test.ts`, usando os helpers do arquivo para criar OS livre:
  - `test('executada por terceiros: salva no rascunho e volta no detalhe; omitido mantém')`:
    - salvar com `thirdParty:true` faz `plan.third_party === true`;
    - salvar de novo sem `thirdParty` mantém `true`;
    - salvar com `thirdParty:false` faz `plan.third_party === false`.
  - `test('revisão de OS lançada mantém executada por terceiros e lista a mudança')`:
    - lançar com `thirdParty:true`, iniciar a revisão (rota que o arquivo já usa para revisão) e conferir `third_party === true` no rascunho da revisão;
    - salvar a revisão com `thirdParty:false` e conferir que a lista de mudanças inclui `Executada por terceiros: sim → não.`
- [ ] **Step 2: Run** `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/planning.test.ts`. Expected: os 2 testes novos FALHAM (coluna inexistente ou `undefined`).
- [ ] **Step 3: Implement**
  - Migração 0037 com o `ALTER TABLE plans ADD COLUMN IF NOT EXISTS third_party ...` e o bloco de `search_path`. O gatilho `nautilus_plan_guard` não muda: rascunho é editável e OS lançada continua congelada.
  - Em `saveDraft`, `thirdParty` omitido mantém `plan.third_party`. Fora disso, `bool` → 0/1.
  - Linha da revisão no formato exato `Executada por terceiros: sim → não.` ou `não → sim.`
- [ ] **Step 4: Run** o mesmo comando. Expected: PASS em todos os testes do arquivo.
- [ ] **Step 5: Commit** `Planejamento · OS executada por terceiros (coluna, salvar, revisão)` com os arquivos acima.

### Task 2: Fim de semana OCP e terceiros no D+1

**Files:**
- Modify: `lib/capacity.ts:79-99` (`staffFor`: `open` passa a ser verdadeiro também quando o dia tem ajuste).
- Modify: `lib/d1.ts`:
  - `loadPlans` lê `p.third_party`;
  - `PlanRow` ganha `thirdParty:boolean`;
  - `onDay` aplica terceiros;
  - novo helper de contagem por dia, usado por `compose`, `dayLoad`, `demandOn` e `d1Preview`;
  - `compose` e `retrato` ganham `thirdParty` no card e o tiram de `durationTotal`/`longest`;
  - `fingerprintOf` inclui `thirdParty`.
- Test: `tests/d1.test.ts`

**Interfaces:**
- Consumes: `plans.third_party` e `planning/save {thirdParty}` (Task 1).
- Produces:
  - `staffFor(...)[i].open = (há jornada no dia) || (há ajuste do dia)`. Os demais campos não mudam. Dia sem jornada e sem ajuste: `hh=0`, `open=false`.
  - Em `lib/d1.ts`: `async function openDays(bar:BarId, days:string[]):Promise<Set<string>>` e `function countsOn(p:PlanRow, day:string, open:Set<string>):boolean`. O segundo devolve `open.has(day) || !daysOfPlan(p).some(d=>open.has(d))`, reaproveitando o `daysOfPlan` que já existe.
  - `onDay(p, day, counts:boolean, keepDone?)`: mesmo papel do antigo `open`.
  - Card do D+1 (resposta de `planning/d1` e `snapshot.cards` da consolidação) ganha `thirdParty:boolean`. Em OS de terceiros, `hh=0` e `hours` continua com a duração informada (para exibir e para as horas de equipamento em `resourcesOf`).

- [ ] **Step 1: Write the failing tests** in `tests/d1.test.ts`. O arquivo tem o helper `os(...)`; acrescente a opção `thirdParty`, repassada no `planning/save`. Use as constantes `SAT='2031-01-11'`, `SUN='2031-01-12'`, `MON='2031-01-13'`.
  - `test('OCP fim de semana: OS só de sábado aparece com 0 HH e vai toda para Extra')`:
    - OS OCP com 4 h × 1 Artífice só em `SAT`;
    - o card existe, `staff.hh===0`, `demandHh===4`, `extraHh===4`, `over===true`, e o card tem `exceeds===true`.
  - `test('OCP sexta a segunda pula o fim de semana; com HH ajustado no sábado, aparece no sábado')`:
    - OS OCP `FRI`(2031-01-10)–`MON` não aparece em `SAT`;
    - depois de `d1Mutate('planning/d1/staff',{bar:'ocp',day:SAT,hh:8},ocpPlanner)` aparece em `SAT` com `staff.hh===8`;
    - em `SUN` continua ausente.
  - `test('ajuste do HH num dia útil muda só o HH, não as OS do dia')`:
    - num dia útil, as OS do card antes e depois do ajuste são as mesmas (mesmos `planId`);
    - `staff.hh` passa ao valor ajustado.
  - `test('executada por terceiros: selo, 0 HH, fora da barra de duração; equipamento continua nos recursos')`:
    - OS Equinor de terceiros com 6 h, sem equipe e com 1 equipamento (como o teste de recursos do arquivo cria);
    - card com `thirdParty===true`, `hh===0`, `hours===6`;
    - `durationTotal` do dia não soma 6;
    - `resources.equipment` tem a TAG com `hours===6`.
  - `test('consolidação: marcar terceiros muda o fingerprint')`:
    - consolidar o dia (rota que o arquivo já usa);
    - marcar a OS como terceiros por uma revisão lançada ou num rascunho do dia;
    - consolidar de novo, e a versão 2 é criada porque o conteúdo mudou (o caminho "sem mudança" do arquivo não pode disparar).
  - Os testes atuais `expediente automático...` e o de indicadores continuam passando sem alteração.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/d1.test.ts tests/day-indicators.test.ts`. Expected: os testes novos FALHAM e os antigos passam.
- [ ] **Step 3: Implement** as Interfaces acima.
  - Em `compose`, chame `openDays` uma vez com a união dos dias de todas as OS carregadas mais o próprio dia.
  - Em `d1Preview` e `dayLoad`, use o mesmo helper.
- [ ] **Step 4: Run** o mesmo comando, depois `npm test` com `TEST_DATABASE_URL`. Expected: tudo PASS.
- [ ] **Step 5: Commit** `Planejamento · OCP no fim de semana (0 HH → Extra) e terceiros no D+1`.

### Task 3: Total da duração (dias contados) e mensagem acima de 24 h

**Files:**
- Modify: `lib/d1.ts`. Nova rota GET `planning/d1/days` em `d1Get`, com a mesma permissão de leitura do D+1 (`viewer`).
- Modify: `lib/planning.ts:742-748`. Mensagem de `estimatedOf` acima de 24 h.
- Test: `tests/d1.test.ts`, `tests/planning.test.ts`

**Interfaces:**
- Consumes: `openDays` (Task 2).
- Produces:
  - `GET planning/d1/days?bar=<equinor|ocp>&start=<AAAA-MM-DD>&end=<AAAA-MM-DD>` responde `{days:string[], count:number}`.
  - `days` são os dias do período com expediente na barra. Se nenhum tiver, são todos os dias do período.
  - Período invertido ou maior que 366 dias dá erro 400.

- [ ] **Step 1: Write the failing tests**
  - `tests/d1.test.ts`, `test('dias contados da duração: OCP seg–sex; período só de fim de semana conta o fim de semana; ajuste conta')`:
    - OCP `2031-01-10`–`2031-01-13` dá `count===2` (sexta e segunda);
    - OCP `SAT`–`SUN` dá `count===2`;
    - depois de ajustar HH em `SAT`, `2031-01-10`–`2031-01-13` dá `count===3`;
    - Equinor `SAT`–`MON` dá `count===3`.
  - `tests/planning.test.ts`, `test('duração acima de 24 h explica que o campo é por dia')`: salvar com `estimatedHours:72` rejeita 400 com a mensagem casando `/por dia/`.
- [ ] **Step 2: Run** os dois arquivos. Expected: FAIL nos testes novos.
- [ ] **Step 3: Implement**
  - A rota usa `openDays` com a regra de fallback acima.
  - A mensagem de `estimatedOf` para `h>24` passa a ser exatamente `Duração estimada: este campo é por dia (de 0,25 a 24 h). Para o total da OS, divida pelos dias.` As demais faixas mantêm a mensagem atual.
- [ ] **Step 4: Run** os dois arquivos e `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Planejamento · dias contados da duração e mensagem por dia`.

### Task 4: Telas

**Files:**
- Modify: `app/planning.tsx`:
  - campo da duração (~linha 252), com rótulo, total e mensagem;
  - nova caixa "Executada por terceiros" no topo, junto da equipe;
  - `launch()` (~linha 210) deixa de exigir equipe quando a caixa está marcada;
  - `toBody` (~linha 77) envia `thirdParty`;
  - `fromPlan` (~linha 71) lê `third_party`.
- Modify: `app/d1.tsx:140-142` (selo `Terceiros` no card).
- Modify: `app/programacao/view.tsx` e `app/programacao/relatorio/page.tsx` (selo `Terceiros` onde hoje aparecem Emergencial/Sem duração).
- Test: verificação manual com o app local + `npm run build`.

**Interfaces:**
- Consumes: `planning/d1/days` (Task 3), `card.thirdParty` (Task 2), `plan.third_party` / `thirdParty` (Task 1).

- [ ] **Step 1: Implement o formulário da OS**
  - Rótulo `Duração estimada por dia (h) *`.
  - Abaixo do campo, quando há duração válida, barra (`org.bar`), início e fim: `{h} h/dia × {count} dia(s) = {h×count} h`, com `count` vindo de `planning/d1/days`. A chamada usa o mesmo debounce de 350 ms do `DayBarPreview`.
  - Valor acima de 24: mostrar a mensagem da Global Constraints com os números reais e marcar `aria-invalid`.
  - Caixa `Executada por terceiros` (checkbox do kit de UI usado no arquivo), com a dica `Não consome HH nem a barra de duração; a equipe passa a ser opcional.`
- [ ] **Step 2: Implement os selos**
  - Badge tom neutro/info `Terceiros` em `app/d1.tsx`, na TV (`view.tsx`) e no relatório PDF, sempre que `thirdParty` for verdadeiro.
  - O HH do card de terceiros aparece como `0 HH`.
- [ ] **Step 3: Verify**
  - Run `npm run build`. Expected: build sem erro de tipo.
  - Subir o app local (`npm run dev` com o Postgres local semeado pelos helpers, ou o fluxo que o projeto já usa) e conferir:
    - o formulário mostra o total ao mudar as datas;
    - acima de 24 aparece a mensagem;
    - marcar terceiros e lançar sem equipe funciona;
    - o card do D+1 mostra o selo e 0 HH.
  - Tirar um screenshot de cada tela para a entrega.
- [ ] **Step 4: Commit** `Planejamento · telas: duração por dia com total, terceiros e selos`.

### Task 5: Publicar no teste (com o ok do usuário)

- [ ] **Step 1:** Perguntar ao usuário antes de aplicar a 0037 no `nautilus_teste` e antes do push para `teste`.
- [ ] **Step 2:** Aplicar a 0037 no `nautilus_teste`, no mesmo formato da 0036:
  - `BEGIN; SET LOCAL lock_timeout='15s'; SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste;`, o conteúdo da migração, o `INSERT` em `schema_migrations` e `COMMIT`;
  - conferir a coluna com `information_schema.columns`.
- [ ] **Step 3:** `git push origin HEAD:teste` (fast-forward, sem force).
- [ ] **Step 4:** Conferir o deploy da Vercel do commit (`READY`) e uma rota GET do app.

### Task 6: Manual do Planejamento (texto)

**Files:**
- Create: `docs/manuais/planejamento.md`

- [ ] **Step 1:** Escrever o manual em português simples, com as regras de uso:
  - D+1 por dia sem horário;
  - duração por dia e total;
  - equipe da atividade e HH = duração × pessoas;
  - barras Equinor/OCP e quem planeja cada uma;
  - HH disponível (janelas, almoço, ajuste do dia);
  - fim de semana OCP (0 HH → Extra; ajuste se a equipe vier);
  - executada por terceiros;
  - ordem por arrastar;
  - selos (Emergencial, Rascunho, Sem duração, Terceiros);
  - reunião das 16h e Consolidar (PDF, versões);
  - emergencial;
  - indicadores e Excel;
  - TV e relatório.

  Use os valores da spec `2026-11-17` e da memória `.claude/memoria/projetos/planejamento-programacao-do-dia.md` (jornadas Equinor ADM 08–17 / sáb 08–12, Turno 2x2 08–20, OCP seg–sex 08–17). Seções curtas, uma regra por linha.
- [ ] **Step 2:** Commit `Docs · manual do Planejamento` e entregar o texto do manual na mensagem final ao usuário.
