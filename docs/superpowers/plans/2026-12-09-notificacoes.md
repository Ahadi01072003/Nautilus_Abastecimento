# Notificações por perfil (Entrega 3) · Plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: superpowers:subagent-driven-development. Cada tarefa tem um implementador e um revisor com personalidades próprias, que se contestam; os revisores das tarefas de tela conferem 320/390/820/1280. Passos com caixas (`- [ ]`).

**Objetivo:** avisos por perfil (10 tipos em Manutenção, OS e Abastecimento), com pop-up no canto superior direito, sino com histórico, padrão por perfil e ajuste por pessoa no cadastro.

**Arquitetura:** cada ação grava o aviso e os destinatários na mesma transação (`emitAlert`). A tela consulta `alerts/poll` a cada 30 s com a aba visível. O servidor confere o acesso atual a cada leitura e devolve o link já resolvido para a pessoa. Uma rotina diária (cron das 08h, ou a primeira consulta depois das 08h no teste) gera o aviso das preventivas atrasadas e limpa os avisos com mais de 90 dias. Avisos com causa aberta voltam de hora em hora para quem resolve, até a causa ser resolvida (desenho 7.9, mudança de 09/12).

**Tecnologia:** Next.js 16.3 / React 19 (TypeScript), postgres.js (`lib/db.ts`, placeholders `?`), testes `node --test` com banco Postgres descartável (`tests/helpers.ts`).

**Desenho:** `docs/superpowers/specs/2026-12-09-notificacoes-design.md` (aprovado em 09/12/2026). Leia antes de cada tarefa.

## Restrições globais

- Ler o guia relevante em `node_modules/next/dist/docs/` antes de escrever código de tela ou rota (AGENTS.md).
- Estilo do repositório: arquivos compactos, comentários em português, mensagens ao usuário em português, sem novas dependências.
- Datas como texto ISO-8601 UTC; "hoje" e "08h" no fuso `America/Sao_Paulo`.
- Migração nova: `db/migrations/0041_notificacoes.sql`, idempotente (`IF NOT EXISTS`), sem mexer em dados existentes além das sementes.
- Gravidades: crítico `#bc424a`, atenção `#946113`, informação `#17627f`, ok `#277562`.
- Pop-up (mudou em 09/12, desenho 7.4): todos aparecem, um cartão por vez, 5 s cada (crítico também), contador "2 de 7", "Pular" esvazia a fila; entrada 220 ms (opacidade 0→1, translateY −12 px→0), saída 180 ms (opacidade →0, translateY −8 px); `prefers-reduced-motion`: só fade.
- Sino: 50 avisos mais recentes; selo "9+" acima de 9; guarda de 90 dias.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test` (hoje 597), `npm run typecheck`, `npm run lint` (já existem 1 erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`; não criar novos). Durante uma tarefa, rodar só os arquivos de teste dela: `node --import tsx --test --test-concurrency=1 tests/<arquivo>.test.ts`.
- Commits pequenos, terminando com as linhas de atribuição desta sessão. Nada de push para `teste`.

## Foco da revisão

1. **Cliente com escopo de organizações:** não pode receber nem ver aviso de OS (ou de NC crítica vinda de checklist de OS) de outra organização, nem depois de o escopo mudar → teste em Tarefa 2 e Tarefa 5.
2. **Acesso revogado depois do aviso:** o aviso some do sino e do contador na próxima consulta, e a contagem de não lidos bate com a lista → teste em Tarefa 2.
3. **Dois cliques, retry de rede ou duas abas:** um aviso e um recibo por pessoa; duas rotinas simultâneas rodam uma vez → testes em Tarefas 2 e 6.
4. **Liberação em lote** (concluir corretiva com vários impedimentos): um único "equipamento liberado", só quando não sobra impedimento → teste em Tarefa 4.
5. **Celular 320 px:** o cartão da fila e o painel do sino não cobrem a barra do topo nem rolam para o lado; o "X" e o "Pular" têm 44 px → conferência de tela na Tarefa 8.
6. **Lembrete repetido ou eterno:** duas abas não mostram o mesmo lembrete na mesma hora; a causa resolvida para o lembrete na consulta seguinte; item apagado ou inativo conta como resolvido → testes na Tarefa 7.

---

### Task 1 (Tarefa 1): Migração e catálogo dos tipos

**Arquivos:**
- Criar: `db/migrations/0041_notificacoes.sql`
- Criar: `lib/alert-types.ts`
- Teste: `tests/alert-types.test.ts`

**Interfaces:**
- Produz (`lib/alert-types.ts`, usado pelo servidor e pela tela; não importa `db`):
  - `type AlertType='nc_critica'|'corretiva_aberta'|'equipamento_liberado'|'preventiva_atrasada'|'os_lancada'|'os_cancelada'|'os_impacto'|'abast_solicitacao'|'abast_agendado'|'estoque_minimo'`
  - `type AlertSeverity='critico'|'atencao'|'info'|'ok'`; `type AlertModule='manutencao'|'os'|'abastecimento'`
  - `type AlertRefs={os?:string;registro?:string;equipment?:string;impediment?:string}`
  - `type AlertLink={view:string;os?:string;registro?:string}`
  - `const ALERT_TYPES:Record<AlertType,{label:string;module:AlertModule;severity:AlertSeverity}>` e `const ALERT_ORDER:AlertType[]` (ordem da tabela 7.1)
  - `const MODULE_LABEL:Record<AlertModule,string>` = Manutenção, OS, Abastecimento
  - `const DEFAULT_PROFILE_TYPES:Record<Profile,AlertType[]>` (tabela 7.2 do desenho)
  - `function targetFor(type:AlertType,a:Member,refs:AlertRefs):AlertLink|null`: `null` quando a pessoa não pode receber o tipo.
  - `function effectiveTypes(custom:string[]|null|undefined,profileDefaults:string[]):AlertType[]`
  - `function cleanTypes(value:unknown):AlertType[]|null`: `null`/`undefined` → `null`; senão uma lista sem repetição na ordem de `ALERT_ORDER`. Lança `AppError('Tipo de notificação inválido.')` se não for lista ou tiver tipo desconhecido.

**Regras de `targetFor`** (use `modules(a)`, `has`, `canPlan`, `canRecord`, `canSeeOrders` e `isManager` de `lib/permissions.ts`; o destino é a primeira tela da lista que `modules(a)` contém):

| Tipo | Pode receber se | Telas, em ordem |
|---|---|---|
| nc_critica, equipamento_liberado | `has(manutencao)` ou `has(planejamento)` ou `has(operacao)` | `man-corretivas` (com `registro` se houver) → `op-painel` → `painel` |
| corretiva_aberta | `has(manutencao)` | `man-corretivas` (com `registro`) |
| preventiva_atrasada | `has(manutencao)` | `man-painel` |
| os_lancada, os_cancelada, os_impacto | `canSeeOrders` | `op-os` (com `os`) → `plan-os` |
| abast_solicitacao | `canPlan` | `solicitacoes` |
| abast_agendado | `canRecord` | `solicitacoes` |
| estoque_minimo | `isManager` | `alertas` |

**Migração:**
- `alert_profile_defaults(profile text PRIMARY KEY, types text[] NOT NULL, updated_at text NOT NULL, updated_by text)`, com as sementes da tabela 7.2 (`ON CONFLICT DO NOTHING`).
- `members.alert_types text[]` (nulo = segue o perfil).
- `alerts(id text PRIMARY KEY, type text NOT NULL, severity text NOT NULL, title text NOT NULL, detail text NOT NULL DEFAULT '', refs jsonb NOT NULL DEFAULT '{}', org_id text, dedupe_key text NOT NULL UNIQUE, actor_id text, created_at text NOT NULL)`, com índice em `created_at`.
- `alert_receipts(alert_id text NOT NULL REFERENCES alerts(id) ON DELETE CASCADE, member_id text NOT NULL REFERENCES members(id) ON DELETE CASCADE, created_at text NOT NULL, read_at text, PRIMARY KEY(alert_id,member_id))`, com índice `(member_id, created_at DESC)`.
- `alert_sweeps(day text PRIMARY KEY, ran_at text NOT NULL)`.
- `alert_preventive_seen(plan_id text NOT NULL, cycle integer NOT NULL, created_at text NOT NULL, PRIMARY KEY(plan_id,cycle))`.

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alert-types.test.ts` (funções puras, sem banco, exceto o último):
  - `'targetFor: Mantenedor recebe NC crítica com a corretiva'`: `targetFor('nc_critica',{profile:'maintainer',capabilities:[],name:'m',id:'1'},{registro:'r1'})` → `{view:'man-corretivas',registro:'r1'}`.
  - `'targetFor: Planejador sem Operação cai no Painel central'`: perfil `planner`, sem acessos → `nc_critica` dá `{view:'painel'}`; `corretiva_aberta` dá `null`.
  - `'targetFor: OS leva aos Apontamentos ou à lista'`: `operator` → `{view:'op-os',os:'w1'}`; `planner` → `{view:'plan-os'}`; `almoxarife` → `null`.
  - `'targetFor: abastecimento segue quem agenda e quem registra'`: `planner` com `['abastecimento']` recebe `abast_solicitacao`, e sem esse acesso não recebe; `fueler` recebe `abast_agendado`; só `manager` recebe `estoque_minimo`.
  - `'effectiveTypes: personalizado vence o padrão; nulo segue o perfil'`.
  - `'cleanTypes: valida, tira repetição e ordena'`: `['os_lancada','nc_critica','nc_critica']` → `['nc_critica','os_lancada']`; `['xyz']` lança; `null` → `null`.
  - `'migração 0041: tabelas e padrões por perfil'` (com `freshDatabase`): as 5 tabelas existem, `members.alert_types` aceita nulo, e `alert_profile_defaults` do `maintainer` é igual a `DEFAULT_PROFILE_TYPES.maintainer`.
- [ ] **Passo 2: Rodar e ver falhar:** `node --import tsx --test tests/alert-types.test.ts`. Esperado: FAIL (módulo inexistente).
- [ ] **Passo 3: Criar a migração e `lib/alert-types.ts`** com as interfaces e as regras acima. As sementes do SQL devem ser iguais a `DEFAULT_PROFILE_TYPES`. O teste da migração confere isso.
- [ ] **Passo 4: Rodar e ver passar** (mesmo comando). Esperado: PASS.
- [ ] **Passo 5: Commit** `feat(notificações): migração 0041 e catálogo dos tipos por perfil`.

---

### Task 2 (Tarefa 2): Emitir, listar e marcar como lido

**Arquivos:**
- Criar: `lib/alerts.ts`
- Modificar: `app/api/[...path]/route.ts` (GET `alerts/poll` e `alerts`, POST `alerts/read`)
- Modificar: `lib/security.ts` (limite `alerts:40` por minuto)
- Teste: `tests/alerts.test.ts`

**Interfaces:**
- Consome: `ALERT_TYPES`, `targetFor`, `effectiveTypes` (Tarefa 1); `loadAccess` de `lib/permissions.ts`.
- Produz:
  - `type AlertInput={type:AlertType;dedupeKey:string;title:string;detail?:string;refs?:AlertRefs;orgId?:string|null;actorId?:string|null;at?:string}`
  - `async function emitAlert(tx:Executor,input:AlertInput):Promise<string|null>`: devolve o id, ou `null` se a `dedupe_key` já existia.
  - `type AlertItem={id:string;type:AlertType;severity:AlertSeverity;module:AlertModule;title:string;detail:string;createdAt:string;read:boolean;link:AlertLink}`
  - `type AlertFeed={unread:number;items:AlertItem[];cursor:string}`
  - `async function pollAlerts(member:Member,after:string|null):Promise<AlertFeed>`
  - `async function listAlerts(member:Member):Promise<AlertFeed>`
  - `async function markAlertsRead(member:Member,body:Row):Promise<{ok:true;unread:number}>`

**Regras:**
- **`emitAlert`:**
  1. Grava o aviso (`ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`). Título até 160 caracteres e detalhe até 240, cortados com "…". A gravidade vem do catálogo.
  2. Lê os membros ativos (`id, profile, capabilities, org_scope, alert_types`) e os padrões de `alert_profile_defaults`.
  3. Filtra em JS: tipo em `effectiveTypes`; `targetFor(type, membro com capacidades efetivas, refs) !== null`; escopo (`orgId` nulo, ou `org_scope` vazio, ou contém `orgId`); `id !== actorId`.
  4. Grava os recibos num só `INSERT` de várias linhas.
- **Leitura** (`pollAlerts`, `listAlerts`):
  - Usa `loadAccess(member)` (cadastro atual) e só os recibos dos últimos 90 dias.
  - Descarta o que hoje falha em `targetFor` ou no escopo. O `unread` conta só o que sobra.
  - O link vem de `targetFor` com as `refs`. Para `nc_critica` e `equipamento_liberado` sem `registro`, procura a corretiva com `impediment_id = refs.impediment`, numa consulta só para a página.
- **Cursor:** `"<created_at>|<alert_id>"`.
  - `pollAlerts(m, null)` não devolve itens, só `unread` e o cursor do aviso mais novo da pessoa (ou `''`).
  - Com cursor, devolve até 10 itens mais novos que ele, do mais antigo ao mais novo, e o cursor do último.
- **`listAlerts`:** os 50 mais recentes, do mais novo ao mais antigo.
- **`markAlertsRead`:** `{all:true}` ou `{ids:string[]}` (até 200). Só atualiza recibos `member_id = member.id`; o id de outra pessoa é ignorado, sem erro.
- **Rotas:**
  - `alerts/poll?after=` usa `rateLimit(member.id,'alerts')`;
  - `alerts` usa `'read'`;
  - `alerts/read` passa pelo limite de escrita geral do POST.

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alerts.test.ts`. Prepare duas organizações, Gestão, Mantenedor, Operador sem escopo, Operador com escopo `[orgA]`, Planejador e Almoxarife (como `tests/central.test.ts`). Emita com `db.tx(tx=>emitAlert(tx,…))`.
  - `'emitAlert: só quem tem o tipo e pode abrir a tela recebe'`: `corretiva_aberta` chega a Gestão e Mantenedor e não chega a Operador, Planejador e Almoxarife.
  - `'emitAlert: quem fez a ação não recebe'`: com `actorId` do Mantenedor, só a Gestão recebe.
  - `'emitAlert: escopo de organizações'`: `os_cancelada` com `orgId:orgB` não chega ao Operador com escopo `[orgA]` e chega ao sem escopo.
  - `'emitAlert: mesma chave = um aviso só'`: duas chamadas devolvem um id e depois `null`. Há 1 linha em `alerts` e 1 recibo por pessoa.
  - `'emitAlert: transação desfeita não deixa aviso'`: `db.tx` que lança depois do `emitAlert` deixa 0 linhas.
  - `'personalização: desmarcar no cadastro tira o tipo'`: `UPDATE members SET alert_types='{}'` no Mantenedor → não recebe; `NULL` → volta a receber.
  - `'leitura: acesso revogado some da lista e da contagem'`: o Operador recebe `os_lancada`; tirar `operacao` do cadastro (perfil vira `almoxarife`) faz `listAlerts` e `pollAlerts(m,null).unread` darem 0.
  - `'leitura: escopo mudado esconde aviso de outra organização'`: o Operador recebe `os_lancada` de `orgB` sem escopo; o escopo vira `[orgA]` → some.
  - `'poll: cursor devolve só o que é novo, no máximo 10'`: emite 12 depois do cursor → 10 itens em ordem, e a segunda chamada com o novo cursor traz 2.
  - `'markAlertsRead: só os da própria pessoa'`: o Operador manda o id do recibo da Gestão → o da Gestão continua não lido. `{all:true}` zera o `unread` dele.
  - `'link: NC crítica aponta a corretiva do impedimento'`: aviso com `refs:{impediment:'i1'}` e uma `maintenance_records` corretiva com `impediment_id='i1'` → o link do Mantenedor tem `registro` com o id dela.
- [ ] **Passo 2: Rodar e ver falhar:** `node --import tsx --test tests/alerts.test.ts`. Esperado: FAIL.
- [ ] **Passo 3: Implementar `lib/alerts.ts`, as rotas e o limite** conforme as regras.
- [ ] **Passo 4: Rodar e ver passar.** Rodar também `tests/alert-types.test.ts`.
- [ ] **Passo 5: Commit** `feat(notificações): emitir, listar e marcar avisos como lidos`.

---

### Task 3 (Tarefa 3): Padrões por perfil e ajuste por pessoa (servidor)

**Arquivos:**
- Modificar: `lib/alerts.ts` (padrões por perfil)
- Modificar: `lib/service.ts` (salvar usuário, ~linha 196-224)
- Modificar: `lib/registry.ts:87` (devolver `alert_types`)
- Modificar: `app/api/[...path]/route.ts` (GET e POST `alerts/profile-defaults`)
- Teste: `tests/alerts-config.test.ts`

**Interfaces:**
- Produz:
  - `async function profileDefaults():Promise<{defaults:Record<Profile,AlertType[]>;followers:Record<Profile,number>}>`: `followers` conta os ativos de cada perfil com `alert_types IS NULL`. Só a Gestão.
  - `async function saveProfileDefaults(a:Member,body:Row):Promise<{ok:true}>`: `{profile, types}`. Valida com `cleanTypes` (lista obrigatória) e `profiles`, grava `updated_at`/`updated_by` e audita `'Notificações do perfil atualizadas'` com antes e depois. Só a Gestão.
  - Salvar usuário (`mutate('members',…)`):
    - aceita `alertTypes` (lista ou `null`) via `cleanTypes`. Ausente no corpo mantém o valor atual; no usuário novo, ausente = `null`;
    - grava `members.alert_types`;
    - a auditoria de criação e de atualização inclui `alertTypes`.
  - `registryState` passa a devolver `alert_types` em cada membro e `alertDefaults` (as `defaults` acima) para a Gestão.

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alerts-config.test.ts`:
  - `'padrão do perfil: Gestão lê e muda; quem segue o perfil acompanha'`: o Mantenedor com `alert_types` nulo para de receber `corretiva_aberta` depois que a Gestão salva `{profile:'maintainer',types:['nc_critica']}`. `followers.maintainer` conta 1.
  - `'padrão do perfil: só a Gestão'`: o Planejador recebe `AppError` 403 em `saveProfileDefaults` e em `profileDefaults`.
  - `'cadastro: alertTypes personaliza, null volta ao perfil, ausente mantém'`: as três situações conferidas em `members.alert_types`.
  - `'cadastro: tipo inválido recusa'`: `alertTypes:['xyz']` → `AppError` 'Tipo de notificação inválido.'.
  - `'cadastro: auditoria registra a mudança'`: o último `audits` do usuário tem `alertTypes` no `after`.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar.**
- [ ] **Passo 4: Rodar e ver passar.** Rodar também `tests/registry.test.ts` e `tests/auth.test.ts` (o salvar usuário é compartilhado).
- [ ] **Passo 5: Commit** `feat(notificações): padrão por perfil e ajuste por pessoa no cadastro`.

---

### Task 4 (Tarefa 4): Ganchos da Manutenção

**Arquivos:**
- Modificar: `lib/operation.ts` (`criticalNcImpediment`, ~linha 447)
- Modificar: `lib/maintenance.ts` (`openCorrective` ~linha 275, `createCorrective` ~linha 314, `release` ~linha 227)
- Modificar: `lib/condition.ts` (`condition/release`, ~linha 44-60)
- Teste: `tests/alerts-maint.test.ts`

**Interfaces:**
- Consome: `emitAlert` (Tarefa 2).
- Produz: `async function equipmentReleased(tx:Executor,a:Member,equipmentId:string,impedimentId:string,reason:string):Promise<void>` em `lib/alerts.ts`:
  - conta, **na transação**, os impedimentos abertos do equipamento;
  - com zero, emite `equipamento_liberado`: chave `equipamento_liberado:<impedimentId>`, título `"<TAG> liberado"`, detalhe `"Liberado por <nome>: <motivo>"`, `refs:{equipment,impediment}`.

**Ganchos:**
- **`criticalNcImpediment`:** depois de criar o impedimento (não no caminho `repeated`), emite `nc_critica`:
  - chave `nc_critica:<impId>`;
  - título `"<TAG> impedido por NC crítica"`;
  - detalhe `"“<pergunta>” · checklist de <nome>"` mais `" · OS-…"` quando há OS;
  - `refs:{equipment,impediment}`; `orgId` = `wo.org_id` quando há OS; `actorId` = quem respondeu.
- **`openCorrective` e `createCorrective`:** emitem `corretiva_aberta`, menos quando `trigger==='nc_critica'` ou quando a corretiva já nasce concluída (`ended_at` preenchido):
  - chave `corretiva_aberta:<rid>`;
  - título `"Corretiva aberta · <TAG>"`;
  - detalhe `"<falha ou 'Falha não descrita'> · <origem> · <'equipamento parado' | 'sem parada'>"`;
  - `refs:{registro:rid,equipment}`.
- **`release`** (`lib/maintenance.ts`) **e a liberação técnica** (`lib/condition.ts`): depois do `UPDATE` que liberou (n > 0), chamam `equipmentReleased` dentro da mesma transação.
  - Na liberação técnica, mover a contagem `still` para dentro da transação (mesma resposta ao usuário).

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alerts-maint.test.ts`. Use os caminhos reais (`equipmentChecklistMutate`, `maintenanceMutate`, `conditionMutate`), como em `tests/equipment-checklist.test.ts` e `tests/maintenance-base.test.ts`.
  - `'NC crítica no checklist do equipamento: um aviso, sem aviso de corretiva'`: concluir o checklist com NC crítica gera 1 `nc_critica` e nenhum `corretiva_aberta`. O link do Mantenedor aponta a corretiva criada.
  - `'NC crítica repetida não avisa de novo'`: responder de novo a mesma pergunta com o impedimento aberto não cria aviso novo.
  - `'NC crítica de checklist de OS leva a organização da OS'`: `alerts.org_id` = organização da OS.
  - `'corretiva aberta pela tela avisa a Manutenção, não quem abriu'`.
  - `'corretiva registrada já concluída não avisa'`.
  - `'liberação técnica: avisa só quando não sobra impedimento'`: equipamento com 2 impedimentos manuais; liberar o primeiro → 0 avisos; o segundo → 1 `equipamento_liberado`.
  - `'concluir corretiva com vários impedimentos: um aviso só'`: corretiva parada mais um impedimento manual. `maint/finish` libera os dois na mesma transação → exatamente 1 `equipamento_liberado`.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar os ganchos.**
- [ ] **Passo 4: Rodar e ver passar.** Rodar também `tests/equipment-checklist.test.ts`, `tests/maintenance-base.test.ts`, `tests/maintenance.test.ts`, `tests/operation.test.ts` e `tests/checkup.test.ts`.
- [ ] **Passo 5: Commit** `feat(notificações): avisos de NC crítica, corretiva aberta e equipamento liberado`.

---

### Task 5 (Tarefa 5): Ganchos de OS e Abastecimento

**Arquivos:**
- Modificar: `lib/planning.ts` (`launchDraft`, ~linha 505)
- Modificar: `lib/cancel.ts` (`cancelOrderInTx`, ~linha 58)
- Modificar: `lib/operation.ts` (registro de ocorrência, ~linha 334)
- Modificar: `lib/service.ts` (~linhas 24, 92 e 106)
- Teste: `tests/alerts-os.test.ts`

**Ganchos** (todos com `actorId` = quem fez a ação; nas OS, `orgId` = `work_orders.org_id` e `refs:{os:<work_order_id>}`):
- **`launchDraft`:** `os_lancada`.
  - Chave `os_lancada:<wid>`; título `"<OS-nnnn> lançada"` (use `osNumber`); detalhe `"<título> · <sigla da organização> · início <dd/mm HH:mm>"` (horário de Brasília).
  - Cobre o Planejamento e o Comercial (`bookings.ts`), que chamam `launchDraft`. A revisão não passa por ele e não avisa.
- **`cancelOrderInTx`:** `os_cancelada`. Chave `os_cancelada:<w.id>`; título `"<OS-nnnn> cancelada"`; detalhe `"<título> · motivo: <motivo>"`.
- **Ocorrência com `pausesOs`:** `os_impacto`. Chave `os_impacto:<oid>`; título `"<OS-nnnn> pausada por impacto"`; detalhe `"<categoria ou 'Impacto'>: <descrição>"`.
- **Solicitação criada** (junto do `enqueue('requested')`): `abast_solicitacao`. Chave `abast_solicitacao:<id>`; título `"Nova solicitação de abastecimento"`; detalhe `"<TAG> · <combustível> · por <nome>"`.
- **Agendamento** (junto do `enqueue('scheduled')`): `abast_agendado`. Chave `abast_agendado:<id>:<versão nova>`; título `"Abastecimento agendado"`; detalhe `"<TAG> · <combustível> · <dd/mm HH:mm>"`.
- **Estoque mínimo** (junto do `enqueueMinimum`, só quando a solicitação de reposição é criada agora): `estoque_minimo`. Chave `estoque_minimo:<id da solicitação>`; título `"<combustível> no estoque mínimo"`; detalhe `"Saldo <x> <unidade> · mínimo <y> <unidade>"`.

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alerts-os.test.ts`. A preparação segue `tests/central.test.ts` (`lateOrder`) e `tests/operation.test.ts`.
  - `'OS lançada avisa o Operador da organização e não o Planejador que lançou'`: Operador sem escopo recebe; Operador com escopo de outra organização não recebe; autor não recebe; o link é `{view:'op-os',os}`.
  - `'lançar de novo (mesma chave de lançamento) não duplica'`.
  - `'OS cancelada avisa Operador e Gestão, não quem cancelou'`, com o motivo no detalhe.
  - `'impacto que pausa a OS avisa a Gestão e o Planejador; impacto sem pausa não avisa'`.
  - `'abastecimento: solicitação avisa quem agenda; agendamento avisa o Abastecedor; estoque mínimo avisa só a Gestão'`.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar os ganchos.**
- [ ] **Passo 4: Rodar e ver passar.** Rodar também `tests/planning.test.ts`, `tests/operation.test.ts`, `tests/bookings.test.ts`, `tests/portal-admin.test.ts`, `tests/execution.test.ts` e `tests/auth.test.ts`.
- [ ] **Passo 5: Commit** `feat(notificações): avisos de OS e de abastecimento`.

---

### Task 6 (Tarefa 6): Rotina diária (preventivas atrasadas e limpeza)

**Arquivos:**
- Criar: `lib/alert-jobs.ts` (rotina e, na Tarefa 7, os lembretes). Fica no topo do grafo de imports: importa `lib/alerts.ts` e `lib/maintenance.ts` e só as rotas o importam. `lib/alerts.ts` não pode importar `lib/maintenance.ts` (ciclo: maintenance já importa alerts).
- Modificar: `db/migrations/0041_notificacoes.sql` (`alert_preventive_seen.alert_id text`, nulo)
- Modificar: `app/api/[...path]/route.ts` (`cron/notifications` chama a rotina; `alerts/poll` chama `sweepIfDue` antes de ler)
- Teste: `tests/alerts-sweep.test.ts`

**Interfaces:**
- `async function runDailySweep(now?:Date):Promise<{ran:boolean;overdue:number}>`:
  - reserva o dia de Brasília em `alert_sweeps` (`INSERT … ON CONFLICT DO NOTHING RETURNING`). Se não reservou, devolve `{ran:false,overdue:0}`.
  - `preventiveRows()` de `lib/maintenance.ts`: as linhas com `status==='atrasada'` cujo `(planId, target)` não está em `alert_preventive_seen` são as novas. Grava todas como vistas, com o `alert_id` do aviso emitido (a Tarefa 7 usa isso para saber se a causa continua aberta).
  - Com pelo menos uma nova, emite um único `preventiva_atrasada`:
    - chave `preventiva_atrasada:<dia>`;
    - título `"1 preventiva atrasada"` ou `"<n> preventivas atrasadas"`;
    - detalhe com até 3 etiquetas `"ED-16-02, EG-4,5-01 e PTA-001"`, e com `" e mais <k>"` acima de 3;
    - `refs:{}`.
  - Apaga os avisos com `created_at` de mais de 90 dias (os recibos vão junto).
- `async function sweepIfDue(now?:Date):Promise<void>`: roda `runDailySweep` se a hora de Brasília for ≥ 08:00 e o dia ainda não estiver em `alert_sweeps`. Uma falha só vai para o log e nunca derruba a consulta.

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alerts-sweep.test.ts`. Use um critério por dias vencido, como em `tests/central.test.ts`.
  - `'rotina: um aviso para as atrasadas novas e nenhum no dia seguinte sem novidade'`.
  - `'rotina: roda uma vez por dia mesmo com duas chamadas simultâneas'`: `Promise.all([runDailySweep(d),runDailySweep(d)])` → só um `ran:true`.
  - `'rotina: texto com até 3 etiquetas e "e mais"'`: 5 atrasadas → detalhe termina em `" e mais 2"`.
  - `'sweepIfDue: antes das 08h de Brasília não roda'`: `new Date('2026-12-10T10:30:00Z')` (07h30) → nenhuma linha em `alert_sweeps`; `11:05Z` → roda.
  - `'limpeza: aviso de 91 dias some com os recibos'`.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar a rotina e ligar às rotas.**
- [ ] **Passo 4: Rodar e ver passar.** Rodar também `tests/central.test.ts`.
- [ ] **Passo 5: Commit** `feat(notificações): rotina diária das preventivas atrasadas e limpeza de 90 dias`.

---

### Task 7 (Tarefa 7): Lembretes até resolver a causa

**Arquivos:**
- Modificar: `db/migrations/0041_notificacoes.sql` (`alerts.resolved_at text` e `alert_receipts.shown_at text`, ambos nulos)
- Modificar: `lib/alert-types.ts` (catálogo ganha `repeats`; nova `canResolve`)
- Modificar: `lib/alerts.ts` (`emitAlert` com o recibo do autor que resolve; `pollAlerts` grava `shown_at` dos novos que devolve)
- Modificar: `lib/alert-jobs.ts` (causas, lembretes; a rotina confere as causas e a limpeza poupa causa aberta)
- Modificar: `app/api/[...path]/route.ts` (`alerts/poll` devolve também `remind`)
- Teste: `tests/alerts-remind.test.ts`

**Interfaces:**
- `ALERT_TYPES[t].repeats`: `true` para `nc_critica`, `corretiva_aberta`, `preventiva_atrasada`, `os_impacto`, `abast_solicitacao`, `estoque_minimo`; `false` para os outros quatro.
- `function canResolve(type:AlertType,a:Member):boolean` (desenho 7.9): Manutenção (`has(a,'manutencao')`) para os três da Manutenção; `has(a,'planejamento')` para `os_impacto`; `canPlan(a)` para `abast_solicitacao`; `isManager(a)` para `estoque_minimo`; `false` para quem não repete. A Gestão passa em todos pelo `has`.
- `AlertItem` ganha `reminder?:boolean` (já foi mostrado antes; o cartão diz "lembrete").
- `emitAlert`: se o tipo repete e o autor passa em `targetFor`, `canResolve` e no tipo marcado, grava também o recibo dele com `read_at` e `shown_at` = `created_at` (não aparece na hora; volta em 1 h se a causa seguir aberta).
- `pollAlerts`: os itens novos devolvidos com cursor gravam `shown_at = agora` no recibo da pessoa.
- `async function dueReminders(member:Member,now?:Date):Promise<AlertItem[]>` em `lib/alert-jobs.ts`:
  - candidatos: recibos da pessoa de tipo que repete, aviso com `resolved_at` nulo, `shown_at` nulo ou ≤ agora − 1 h, visíveis pela mesma regra do sino (acesso, escopo, tipo marcado) e com `canResolve`;
  - confere a causa dos candidatos; resolvida → `UPDATE alerts SET resolved_at` e sai da lista;
  - para cada aberto, `UPDATE alert_receipts SET shown_at=? WHERE alert_id=? AND member_id=? AND (shown_at IS NULL OR shown_at<=?) RETURNING alert_id`: só entra quem a atualização devolveu (duas abas, um lembrete);
  - `reminder` = `shown_at` anterior não nulo; ordem: crítico primeiro, depois do mais antigo ao mais novo; no máximo 20.
- `async function openCauses(ex:Executor,alerts:{id:string;type:AlertType;refs:AlertRefs}[]):Promise<Set<string>>`: os ids cuja causa continua aberta, uma consulta por tipo (`id IN`):
  - `nc_critica`: `equipment_impediments` de `refs.impediment` com `released_at IS NULL`;
  - `corretiva_aberta`: `maintenance_records` de `refs.registro` com `status='em_andamento'`;
  - `preventiva_atrasada`: alguma linha de `alert_preventive_seen` com esse `alert_id` cujo `(plan_id, cycle)` ainda está em `preventiveRows()` com `status==='atrasada'` e o mesmo marco;
  - `os_impacto`: `occurrences` de `refs.occurrence` com `pauses_os=1 AND status='aberto'`;
  - `abast_solicitacao`: `appointments` de `refs.appointment` com `status='requested'`;
  - `estoque_minimo`: `requests` de `refs.request` com `status IN ('open','purchasing','partial')`;
  - sem ref ou sem linha = resolvida.
- `async function checkOpenCauses(now?:Date):Promise<number>`: confere todos os avisos que repetem com `resolved_at` nulo e grava `resolved_at` nos resolvidos. `runDailySweep` chama antes da limpeza, e a limpeza de 90 dias passa a poupar aviso que repete com `resolved_at` nulo.
- Rota `GET alerts/poll`: `{...await pollAlerts(m,after), remind: await dueReminders(m)}`, nessa ordem (os novos já marcados não voltam como lembrete na mesma resposta).

- [ ] **Passo 1: Escrever os testes que falham** em `tests/alerts-remind.test.ts`:
  - `'lembrete: corretiva aberta volta ao Mantenedor depois de 1 h, não antes, e com reminder:true'`;
  - `'lembrete: só quem resolve — o Operador vê a NC crítica uma vez e não é lembrado; o Mantenedor é lembrado'`;
  - `'lembrete: concluir a corretiva para o lembrete e grava resolved_at'`;
  - `'causa: impacto finalizado, solicitação agendada, reposição recebida e impedimento liberado encerram cada um o seu tipo'`;
  - `'causa: preventiva feita encerra o aviso das atrasadas só quando todas as do aviso saem de atrasada'`;
  - `'lembrete: duas consultas simultâneas da mesma pessoa entregam o lembrete uma vez'` (`Promise.all`);
  - `'lembrete: o gestor que causou o estoque mínimo não recebe na hora e é lembrado depois de 1 h'`;
  - `'lembrete: OS lançada e equipamento liberado nunca voltam'`;
  - `'rotina: confere as causas e a limpeza de 90 dias poupa aviso com causa aberta'`.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar.**
- [ ] **Passo 4: Rodar e ver passar.** Rodar também `tests/alerts.test.ts`, `tests/alerts-maint.test.ts`, `tests/alerts-os.test.ts` e `tests/alerts-sweep.test.ts`.
- [ ] **Passo 5: Commit** `feat(notificações): lembrete de hora em hora até resolver a causa`.

---

### Task 8 (Tarefa 8): Sino e pop-up em fila

**Arquivos:**
- Criar: `app/alerts.tsx`, `app/alerts.css` (classes com prefixo `al-`)
- Modificar: `app/workspace.tsx`:
  - topo: troca o sino da Gestão por `<Alerts/>`;
  - `openLink`;
  - estado `registroId` lido de `?registro=`, como `planId`;
  - chave do `ModuleBoundary`.
- Modificar: `app/maintenance.tsx` (`Correctives` recebe `initialRecordId?:string|null` e abre o registro)
- Modificar: `scripts/ui/check-telas.cjs` (`--alerts`: depois de carregar, espera o sino e grava também a tela com o painel do sino aberto)

**Interfaces:**
- Consome: rotas da Tarefa 2 e o `remind` do poll (Tarefa 7); `ALERT_TYPES` e `MODULE_LABEL` (Tarefa 1).
- Produz: `export default function Alerts({onGo}:{onGo:(link:AlertLink)=>void})`. Desenha o botão do sino (na `topbar-right`) e a fila de pop-ups (`position:fixed`, um cartão por vez).

**Comportamento** (desenho 7.4, 7.5 e 7.8):
- **Consultas:**
  - ao montar: `alerts/poll` sem cursor;
  - depois, a cada 30 s com `!document.hidden`, e no `visibilitychange`;
  - erro de rede ou 429: tenta na próxima volta, sem toast de erro.
- **Fila (desenho 7.4, mudança de 09/12):** itens novos e `remind` entram numa fila e aparecem um por vez.
  - Cada cartão fica 5 s, com uma barra de tempo; pausa com mouse, foco ou dedo em cima; o crítico também sai em 5 s.
  - O crítico passa à frente dos que esperam, sem interromper o cartão da vez; o resto segue a ordem de chegada.
  - Contador "k de n" quando a rodada tem mais de um (n = enfileirados desde que a fila ficou vazia).
  - "X" (44 px) fecha o cartão da vez sem marcar como lido, e o próximo entra; Esc faz o mesmo. "Pular" (44 px) esvazia a fila; os avisos continuam no sino.
  - Itens novos são deduplicados por id (o poll repete até 60 s); lembretes só contra o que já está na fila.
  - Cartão de lembrete (`reminder:true`): "MÓDULO · lembrete · desde HH:mm" (ou "desde dd/mm HH:mm" se não for de hoje).
- **Primeira carga:** os `remind` entram na fila; se sobrarem não lidos fora deles, um cartão "Você tem N avisos não lidos" no fim da fila, que abre o sino. Aparece uma vez por sessão (`sessionStorage`, chave `al-resumo`).
- **Tocar no cartão ou na linha do sino:** `alerts/read {ids:[id]}` e depois `onGo(link)`.
- **Painel do sino:**
  - `alerts` ao abrir; "Marcar todas como lidas" (`{all:true}`); vazio com o texto do desenho;
  - selo "9+";
  - suspenso de 380 px no computador e no tablet; folha de baixo para cima abaixo de 767 px;
  - fecha ao tocar fora e com Esc, e devolve o foco ao sino.
- **Acessibilidade:** região dos pop-ups com `aria-live="polite"`, e cartão crítico com `role="alert"`.
- **`openLink`:** `os` → `openOrder(os)`; `registro` → `/?modulo=man-corretivas&registro=<id>` com `setRegistroId`; senão `navigate(view)`.

- [ ] **Passo 1: Implementar** `Alerts`, o CSS, a integração no `workspace.tsx` e o `initialRecordId` em `Correctives`.
- [ ] **Passo 2: Typecheck e lint:** `npm run typecheck && npm run lint`. Esperado: nada novo além do que já existia.
- [ ] **Passo 3: Conferir as telas.** No banco local de telas `nautilus_ui` (ver `.claude/memoria/projetos/manutencao.md`, "Banco local de telas"):
  1. aplique a 0041;
  2. emita alguns avisos para o `uiteste` (um de cada gravidade, 7 para o contador da fila, e um lembrete vencido);
  3. `npm run build && npx next start -p 3137`;
  4. `node scripts/ui/check-telas.cjs --base http://localhost:3137 --user uiteste --pass Primeiro@2026 --modules painel,man-corretivas,op-os --widths 320,390,820,1280 --alerts --out /tmp/telas-alerts`.

  Esperado: report sem falhas. O revisor abre os PNG do painel aberto e do cartão da fila (com contador e "Pular") nas 4 larguras.
- [ ] **Passo 4: Conferir à mão com Playwright:**
  - clicar num pop-up de corretiva abre a corretiva;
  - um de OS abre os Apontamentos da OS;
  - com `prefers-reduced-motion` o pop-up não se desloca.
- [ ] **Passo 5: Commit** `feat(notificações): sino com histórico e pop-ups em fila no canto superior direito`.

---

### Task 9 (Tarefa 9): Cadastro (seção da pessoa e diálogo dos padrões)

**Arquivos:**
- Modificar: `app/registry.tsx`:
  - diálogo do usuário, ~linha 68 (form), ~linha 89 (envio) e ~linha 177 (campos);
  - aba "Usuários e acessos", ~linha 138.
- Criar: `app/alert-settings.tsx` (componentes `AlertTypesField` e `ProfileDefaultsDialog`)

**Interfaces:**
- Consome: `ALERT_TYPES`, `ALERT_ORDER`, `MODULE_LABEL`, `targetFor`, `effectiveTypes` (Tarefa 1); `registryState.alertDefaults` e `alert_types` (Tarefa 3); GET e POST `alerts/profile-defaults`.
- Produz:
  - `AlertTypesField({profile,capabilities,orgScope,value,defaults,onChange})`:
    - `value: AlertType[]|null`, onde `null` = padrão;
    - lista só os tipos com `targetFor` não nulo para um membro montado com perfil e acessos do formulário (capacidades efetivas via `effectiveCaps`), agrupados por módulo, cada um com `Toggle`;
    - selo `Badge` "Padrão do perfil" ou "Personalizado";
    - o botão "Voltar ao padrão do perfil" chama `onChange(null)`;
    - mudar uma chave a partir do padrão grava a lista efetiva com a mudança.
  - `ProfileDefaultsDialog({open,onClose})`: `Choice` do perfil, chaves dos 10 tipos, "N pessoas seguem este padrão", Salvar.

**Regras de tela:**
- O formulário do usuário ganha `alertTypes` (do `item.alert_types`, `null` se não houver) e envia `alertTypes` no `members`.
- Os textos das opções de e-mail atuais ficam "Receber novas solicitações por e-mail" e "Receber agendamentos por e-mail" (já dizem e-mail; conferir).
- O botão "Notificações por perfil" fica no cabeçalho do painel de Usuários e acessos, só para a Gestão.

- [ ] **Passo 1: Implementar** os componentes e a integração.
- [ ] **Passo 2: Typecheck e lint** (como na Tarefa 8).
- [ ] **Passo 3: Conferir as telas:** `node scripts/ui/check-telas.cjs … --modules cad-colaboradores --widths 320,390,820,1280 --dialogs "cad-colaboradores:Notificações por perfil" --out /tmp/telas-cadastro`. Abra também o diálogo de um usuário com Playwright em 390 e 1280 e confira o selo, a lista filtrada e o "Voltar ao padrão do perfil".
- [ ] **Passo 4: Rodar a suíte inteira uma vez:** `npm test`. Esperado: tudo passa, exceto a flake conhecida de `tests/finance.test.ts`.
- [ ] **Passo 5: Commit** `feat(notificações): tipos de notificação no cadastro do usuário e padrões por perfil`.

---

### Depois das tarefas

- Revisão final do ramo inteiro com o modelo mais forte. Ela confere o Foco da revisão e as decisões do desenho.
- Registrar as decisões tomadas na implementação em `/mnt/project-files/notificacoes/decisoes-entrega3.md`.
- Publicação, só com o ok do usuário:
  1. migração 0041 no `nautilus_teste`;
  2. PR para `teste`;
  3. memória do repositório e contexto geral.
