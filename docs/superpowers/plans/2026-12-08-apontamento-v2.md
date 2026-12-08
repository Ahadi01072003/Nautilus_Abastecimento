# Apontamento v2 · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tela de apontamento da OS com linha do tempo de marcadores (contador ao vivo, 3 pontos na OS sem fluxo), faixa de ações, barra fixa e formulário rápido no celular, e impacto que pausa a OS inteira e a retoma ao ser finalizado.

**Architecture:** A regra do marcador continua pura em `lib/step-marker.ts`. O impacto que pausa a OS é uma marca nova no apontamento (`occurrences.pauses_os`, migração 0038). As pausas que ele causa são eventos `pausa` com `detail.impact = <id do impacto>`, e a retomada automática procura as etapas pausadas cujo trecho aberto começou num desses eventos. A tela evolui `app/execution.tsx`. As peças novas (faixa, barra, aviso de pausa, campos do apontamento) ficam em arquivos próprios.

**Tech Stack:** Next.js 16.3 (ler `node_modules/next/dist/docs/` antes de mexer em telas), React 19, TypeScript, postgres.js (`db().first/all/run/tx`), node:test + tsx com Postgres local, Playwright já instalado (`require('playwright')`).

**Spec:** `docs/superpowers/specs/2026-12-08-apontamento-v2-design.md`. Contexto: `docs/superpowers/specs/2026-12-04-linha-do-tempo-os-design.md`.

## Global Constraints

- Tudo em português nas telas, nas mensagens e nos commits.
- A regra do celular vale abaixo de 760 px: `@media (max-width:759px)`. Tablet: de 760 a 1279 px. Computador: 1280 px ou mais.
- No celular, os toques têm pelo menos 44 × 44 px. Nenhuma largura de 320 px para cima pode ter rolagem lateral da página.
- Larguras verificadas: 320, 360, 390, 414, 768, 820, 1024, 1180, 1280, 1440 e 1920 px.
- Horários sempre em `America/Sao_Paulo`.
- Durações: a função `span` de `lib/step-marker.ts`. Ela não muda.
- Textos fixos (exatos):
  - `Este impacto pausa a OS?`
  - `OS pausada por impacto · <categoria> · desde <HH:MM>`
  - `Finalizar impacto`
  - `OS pausada por impacto: finalize o impacto para retomar.`
  - `Sem etapa · escolha na linha do tempo`
  - `Apontamento tardio`
  - `Impacto: <categoria>` (motivo gravado na pausa)
  - `Pausada por impacto` e `Retomada ao finalizar o impacto` (histórico)
- Sem dependência nova no `package.json`. O bottom sheet usa `components/ui/sheet.tsx` (`side="bottom"`).
- Migração nova: `db/migrations/0038_impacto_pausa_os.sql`. Ela começa com `SET LOCAL lock_timeout='15s';` e termina com o bloco que fixa o `search_path` das funções `nautilus_%`, copiado de `0037_planejamento_terceiros.sql`.
- Testes:
  - um arquivo: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/<arquivo>.test.ts`;
  - a suíte toda: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`, que tem que ficar verde;
  - falha intermitente conhecida, que não é desta entrega: `tests/finance.test.ts` "banco: uso não é apagado…";
  - também precisam passar: `npm run typecheck` e `npm run lint`.
- Postgres local:
  - se não estiver no ar, suba com `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/nautilus-test -o '-p 55432' -l /tmp/pg-nautilus.log start -w"`;
  - o banco `postgres` é só da suíte de testes;
  - as telas usam o banco `nautilus_ui`.
- Commits terminam com:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01PNBgLJZmtVoD1kz7FadVGt
  ```
  Nunca citar o identificador do modelo.
- O banco de teste (`nautilus_teste`) e o push para o ramo `teste` só acontecem com o ok do usuário (Task 7).

## Review Focus

1. **Hora do impacto antes do trecho de execução atual da etapa** (a etapa foi retomada depois da hora informada): a pausa começa no início do trecho atual. Nenhum trecho fechado muda. Teste em Task 2.
2. **Dois impactos que pausam a OS abertos:** finalizar o primeiro deixa tudo pausado; finalizar o segundo retoma tudo. Teste em Task 2.
3. **Retomada barrada ao finalizar** (impedimento de equipamento aberto durante a pausa): o impacto fecha, a etapa fica pausada e a mensagem diz qual etapa e por quê. Teste em Task 2.
4. **Toque duplo** (mesmo `operationKey` ou o mesmo impacto finalizado duas vezes): não pausa nem retoma duas vezes. Teste em Task 2.
5. **Nome de etapa longo (60+ caracteres) no celular de 320 px:** não há rolagem lateral, o nome quebra sem cortar e a barra fixa não cobre o fim da página. Coberto pela checagem automática da Task 3, que as Tasks 5 e 6 rodam.

---

### Task 1: Regras do marcador v2 e os 3 pontos da OS sem fluxo

**Files:**
- Modify: `lib/step-marker.ts`
- Test: `tests/step-marker.test.ts` (as expectativas antigas de cor mudam; reescreva o que a nova tabela contradiz)

**Interfaces:**
- Produces:
  - `export type CounterTone='gray'|'yellow'|'red'|'green'`
  - `export type Marker={tone:MarkerTone,icon:MarkerIcon,state:string,text:string,textTone:'muted'|'ok'|'late'|'run',counter:{text:string,tone:CounterTone}|null}`
  - `MarkerTone` e `MarkerIcon` não mudam.
  - `export type FreeStep=MarkerStep&{actual_start?:string|null,effective_ms:number}`
  - `export function freeMarkers(s:FreeStep,deadline:string|null,now:number):{inicio:Marker,execucao:Marker,fim:Marker}`
  - `markerOf(s:MarkerStep,now:number):Marker`: mesma assinatura, regras novas.

- [ ] **Step 1: Write the failing tests** em `tests/step-marker.test.ts`. Use `NOW=Date.UTC(2033,4,10,12)` e o `at(min)` que já existem. Os casos:
  - `não iniciada antes do início: cinza, contador "em"`: `planned_start:at(300)`, `planned_end:at(600)` → `tone 'gray'`, `text 'Começa em 5h00'`, `textTone 'muted'`, `counter {text:'em 5h00',tone:'gray'}`.
  - `não iniciada atrasada: marcador cinza, texto e contador vermelhos`: `planned_start:at(-40)` → `tone 'gray'`, `textTone 'late'`, `text 'Deveria ter começado há 40 min'`, `counter {text:'+40 min',tone:'red'}`.
  - `em execução no prazo: amarelo, contador negativo`: `planned_end:at(220)` → `tone 'yellow'`, `text 'Em andamento · faltam 3h40 para atrasar'`, `textTone 'run'`, `counter {text:'−3h40',tone:'yellow'}`. O sinal é U+2212.
  - `em execução atrasada continua amarela`: `planned_end:at(-130)` → `tone 'yellow'`, `textTone 'late'`, `text 'Em andamento · atrasada há 2h10'`, `counter {text:'+2h10',tone:'red'}`.
  - `pausada atrasada: amarela com pausa`: `status 'pausada'`, `openSince:at(-25)`, `planned_end:at(-5)` → `tone 'yellow'`, `icon 'pause'`, `text 'Pausada há 25 min · atrasada há 5 min'`, `counter {text:'+5 min',tone:'red'}`.
  - `concluída adiantada: verde, seta para cima`: `actual_end:at(-35)`, `planned_end:at(0)` → `tone 'green'`, `text 'Concluída 35 min adiantada'`, `textTone 'ok'`, `counter {text:'35 min ↑',tone:'green'}`.
  - `concluída no prazo`: diferença de 30 s → `text 'Concluída no prazo'`, `counter {text:'no prazo',tone:'green'}`.
  - `concluída com atraso: marcador vermelho`: `actual_end:at(0)`, `planned_end:at(-80)` → `tone 'red'`, `icon 'check'`, `text 'Concluída com 1h20 de atraso'`, `textTone 'late'`, `counter {text:'+1h20',tone:'red'}`.
  - `dispensada: tracejado com traço` → `tone 'void'`, `counter {text:'—',tone:'gray'}`.
  - `sem horário planejado: sem contador`:
    - `nao_iniciada` sem `planned_start` → `text 'Sem horário planejado'`, `counter null`;
    - `em_execucao` sem `planned_end` → `counter null`;
    - `concluida` sem `actual_end` → `counter null`.
  - `sem fluxo, não iniciada: 3 pontos`: `freeMarkers({status:'nao_iniciada',planned_start:at(300),planned_end:'2033-12-11T03:00:00.000Z',effective_ms:0},'2033-12-11T03:00:00.000Z',NOW)`:
    - `inicio` igual a `markerOf` da não iniciada;
    - `execucao` → `{tone:'gray',icon:'clock',text:'Aguardando início',counter:null}`;
    - `fim` → `{tone:'gray',icon:'clock',text:'Prazo 11/12 00:00',counter:null}`.
  - `sem fluxo, em execução`: `actual_start:'2033-05-10T11:12:00.000Z'` →
    - `inicio` → `{tone:'green',icon:'check',text:'Iniciada 08:12',counter:null}`;
    - `execucao` igual a `markerOf` da etapa com `planned_end=deadline`;
    - `fim` ainda `Prazo …`.
  - `sem fluxo, concluída com atraso`: `effective_ms` de 380 min e `actual_end` 80 min depois do `deadline` →
    - `execucao` → `{tone:'green',icon:'check',text:'Executada em 6h20'}`;
    - `fim` → `tone 'red'` com `text 'Concluída com 1h20 de atraso'`.
  - `sem fluxo, cancelada antes de começar`: os 3 com `tone 'void'`.

- [ ] **Step 2: Run** `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/step-marker.test.ts`. Expected: FAIL nos casos novos (`counter` indefinido, cor vermelha onde agora é amarela).

- [ ] **Step 3: Implement** em `lib/step-marker.ts`, seguindo a tabela "Regras do marcador" do spec.
  - Não iniciada e em execução nunca ficam com `tone 'red'`. Só a concluída com atraso fica.
  - O cadeado da etapa não iniciada com bloqueio aberto (`blocked`) continua como hoje.
  - `freeMarkers` segue a seção "OS sem fluxo (3 pontos)" do spec.
  - `Iniciada HH:MM` e `Prazo DD/MM HH:MM` saem de `Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',…})`.
  - O ponto `fim` concluído é `markerOf({status:'concluida',planned_end:deadline,actual_end})`.
  - Atualize o comentário do topo do arquivo, que hoje diz que a concluída com atraso fica verde.

- [ ] **Step 4: Run** o mesmo comando, depois `npm run typecheck`. Expected: PASS nos testes.
  - Se o typecheck acusar `counter` faltando em `app/`, deixe esses erros para a Task 3. Hoje só `markerOf` gera `Marker`, então não deve haver erro.

- [ ] **Step 5: Commit** `feat(operação): marcador v2 com contador e os 3 pontos da OS sem fluxo`.

---

### Task 2: Impacto que pausa a OS (banco e servidor)

**Files:**
- Create: `db/migrations/0038_impacto_pausa_os.sql`
- Modify: `lib/operation.ts`
- Test: `tests/execution.test.ts`. O teste `impacto que bloqueia: …` (linhas ~165-192) é substituído, como descrito no Step 1.

**Interfaces:**
- Produces (API):
  - `ops/note` aceita `pausesOs?:boolean`.
  - `ops/note` com `kind:'impacto'` e `blocking:true` passa a ser recusado com 400.
  - Novo caminho `ops/impact/finish` com o corpo `{operationKey:string,id:string,resolution?:string}`, que devolve `{ok:true,message:string}`.
  - `orderDetail` continua igual. `occurrences` já vem com `o.*`, então traz `pauses_os`.
- Produces (banco):
  - `occurrences.pauses_os smallint NOT NULL DEFAULT 0 CHECK (pauses_os IN (0,1))`.
  - Eventos `pausa` gerados por impacto têm `detail = {reason:'Impacto: <categoria>', impact:<id do impacto>}`.
  - Eventos `retomada` automáticos têm `detail = {impact:<id do impacto finalizado>}`.
- Funções internas em `lib/operation.ts`:
  - `openPausingImpacts(tx:Executor,workOrderId:string):Promise<Row[]>`;
  - `resumeBlocker(tx:Executor,s:Row):Promise<string|null>`, extraída das verificações de hoje do `ops/resume` (bloqueio aberto e impedimento de equipamento). Devolve a mensagem de hoje ou `null`;
  - `finishPausingImpact(tx:Executor,a:Actor,wo:Row,o:Row,resolution:string|null,t:string):Promise<{ok:true,message:string}>`.

- [ ] **Step 1: Write the failing tests** em `tests/execution.test.ts`, com os helpers que já existem (`launch`, `fill`, `step`, `detail`, `ops`, `rejects`, `pgRejects`, `catImpact`). Use dias novos de `launch` que nenhum outro teste usa. Comece cada OS completando o `CK-ATV` e iniciando `prep-0001` e `insp-0001`, que não dependem de nada.
  - `impacto não bloqueia mais a etapa: a pergunta é se pausa a OS`:
    - `ops('note',{kind:'impacto',blocking:true,…})` → `rejects(…,400,/pausa a OS/)`;
    - um impacto com `blocking=1` antigo, inserido por SQL numa etapa bloqueada (status `bloqueada` e trecho `interrompido` aberto, também por SQL), ainda fecha com `ops/resolve` + `ops/resume`, como hoje.
  - `impacto que pausa a OS: pausa as etapas em execução desde a hora informada`:
    - sem categoria → 400 `/categoria/`;
    - com `impactEnd` → 400 `/Finalizar impacto/`;
    - `occurredAt` = alguns ms depois do início de `prep` e antes de agora.
    - Depois do registro:
      - `prep` e `insp` ficam `pausada`;
      - o trecho `ativo` de `prep` fecha em `occurredAt` e o `interrompido` abre em `occurredAt`;
      - `occurrences.pauses_os=1`, `impact_start=occurredAt`, `status='aberto'`;
      - 2 eventos `pausa` com `detail.impact` igual ao id do impacto e `detail.reason` igual a `'Impacto: Atraso de material'`;
      - a mensagem contém `/2 etapa/`.
  - `pausa por impacto não muda trecho fechado`: retome `prep` com `pause` + `resume`, depois registre o impacto com `occurredAt` 1 h no passado. A pausa de `prep` começa no `start_at` do trecho ativo atual, e os trechos fechados antes continuam iguais.
  - `com a OS pausada por impacto, Iniciar e Retomar são recusados`:
    - `ops('resume',{stepId:prep})` → 409 `/OS pausada por impacto/`;
    - `ops('start',{stepId:move})` → 409 `/OS pausada por impacto/`. Essa verificação vem antes dos pré-requisitos.
  - `finalizar o impacto retoma só as etapas que ele pausou`:
    - `insp` foi pausada à mão antes do impacto e `prep` foi pausada pelo impacto;
    - `ops('impact/finish',{id})` sem `resolution`;
    - resultado:
      - `prep` fica `em_execucao` e `insp` continua `pausada`;
      - o impacto fica `resolvido`, com `impact_end` e `resolved_at` iguais, e `resolution` null;
      - há um evento `retomada` com `detail.impact`;
      - a mensagem contém `/1 etapa\(s\) retomada/`.
  - `dois impactos que pausam: a OS só volta ao finalizar o último`:
    - o segundo `note` com `pausesOs:true` é aceito sem etapa em execução, porque a OS já está pausada;
    - finalizar o primeiro → as duas etapas continuam `pausada`, mensagem `/continua pausada/`;
    - finalizar o segundo → as duas ficam `em_execucao`.
  - `impacto que pausa exige etapa em execução ou OS já pausada`: numa OS lançada sem nada iniciado → 409 `/Nenhuma etapa em execução/`.
  - `retomada barrada ao finalizar: a etapa fica pausada e a mensagem diz por quê`:
    - abra um impedimento no equipamento de `insp` durante a pausa, com o mesmo caminho que o teste de NC/condição já usa;
    - finalizar → o impacto fica `resolvido`, `insp` continua `pausada` e a mensagem casa com `/Inspeção/` e `/continua pausada/`.
  - `ops/resolve num impacto que pausa também retoma`: `ops('resolve',{id,resolution:'ok'})` tem o mesmo efeito de `impact/finish`. O `impactEnd` enviado é ignorado e vale agora.
  - `toque duplo não duplica`:
    - o mesmo `operationKey` no `note` com `pausesOs` duas vezes → `repeated:true`, com só 1 evento `pausa` por etapa;
    - `impact/finish` duas vezes → o segundo devolve `repeated:true`, com só 1 `retomada` por etapa.
  - `pauses_os não pode ser alterado`: `pgRejects(db.run("UPDATE occurrences SET status='resolvido',resolved_at=?,pauses_os=0 WHERE id=?",…),/não pode ser alterado/)`.

- [ ] **Step 2: Run** `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/execution.test.ts`. Expected: FAIL nos testes novos (coluna inexistente, caminho `ops/impact/finish` desconhecido).

- [ ] **Step 3: Migration** `0038_impacto_pausa_os.sql`:
  - `ALTER TABLE occurrences ADD COLUMN IF NOT EXISTS pauses_os smallint NOT NULL DEFAULT 0 CHECK (pauses_os IN (0,1));`
  - `CREATE OR REPLACE FUNCTION nautilus_occurrence_guard()` com o mesmo corpo de `0008_operacao.sql:74-82` mais `OR NEW.pauses_os <> OLD.pauses_os`;
  - o bloco final do `search_path`.

- [ ] **Step 4: Implement** em `lib/operation.ts`:
  - **`ops/note`:**
    - `kind==='impacto' && b.blocking===true` → `AppError('Impacto não bloqueia mais a etapa: responda se ele pausa a OS.')`;
    - `pausesOs` só vale para `impacto` e exige:
      - categoria (`'Escolha a categoria do impacto que pausa a OS.'`);
      - sem `impactEnd` (`'Impacto que pausa a OS termina em "Finalizar impacto": deixe o fim em branco.'`);
      - OS `em_andamento`;
      - pelo menos uma etapa `em_execucao` ou outro impacto que pausa aberto. Se não houver: 409 `'Nenhuma etapa em execução: o impacto não tem o que pausar.'`;
    - grava `pauses_os=1`;
    - trava as etapas `em_execucao` da OS (`FOR UPDATE`) e, para cada uma:
      - `inicio = max(occurred, start_at do trecho aberto)`;
      - grava o evento `pausa` com a chave `impact-pause:<oid>:<stepId>`, `occurredAt=inicio` e o `detail` da interface;
      - `closeInterval`/`openInterval('interrompido')` em `inicio`;
      - status `pausada`;
    - mensagem: com etapas pausadas, `` `OS pausada por impacto: ${n} etapa(s) pausada(s).` ``; sem nenhuma, `'Impacto registrado. A OS continua pausada.'`;
    - auditoria: `'Operação: impacto que pausa a OS registrado'`.
  - **`ops/impact/finish`:**
    - tratado antes do ramo que exige `stepId`, como `ops/resolve`, e também fora da checagem de `repeated()`;
    - trava o apontamento e a OS;
    - impacto já `resolvido` → `{ok:true,repeated:true}`;
    - se não for um impacto com `pauses_os=1` → 409;
    - depois chama `finishPausingImpact` com `resolution = text(b.resolution,1200)||null`.
  - **`finishPausingImpact`:**
    - resolve o impacto com `impact_end=t`;
    - se ainda houver outro impacto que pausa aberto → `'Impacto finalizado. A OS continua pausada por outro impacto.'`;
    - senão, seleciona as etapas `pausada` da OS cujo trecho aberto começou num evento com `detail->>'impact'` não nulo. Para cada uma:
      - se `resumeBlocker` devolver motivo, a etapa fica pausada e o motivo entra na mensagem como `` `Etapa “${nome}” continua pausada: ${motivo}` ``;
      - senão, grava o evento `retomada` com a chave `impact-resume:<oid>:<stepId>` e `detail {impact:oid}`, fecha o trecho em `t`, abre um `ativo` em `t` e põe o status `em_execucao`;
    - mensagem base: `` `Impacto finalizado. ${n} etapa(s) retomada(s).` ``;
    - auditoria: `'Operação: impacto finalizado'`.
  - **`ops/resolve`:** se o apontamento tiver `pauses_os=1`, exige `resolution` como hoje e delega a `finishPausingImpact`.
  - **`ops/start` e `ops/resume`:** com `openPausingImpacts(...)` não vazio → 409 `'OS pausada por impacto: finalize o impacto para retomar.'`. A checagem vem antes das demais.
  - **`ops/resume`:** passa a usar `resumeBlocker`. As mensagens não mudam.

- [ ] **Step 5: Run** o arquivo, depois a suíte inteira, `npm run typecheck` e `npm run lint`. Expected: tudo PASS, salvo o flake conhecido.

- [ ] **Step 6: Commit** `feat(operação): impacto que pausa a OS e retoma ao ser finalizado (migração 0038)`.

---

### Task 3: Linha do tempo v2, cenários de tela e checagem automática

**Files:**
- Modify: `app/step-timeline.tsx`, `app/execution.tsx` (só a montagem de `timeline`), `app/sonar.css` (bloco `.stl`)
- Create:
  - `scripts/ui/seed-apontamento.ts`: cenários no banco `nautilus_ui`, só para desenvolvimento;
  - `scripts/ui/check-apontamento.cjs`: checagem com Playwright.

**Interfaces:**
- Consumes: `Marker`, `markerOf` e `freeMarkers` (Task 1); `pauses_os` e `ops/note` com `pausesOs` (Task 2), usados pelo seed.
- Produces:
  - `export type TimelineStep={key:string,id:string,name:string,done:boolean,marker:Marker}`. `key` é único na lista. Na OS sem fluxo, os 3 pontos têm o mesmo `id` (o da etapa única) e os nomes `Início`, `Execução` e `Fim`.
  - `StepTimeline({steps,selected,onSelect})`: mesmas props. `selected` é o id da etapa, e todos os pontos com esse `id` ficam `aria-pressed`.
  - `node scripts/ui/check-apontamento.cjs --base <url> --user <u> --pass <p> --scenarios <json> --out <dir> [--widths 320,360,…]`:
    - sai com código ≠ 0 se alguma checagem falhar;
    - grava `report.json` e um PNG por cenário × largura em `--out`.
  - `DATABASE_URL=postgres://postgres@127.0.0.1:55432/nautilus_ui npx tsx scripts/ui/seed-apontamento.ts`:
    - imprime um JSON `{<cenário>: <workOrderId>}`;
    - cada execução cria um conjunto novo de OS.

- [ ] **Step 1: Timeline.** Em `app/execution.tsx`, monte `TimelineStep[]`:
  - **OS com fluxo:** um item por etapa, com `done` para `concluida` ou `dispensada`;
  - **OS sem fluxo** (`plan.free`): 3 itens de `freeMarkers`:
    - `deadline = order.planned_end`;
    - `effective_ms` = soma dos trechos `ativo`;
    - `done`: Início quando iniciada, Execução e Fim quando concluída.
  Em `app/step-timeline.tsx` e `.stl`:
  - **Contador:** pílula mono `.stl-count.c-<tone>`, presa à base do marcador. Não aparece com `counter:null`.
  - **Linha de ligação:** preenchida até o último item `done` contíguo, com `var(--accent-ink)` no lugar do verde.
  - **Legenda:** Não iniciada (cinza), Em andamento (amarelo), Concluída (verde), Concluída com atraso (vermelho), Pausada (ícone), Bloqueada (ícone) e `Texto vermelho = atrasada`.
  - **Layout:**
    - abaixo de 760 px, sempre vertical;
    - acima disso, calcule `porFileira = floor((largura-48)/130)`;
    - com `porFileira < 2`, vertical;
    - senão, `fileiras = ceil(n/porFileira)` e `colunas = ceil(n/fileiras)`. Com 8 etapas no tablet, ficam 2 × 4;
    - na quebra, a linha desce pela borda até a fileira seguinte, e cada fileira lê da esquerda para a direita;
    - não há rolagem lateral, e o nome quebra sem cortar.

- [ ] **Step 2: Seed.** `scripts/ui/seed-apontamento.ts` importa as funções de `lib/` (as mesmas usadas pelos testes: `flowsMutate`, `planningMutate`, `operationMutate`). Ele age como o primeiro membro `manager` do banco e pode ajustar `plan_steps.planned_start/planned_end` por SQL para pôr datas no passado (o banco é só de desenvolvimento). Cenários:
  - `oito`: 8 etapas, uma em cada estado:
    - concluída adiantada;
    - concluída com atraso;
    - em execução no prazo;
    - em execução atrasada;
    - pausada;
    - não iniciada atrasada;
    - não iniciada futura;
    - dispensada;
  - `cinco-nomes-longos`: 5 etapas com nomes de 60 a 70 caracteres;
  - `uma`: 1 etapa em execução;
  - `sem-fluxo-nao-iniciada`, `sem-fluxo-andamento`, `sem-fluxo-concluida-atrasada`;
  - `pausada-impacto`: 2 etapas que foram pausadas por um impacto que pausa a OS, ainda aberto;
  - `concluida` e `cancelada`.

- [ ] **Step 3: Check script.** `scripts/ui/check-apontamento.cjs`:
  - **Entrada:** faz login pela tela de login (exemplo em `/tmp/claude-0/-home-user/b28e7922-2f79-557c-8935-d344ee8d7631/scratchpad/com-shots.cjs`, se existir) e abre a tela de Apontamentos (`op-os`) com `?os=<id>`.
  - **Checagens em cada cenário × largura:**
    - `scrollWidth` da página ≤ `innerWidth`;
    - `.stl-name` e `.stl-text` não estão cortados (`scrollWidth ≤ clientWidth+1`);
    - abaixo de 760 px, todo botão visível dentro de `.stl` e da barra fixa (`[data-os-bar]`, criada na Task 5; ignore se não existir) tem pelo menos 44 × 44 px;
    - com a página rolada até o fim, o último elemento do conteúdo não fica embaixo da barra fixa.
  - **Saída:** uma screenshot por combinação (`deviceScaleFactor: 1`).

- [ ] **Step 4: Verify.**
  - Prepare o banco: `DATABASE_URL=postgres://postgres@127.0.0.1:55432/nautilus_ui npm run db:migrate`. Se faltar usuário, crie com `node scripts/create-admin.mjs`.
  - Rode o seed.
  - `npm run build` e `next start` com `DATABASE_URL` do `nautilus_ui`.
  - Rode a checagem nas 11 larguras. Expected: código 0.
  - Olhe pelo menos estes PNGs:
    - `oito` em 390, 820 e 1440;
    - `sem-fluxo-concluida-atrasada` em 390;
    - `cinco-nomes-longos` em 320.
  - Pare o servidor.
  - Também precisam passar `npm run typecheck`, `npm run lint` e `tests/step-marker.test.ts`.

- [ ] **Step 5: Commit** `feat(operação): linha do tempo v2 com contador, 3 pontos sem fluxo e quebra em fileiras`.

---

### Task 4: Faixa de ações, impacto que pausa e aviso de OS pausada (tablet e computador)

**Files:**
- Create:
  - `app/os-actions.tsx`: `ActionStrip` e `PauseBanner`;
  - `app/note-fields.tsx`: os campos do apontamento, para o diálogo e para o bottom sheet da Task 5.
- Modify: `app/execution.tsx`, `app/sonar.css`

**Interfaces:**
- Consumes: `TimelineStep` (Task 3); `ops/note` com `pausesOs`, `ops/impact/finish` e `pauses_os` (Task 2).
- Produces (usados pela Task 5):
  - `export type OsActs={canExecute:boolean,canPlan:boolean,busy:boolean,osPaused:boolean,orderClosed:boolean,onNote:(kind:'ocorrencia'|'impacto')=>void,onStart:()=>void,onPause:()=>void,onResume:()=>void,onFinish:()=>void,onDispense:()=>void,onFinishImpact:(id?:string)=>void}`
    - `orderClosed` vale para OS `concluida` ou `cancelada`.
  - `export function ActionStrip(p:{step:R|null,index:number,marker:Marker|null,free:boolean,acts:OsActs,startBlocked:string[]|null})`
  - `export function PauseBanner(p:{impacts:R[],canExecute:boolean,onFinish:(id:string)=>void})`
  - `export function NoteFields(p:{form:R,setForm:(f:(x:R)=>R)=>void,steps:R[],categories:(kind:string)=>{value:string,label:string}[],askPause:boolean,compact?:boolean})`
    - `askPause` = há etapa `em_execucao` ou a OS está pausada por impacto;
    - `compact` = modo bottom sheet.

- [ ] **Step 1: `ActionStrip`** substitui o quadro "Apontando" (`execution.tsx:120-134`).
  - **Cabeçalho:**
    - `Apontando · Etapa N · <nome>`;
    - na OS sem fluxo, `Apontando · <nome>`;
    - sem etapa escolhida, `Sem etapa · escolha na linha do tempo`;
    - ao lado, o texto do marcador.
  - **Botões:**
    - `Apontar` (principal);
    - `Impacto`;
    - um botão de estado: `Iniciar` se não iniciada, `Pausar` se em execução, `Retomar` se pausada ou bloqueada;
    - `Finalizar etapa`;
    - `Dispensar etapa (Planejamento)` como link, com `canPlan` e etapa não iniciada.
  - **Com `osPaused`:** `Iniciar` e `Retomar` ficam desabilitados, com o texto `OS pausada por impacto: finalize o impacto para retomar.` visível ao lado.
  - **Com `orderClosed`:** só `Apontamento tardio`.
  - **Sem `canExecute`:** sem botões.
  - **Continuam abaixo:** recursos (equipamentos e colaboradores), pré-requisitos para iniciar e bloqueios abertos. Esses avisos aparecem só com etapa escolhida.
  - A descrição da etapa continua aparecendo.
  - `Apontar` e `Impacto` funcionam sem etapa escolhida.

- [ ] **Step 2: `NoteFields` e o diálogo de apontamento.**
  - **Campos:**
    - Tipo;
    - `Etapa *`, um `Choice` com as etapas da OS, vindo preenchido com a etapa escolhida, a etapa ativa ou a primeira não iniciada, nessa ordem;
    - Descrição;
    - `Quando ocorreu (Brasília)`.
  - **No impacto:**
    - `Categoria`;
    - com `askPause`, a pergunta `Este impacto pausa a OS? *` (Não/Sim). Com Sim:
      - a categoria vira obrigatória;
      - o campo `Fim do impacto` some;
      - a dica é `Todas as etapas em execução param a partir de "Quando ocorreu". Finalize o impacto para elas voltarem.`;
    - a pergunta "bloqueia" sai.
  - **Envio:** `ops/note` com `stepId` do campo Etapa e `pausesOs`, sem `blocking`.
  - **Atalhos:** `onNote('impacto')` abre com o tipo Impacto, e `Apontar` com Ocorrência.

- [ ] **Step 3: `PauseBanner` e `Finalizar impacto`.**
  - **Aviso no topo da OS** (logo após o cabeçalho): uma linha por impacto `pauses_os=1` e `status='aberto'`, com o texto `OS pausada por impacto · <categoria> · desde <HH:MM>`. Se o impacto for de outro dia, use `desde <DD/MM HH:MM>`.
  - Cada linha tem o botão `Finalizar impacto`, que abre um diálogo:
    - título `Finalizar impacto`;
    - textarea opcional `Solução (opcional)`;
    - `Confirmar`, que envia `ops/impact/finish`.
  - **Na lista de apontamentos:** o impacto que pausa mostra o selo `Pausa a OS`, e o botão dele é `Finalizar impacto`, não `Registrar solução`.
  - **Histórico:**
    - `pausa` com `detail.impact` aparece como `Pausada por impacto`;
    - `retomada` com `detail.impact` aparece como `Retomada ao finalizar o impacto`.
  - **Textos a atualizar:**
    - no painel escuro, "Um impacto pode bloquear a etapa." vira `Um impacto pode pausar a OS inteira.`;
    - a descrição do Empty da lista passa a falar em pausa, não em bloqueio.

- [ ] **Step 4: Verify.**
  - `npm run typecheck`, `npm run lint` e a suíte.
  - Rode a checagem da Task 3 nas larguras de 768 a 1920 (seed novo).
  - À mão, com Playwright, a 1280 px, no cenário `oito`:
    - registre um impacto que pausa;
    - confira o aviso, as etapas em amarelo com o ícone de pausa e `Retomar` desabilitado com o texto;
    - finalize o impacto;
    - confira que as etapas voltaram e que o histórico mostra os dois textos.
  - Salve as screenshots e pare o servidor.

- [ ] **Step 5: Commit** `feat(operação): faixa de ações, impacto que pausa a OS e aviso de OS pausada`.

---

### Task 5: Celular: trocar OS, ordem da tela, barra fixa e formulário rápido

**Files:**
- Modify: `app/ops-apontamentos.tsx`, `app/execution.tsx`, `app/os-actions.tsx` (adiciona `MobileBar`), `app/sonar.css`

**Interfaces:**
- Consumes: `OsActs`, `NoteFields` e `ActionStrip` (Task 4); `StepTimeline` (Task 3).
- Produces:
  - `export function MobileBar(p:{step:R|null,index:number,marker:Marker|null,free:boolean,acts:OsActs,pauseImpacts:R[]})`;
  - o elemento raiz da barra tem `data-os-bar`.

- [ ] **Step 1: Trocar OS e ordem da tela (abaixo de 760 px).**
  - **Trocar OS:** a lista de OS (`.ap-list`) sai do topo. No lugar entra um botão `Trocar OS` com o número da OS aberta, que abre a lista (os mesmos grupos, a busca e os itens) em tela cheia, com um `Sheet`. Escolher uma OS fecha o painel. Acima de 760 px, nada muda.
  - **Ordem da tela:**
    1. cabeçalho com `Trocar OS`;
    2. título e fatos da OS;
    3. aviso de OS pausada, se houver;
    4. linha do tempo vertical;
    5. faixa da etapa;
    6. abas de apontamentos;
    7. cronômetros (painel escuro);
    8. horas de uso;
    9. régua detalhada.
  - Faixa da etapa no celular: mostra cabeçalho, recursos e avisos, mas não os botões, que ficam na barra.
  - Use CSS (`order`, `display:contents` ou equivalente), sem duplicar componentes. Isso substitui hoje o `order:-1/-2` de `@media(max-width:900px)` abaixo de 760 px.

- [ ] **Step 2: `MobileBar`** fixa embaixo, com `padding-bottom: env(safe-area-inset-bottom)`, só abaixo de 760 px e só com `canExecute`.
  - **Linha 1:**
    - mini marcador, `Etapa N · Nome` e o contador;
    - sem etapa, `Sem etapa · escolha na linha do tempo`;
    - botão `⋯` (`aria-label="Mais ações"`) com um menu de `Finalizar etapa` e `Dispensar` (este só com `canPlan` e etapa não iniciada). Sem item válido, o `⋯` some.
  - **Linha 2:**
    - `Apontar` (principal);
    - `Impacto`;
    - um botão de estado: `Iniciar`, `Pausar` ou `Retomar`;
    - com a OS pausada por impacto, o botão de estado vira `Finalizar impacto`. Com 1 impacto aberto, ele abre o diálogo dele. Com vários, o diálogo ganha um `Choice` dos impactos, começando pelo mais antigo.
  - **Com `orderClosed`:** só `Apontamento tardio`.
  - **Toques:** todos com pelo menos 44 px.
  - **Espaço:** a página ganha `padding-bottom` igual à altura da barra.
  - **Elementos fixos do app:** confira se o app já tem algum elemento fixo embaixo no celular (navegação). Se tiver, a barra fica acima dele.

- [ ] **Step 3: Formulário rápido.** Abaixo de 760 px, `Apontar` e `Impacto` abrem `NoteFields compact` num `Sheet side="bottom"`, no lugar do `Dialog`:
  - **Conteúdo:**
    - alça no topo;
    - tipo e etapa já preenchidos, `Quando ocorreu` com a hora atual e foco em Descrição;
    - na Ocorrência, a categoria fica atrás de um `Categoria (opcional)` recolhido;
    - no Impacto, `Categoria`, a pergunta da pausa e o fim (quando não pausa) ficam visíveis;
    - botão `Salvar` com a largura toda e pelo menos 48 px de altura.
  - **Fechar:** com Esc ou arrastando a alça mais de 80 px para baixo.
  - **Outras ações** (pausar, finalizar e as demais): continuam no `Dialog`, que no celular ocupa a largura toda.

- [ ] **Step 4: Verify.**
  - Seed novo. Rode a checagem nas 11 larguras. Expected: código 0, já com `[data-os-bar]` verificado.
  - Com Playwright a 390 px (`iPhone 13`) no cenário `oito`:
    - toque numa etapa da linha do tempo; a barra mostra a etapa;
    - toque em `Apontar`; o sheet abre com o foco em Descrição;
    - salve; o apontamento aparece na lista filtrada.
  - Depois, toque de novo no marcador para tirar a seleção. A barra mostra `Sem etapa · escolha na linha do tempo`, e `Apontar` vem com a etapa ativa preenchida.
  - Confira a 320 px os cenários `cinco-nomes-longos` e `sem-fluxo-andamento`.
  - Pare o servidor.

- [ ] **Step 5: Commit** `feat(operação): barra fixa e formulário rápido no celular, trocar OS`.

---

### Task 6: Revisão de uso em todos os cenários e tamanhos

**Files:**
- Modify: o que os achados pedirem (só nos arquivos das Tasks 3 a 5) e `scripts/ui/check-apontamento.cjs`, se faltar uma checagem.
- Create: `<workspace>/verificacao/RELATORIO.md` e as screenshots (fora do git, na pasta do plano).

**Interfaces:**
- Consumes: tudo acima.

- [ ] **Step 1: Percorrer os cenários** com Playwright, em 390 (celular), 820 (tablet) e 1440 (computador). Os da lista "Cenários de uso que o testador percorre" do spec, todos:
  - OS com 1, 5 e 8 etapas, e OS sem fluxo;
  - todos os estados da tabela;
  - selecionar e desmarcar;
  - apontar com e sem etapa escolhida;
  - impacto que pausa e que não pausa;
  - impacto com hora no passado;
  - dois impactos que pausam abertos, finalizando um e depois o outro;
  - pausar e retomar;
  - finalizar a etapa;
  - apontamento tardio;
  - usuário sem permissão de executar (crie um com só `acompanhamento`);
  - OS concluída;
  - OS cancelada.

  Para cada cenário, anote no relatório o que fez, o que esperava (citando o spec), o que viu e a screenshot.

- [ ] **Step 2: Checagem automática** nas 11 larguras com um seed novo. Expected: código 0.

- [ ] **Step 3: Corrigir** cada divergência, com teste unitário quando ela estiver em `lib/`. Depois repita os Steps 1 e 2 nos cenários afetados.

- [ ] **Step 4: Run** a suíte, `npm run typecheck` e `npm run lint`. Expected: verde.

- [ ] **Step 5: Commit** `fix(operação): ajustes da revisão de uso do apontamento v2`. Pule se não houve correção.

---

### Task 7: Publicar no teste (só com o ok do usuário)

**Files:** nenhum.

- [ ] **Step 1:** Mostre ao usuário as screenshots principais e peça o ok para os dois passos:
  - aplicar a migração 0038 no `nautilus_teste`;
  - enviar ao ramo `teste`.
- [ ] **Step 2:** Com o ok, aplique a 0038 no `nautilus_teste` pelo Supabase `execute_sql` (projeto `jmcghnptoagvjcgugzlf`):
  - o conteúdo do arquivo fica dentro de `BEGIN; SET LOCAL lock_timeout='15s'; SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste; … INSERT INTO schema_migrations(name, applied_at) VALUES ('0038_impacto_pausa_os.sql', now()); COMMIT;`;
  - confira com `SELECT column_name FROM information_schema.columns WHERE table_schema='nautilus_teste' AND table_name='occurrences' AND column_name='pauses_os'`. Expected: 1 linha.
- [ ] **Step 3:** `git fetch origin teste`, `git merge --no-edit FETCH_HEAD` se houver novidade, e depois `git push origin p1-teste:teste`. Sem force-push.
- [ ] **Step 4:** Confira o deploy da Vercel do ramo `teste` (`READY`). A rota da API sem login deve devolver 401. Avise o usuário.
