# Manutenção · Entrega 1 (base) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir a base de dados da Manutenção e o histórico simulado no teste. A base tem:
- tipo macro e valor/hora no tipo de equipamento;
- checklist do equipamento fora da OS, com horímetro;
- não conformidade crítica que vira corretiva;
- lista de não conformidades em aberto;
- corretiva com origem, parada, custos e lucro cessante.

**Architecture:**
- **Banco:** uma migração (0039) muda as tabelas existentes. O checklist sem OS, as colunas novas da corretiva, a tabela de tratamento das não conformidades e as travas atualizadas.
- **Servidor:**
  - `lib/maintenance.ts` concentra a corretiva;
  - `lib/maintenance-cost.ts` é puro e calcula as horas exclusivas e o lucro cessante;
  - `lib/equipment-checklist.ts` concentra o checklist do equipamento e as não conformidades em aberto;
  - a regra de não conformidade crítica sai de `lib/operation.ts` para uma função exportada, usada pelos dois checklists.
- **Simulação:** um gerador determinístico (`scripts/sim/`) produz SQL de carga e de remoção, testado num banco novo.

**Tech Stack:** Next.js 16.3, React 19, TypeScript, postgres.js (`db().first/all/run/tx`), `node:test`, Playwright para conferir as telas.

**Spec:** `docs/superpowers/specs/2026-12-08-manutencao-base-design.md` (aprovado em 08/12/2026)

## Global Constraints

- **Idioma e horário:**
  - tudo em português nas telas, mensagens e commits;
  - datas e horas em `America/Sao_Paulo`;
  - números no formato pt-BR (`1.230,5`).
- **Celular:** abaixo de 760 px (`@media (max-width:759px)`), toques de pelo menos 44 × 44 px e nenhuma rolagem lateral de 320 px para cima.
- **Larguras verificadas:** 320, 360, 390, 414, 768, 820, 1024, 1180, 1280, 1440 e 1920 px.
- **Dependências:** nenhuma nova no `package.json`. Antes de escrever código de tela, leia o guia em `node_modules/next/dist/docs/` (AGENTS.md).
- **Dinheiro:** sempre em centavos inteiros (`*_cents`). Entrada em reais com `reaisToCents(value,label)` de `lib/finance-requests.ts`.
- **Tipos macro** (valor → rótulo exato):
  - `empilhadeira` → `Empilhadeiras`;
  - `guindaste_trelicado` → `Guindastes treliçados`;
  - `guindaste_apoio` → `Guindastes de apoio`;
  - `ponte_rolante` → `Ponte rolante`;
  - `pemt` → `PEMT`;
  - `pta` → `PTA`.
- **Origem da corretiva** (valor → rótulo exato):
  - `checklist` → `Checklist`;
  - `operacao` → `Falha na operação`;
  - `inspecao` → `Inspeção`;
  - `outro` → `Outro`.
- **Textos exatos:**
  - `Sem tipo macro`;
  - `sem valor/hora`;
  - `Este equipamento não tem checklist pré-uso vinculado. Vincule um modelo em Cadastros gerais › Checklists.`;
  - `Estas não conformidades já foram tratadas. Atualize a tela.`
- **Mensagens de horímetro** (exatas; `<v>` é o valor no formato pt-BR, data e hora `dd/mm hh:mm`):
  - `Horímetro <v> h é menor que a última leitura (<ult> h em <dd/mm hh:mm>).`
  - `Horímetro <v> h avança mais horas do que se passaram desde a última leitura (<ult> h em <dd/mm hh:mm>).`
  - `Horímetro <v> h é maior que uma leitura registrada depois (<prox> h em <dd/mm hh:mm>).`
- **Migração `db/migrations/0039_manutencao_base.sql`:** começa com `SET LOCAL lock_timeout='15s';` e termina com o bloco que fixa o `search_path` das funções `nautilus_%`, copiado de `0038_impacto_pausa_os.sql`.
- **Simulação:**
  - **marcação:**
    - toda linha simulada tem `id` iniciado por `sim-` e `operation_key` iniciado por `sim:`;
    - equipamentos simulados têm tag `SIM-…` e descrição terminando em `(simulado)`;
    - pessoas simuladas têm nome iniciado por `SIM `;
  - **histórico:** de `2026-06-08` até o "hoje" da geração (padrão `2026-12-08`);
  - **produção:** a simulação **nunca** vai para a produção.
- **Produção:** a migração 0039 só cria a estrutura. Ela não classifica tipos, não define valor/hora e não cria modelos de checklist.
- **Testes:**
  - um arquivo: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/<arquivo>.test.ts`;
  - suíte: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`, que tem que ficar verde (431 hoje antes desta entrega, mais os novos);
  - falha intermitente conhecida: `tests/finance.test.ts` "banco: uso não é apagado…";
  - também: `npm run typecheck` e `npm run lint`. O lint já tem um erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`, e nenhum novo pode aparecer.
- **Postgres local:**
  - se estiver parado, suba com `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/nautilus-test -o '-p 55432' -l /tmp/pg-nautilus.log start -w"`;
  - as telas usam o banco `nautilus_ui`, com login `uiteste` / `Primeiro@2026`;
  - migre com `DATABASE_URL=postgres://postgres@127.0.0.1:55432/nautilus_ui npm run db:migrate`;
  - suba as telas com `npm run build` e depois `next start -p 3137`.
- **Commits** terminam com:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01PNBgLJZmtVoD1kz7FadVGt
  ```
  Nunca citar o identificador do modelo.
- **Ok do usuário:** o `nautilus_teste` e o push para o ramo `teste` só acontecem com o ok do usuário (Task 9).

## Review Focus

1. **Toque duplo ou rede fraca no "Concluir checklist":** a mesma conclusão chega duas vezes. Não pode duplicar leitura, corretiva nem auditoria. Teste na Task 3.
2. **Horímetro digitado com milhar e vírgula** (`1.234,5`, `1234,5`, `1234.5`): os três valem 1234,5. Hoje o `num()` da Manutenção recusa `1.234,5`. Teste na Task 3.
3. **Equipamento cujo tipo não tem checklist pré-uso vinculado** (tipo novo, sem tipo macro): a mensagem é clara e nada quebra. Teste na Task 3.
4. **Liberação técnica feita antes de concluir o checklist ou a corretiva:**
   - a parada termina na liberação;
   - a corretiva que abre depois já nasce com a parada encerrada.

   Testes nas Tasks 2 e 3.
5. **Simulação aplicada duas vezes, removida duas vezes, ou equipamento `SIM-` usado em algo real:**
   - a segunda carga é recusada;
   - a remoção é idempotente;
   - o `SIM-` com dependência real é desativado, não apagado.

   Testes na Task 5.

---

### Task 1: Migração 0039, tipo macro e valor/hora no cadastro

**Files:**
- Create:
  - `db/migrations/0039_manutencao_base.sql`;
  - `lib/maintenance-macro.ts`;
  - `tests/maintenance-base.test.ts`.
- Modify:
  - `lib/registry.ts` (`registry/equipment-types`, perto da linha 151);
  - `app/registry.tsx` (tabela e formulário de tipo de equipamento, perto das linhas 124 e 156).

**Interfaces:**
- Produces, em `lib/maintenance-macro.ts`:
  - `export const MACRO_TYPES=['empilhadeira','guindaste_trelicado','guindaste_apoio','ponte_rolante','pemt','pta'] as const`;
  - `export type MacroType=typeof MACRO_TYPES[number]`;
  - `export const MACRO_LABEL:Record<MacroType,string>`, com os rótulos exatos;
  - `export function macroOf(v:unknown):MacroType|null`, que devolve `null` para `''`, `null` ou `undefined` e lança `AppError('Tipo macro inválido.')` para valor desconhecido;
  - `export type Origin='checklist'|'operacao'|'inspecao'|'outro'`;
  - `export const ORIGIN_LABEL:Record<Origin,string>`;
  - `export function fmtHours(v:number):string`, no formato pt-BR com até 1 decimal: `1230 → '1.230'`, `1230.5 → '1.230,5'`.
- Produces, colunas e tabelas (usadas nas Tasks 2 a 5):
  - `equipment_types.macro_type` (texto, opcional, um dos 6 valores) e `equipment_types.hourly_cents` (inteiro, opcional, de 0 a 100000000);
  - `checklist_instances`:
    - `work_order_id` passa a aceitar nulo;
    - colunas novas `hourmeter numeric(12,1)` e `reading_id text REFERENCES equipment_readings(id)`;
    - restrição `instance_scope`: `work_order_id IS NOT NULL OR (equipment_id IS NOT NULL AND hourmeter IS NOT NULL)`;
    - restrição `instance_reading`: `work_order_id IS NOT NULL OR status='rascunho' OR reading_id IS NOT NULL`;
    - índice em `(equipment_id, completed_at)` onde `work_order_id IS NULL`;
  - `equipment_readings.source` passa a aceitar `'checklist'`. Refaça a restrição de valores da coluna; confira o nome real dela com `\d equipment_readings`;
  - `maintenance_records`:
    - `origin text NOT NULL DEFAULT 'outro'`, com os 4 valores;
    - `checklist_instance_id text REFERENCES checklist_instances(id)` e `checklist_question_id text`;
    - `downtime_start text` e `downtime_end text`;
    - `parts_cents integer` e `labor_cents integer` (≥ 0);
    - `lost_hours numeric(10,2)` e `lost_cents integer`;
    - restrição `record_downtime`: `downtime_end IS NULL OR (downtime_start IS NOT NULL AND downtime_end::timestamptz > downtime_start::timestamptz)`;
    - restrição `record_origin`: `(origin='checklist') = (checklist_instance_id IS NOT NULL)`;
  - **preenchimento dos registros existentes:** corretivas com `stopped=1` ganham `downtime_start=started_at` e `downtime_end=ended_at`. Desligue `maintenance_guard` só durante esse `UPDATE` e religue em seguida;
  - **`nautilus_maintenance_guard` refeita:** o registro concluído aceita só duas mudanças:
    - a anulação de hoje;
    - a mudança **apenas** de `parts_cents` e `labor_cents`. Compare `to_jsonb(NEW) - 'parts_cents' - 'labor_cents'` com o mesmo de `OLD`.

    `origin`, `checklist_instance_id`, `checklist_question_id` e `downtime_start` não mudam depois do insert;
  - **tabela `checklist_nc_closures`:**
    - colunas: `id`, `equipment_id` (FK), `template_id` (FK `checklist_templates`), `item_key text`, `action`, `reason text NOT NULL DEFAULT ''`, `record_id` (FK `maintenance_records`, opcional), `closed_at`, `closed_by` (FK `members`), `closed_by_name`, `operation_key UNIQUE`;
    - `action` aceita `'corretiva'` ou `'sem_acao'`;
    - CHECK `(action='corretiva') = (record_id IS NOT NULL)` e CHECK `action<>'sem_acao' OR length(trim(reason))>0`;
    - índice em `(equipment_id, template_id, item_key, closed_at)`;
    - trigger que impede UPDATE e DELETE com a mensagem `Tratamento de não conformidade não pode ser alterado`;
  - **`nautilus_audit_actor_guard` refeita:** o corpo é o da 0036, mais duas permissões:
    - quem tem `operacao` grava também `'Manutenção: checklist do equipamento concluído'` e `'Manutenção: corretiva aberta por NC crítica'`;
    - quem tem `manutencao` grava também `'Condição técnica: NC crítica'`.
- Produces, em `registry/equipment-types`:
  - aceita `macroType` (passa por `macroOf`) e `hourlyValue` (reais, opcional, passa por `reaisToCents`; vazio vira `null`);
  - grava `macro_type` e `hourly_cents`;
  - a auditoria leva os dois no `after`.

- [ ] **Step 1: Write the failing tests** em `tests/maintenance-base.test.ts`, com `freshDatabase`, `seedOperation` e `addMember`:
  - `'macroOf aceita os 6 tipos, vazio vira null e valor desconhecido é recusado'`;
  - `'fmtHours: 1230 → "1.230" e 1230.5 → "1.230,5"'`;
  - `'tipo de equipamento guarda tipo macro e valor/hora (R$ 1.500,00 → 150000 centavos)'`, via `registryMutate('registry/equipment-types',{name:'Guindaste',macroType:'guindaste_trelicado',hourlyValue:'1.500,00'},manager)`. Assert com `db.first`: `macro_type='guindaste_trelicado'` e `hourly_cents=150000`;
  - `'banco: checklist sem OS exige equipamento e horímetro'`:
    - INSERT direto sem `work_order_id` e sem `hourmeter` rejeita, com mensagem casando `/instance_scope/`;
    - com os dois, aceita;
  - `'banco: checklist sem OS só conclui com leitura'`: UPDATE para `status='concluido'` sem `reading_id` rejeita, casando `/instance_reading/`;
  - `'banco: corretiva concluída aceita só mudança de custos'`:
    - UPDATE de `parts_cents` passa;
    - UPDATE de `notes` rejeita, casando `/concluído não pode ser alterado/`;
  - `'banco: tratamento de não conformidade não muda nem é apagado'`;
  - `'auditoria: operador grava "Manutenção: checklist do equipamento concluído"; manutentor grava "Condição técnica: NC crítica"'`. INSERT direto em `audit_logs` com cada perfil não lança. Confira o nome da tabela de auditoria em `lib/registry.ts` `audit()`.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=… node --import tsx --test tests/maintenance-base.test.ts`. Expected: FAIL, porque o módulo e as colunas não existem.
- [ ] **Step 3: Implement** a migração, `lib/maintenance-macro.ts` e o `registry/equipment-types`.
- [ ] **Step 4: Tela de cadastro** (`app/registry.tsx`):
  - **Formulário do tipo:**
    - "Tipo macro", um `Choice` com `Sem tipo macro` mais os 6 rótulos;
    - "Valor/hora (R$)", um `Input` com a dica `Base do lucro cessante das corretivas.`;
  - **Tabela de tipos:** coluna "Tipo macro" (rótulo ou `Sem tipo macro` em `pending-text`) e coluna "Valor/hora" (`R$ 1.500,00` ou `—`).
- [ ] **Step 5: Run** o arquivo novo, depois a suíte, `npm run typecheck` e `npm run lint`. Expected: tudo verde, incluindo `tests/operation.test.ts`, que prova que o checklist da OS não mudou.
- [ ] **Step 6: Commit** `feat(manutenção): migração 0039 (checklist sem OS, corretiva com parada e custos) e tipo macro com valor/hora`.

### Task 2: Corretiva com origem, parada, lucro cessante e custos lançados depois

**Files:**
- Create: `lib/maintenance-cost.ts` e `tests/maintenance-cost.test.ts`.
- Modify:
  - `lib/maintenance.ts` (`createCorrective`, `finish`, `release`, `releaseOthers`, `maintenanceMutate`, `maintenanceRecord`, `maintenanceRecords`);
  - `lib/condition.ts` (`condition/release`);
  - `tests/maintenance.test.ts`.

**Interfaces:**
- Consumes: as colunas da Task 1, `Origin` e `ORIGIN_LABEL`.
- Produces, em `lib/maintenance-cost.ts` (puro, sem banco):
  - `export type Span={id:string,start:string,end:string|null}`;
  - `export function exclusiveHours(own:Span,others:Span[],nowIso:string):number`:
    - devolve as horas de `own` que **não** estão cobertas pela união das paradas **anteriores** em `others`;
    - uma parada é anterior quando `start < own.start`, ou quando o `start` é igual e o `id` é menor;
    - parada aberta (`end` nulo) vai até `nowIso`;
    - arredonda em 2 casas;
  - `export function lostCents(hours:number,hourlyCents:number|null):number|null`. Devolve `null` se não há valor/hora; senão `Math.round(hours*hourlyCents)`.
- Produces, em `lib/maintenance.ts`:
  - `export async function openCorrective(tx:Executor,a:Member,o:{equipmentId:string,origin:Origin,failure:string,reading:number|null,stopped:boolean,startedAt?:string|null,downtimeStart?:string|null,downtimeEnd?:string|null,impedimentId?:string|null,checklistInstanceId?:string|null,checklistQuestionId?:string|null,operationKey:string}):Promise<string>`:
    - cria a corretiva `em_andamento`;
    - `started_at` = `startedAt`, senão `downtimeStart`, senão agora;
    - `responsible_name=a.name`;
    - `reading_kind='horimetro'` quando há leitura;
    - com `stopped:true`:
      - `downtime_start` = `downtimeStart`, senão `started_at`;
      - `downtime_end` = `downtimeEnd`, se veio;
      - se a chave `impedimentId` veio, adota esse valor, mesmo que seja `null`;
      - se a chave não veio, abre um impedimento `manutencao` novo, como o `stopEquipment` de hoje;
    - com `stopped:false`: sem parada e sem impedimento;
    - grava a auditoria `'Manutenção: corretiva aberta por NC crítica'` quando a origem é `checklist`, senão `'Manutenção: corretiva iniciada'`;
    - usa `operation_key=operationKey` e devolve o id;
  - `export async function endDowntime(tx:Executor,impedimentId:string,at:string):Promise<number>`. É o `UPDATE … SET downtime_end=? WHERE impediment_id=? AND status='em_andamento' AND downtime_end IS NULL`. Chame-o em `release()`, `releaseOthers()` e `condition/release`;
  - `createCorrective` aceita mais campos:
    - `origin` (`operacao`, `inspecao` ou `outro`; padrão `outro`; `checklist` recusa com `Origem inválida.`);
    - `downtimeStart` e `downtimeEnd` (instantes; a mesma regra do `when()`);
    - `partsCost` e `laborCost` (reais, opcionais).
  - Regras do `createCorrective`:
    - aberta e `stopped` → `downtime_start=downtimeStart||startedAt` e impedimento como hoje;
    - registrada já concluída e `stopped` → exige `downtimeStart` e `downtimeEnd`, grava `stopped=1` sem impedimento e congela o lucro cessante;
    - sem `stopped` → parada e lucro cessante ficam nulos;
  - `finish` em corretiva com `stopped=1`:
    - `downtime_end=coalesce(downtime_end,endedAt)`;
    - `lost_hours` por `exclusiveHours` contra as outras corretivas paradas e não anuladas do mesmo equipamento;
    - `lost_cents` por `lostCents` com o `hourly_cents` do tipo;
    - aceita `partsCost` e `laborCost`;
  - novo caminho `maint/costs`:
    - recebe `{id,partsCost,laborCost}`; só vale para corretiva concluída e pede ao menos um dos dois;
    - auditoria `'Manutenção: custos lançados'` com `{tag,before:{parts,labor},after:{parts,labor}}`;
    - mensagem `Custos lançados.`;
  - `maintenanceRecord` e `maintenanceRecords` devolvem também:
    - `origin`, `downtime_start`, `downtime_end`;
    - `downtimeHours`: o intervalo próprio; aberto conta até agora;
    - `lost_hours`, `lost_cents`, `parts_cents`, `labor_cents`;
    - `hourly_cents` do tipo e `checklist_instance_id`;
    - `maintenanceRecords` aceita o filtro `origin`.

- [ ] **Step 1: Write the failing tests** em `tests/maintenance-cost.test.ts`:
  - `'sem outras paradas: 10:00→14:00 = 4 h'`;
  - `'parada anterior 09:00→12:00 cobre 2 h: sobram 2 h'`;
  - `'parada que começa depois não reduz'` (outra de 11:00→13:00 → 4 h);
  - `'mesmo início: a de id menor é a anterior'`;
  - `'parada anterior aberta vai até agora'` (outra de 08:00→null, agora 12:00 → own 10:00→14:00 = 2 h);
  - `'lostCents: 2,5 h × R$ 180,00 = 45000; sem valor/hora = null'`.
- [ ] **Step 2: Write the failing tests** em `tests/maintenance.test.ts`. O tipo do `before()` ganha `hourlyValue:'180,00'`.
  - `'corretiva parada: parada começa na falha informada, termina na conclusão e o lucro cessante congela'`:
    - abre parada com `downtimeStart=ago(5)`;
    - conclui em `ago(1)`;
    - `lost_hours=4` e `lost_cents=72000`;
    - mudar o valor/hora depois não muda `lost_cents`;
  - `'liberação técnica avulsa encerra a parada sem concluir a corretiva'`:
    - `conditionMutate('condition/release',…)` no impedimento da corretiva;
    - `downtime_end` preenchido e `status='em_andamento'`;
    - concluir depois mantém o `downtime_end` da liberação;
  - `'paradas sobrepostas do mesmo equipamento: a hora em comum fica com a corretiva mais antiga'`;
  - `'corretiva registrada depois do fato com início e fim da parada'`:
    - `stopped:true`, `endedAt`, `downtimeStart` e `downtimeEnd`;
    - `stopped=1`, sem impedimento, lucro congelado;
    - sem `downtimeEnd` → 400;
  - `'custos lançados depois da conclusão, com auditoria; nada mais muda'`:
    - `maint/costs` com `partsCost:'1.200,00'` → `parts_cents=120000`;
    - a auditoria tem before e after;
    - em corretiva aberta → 409;
    - um operador → 403;
  - `'tipo sem valor/hora: lucro cessante em branco'`;
  - `'origem: padrão outro, aceita operacao e inspecao, recusa checklist'`.
- [ ] **Step 3: Run** os dois arquivos. Expected: FAIL.
- [ ] **Step 4: Implement** `lib/maintenance-cost.ts`, as mudanças em `lib/maintenance.ts` e o `endDowntime` em `condition/release`. Mantenha as mensagens do `dbError`.
- [ ] **Step 5: Run** os dois arquivos, depois a suíte, typecheck e lint. Expected: verde.
- [ ] **Step 6: Commit** `feat(manutenção): corretiva com origem, parada da falha à liberação, lucro cessante congelado e custos lançados depois`.

### Task 3: Checklist do equipamento fora da OS (servidor)

**Files:**
- Create: `lib/equipment-checklist.ts` e `tests/equipment-checklist.test.ts`.
- Modify:
  - `lib/operation.ts` (extrair a regra de não conformidade crítica de equipamento, linhas de 470 a 491, para uma função exportada usada também pelo `ops/checklist/answer`);
  - `app/api/[...path]/route.ts` (GET `maint/checklists` e `maint/checklist`; POST `maint/checklist/*` antes do `maint/` genérico).

**Interfaces:**
- Consumes:
  - `openCorrective` (Task 2);
  - `fmtHours` e `MACRO_LABEL` (Task 1);
  - `reaisToCents` não se aplica aqui.
- Produces, em `lib/operation.ts`:
  - `export async function criticalNcImpediment(tx:Executor,a:Member,e:{id:string,tag:string},q:{id:string,text:string},instanceId:string,wo:Row|null):Promise<{impedimentId:string,repeated:boolean,affected:number}>`;
  - com `wo`, faz exatamente o que o código faz hoje;
  - sem `wo`:
    - motivo `NC crítica: “<pergunta>” (checklist do equipamento)`;
    - sem o evento da OS de origem;
    - interrompe as etapas em andamento que usam o equipamento, como hoje;
    - auditoria `'Condição técnica: NC crítica'` com `{tag,question,impediment,checklist:instanceId}`;
  - o `source_ref` continua `checklist:<instância>:<pergunta>`.
- Produces, em `lib/equipment-checklist.ts`:
  - `export function hoursValue(value:unknown,label:string):number`: aceita `1.234,5`, `1234,5`, `1234.5` e número, com 1 casa decimal; senão lança `AppError(`${label}: valor inválido.`)`;
  - `export async function hourmeterProblem(ex:Executor,equipmentId:string,value:number,atIso:string):Promise<string|null>`. Lê `equipment_meter` e devolve uma das 3 mensagens exatas de horímetro, ou `null`;
  - `export async function equipmentChecklists(member:Member,url:URL)`, no GET `maint/checklists`. Devolve:
    - `equipment`: `[{id,tag,description,typeName,macro,horimetro:{value,read_at}|null,impediments:[{id,reason}],versions:[{versionId,templateId,title}]}]`, só os ativos;
    - `checklists`: os últimos 300, com os filtros `equipment`, `macro`, `periodo` (7, 30 ou 90) e `nc=1`;
    - `canFill`;
  - `export async function equipmentChecklist(member:Member,id:string)`, no GET `maint/checklist?id=`. Devolve a instância, as perguntas, as respostas e as corretivas abertas por ela;
  - `export async function equipmentChecklistMutate(path:string,b:Row,member:Member)`, com os caminhos:
    - **`maint/checklist/start`** `{operationKey,equipmentId,versionId?,hourmeter}` → `{id,repeated?}`:
      - a versão aplicável é a vigente de modelo ativo, com `moment='pre_uso'`, ligada por `checklist_links.equipment_id` ou `equipment_type_id`;
      - sem nenhuma, mensagem exata de "sem checklist pré-uso vinculado";
      - com mais de uma e sem `versionId` → `Escolha qual checklist preencher.`;
      - equipamento inativo → `Equipamento inativo.`;
      - `hourmeterProblem` recusa com 409 já no início;
    - **`maint/checklist/answer`** `{instanceId,questionId,answer,note}`:
      - as mesmas validações do checklist da OS;
      - não conformidade crítica com alvo `equipamento` chama `criticalNcImpediment(…,null)` e devolve a mensagem;
      - crítica com alvo `atividade` só salva;
    - **`maint/checklist/complete`** `{instanceId,hourmeter?}`:
      - pendências com a mesma mensagem da OS (`Pendências: …`);
      - horímetro final é `hourmeter` ou o da instância; `hourmeterProblem` recusa com 409;
      - grava a leitura com `source='checklist'`, `record_id`=instância e `read_at=agora`;
      - conclui com `reading_id`;
      - para **cada** não conformidade crítica de alvo equipamento da instância, chama `openCorrective` com:
        - `origin:'checklist'` e `stopped:true`;
        - `failure` = pergunta, mais `: observação` se houver;
        - `reading` = horímetro;
        - `downtimeStart` = `answered_at`;
        - `impedimentId` = impedimento aberto de `checklist:<inst>:<q>`, ou `null` se já liberado (aí `downtimeEnd` = `released_at`);
        - `operationKey:'nccor:<inst>:<q>'`;
      - auditoria `'Manutenção: checklist do equipamento concluído'` com `{tag,instance,nc,critical,hourmeter}`;
      - mensagem `Checklist concluído[ com N NC].[ K corretiva(s) aberta(s).]`;
      - instância já concluída → `{ok:true,repeated:true}`;
    - **permissões:** os comandos exigem `requireAny(member,['operacao','manutencao'])`. As consultas aceitam também `acompanhamento`.

- [ ] **Step 1: Write the failing tests** em `tests/equipment-checklist.test.ts`. O `before()` cria um modelo `PRE-EMP` com 3 perguntas pela API de Cadastros (`registry/checklists`):
  - "Freio de serviço", crítica, alvo equipamento;
  - "Pneus";
  - "Extintor".

  O modelo tem momento `pre_uso` e fica ligado ao tipo do `eq1`. Os testes:
  - `'checklist sem OS: inicia com horímetro, responde e conclui; a leitura de origem checklist move a preventiva por horas'`. Um critério por horímetro no `eq1` e um checklist com 1.250 h mudam o `current` da linha do painel para 1250;
  - `'horímetro menor que a última leitura é recusado com a mensagem clara'`. Leitura de 1.245 h e depois checklist com 1.230 h → 409. A mensagem casa `/^Horímetro 1\.230 h é menor que a última leitura \(1\.245 h em \d{2}\/\d{2} \d{2}:\d{2}\)\.$/`;
  - `'horímetro "1.234,5", "1234,5" e "1234.5" valem 1234,5'`;
  - `'equipamento sem checklist pré-uso vinculado: mensagem clara'`;
  - `'NC crítica impede na hora; a corretiva só abre ao concluir com horímetro válido'`:
    - depois do answer: impedimento aberto e 0 corretivas;
    - depois do complete: 1 corretiva `origin='checklist'`, parada, com `impediment_id` do impedimento;
  - `'rascunho abandonado com NC crítica: impedimento fica, nenhuma corretiva'`;
  - `'NC crítica repetida em outro checklist abre outra corretiva'`;
  - `'duas NC críticas no mesmo checklist abrem duas corretivas'`. Adicione uma 2ª pergunta crítica só neste teste, por uma nova versão do modelo;
  - `'concluir duas vezes não duplica leitura nem corretiva'`;
  - `'liberação técnica antes de concluir: a corretiva nasce com a parada encerrada na liberação'`;
  - `'concluir a corretiva libera o impedimento da NC crítica'` (via `maint/finish`);
  - `'operador conclui checklist com NC crítica; acompanhamento consulta mas não preenche (403)'`;
  - `'checklist da OS continua igual'`. A suíte de `tests/operation.test.ts` roda sem mudança, e aqui basta um `ops/checklist/answer` NC crítico numa OS que ainda abre o impedimento com o motivo antigo, `(OS 000…)`.
- [ ] **Step 2: Run** `tests/equipment-checklist.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**:
  1. extraia `criticalNcImpediment` em `lib/operation.ts`, sem mudar o comportamento da OS, e rode `tests/operation.test.ts`, que tem que passar;
  2. escreva `lib/equipment-checklist.ts`;
  3. ligue as rotas.
- [ ] **Step 4: Run** o arquivo, a suíte, typecheck e lint. Expected: verde.
- [ ] **Step 5: Commit** `feat(manutenção): checklist do equipamento fora da OS com horímetro e corretiva por NC crítica`.

### Task 4: Não conformidades em aberto (servidor)

**Files:**
- Modify:
  - `lib/equipment-checklist.ts`;
  - `app/api/[...path]/route.ts` (GET `maint/ncs`; POST `maint/nc/*` antes do `maint/` genérico);
  - `tests/equipment-checklist.test.ts`.

**Interfaces:**
- Consumes:
  - `openCorrective` (Task 2), com `origin:'checklist'`, `stopped` vindo da tela e sem a chave `impedimentId`, para abrir um impedimento novo quando o equipamento fica parado;
  - `checklist_nc_closures` (Task 1).
- Os dois comandos novos entram em `equipmentChecklistMutate` (Task 3), que passa a tratar também `maint/nc/*`.
- Produces:
  - `export async function openNcGroups(member:Member,url:URL)`, no GET `maint/ncs` com filtros `macro` e `equipment`:
    - devolve `{groups:[{equipmentId,tag,macro,templateId,itemKey,itemText,questionId,count,firstAt,lastAt,lastNote,lastHourmeter,lastInstanceId}],canAct}`;
    - entram as respostas `NC` **não críticas** de checklists **sem OS** e **concluídos**;
    - o grupo é `(equipment_id, template_id, item_key=lower(trim(texto da pergunta)))`;
    - entram só as respostas com `answered_at` depois do último `closed_at` do grupo;
    - a ordem é `lastAt` desc;
  - **`maint/nc/corrective`** `{operationKey,equipmentId,templateId,itemKey,stopped?,startedAt?}`:
    - cria a corretiva `origin:'checklist'` com:
      - `failure` = item, mais `: última observação`;
      - `reading` = último horímetro;
      - `checklist_instance_id` e `checklist_question_id` da última resposta;
    - grava o fechamento `'corretiva'` com `record_id`, tudo numa transação;
    - grupo que não está mais aberto → 409, com o texto exato `Estas não conformidades já foram tratadas. Atualize a tela.`;
    - auditoria `'Manutenção: não conformidades viraram corretiva'`;
  - **`maint/nc/dismiss`** `{operationKey,equipmentId,templateId,itemKey,reason}`:
    - grava o fechamento `'sem_acao'`; o `reason` é obrigatório (`Motivo`);
    - auditoria `'Manutenção: não conformidades sem ação'`;
  - **permissões:** os dois comandos e a consulta exigem `manutencao`. O gestor também pode.

- [ ] **Step 1: Write the failing tests**:
  - `'NC comuns agrupadas por equipamento + item, com quantidade, primeira e última data'`. 3 checklists com "Pneus" NC → 1 grupo, `count=3`;
  - `'Abrir corretiva encerra o grupo inteiro; uma nova NC depois abre grupo novo'`;
  - `'Sem ação exige motivo e encerra o grupo'`;
  - `'NC de checklist de OS não entra na lista'`;
  - `'NC crítica não entra na lista (já virou corretiva)'`;
  - `'grupo já tratado: a segunda ação é recusada com 409'`;
  - `'operador não trata não conformidade (403)'`.
- [ ] **Step 2: Run** o arquivo. Expected: FAIL nos novos.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** o arquivo, a suíte, typecheck e lint. Expected: verde.
- [ ] **Step 5: Commit** `feat(manutenção): não conformidades em aberto agrupadas por equipamento e item, com corretiva ou sem ação`.

### Task 5: Simulação (gerador de SQL, carga e remoção)

**Files:**
- Create:
  - `scripts/sim/manutencao-model.ts`, o modelo puro, determinístico;
  - `scripts/sim/manutencao-sql.ts`, que transforma o modelo em SQL;
  - `scripts/sim/manutencao-sim.ts`, a linha de comando;
  - `tests/sim-manutencao.test.ts`.

**Interfaces:**
- Consumes: o esquema das Tasks 1 a 4 e os textos do Anexo A do spec.
- Produces:
  - **modelo:** `export function buildSimulation(o:{today:string,seed:number,real:{tag:string,typeName:string}[]}):Sim`. `Sim` tem as listas de linhas por tabela: `equipment`, `members`, `operators`, `plans`, `readings`, `instances`, `answers`, `impediments`, `records`;
  - **SQL:** `export function toSql(sim:Sim):{apply:string[],remove:string,mirror:string}`;
  - **linha de comando:** `npx tsx scripts/sim/manutencao-sim.ts --out <pasta> [--today 2026-12-08] [--seed 20261208]` grava:
    - `apply-01.sql…apply-NN.sql`, cada um com menos de 1,5 MB e numa transação própria;
    - `remove.sql`;
    - `mirror-teste.sql`, que só serve para banco local ou de teste automatizado. Ele cria os 6 tipos e os 13 equipamentos reais do teste, com as mesmas tags e tipos:
      - `ED-16-02`, `EG-4,5-01`, `EL-2,5-01`, `EMP-10-OIL` e `EMP-12-BPAE` (Empilhadeira);
      - `GR-100T`, `GR-160T` e `GR-250T` (Guindaste);
      - `POR-001` e `POR-002` (Pórtico);
      - `PTR-130` (Ponte 130t) e `PTR-50` (Ponte 50t);
      - `PTA-001` (PTA).
- Regras do conteúdo (spec 7.6 e Anexo B):
  - **`apply-01`:**
    - começa recusando se já existe `equipment.id LIKE 'sim-%'`, com a mensagem `Simulação já aplicada: rode remove.sql antes.`;
    - em seguida grava a **configuração**, sem o prefixo `sim-`:
      - `macro_type` e `hourly_cents` nos tipos reais, pelo nome;
      - cria os tipos `Guindaste de apoio` e `PEMT` se não existem;
      - cria os 6 modelos `PRE-EMP`, `PRE-GTR`, `PRE-GAP`, `PRE-PTR`, `PRE-PEMT` e `PRE-PTA`, na v1, com `moment='pre_uso'`, os itens do Anexo A (C = `critical=1`, alvo `equipamento`) e ligados a cada tipo do macro;
      - tudo isso só se ainda não existe;
      - o autor é o primeiro gestor ativo.
  - **Frota:** a tabela do spec 7.6, com uns 27 equipamentos. Os reais entram por `(SELECT id FROM equipment WHERE tag=…)`.
  - **Leituras, checklists e respostas:**
    - em ordem cronológica por equipamento;
    - horímetro sobe de 3 a 9 h por dia de uso, conforme o macro, e **nunca** mais que as horas decorridas;
    - dias de uso de segunda a sábado, com pausas;
    - a instância entra em `rascunho`, as respostas são gravadas e só então ela é concluída com `reading_id`, para respeitar as travas;
    - uma empilhadeira fica com 40 a 50 checklists;
    - cada equipamento tem 2 ou 3 itens crônicos;
    - pelo menos um equipamento por macro é "bom" e um é "problemático".
  - **Corretivas:**
    - não conformidades críticas e falhas na operação;
    - durações e custos nas faixas do Anexo B;
    - parada, `lost_hours` e `lost_cents` calculados com `exclusiveHours` e `lostCents` (Task 2);
    - 2 ou 3 continuam abertas hoje, com impedimento `nc_critica` aberto.
  - **Preventivas:** um plano por horímetro por equipamento, com intervalo e tolerância do Anexo B. Os registros fecham perto do vencimento, alguns com atraso. Hoje fica pelo menos 1 em dia, 1 pendente e 1 atrasada.
  - **Pessoas:** 6 a 8 membros `SIM …` (perfis `operator` e `maintainer`, com `password_hash` inutilizável e `must_change_password=1`) e os colaboradores correspondentes em `operators`.
  - **`remove.sql`:**
    1. numa transação, lista em `RAISE NOTICE` as linhas **reais** que dependem de equipamento `sim-`;
    2. desativa esses equipamentos (`active=0`) em vez de apagá-los;
    3. desliga as triggers de usuário só das tabelas tocadas, com `ALTER TABLE … DISABLE TRIGGER USER`;
    4. apaga as linhas `sim-` em ordem de dependência;
    5. religa as triggers.

    Ele mantém a configuração e é idempotente.
- [ ] **Step 1: Write the failing tests** em `tests/sim-manutencao.test.ts`:
  - `'modelo: horímetro nunca volta nem avança mais que o tempo decorrido'`;
  - `'modelo: todo id simulado começa com sim-, toda chave com sim: e toda tag nova com SIM-'`;
  - `'modelo: 4 a 6 equipamentos por tipo macro; datas entre 2026-06-08 e today'`;
  - `'modelo: uma empilhadeira com 40 a 50 checklists e contraste de NC entre equipamentos'`;
  - `'modelo: mesma semente, mesmo resultado'`;
  - `'SQL: aplica num banco novo com o espelho do teste, passa pelas travas e as consultas respondem'`:
    - `freshDatabase`, um gestor, `mirror` e depois os `apply`;
    - asserts:
      - `maintenancePanel` tem `em_dia`, `pendente` e `atrasada`;
      - `maintenanceRecords(kind=corretiva)` tem 2 ou 3 abertas;
      - `equipmentChecklists` lista checklists;
      - `openNcGroups` tem grupos;
  - `'SQL: segunda aplicação é recusada com a mensagem'`;
  - `'SQL: remoção apaga só o simulado, mantém configuração e reais; SIM com registro real é desativado'`. A dependência real é uma corretiva sem prefixo `sim-` no `SIM-`;
  - `'SQL: remover duas vezes não falha'`;
  - `'SQL: cada arquivo de carga tem menos de 1,5 MB'`.
- [ ] **Step 2: Run** o arquivo. Expected: FAIL.
- [ ] **Step 3: Implement** o modelo, o SQL e a linha de comando.
- [ ] **Step 4: Run** o arquivo, a suíte, typecheck e lint. Expected: verde.
- [ ] **Step 5: Carga no banco de telas:**
  1. migre o `nautilus_ui`;
  2. rode `psql` com `mirror-teste.sql`, depois com os `apply-*.sql` em ordem;
  3. confira as contagens com `SELECT`.

  Expected: uns 27 equipamentos, os checklists, as corretivas e as preventivas.
- [ ] **Step 6: Commit** `feat(manutenção): gerador da simulação com carga, espelho do teste e remoção`. Os SQL gerados ficam **fora** do git, em `<workspace>/sim/`.

### Task 6: Telas do checklist do equipamento (preencher, lista e detalhe)

**Files:**
- Create:
  - `app/equipment-checklist.tsx`;
  - `scripts/ui/check-telas.cjs`.
- Modify:
  - `app/navigation.tsx` (Manutenção e Operação);
  - `lib/permissions.ts` (`maintenanceModules` + `'man-checklists'`, `operationModules` + `'op-checklist'`);
  - `app/workspace.tsx`;
  - `app/sonar.css`.

**Interfaces:**
- Consumes:
  - GET `maint/checklists` e `maint/checklist`;
  - POST `maint/checklist/start|answer|complete` (Task 3);
  - `MACRO_LABEL` e `fmtHours` (Task 1).
- Produces:
  - `export function EquipmentChecklists({refreshKey,mode}:{refreshKey:number,mode:'manutencao'|'operacao'})`;
  - telas `man-checklists`:
    - rótulo `Checklists`;
    - subtítulo `Checklists pré-uso dos equipamentos com horímetro: conformidades, não conformidades e corretivas abertas.`;
  - telas `op-checklist`:
    - rótulo `Checklist do equipamento`;
    - subtítulo `Checklist pré-uso com horímetro, direto no celular.`;
  - `scripts/ui/check-telas.cjs --base --user --pass --modules <ids separados por vírgula> --widths <lista> --out <pasta>`:
    - faz login pela tela e abre `/?modulo=<id>`;
    - confere que não há rolagem lateral e que, abaixo de 760 px, todo botão visível tem pelo menos 44 × 44;
    - salva o PNG `<id>-<largura>.png` e o `report.json`;
    - repete em 429;
    - sai com 1 se alguma checagem falhar.
- Comportamento:
  - **`manutencao`:** lista com filtros (equipamento, tipo macro, período de 7, 30 ou 90 dias e `Com não conformidade`), com as colunas:
    - data;
    - equipamento (tag e macro);
    - horímetro;
    - contagem C/NC/NA;
    - selo `NC crítica`;
    - quem preencheu.

    O botão `Preencher checklist` abre o preenchimento; clicar na linha abre o detalhe (respostas e corretivas abertas).
  - **`operacao`:** abre direto no preenchimento (1 toque pelo menu), com "Meus últimos checklists" embaixo.
  - **Preenchimento** (um `Sheet` de baixo no celular e um `Dialog` no tablet e no computador):
    1. equipamento, com busca por tag;
    2. ao escolher: `Última leitura: <fmtHours> h em <dd/mm hh:mm>`; se impedido, o aviso `Equipamento impedido: <motivo>. Preencha mesmo assim para registrar a condição.`;
    3. horímetro, com teclado numérico e aceitando vírgula;
    4. `Começar` chama o start, e o erro de horímetro aparece embaixo do campo;
    5. as perguntas, cada uma com botões C, NC e N/A segmentados (44 px), o selo `Crítico` e a observação aberta quando a resposta é NC ou está em `note_on`;
    6. cada resposta salva na hora, e a mensagem da NC crítica aparece num toast;
    7. o rodapé fixo `Concluir checklist` mostra a mensagem do servidor.

- [ ] **Step 1: Leia** o guia de componentes cliente em `node_modules/next/dist/docs/`. Depois escreva `scripts/ui/check-telas.cjs` com base em `scripts/ui/check-apontamento.cjs`.
- [ ] **Step 2: Implement** a tela, a navegação, as permissões e o CSS.
- [ ] **Step 3: Verify:**
  - typecheck, lint e a suíte;
  - com a simulação da Task 5 no `nautilus_ui`, `npm run build` e `next start -p 3137`;
  - `node scripts/ui/check-telas.cjs … --modules man-checklists,op-checklist --widths 320,360,390,414,768,820,1024,1180,1280,1440,1920 --out <workspace>/shots-t6`. Expected: código 0.
  - à mão, com Playwright no `iPhone 13`, entrando como um usuário com Operação:
    1. preencha um checklist com uma NC crítica;
    2. veja o toast;
    3. conclua;
    4. em `man-corretivas`, a corretiva com origem Checklist aparece;
  - a 1280 px: lista, filtros e detalhe;
  - salve as screenshots e pare o servidor.
- [ ] **Step 4: Commit** `feat(manutenção): telas do checklist do equipamento (preencher no celular, lista e detalhe)`.

### Task 7: Telas de não conformidades em aberto e da corretiva (origem, parada, custos, lucro cessante)

**Files:**
- Create: `app/nc-open.tsx`.
- Modify:
  - `app/maintenance.tsx` (`Correctives`, `CorrectiveDialog`, `RecordDialog`);
  - `app/navigation.tsx`;
  - `lib/permissions.ts` (`'man-ncs'`);
  - `app/workspace.tsx`;
  - `app/sonar.css`.

**Interfaces:**
- Consumes:
  - GET `maint/ncs`, POST `maint/nc/corrective` e `maint/nc/dismiss` (Task 4);
  - campos novos de `maint/record(s)`, POST `maint/costs`, e `origin`, `downtimeStart`, `downtimeEnd`, `partsCost` e `laborCost` em `maint/corrective` e `maint/finish` (Task 2).
- Produces:
  - `export function OpenNonconformities({refreshKey}:{refreshKey:number})`;
  - tela `man-ncs`:
    - rótulo `Não conformidades`;
    - subtítulo `Não conformidades dos checklists ainda sem tratamento, agrupadas por equipamento e item.`.
- Comportamento:
  - **Não conformidades:**
    - filtros por tipo macro e equipamento;
    - cada grupo mostra:
      - tag e macro;
      - o item;
      - `<n>× · desde <dd/mm> · última <dd/mm hh:mm>`;
      - a última observação;
      - o horímetro;
    - `Abrir corretiva` abre um diálogo com "Equipamento parado?" e "Início" e mostra a mensagem do servidor;
    - `Sem ação` abre um diálogo com `Motivo *`;
    - o vazio é amigável.
  - **Corretivas:**
    - coluna e filtro `Origem`;
    - no `CorrectiveDialog`:
      - `Origem` (Falha na operação, Inspeção, Outro);
      - ao registrar já concluída e marcar "Equipamento ficou parado", os campos `Início da parada` e `Fim da parada`;
      - `Custo de peças (R$)` e `Custo de mão de obra (R$)` quando concluída;
    - na conclusão (`RecordDialog`), os dois custos.
  - **`RecordDialog` mostra:**
    - `Origem`, com o link "Ver checklist" quando houver;
    - `Parada: <dd/mm hh:mm> → <dd/mm hh:mm> · <h> h` ou `em curso`;
    - `Lucro cessante: R$ …` ou `sem valor/hora`;
    - custos de peças, mão de obra e total;
    - na corretiva concluída, para Manutenção e gestor, o botão `Lançar custos`, que abre um diálogo e chama `maint/costs`.

- [ ] **Step 1: Implement**.
- [ ] **Step 2: Verify:**
  - typecheck, lint e a suíte;
  - `check-telas.cjs` em `man-ncs` e `man-corretivas` nas 11 larguras. Expected: código 0.
  - à mão, a 390 e a 1280:
    1. abra a corretiva de um grupo;
    2. dê "Sem ação" em outro;
    3. conclua uma corretiva com custos;
    4. lance custos numa concluída;
    5. confira o lucro cessante e o "sem valor/hora" (num tipo sem valor);
  - salve as screenshots e pare o servidor.
- [ ] **Step 3: Commit** `feat(manutenção): telas de não conformidades em aberto e corretiva com origem, parada, custos e lucro cessante`.

### Task 8: Revisão de uso em todos os cenários e tamanhos

**Files:**
- Modify: o que os achados pedirem, só nos arquivos das Tasks 1 a 7.
- Create: `<workspace>/verificacao/RELATORIO.md` e as screenshots, fora do git.

- [ ] **Step 1: Percorra com Playwright** os cenários, a 390 (celular), 820 (tablet) e 1440 (computador), sobre a simulação no `nautilus_ui`:
  - checklist com tudo conforme;
  - checklist com NC comum;
  - checklist com NC crítica (impedimento, toast, corretiva ao concluir);
  - horímetro menor que o último;
  - horímetro `1.234,5`;
  - equipamento impedido;
  - equipamento sem checklist vinculado;
  - rascunho abandonado;
  - liberação técnica antes de concluir a corretiva;
  - Abrir corretiva e Sem ação numa NC em aberto;
  - corretiva registrada depois com parada;
  - lançar custos depois;
  - tipo sem valor/hora;
  - Painel de preventivas mostrando a barra mexendo após um checklist;
  - usuário só com Acompanhamento (consulta e não preenche);
  - operador (Operação) chegando ao preenchimento em até 2 toques.

  Para cada cenário, anote no relatório o que fez, o que esperava (citando o spec), o que viu e a screenshot.
- [ ] **Step 2: Rode `check-telas.cjs`** em `man-checklists,op-checklist,man-ncs,man-corretivas,man-painel` nas 11 larguras. Expected: código 0.
- [ ] **Step 3: Corrija** cada divergência, com teste quando estiver em `lib/`, e repita os cenários afetados.
- [ ] **Step 4: Run** a suíte, typecheck e lint. Expected: verde.
- [ ] **Step 5: Commit** `fix(manutenção): ajustes da revisão de uso da Entrega 1`. Pule se não houve correção.

### Task 9: Publicar no teste (só com o ok do usuário)

**Files:** nenhum.

- [ ] **Step 1: Peça o ok.** Mostre ao usuário as screenshots principais e peça o ok para três passos:
  1. aplicar a 0039 no `nautilus_teste`;
  2. aplicar a simulação;
  3. enviar ao ramo `teste`.
- [ ] **Step 2: Com o ok, aplique a 0039** pelo Supabase `execute_sql` (projeto `jmcghnptoagvjcgugzlf`):
  - envolva o arquivo em `BEGIN; SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste; … INSERT INTO schema_migrations(name, applied_at) VALUES ('0039_manutencao_base.sql', now()); COMMIT;`;
  - antes, confira que `nautilus_teste_app` é dono de `checklist_instances`, `maintenance_records`, `equipment_readings`, `equipment_types` e das funções de guarda;
  - depois, confira as colunas novas.
- [ ] **Step 3: Gere a simulação** com `--today` igual à data da publicação. Aplique os `apply-*.sql` em ordem (sem o `mirror`), cada um envolvido no mesmo `SET LOCAL ROLE`/`search_path`. Confira as contagens.
- [ ] **Step 4: Envie o código:** `git fetch origin teste`, `git merge --no-edit FETCH_HEAD` se houver novidade, e `git push origin p1-teste:teste`. Sem force-push.
- [ ] **Step 5: Confira o deploy:**
  - o deploy da Vercel do ramo `teste` está `READY`;
  - a rota da API sem login devolve 401.

  Avise o usuário e guarde o `remove.sql` na pasta do plano.
