# Novos alertas (bloqueado, atraso, impacto apontado) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** três tipos novos de aviso no catálogo da Entrega 3 (`equipamento_bloqueado`, `os_atraso`, `os_impacto_apontado`), com padrão por perfil, pop-up e sino, sem repetir de hora em hora.

**Architecture:** os dois avisos de ação (bloqueado, impacto apontado) nascem na transação da ação por `emitAlert`, como os outros. O atraso nasce de uma checagem curta (`runLateCheck`) que pega carona na consulta do sino (no `after()`, no máximo a cada 5 min por instância, trava consultiva) e no cron diário. Uma opção nova do `emitAlert` (`skipIfGets`) garante um pop-up por fato.

**Tech Stack:** Next.js 16.3, React 19, TypeScript, postgres.js, `node:test` com banco real (`tests/helpers.ts`, `freshDatabase`).

**Spec:** `docs/superpowers/specs/2026-12-10-novos-alertas-design.md`

## Global Constraints

- Textos, nomes de teste e comentários em português, no estilo do repositório (código denso, uma linha por regra; ver `lib/alerts.ts`).
- Nenhum dos três tipos repete: `repeats:false`. Gravidade `atencao` nos três.
- Rótulos exatos: `Equipamento bloqueado`, `Etapa ou OS em atraso`, `Impacto apontado na OS`.
- Ordem do catálogo (`ALERT_ORDER`): `nc_critica, corretiva_aberta, equipamento_bloqueado, equipamento_liberado, preventiva_atrasada, os_lancada, os_cancelada, os_impacto, os_atraso, os_impacto_apontado, abast_solicitacao, abast_agendado, estoque_minimo, doc_vencendo, doc_vencido`.
- Padrão por perfil: Gestão recebe os 3; Planejamento recebe os 3; Operação recebe `equipamento_bloqueado` e `os_atraso`; Manutenção, Abastecimento e Almoxarife não mudam.
- Erro ao gravar aviso nunca derruba a ação (o `emitAlert` já usa ponto de salvamento; não mudar isso).
- Migração nova: `db/migrations/0043_novos_alertas.sql`, com `SET LOCAL lock_timeout='15s';` no topo, idempotente (`IF NOT EXISTS`, `NOT (x = ANY(...))`).
- Não citar o identificador do modelo em commits. Commits terminam com as linhas de coautoria que o coordenador passar.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npx tsx --test tests/<arquivo>.test.ts` (Postgres local já está no ar na porta 55432). Ao fim de cada tarefa: `npm run typecheck` e `npm run lint` (o lint já tem 1 erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`; não piorar).

## Review Focus

1. **Gestão com corretiva parada:** a Gestão recebe `corretiva_aberta` ("equipamento parado") e também teria `equipamento_bloqueado`. Esperado: só o `corretiva_aberta` (teste na Tarefa 2).
2. **Impacto que pausa a OS para quem marcou só "Impacto apontado":** quem desligou `os_impacto` e ligou `os_impacto_apontado` precisa receber o apontado também no impacto que pausa (teste na Tarefa 3).
3. **OS revista depois de atrasar:** a revisão troca `os_steps.plan_step_id`; o novo fim, se também vencer, avisa de novo; se não mudar, nunca repete (teste na Tarefa 4).
4. **Estreia no teste com 23 etapas atrasadas desde 27/10:** nenhuma pode avisar; todas ficam marcadas como vistas (teste na Tarefa 4).
5. **Duas abas/instâncias rodando a checagem ao mesmo tempo:** um aviso só por etapa (teste na Tarefa 4).

---

### Task 1: Catálogo, migração 0043 e `skipIfGets`

**Files:**
- Modify: `lib/alert-types.ts` (tipo `AlertType`, `ALERT_TYPES`, `ALERT_ORDER`, `DEFAULT_PROFILE_TYPES`, `targetFor`)
- Modify: `lib/alerts.ts` (`AlertInput`, `insertAlert`; exportar `labels`, que hoje é privado em `lib/alert-jobs.ts`)
- Modify: `lib/alert-jobs.ts` (importar `labels` de `alerts.ts`)
- Create: `db/migrations/0043_novos_alertas.sql`
- Test: `tests/alert-types.test.ts` (atualizar o teste do catálogo), `tests/alerts-novos.test.ts` (novo)

**Interfaces:**
- Produces: `AlertType` com os 3 tipos novos; `AlertInput.skipIfGets?: AlertType`; `export function labels(tags:string[],max?:number):string` em `lib/alerts.ts` (padrão `max=3`, mesmo comportamento de hoje: "A, B e C"; acima de `max`, "A, B, C e mais k"); tabela `alert_step_late_seen(os_step_id text REFERENCES os_steps(id), planned_end text, alert_id text NULL, created_at text, PRIMARY KEY(os_step_id,planned_end))`.

- [ ] **Step 1: Testes que falham**
  - Em `tests/alert-types.test.ts`, o teste "catálogo: rótulos…" passa a esperar a lista de 15 rótulos na ordem dos Global Constraints e `ALERT_TYPES.os_atraso.severity==='atencao'`, `ALERT_TYPES.equipamento_bloqueado.repeats===false`.
  - Novo teste em `tests/alert-types.test.ts`: `targetFor('equipamento_bloqueado', planejadorSemOperacao, {})` → `{view:'painel'}`; `targetFor('os_atraso', operador, {os:'w1'})` → `{view:'op-os',os:'w1'}`; `targetFor('os_impacto_apontado', mantenedor, {os:'w1'})` → `null`.
  - O teste "migração 0041: tabelas e padrões por perfil" já compara `alert_profile_defaults` com `DEFAULT_PROFILE_TYPES` (ordem exata): passa a valer para os padrões novos sem mudar o teste.
  - Em `tests/alerts-novos.test.ts`: `migração 0043: tabela de etapas vistas e listas personalizadas` — `alert_step_late_seen` existe; um planejador com `alert_types=['nc_critica']` e um operador com `['nc_critica']` ganham os tipos do padrão novo do perfil ao rodar de novo os `UPDATE members` da 0043 (mesma técnica do teste da 0042 em `tests/documents-schema.test.ts:72`); lista vazia `'{}'` continua vazia; rodar duas vezes não repete.
  - Em `tests/alerts-novos.test.ts`: `emitAlert: skipIfGets tira quem também recebe o outro tipo` — gestor (recebe `corretiva_aberta`) e planejador (não recebe) ; `emitAlert(tx,{type:'equipamento_bloqueado',…,skipIfGets:'corretiva_aberta'})` → recibo só do planejador. Sem `skipIfGets`, os dois.
- [ ] **Step 2: Rodar e ver falhar** — `npx tsx --test tests/alert-types.test.ts tests/alerts-novos.test.ts` (com `TEST_DATABASE_URL`). Esperado: FAIL.
- [ ] **Step 3: Implementar**
  - `lib/alert-types.ts`: os 3 tipos (módulo `manutencao` para o bloqueado, `os` para os outros dois); `targetFor`: `equipamento_bloqueado` no mesmo `case` de `nc_critica`/`equipamento_liberado`; `os_atraso` e `os_impacto_apontado` no mesmo `case` dos `os_*`. `DEFAULT_PROFILE_TYPES` em ordem de catálogo.
  - `lib/alerts.ts`: `insertAlert` exclui do recibo normal o membro para quem `gets` vale também para `input.skipIfGets` (mesma regra: tipos efetivos, escopo e `targetFor` com os mesmos `refs`).
  - `0043`: cria a tabela; padrões com `UPDATE alert_profile_defaults SET types=ARRAY(SELECT c.t FROM unnest(ARRAY[<catálogo>]::text[]) WITH ORDINALITY c(t,o) WHERE c.t=ANY(types||ARRAY[<novos do perfil>]::text[]) ORDER BY c.o) WHERE profile=…` (um por perfil: manager, planner, operator), para o banco ficar igual a `DEFAULT_PROFILE_TYPES`; listas personalizadas não vazias dos mesmos perfis ganham os tipos novos do perfil, sem repetir (como a 0042).
- [ ] **Step 4: Rodar e ver passar** — os dois arquivos, mais `tests/documents-schema.test.ts` e `tests/alerts-config.test.ts`.
- [ ] **Step 5: Commit** — `Notificações: catálogo dos novos alertas, migração 0043 e skipIfGets`.

### Task 2: Equipamento bloqueado

**Files:**
- Modify: `lib/alerts.ts` (nova `equipmentBlocked`, ao lado de `equipmentReleased`)
- Modify: `lib/condition.ts` (`condition/open`), `lib/maintenance.ts` (`stopEquipment` e seus 3 chamadores)
- Test: `tests/alerts-novos.test.ts`

**Interfaces:**
- Consumes: `skipIfGets`, `labels` (Tarefa 1).
- Produces: `export async function equipmentBlocked(tx:Executor,a:Member,equipmentId:string,impedimentId:string,reason:string,skipIfGets?:AlertType):Promise<void>`.

- [ ] **Step 1: Testes que falham** (em `tests/alerts-novos.test.ts`, com `seedOperation` e membros gestor, planejador, operador e mantenedor):
  - `bloqueio manual avisa Planejamento, Operação e Gestão, e não quem bloqueou` — mantenedor faz `condition/open` com motivo "Pneu furado": um aviso `equipamento_bloqueado`, título `"<TAG> bloqueado"`, detalhe contém `"Pneu furado · por <nome>"`, `refs` com `equipment` e `impediment`, recibos de gestor, planejador e operador, sem o mantenedor; clique repetido (mesmo motivo) não cria outro aviso.
  - `bloqueio afeta OS lançada: o detalhe começa por "Afeta OS 0000NN (<etapa>)"` — equipamento reservado numa etapa de OS lançada com fim no futuro.
  - `corretiva com parada: Gestão fica só com "Corretiva aberta"` — corretiva em andamento com parada pela tela: o `equipamento_bloqueado` tem recibo de planejador e operador e não do gestor; o gestor tem o `corretiva_aberta`.
  - `preventiva com parada avisa bloqueado, inclusive a Gestão`.
  - `NC crítica não emite bloqueado` — checklist do equipamento com NC crítica: há `nc_critica`, não há `equipamento_bloqueado`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar**
  - `equipmentBlocked`: lê a TAG e as OS lançadas afetadas: reservas `status<>'liberada'` do equipamento com `end_at::timestamptz > now()`, do plano atual de OS `programada` ou `em_andamento` (`work_orders.current_plan_id=reservations.plan_id`), distintas por (número, nome da etapa), ordenadas por número e nome. Detalhe: `` `${afetadas?`Afeta ${labels(itens,2)} · `:''}${reason} · por ${a.name}` ``, com item `` `${osNumber(n)} (${etapa})` ``. Título `` `${tag} bloqueado` ``. `dedupeKey:'equipamento_bloqueado:'+impedimentId`, `refs:{equipment,impediment}`, `actorId:a.id`, `skipIfGets` repassado.
  - `condition/open`: chamar dentro da transação, depois da auditoria. O caminho "mesmo motivo já aberto" não chama.
  - `stopEquipment(tx,a,equipmentId,reason,ref,skipIfGets?)`: chama `equipmentBlocked` depois do INSERT. Os dois chamadores de corretiva (`openCorrective` e a corretiva da tela) passam `'corretiva_aberta'`; a preventiva não passa nada.
- [ ] **Step 4: Rodar e ver passar** — `tests/alerts-novos.test.ts`, `tests/alerts-maint.test.ts`, `tests/maintenance.test.ts`, `tests/equipment-checklist.test.ts`.
- [ ] **Step 5: Commit** — `Notificações: aviso de equipamento bloqueado`.

### Task 3: Impacto apontado na OS

**Files:**
- Modify: `lib/operation.ts` (`ops/note`/`ops/block`, logo depois do `emitAlert` de `os_impacto`)
- Test: `tests/alerts-novos.test.ts` (pode reaproveitar o `launch()` de `tests/alerts-os.test.ts`)

**Interfaces:**
- Consumes: `skipIfGets` (Tarefa 1); `orderContext` e `osNumber` já existem.

- [ ] **Step 1: Testes que falham:**
  - `impacto sem pausa avisa Planejamento e Gestão` — título `"Impacto apontado na OS 0000NN"`; detalhe `"<Título> · <SIGLA> · em aberto · Atraso de material: <descrição>"` (sem fim); com fim informado, sem "em aberto"; sem categoria, sem o "Categoria: ".
  - `impacto que pausa: quem tem os dois tipos recebe só "OS pausada por impacto"` — planejador e gestor ficam sem recibo do apontado; um operador que não é quem apontou, da mesma organização, com `alert_types=['os_impacto_apontado']`, recebe o apontado, com detalhe contendo `"pausou a OS"`.
  - `ocorrência e bloqueio de etapa não avisam impacto apontado`.
  - `atividade realizada (passado) não avisa` — apontamento de impacto via `lib/realized.ts` não grava `os_impacto_apontado`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** — para `kind==='impacto'`: `emitAlert` com `dedupeKey:'os_impacto_apontado:'+oid`, `refs:{os:wo.id,occurrence:oid}`, `orgId:wo.org_id`, `actorId:a.id`, `skipIfGets:pausesOs?'os_impacto':undefined`. Detalhe: `` `${contexto} · ${pausesOs?'pausou a OS · ':impactEnd?'':'em aberto · '}${category?category.name+': ':''}${description}` `` (o marcador vem antes da descrição para não ser cortado nos 240 caracteres). Calcular `orderContext` uma vez só quando houver aviso.
- [ ] **Step 4: Rodar e ver passar** — `tests/alerts-novos.test.ts`, `tests/alerts-os.test.ts`, `tests/execution.test.ts`.
- [ ] **Step 5: Commit** — `Notificações: aviso de impacto apontado na OS`.

### Task 4: Etapa ou OS em atraso (checagem curta)

**Files:**
- Modify: `lib/alert-jobs.ts` (novas `lateStepAlerts`, `runLateCheck`, `lateCheckIfDue`, `resetLateBrake`)
- Modify: `app/api/[...path]/route.ts` (poll do sino e cron)
- Test: `tests/alerts-late.test.ts` (novo)

**Interfaces:**
- Consumes: `emitAlert`, `orderContext`, `brShort` (`lib/alerts.ts`); `osNumber` (`lib/planning.ts`); `isDayBoundary`, `lastDay`, `dayText` (`lib/days.ts`); tabela `alert_step_late_seen` (Tarefa 1).
- Produces: `export async function runLateCheck(now?:Date):Promise<{ran:boolean;alerted:number;skipped:number}>`; `export async function lateCheckIfDue(now?:Date):Promise<void>`; `export function resetLateBrake():void` (só teste).

- [ ] **Step 1: Testes que falham** (em `tests/alerts-late.test.ts`; OS com hora como o `launch(…, hourStart)` de `tests/alerts-os.test.ts`, e `now` injetado):
  - `etapa vencida avisa uma vez` — `runLateCheck(fim+1min)`: um `os_atraso`, título `"Etapa “Preparação” da OS 0000NN em atraso"`, detalhe `"<Título> · <SIGLA> · previsto até dd/mm HH:mm · não iniciada"`, `refs.os`, recibos de planejador, operador da organização e gestor; segunda chamada não cria outro.
  - `no fim exato não é atraso` — `runLateCheck(fim)` não avisa.
  - `OS livre (etapa única) avisa como OS` — título `"OS 0000NN em atraso"`.
  - `plano por dia mostra só o dia` — fim às 00h de Brasília: detalhe com `"previsto até dd/mm"` (o último dia, sem hora).
  - `concluída, dispensada, cancelada, OS cancelada ou realizada não avisam`.
  - `estreia: atraso com mais de 24 h não avisa e fica visto` — `runLateCheck(fim+25h)`: nenhum aviso, linha em `alert_step_late_seen` com `alert_id` nulo; nova chamada também não avisa.
  - `OS revista com novo fim vencido avisa de novo` — depois do aviso, trocar o `planned_end` da etapa (ou revisar pela rota de revisão) para um fim que também vence: segundo aviso; sem mudança, nada.
  - `checagem concorrente avisa uma vez` — `Promise.all([runLateCheck(t),runLateCheck(t)])`: um aviso só e uma linha vista por etapa (não exigir qual das duas devolve `ran:false`: a segunda pode começar depois de a primeira confirmar).
  - `lateCheckIfDue respeita o intervalo de 5 min` — duas chamadas com 1 min de diferença rodam a checagem uma vez (conferir por `alerted`/linhas vistas); com 6 min, de novo.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar**
  - `runLateCheck`: numa transação, `pg_try_advisory_xact_lock(7420902)`; sem a trava, `{ran:false,…}`. Seleciona até 50 etapas `nao_iniciada|em_execucao|pausada|bloqueada` de OS `programada|em_andamento` com `origin='planejada'`, `plan_steps.planned_end` não nulo e `< now`, sem linha em `alert_step_late_seen` para (etapa, `planned_end`), do fim mais antigo para o mais novo. Para cada uma: fim há mais de 24 h → grava visto com `alert_id` nulo; senão `emitAlert` (`dedupeKey:'os_atraso:'+etapa+':'+planned_end`, `orgId:wo.org_id`, `refs:{os}`, sem `actorId`) e grava visto com o id. `null` do `emitAlert`: se a chave já existe em `alerts`, grava visto com aquele id; senão lança erro (a rodada desfaz).
  - OS livre = `activity_types.system=1` (mesma regra do `free` em `lib/planning.ts:65`). Fim no detalhe: `isDayBoundary` → `dayText(lastDay(fim)).slice(0,5)`; senão `brShort(fim)`. Situação: `não iniciada`, `em execução`, `pausada`, `bloqueada`.
  - `lateCheckIfDue`: no máximo a cada 5 min por instância (memória), freio de 10 min depois de falha, erro só no log (`[alertas] checagem de atraso falhou:`), como `sweepIfDue`.
  - Rota: no `alerts/poll`, `after(async()=>{await sweepIfDue();await lateCheckIfDue();})`; no `cron/notifications`, `runLateCheck()` independente das outras duas, com `'atraso'` na lista de falhas.
- [ ] **Step 4: Rodar e ver passar** — `tests/alerts-late.test.ts`, `tests/alerts-sweep.test.ts`, `tests/alerts-remind.test.ts`.
- [ ] **Step 5: Commit** — `Notificações: aviso de etapa ou OS em atraso`.

### Task 5: Telas e suíte inteira

**Files:**
- Modify: `scripts/ui/seed-alerts.ts` (o modo `base` grava também um aviso de cada tipo novo para o primeiro gestor)

- [ ] **Step 1:** Suíte inteira: `TEST_DATABASE_URL=… npm test`, `npm run typecheck`, `npm run lint`. Esperado: tudo verde fora a flake conhecida (`tests/finance.test.ts` "banco: uso não é apagado…", `tests/maintenance-base.test.ts:152`) e o lint antigo.
- [ ] **Step 2:** Banco de telas `nautilus_ui` (receita em `.claude/memoria/projetos/manutencao.md`, "Banco local de telas"), `npm run build`, `next start -p 3137`, semente com `seed-alerts.ts base`.
- [ ] **Step 3:** Conferir em 320, 390, 820 e 1280: o cadastro do usuário com "Notificações por perfil" (os 3 tipos novos nos grupos Manutenção e OS; `scripts/ui/check-cadastro.cjs`) e o sino/pop-up com os avisos novos (`check-telas.cjs --alerts --reset`). Capturas em `/mnt/project-files/notificacoes/telas/novos/`.
- [ ] **Step 4: Commit** — `Notificações: semente de telas com os novos alertas`.
