# Manutenção · Entrega 4 (documentações com vencimento) · Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** documentos por equipamento com validade, catálogo de tipos exigidos por tipo de equipamento, aba Manutenção › Documentos (quadro + ficha) e dois avisos diários às 08h (vencendo e vencidos).

**Architecture:** quatro tabelas novas na migração 0042 (catálogo, exigências, documentos, versões com o arquivo em `bytea`). Um módulo puro calcula a situação de cada documento por data civil de Brasília; `lib/documents.ts` faz leitura, envio, encerramento e download; `lib/alert-jobs.ts` ganha os avisos de documento dentro de `runDailySweep`. A tela é um componente novo da Manutenção, como as outras abas.

**Tech Stack:** Next.js 16.3, React 19, TypeScript, postgres.js, `node:test` com Postgres local.

**Spec:** `docs/superpowers/specs/2026-12-10-documentos-vencimento-design.md` (aprovado em 10/12/2026). Leia o desenho inteiro antes da sua tarefa: as regras de situação (7.2), os textos dos avisos (7.6) e os desenhos de tela (7.3 e 7.4) valem como estão lá.

## Global Constraints

- Texto de tela, mensagens de erro, comentários e mensagens de commit em português; identificadores no estilo do arquivo vizinho.
- `AGENTS.md`: antes de escrever código específico do Next.js, leia o guia em `node_modules/next/dist/docs/`.
- Nenhuma dependência nova.
- "Hoje" é sempre `saoPauloDate()` (`lib/sp-date.ts`). Validade é data civil `AAAA-MM-DD`, guardada em `text` com `CHECK (... ~ '^\d{4}-\d{2}-\d{2}$')` (como `anchor_date` na 0012). O documento vale até o fim do dia da validade.
- Arquivo: PDF, JPG ou PNG, de 1 a 4.194.304 bytes, tipo lido do conteúdo com `sniff` e corpo lido com `readAttachmentBody` (`lib/finance-files.ts`). Nome limpo como `fileName` em `lib/finance-files.ts` (sem pasta, aspas nem caracteres de controle).
- Nada é apagado: versões imutáveis; documento encerrado não volta a ativo.
- Acesso a tudo (ler, enviar, encerrar, baixar, editar tipos): `requireAny(member,['manutencao'])` (a Gestão passa).
- Tudo que grava chama `audit` (`lib/registry.ts`).
- Telas conferidas em 320, 390, 820 e 1280; alvos de toque de 44 px.
- Migração: `db/migrations/0042_documentos.sql`, idempotente (`IF NOT EXISTS`), sem `BEGIN/COMMIT`, sem citar esquema.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/<arquivo>.test.ts`; antes de cada commit, também `npm run typecheck` e `npm run lint` (o lint já tem 1 erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`; não somar outros).
- Commits no ramo `claude/project-thread-5cypao`, terminando com as linhas de atribuição da sessão. Nada de push para `teste`.

## Review Focus

1. **Virada do dia em Brasília:** às 22h de 12/12 em Brasília o UTC já é 13/12; um documento com validade 12/12 ainda está "vencendo (hoje)", não vencido. Teste na Tarefa 2.
2. **Toque duplo em "Anexar":** dois envios simultâneos para o mesmo equipamento e tipo terminam com um único documento ativo (o segundo vira versão nova). Teste na Tarefa 4.
3. **Arquivo disfarçado ou nome perigoso:** `laudo.pdf` que não começa com `%PDF-` é recusado (415); `..\\pasta\\"x".pdf` vira `_x_.pdf` sem pasta. Teste na Tarefa 4.
4. **Equipamento ou tipo desativado com documento vencido:** some do quadro, do "faltando" e dos avisos, mas os documentos continuam na ficha. Testes nas Tarefas 3 e 5.
5. **Foto grande no celular:** imagem acima de 4 MB é reduzida na tela antes de enviar; PDF acima de 4 MB recebe mensagem clara sem chegar ao servidor. Teste puro na Tarefa 6; o servidor ainda recusa acima de 4 MB (413, Tarefa 4).

---

### Task 1 (Tarefa 1): Migração 0042 (tabelas, guardas e padrões de aviso)

**Files:**
- Create: `db/migrations/0042_documentos.sql`
- Test: `tests/documents-schema.test.ts`

**Interfaces:**
- Produces (tabelas):
  - `document_types(id text PK, name text NOT NULL, has_expiry boolean NOT NULL DEFAULT true, alert_days integer NOT NULL DEFAULT 3 CHECK 0..365, active integer NOT NULL DEFAULT 1, created_at text, updated_at text)`, índice único `lower(name)`.
  - `document_type_requirements(document_type_id → document_types, equipment_type_id → equipment_types, PK dupla)`, índice em `equipment_type_id`.
  - `equipment_documents(id text PK, equipment_id → equipment, document_type_id → document_types, status text CHECK IN ('ativo','encerrado') DEFAULT 'ativo', created_at, created_by → members, created_by_name, closed_at, closed_by → members, closed_by_name, close_reason)`; `CHECK` que `closed_at`/`closed_by`/`close_reason` são nulos se e só se `status='ativo'`; índice único parcial `(equipment_id, document_type_id) WHERE status='ativo'`; índice em `equipment_id`.
  - `equipment_document_versions(id text PK, document_id → equipment_documents, expires_on text NULL CHECK formato, notes text NOT NULL DEFAULT '', file_name text NOT NULL, content_type text CHECK IN ('application/pdf','image/jpeg','image/png'), size_bytes integer CHECK 1..4194304, content bytea NOT NULL, created_at text NOT NULL, created_by → members, created_by_name text NOT NULL)`; índice `(document_id, created_at DESC)`.
  - Gatilhos (função `nautilus_document_guard` e `nautilus_document_version_immutable`, no estilo de `nautilus_nc_closure_immutable` da 0039): versão não aceita `UPDATE` nem `DELETE`; documento não aceita `DELETE`, só aceita `UPDATE` de `ativo` para `encerrado` (preenchendo os campos de encerramento) e nunca muda `id`, `equipment_id`, `document_type_id`, `created_*`.
  - Padrões de aviso: `UPDATE alert_profile_defaults SET types = types || <tipos que faltam> WHERE profile IN ('manager','maintainer')`, acrescentando `doc_vencendo` e depois `doc_vencido` só se ausentes; o mesmo em `members.alert_types` onde `alert_types IS NOT NULL AND profile IN ('manager','maintainer')`.

- [ ] **Passo 1: Escrever o teste que falha** (`tests/documents-schema.test.ts`, com `freshDatabase` de `tests/helpers.ts`):
  - `'migração 0042: um ativo por equipamento e tipo'`: dois `INSERT` ativos no mesmo par → o segundo falha com violação de unicidade; um `encerrado` + um `ativo` no mesmo par passa.
  - `'migração 0042: versão é imutável e documento não é apagado'`: `UPDATE`/`DELETE` em `equipment_document_versions` falham; `DELETE` em `equipment_documents` falha; `UPDATE` de `encerrado` para `ativo` falha; `UPDATE` de `ativo` para `encerrado` com os três campos passa.
  - `'migração 0042: validade e arquivo validados'`: `expires_on='12/12/2026'` falha; `size_bytes=4194305` falha; `content_type='text/plain'` falha; `alert_days=366` falha.
  - `'migração 0042: avisos de documento nos padrões e nas listas personalizadas'`: depois da migração, `alert_profile_defaults` de `manager` e `maintainer` termina com `['doc_vencendo','doc_vencido']`; um membro `maintainer` com `alert_types=['nc_critica']` antes de reaplicar o `UPDATE` (rode o trecho do arquivo de novo) fica com `['nc_critica','doc_vencendo','doc_vencido']` e reaplicar não duplica; um `planner` com lista personalizada não muda.
- [ ] **Passo 2: Rodar e ver falhar** — `node --import tsx --test tests/documents-schema.test.ts` → falha (tabela inexistente).
- [ ] **Passo 3: Escrever `0042_documentos.sql`** conforme Interfaces.
- [ ] **Passo 4: Rodar e ver passar**; rodar também `tests/alert-types.test.ts` — o teste `'migração 0041: tabelas e padrões por perfil'` compara com `DEFAULT_PROFILE_TYPES` e vai falhar até a Tarefa 5; anote isso no relatório e **não** altere esse teste aqui.
- [ ] **Passo 5: Commit** — `Documentos: migração 0042 (tipos, exigências, documentos e versões)`.

### Task 2 (Tarefa 2): Situação de um documento (módulo puro)

**Files:**
- Create: `lib/document-status.ts`
- Test: `tests/document-status.test.ts`

**Interfaces:**
- Produces:
  - `export type DocStatus='vencido'|'vencendo'|'em_dia'|'sem_vencimento'|'faltando'|'encerrado'`
  - `export const STATUS_ORDER:DocStatus[]=['vencido','vencendo','faltando','em_dia','sem_vencimento','encerrado']` (pior primeiro).
  - `export function civilDays(from:string,to:string):number` — dias entre duas datas `AAAA-MM-DD` (`to − from`), sem fuso.
  - `export function expiryStatus(v:{hasExpiry:boolean;expiresOn:string|null;alertDays:number},today:string):{status:'vencido'|'vencendo'|'em_dia'|'sem_vencimento';daysLeft:number|null}` — regras do desenho 7.2; `daysLeft = civilDays(today, expiresOn)` (negativo quando vencido; `null` sem vencimento).
  - `export type DocTypeInfo={id:string;name:string;hasExpiry:boolean;alertDays:number;active:boolean}`
  - `export type DocRecord={documentId:string;typeId:string;status:'ativo'|'encerrado';createdAt:string;closedAt:string|null;closeReason:string|null;version:{id:string;expiresOn:string|null;fileName:string;createdAt:string;createdByName:string;notes:string}|null}`
  - `export type DocLine={typeId:string;typeName:string;typeActive:boolean;required:boolean;status:DocStatus;daysLeft:number|null;expiresOn:string|null;documentId:string|null;versionId:string|null;fileName:string|null;sentAt:string|null;sentByName:string|null;notes:string;closedAt:string|null;closeReason:string|null}`
  - `export function equipmentLines(a:{types:Map<string,DocTypeInfo>;requiredTypeIds:Set<string>;docs:DocRecord[]},today:string):DocLine[]` — uma linha por tipo: o documento `ativo` decide a situação por `expiryStatus`; sem ativo, o `encerrado` mais recente dá `encerrado`; sem nenhum, tipo exigido **e ativo** dá `faltando`; tipo não exigido e sem documento não gera linha. Ordem: exigidos primeiro, depois `STATUS_ORDER`, depois `expiresOn` crescente (nulo por último), depois `typeName`.
  - `export const counts=(lines:DocLine[]):Record<DocStatus,number>` — conta só linhas com `typeActive`.

- [ ] **Passo 1: Escrever os testes que falham:**
  - `'situação: prazo 3, validade 12/12'`: hoje `2026-12-08` → `em_dia` (`daysLeft` 4); `2026-12-09` → `vencendo` (3); `2026-12-12` → `vencendo` (0); `2026-12-13` → `vencido` (−1).
  - `'situação: prazo 0 avisa só no dia'`: validade `2026-12-12`, hoje `2026-12-11` → `em_dia`; `2026-12-12` → `vencendo`.
  - `'situação: sem vencimento'`: `hasExpiry:false` → `{status:'sem_vencimento',daysLeft:null}` mesmo com data.
  - `'situação: virada do dia em Brasília'`: `expiryStatus(...,saoPauloDate(new Date('2026-12-13T01:30:00Z')))` com validade `2026-12-12` → `vencendo` (Review Focus 1).
  - `'civilDays atravessa meses e anos'`: `civilDays('2026-12-30','2027-01-02')===3`; `civilDays('2027-03-01','2027-02-27')===-2`.
  - `'linhas: faltando, encerrado e tipo inativo'`: tipo exigido sem documento → `faltando`; tipo exigido com só um encerrado → `encerrado` com o motivo; tipo exigido **inativo** sem documento → sem linha; tipo inativo com documento ativo → linha com `typeActive:false` que `counts` ignora.
  - `'linhas: ordem'`: exigido em dia antes de não exigido vencido; entre exigidos, vencido antes de vencendo antes de faltando.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar** em `lib/document-status.ts` (sem import de servidor; usado também pela tela).
- [ ] **Passo 4: Rodar e ver passar.**
- [ ] **Passo 5: Commit** — `Documentos: situação por data civil de Brasília`.

### Task 3 (Tarefa 3): Catálogo de tipos e leituras (quadro e ficha)

**Files:**
- Create: `lib/documents.ts`
- Modify: `app/api/[...path]/route.ts` (GETs `maint/documents` e `maint/documents/equipment`, junto dos outros `maint/` com `rateLimit(member.id,'read')`; POST JSON `maint/documents/*` antes do `maint/` genérico)
- Test: `tests/documents.test.ts`

**Interfaces:**
- Consumes: `equipmentLines`, `counts`, `DocLine`, `DocTypeInfo` (Tarefa 2); `macroOf` ou o campo `macro_type` de `equipment_types` (`lib/maintenance-macro.ts`).
- Produces:
  - `export type DocumentType=DocTypeInfo&{equipmentTypeIds:string[];documents:number}`
  - `export type BoardEquipment={id:string;tag:string;description:string;typeId:string|null;typeName:string|null;macro:string|null;lines:DocLine[]}`
  - `export async function documentsBoard(member:Member):Promise<{today:string;types:DocumentType[];equipmentTypes:{id:string;name:string;macro:string|null}[];equipment:BoardEquipment[];canEdit:true}>` — equipamentos ativos com pelo menos uma linha de tipo ativo; sem `content`.
  - `export async function documentsEquipment(member:Member,equipmentId:string):Promise<{today:string;equipment:BoardEquipment;history:Record<string,{documentId:string;status:'ativo'|'encerrado';closedAt:string|null;closeReason:string|null;versions:{id:string;expiresOn:string|null;fileName:string;sizeBytes:number;createdAt:string;createdByName:string;notes:string}[]}[]>;availableTypes:DocumentType[]}>` — `history` por `typeId`, documentos do mais novo ao mais antigo; inclui tipos inativos; `availableTypes` = tipos ativos que o equipamento não tem ativos. Equipamento inexistente → `AppError` 404.
  - `export async function documentsMutate(path:string,body:Row,member:Member):Promise<unknown>` — nesta tarefa só `maint/documents/type`: `{id?:string;name:string;hasExpiry:boolean;alertDays:number;active:boolean;equipmentTypeIds:string[]}` → `{id:string;message:string}`. Nome obrigatório (até 80), único sem maiúsculas (409 "Já existe um tipo com esse nome."); `alertDays` inteiro 0..365; tipos de equipamento existentes; troca de `hasExpiry` com documentos → 409 "Este tipo já tem documentos: para mudar o vencimento, crie outro tipo."; exigências regravadas na mesma transação; `audit(tx,a,'Manutenção: tipo de documento salvo',id,{...})`.

- [ ] **Passo 1: Escrever os testes que falham** (`tests/documents.test.ts`, com `freshDatabase`, `addMember`; documentos de teste podem ser inseridos direto no banco até a Tarefa 4):
  - `'tipos: cria, edita, nome repetido e exigências'`: cria "Laudo de carga" exigido para o tipo "Guindaste"; segundo "laudo de carga" → 409; editar trocando a exigência deixa só a nova.
  - `'tipos: vencimento travado depois do primeiro documento'`: com um documento ligado, trocar `hasExpiry` → 409 com a mensagem acima; trocar `alertDays` passa.
  - `'quadro: faltando, encerrado e equipamento sem tipo'`: equipamento do tipo exigido sem documento aparece com `faltando`; equipamento sem `type_id` e sem documento não aparece; com encerrado, a linha é `encerrado`.
  - `'quadro: equipamento ou tipo desativado sai'` (Review Focus 4): equipamento `active=0` some; tipo `active=0` some do quadro, mas `documentsEquipment` ainda traz o documento no `history` e na linha com `typeActive:false`.
  - `'acesso: sem manutenção não lê nem grava'`: membro `fueler` em `documentsBoard` e `documentsMutate` → `AppError` 403.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar** `lib/documents.ts` (consultas em lote, sem N+1: tipos, exigências, equipamentos, documentos e a versão mais recente de cada documento com `DISTINCT ON (document_id)`) e as rotas.
- [ ] **Passo 4: Rodar e ver passar.**
- [ ] **Passo 5: Commit** — `Documentos: tipos, quadro da frota e ficha do equipamento`.

### Task 4 (Tarefa 4): Envio, atualização, encerramento e download

**Files:**
- Modify: `lib/documents.ts`, `app/api/[...path]/route.ts` (POST binário `maint/documents/file` antes do `boundedJSON`, como `finance/attachments`; GET `maint/documents/download`)
- Test: `tests/documents-files.test.ts`

**Interfaces:**
- Consumes: `sniff`, `readAttachmentBody`, `MAX_ATTACHMENT` de `lib/finance-files.ts`; `documentsMutate` (Tarefa 3).
- Produces:
  - `export async function uploadDocument(member:Member,params:URLSearchParams,body:Uint8Array):Promise<{documentId:string;versionId:string;created:boolean;message:string}>` — parâmetros `equipment`, `type`, `expires` (`AAAA-MM-DD` ou vazio), `name`, `notes` (até 300). Na transação: trava a linha do equipamento (`SELECT … FOR UPDATE`); equipamento ativo; se há documento ativo do par, grava versão nova (`created:false`, audit `'Manutenção: documento atualizado'`); senão exige tipo ativo e cria documento + versão (`created:true`, audit `'Manutenção: documento anexado'`). `expires` obrigatório se o tipo tem vencimento ("Informe a validade."), ignorado (gravado nulo) se não tem. Erros: vazio → 400 "Arquivo vazio."; > 4 MB → 413 "Arquivo acima de 4 MB."; tipo desconhecido → 415 "Envie PDF, JPG ou PNG.".
  - `documentsMutate` ganha `maint/documents/close`: `{documentId:string;reason:string}` → só documento `ativo`; motivo obrigatório (até 300); audit `'Manutenção: documento encerrado'`.
  - `export async function downloadDocument(member:Member,versionId:string):Promise<Response>` — mesmos cabeçalhos de `downloadAttachment` (`lib/finance-files.ts`), audit `'Exportação: documento de equipamento'`; versão inexistente → 404.

- [ ] **Passo 1: Escrever os testes que falham** (corpos de teste: `%PDF-1.4…` mínimo e assinatura PNG):
  - `'envio: cria, depois atualiza com versão nova'`: primeiro envio `created:true`; segundo para o mesmo par `created:false`; `documentsEquipment` mostra a validade nova e 2 versões no histórico.
  - `'envio: toque duplo termina com um documento ativo'` (Review Focus 2): dois `uploadDocument` em paralelo (`Promise.all`) no mesmo par → 1 linha `ativo` em `equipment_documents`, 2 versões.
  - `'envio: arquivo disfarçado e nome perigoso'` (Review Focus 3): corpo `MZ…` com `name=laudo.pdf` → 415; `name='..\\pasta\\"x".pdf'` grava `file_name='_x_.pdf'`.
  - `'envio: validade obrigatória só com vencimento'`: tipo com vencimento sem `expires` → 400 "Informe a validade."; tipo sem vencimento com `expires` grava `expires_on` nulo; 4.194.305 bytes → 413.
  - `'encerrar: só ativo, motivo obrigatório, anexar de novo cria outro'`: sem motivo → erro; encerrar duas vezes → erro na segunda; envio depois do encerramento cria documento novo (`created:true`) e o encerrado fica no `history`.
  - `'download: arquivo e cabeçalhos'`: `Content-Type`, `Content-Disposition` com o nome e os mesmos bytes; `fueler` → 403.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar** em `lib/documents.ts` e ligar as rotas.
- [ ] **Passo 4: Rodar e ver passar** (com os testes da Tarefa 3).
- [ ] **Passo 5: Commit** — `Documentos: anexar, atualizar, encerrar e baixar`.

### Task 5 (Tarefa 5): Avisos de documento na rotina das 08h

**Files:**
- Modify: `lib/alert-types.ts`, `lib/alert-jobs.ts`, `app/workspace.tsx` (só `openLink`)
- Test: `tests/alerts-documents.test.ts`; ajustar `tests/alert-types.test.ts` onde ele lista os tipos

**Interfaces:**
- Consumes: `expiryStatus`, `civilDays` (Tarefa 2); `emitAlert`, `labels` (já em `lib/alert-jobs.ts`).
- Produces:
  - `AlertType` ganha `'doc_vencendo'|'doc_vencido'`, no **fim** de `ALERT_ORDER`; `ALERT_TYPES.doc_vencendo={label:'Documento vencendo',module:'manutencao',severity:'atencao',repeats:false}` e `doc_vencido={label:'Documento vencido',module:'manutencao',severity:'critico',repeats:false}`; `DEFAULT_PROFILE_TYPES.manager` e `.maintainer` terminam com os dois (igual à 0042).
  - `AlertRefs` ganha `filtro?:'vencendo'|'vencido'`; `AlertLink` ganha `filtro?:string`; `targetFor` para os dois tipos: exige `has(a,'manutencao')`, view `'man-documentos'`, e copia `refs.filtro` para `link.filtro`.
  - `export async function documentAlerts(tx:Executor,now:Date):Promise<{expiring:number;expired:number}>` em `lib/alert-jobs.ts`, chamada dentro de `runDailySweep` depois das preventivas (o retorno de `runDailySweep` **não muda**). Considera só documento `ativo`, de tipo ativo com vencimento, de equipamento ativo, pela versão mais recente. Um aviso por grupo não vazio: `dedupeKey` `doc_vencendo:<dia>` / `doc_vencido:<dia>`; título `1 documento vencendo` / `N documentos vencendo` e `1 documento vencido` / `N documentos vencidos`; detalhe por `labels()` com itens `TAG Tipo (hoje)` ou `TAG Tipo (dd/mm)` para vencendo (mais próximo primeiro) e `TAG Tipo (venceu dd/mm)` para vencido (mais antigo primeiro); `refs:{filtro}`. `emitAlert` devolvendo `null` → `throw` (como as preventivas).
  - `openLink`: `l.filtro` → `setView('man-documentos')` e URL `/?modulo=man-documentos&situacao=<filtro>` (a Tarefa 6 lê `situacao`).

- [ ] **Passo 1: Escrever os testes que falham** (`tests/alerts-documents.test.ts`, no molde de `tests/alerts-sweep.test.ts`, com `D1=new Date('2026-12-10T12:00:00Z')`):
  - `'rotina: um aviso de vencendo e um de vencido, agrupados'`: 2 vencendo (EMP-03 ART com validade 10/12 e GT-01 Laudo de carga com 12/12, prazo 3) e 1 vencido (PTA-002 Seguro, 08/12) → 2 avisos; `title` `'2 documentos vencendo'`, `detail` `'EMP-03 ART (hoje) e GT-01 Laudo de carga (12/12)'`; `'1 documento vencido'`, `detail` `'PTA-002 Seguro (venceu 08/12)'`; `refs.filtro` certo.
  - `'rotina: mais de 3 itens viram "e mais k"'`: 5 vencendo → detalhe termina em `' e mais 2'`.
  - `'rotina: nada a avisar não grava aviso'` e `'rotina: uma vez por dia'` (segunda chamada no mesmo dia → `ran:false`, sem aviso novo; no dia seguinte o vencido avisa de novo).
  - `'rotina: sem vencimento, encerrado, tipo ou equipamento inativos não avisam'` (Review Focus 4).
  - `'destino: Manutenção recebe com filtro; quem não tem manutenção não recebe'`: `targetFor('doc_vencido',maintainer,{filtro:'vencido'})` → `{view:'man-documentos',filtro:'vencido'}`; `targetFor('doc_vencido',fueler,{})` → `null`.
- [ ] **Passo 2: Rodar e ver falhar.**
- [ ] **Passo 3: Implementar**; atualizar em `tests/alert-types.test.ts` só as listas literais de tipos que mudaram (o teste da 0041 volta a passar porque a 0042 acrescenta no fim).
- [ ] **Passo 4: Rodar e ver passar:** `tests/alerts-documents.test.ts`, `tests/alert-types.test.ts`, `tests/alerts-sweep.test.ts`, `tests/alerts-config.test.ts`, `tests/documents-schema.test.ts`.
- [ ] **Passo 5: Commit** — `Documentos: avisos diários de vencendo e vencidos`.

### Task 6 (Tarefa 6): Aba Manutenção › Documentos

**Files:**
- Create: `app/equipment-documents.tsx` (quadro e ficha), `app/equipment-documents-dialogs.tsx` (Tipos de documento, Anexar/Atualizar, Encerrar), `app/documents.css` (escopo `.docs`), `app/image-reduce.ts`
- Modify: `lib/access.ts` (`maintenanceModules`: `'man-documentos'` logo depois de `'man-corretivas'`), `app/navigation.tsx` (entrada entre Corretivas e Leituras: rótulo "Documentos", subtítulo "Laudos, certificados e outros documentos de cada equipamento, com vencimento.", ícone de arquivo do `lucide-react`), `app/workspace.tsx` (renderizar `<EquipmentDocuments refreshKey={registryTick} initialStatus={…situacao da URL…}/>`)
- Test: `tests/image-reduce.test.ts`; telas com `scripts/ui/check-telas.cjs`

**Interfaces:**
- Consumes: GETs e POSTs das Tarefas 3 e 4; `DocLine`, `DocStatus`, `STATUS_ORDER`, `counts` (Tarefa 2); `Badge`, `Field`, `Choice`, `MultiCheck`, `Toggle`, `Empty` de `app/kit.tsx`; o envio binário como em `app/finance-requests.tsx:33`.
- Produces:
  - `export function EquipmentDocuments({refreshKey,initialStatus}:{refreshKey:number;initialStatus?:string|null})`.
  - `export function fitWithin(w:number,h:number,max:number):{w:number;h:number}` — mantém a proporção, lado maior ≤ `max`, nunca amplia.
  - `export async function prepareUpload(file:File,limit?:number):Promise<Blob>` — até o limite (4.194.304) devolve o próprio arquivo; JPG/PNG acima: `createImageBitmap(file,{imageOrientation:'from-image'})`, canvas com `fitWithin(...,2400)`, `toBlob('image/jpeg',0.82)`; se ainda passar, tenta 1800 px e 0,7; se ainda passar ou for PDF, lança `Error` com "PDF acima de 4 MB: reduza o arquivo antes de enviar." / "Imagem acima de 4 MB mesmo reduzida.".

- [ ] **Passo 1: Escrever o teste puro que falha** — `'fitWithin'`: `fitWithin(4000,3000,2400)` → `{w:2400,h:1800}`; `fitWithin(3000,4000,2400)` → `{w:1800,h:2400}`; `fitWithin(800,600,2400)` → `{w:800,h:600}`.
- [ ] **Passo 2: Rodar e ver falhar; implementar `app/image-reduce.ts`; rodar e ver passar.**
- [ ] **Passo 3: Implementar a tela** seguindo o desenho 7.3, 7.4 e 7.5: contadores clicáveis (filtram por situação), filtros por tipo macro e situação, busca por TAG ou descrição, tabela no computador e cartões no celular, ficha com "← Documentos", histórico expansível com download por versão, diálogos com o aviso "Essa data já passou: o documento continua vencido." quando a validade é anterior a hoje, botão desativado enquanto envia, mensagem de erro do servidor no diálogo. `initialStatus` aplica o filtro inicial. No celular o seletor de arquivo usa `accept="application/pdf,image/jpeg,image/png"` (abre a câmera).
- [ ] **Passo 4: Conferir telas** no banco local `nautilus_ui` (ver `.claude/memoria/projetos/manutencao.md`, "Banco local de telas"), com alguns documentos criados pela própria tela ou pela simulação da Tarefa 7: `node scripts/ui/check-telas.cjs --base http://localhost:3137 --user uiteste --pass 'Primeiro@2026' --modules man-documentos --widths 320,390,820,1280 --dialogs "man-documentos:Tipos de documento" --out /tmp/telas-docs`; sem rolagem horizontal, sem texto cortado, alvos de 44 px. Guardar as capturas finais em `/mnt/project-files/documentos/telas/`.
- [ ] **Passo 5: Rodar** `npm run typecheck`, `npm run lint` e os testes das Tarefas 2 a 5.
- [ ] **Passo 6: Commit** — `Documentos: aba Manutenção › Documentos (quadro, ficha e diálogos)`.

### Task 7 (Tarefa 7): Documentos na simulação

**Files:**
- Create: `scripts/sim/documentos-sim.ts` (CLI) e `scripts/sim/documentos-sql.ts` (gera o SQL)
- Modify: `scripts/sim/manutencao-sql.ts` (`removeSql`: apagar `sim-doc-%` antes do resto e incluir `equipment_documents` em `EQUIPMENT_DEPENDENTS`; desligar as travas das duas tabelas novas durante a remoção)
- Test: `tests/sim-documentos.test.ts`

**Interfaces:**
- Produces:
  - `export function documentsSql(o:{today:string;seed:number}):{apply:string;remove:string}` e a CLI `npx tsx scripts/sim/documentos-sim.ts --out <pasta> --today <AAAA-MM-DD>` que grava `documentos.sql` e `documentos-remove.sql` (sem `BEGIN/COMMIT`, como os outros arquivos da simulação).
  - `documentos.sql`: recusa produção (`current_schema()='nautilus'`), recusa sem equipamentos `sim-%` ("Carregue a simulação da Manutenção antes.") e recusa segunda carga (`sim-doc-%` já existe). Cria, se não existir pelo nome, os tipos: Laudo de carga (30 dias), ART (15), Inspeção NR-12 (7), Seguro (3), Manual do fabricante (sem vencimento); exigências pelos tipos de equipamento da simulação (Laudo de carga: Empilhadeira, Guindaste, Guindaste de apoio, Pórtico, Ponte 130t, Ponte 50t; ART: Guindaste, Pórtico, Ponte 130t, Ponte 50t; Inspeção NR-12: os 8; Seguro: Guindaste, Guindaste de apoio; Manual: nenhum). Documentos para os 27 `SIM-` por semente: cerca de 2 vencidos, 5 vencendo, 4 faltando, 1 encerrado e o resto em dia, cada versão com um PDF mínimo válido ("Documento simulado") e autor um membro `sim-%` com perfil `maintainer`. Ids `sim-doc-…` e `sim-docv-…`.
  - `documentos-remove.sql`: apaga só `sim-doc-%`/`sim-docv-%` (travas desligadas dentro do arquivo, como o `remove.sql`); os tipos ficam.

- [ ] **Passo 1: Escrever os testes que falham** (`tests/sim-documentos.test.ts`, rodando os arquivos como dono das tabelas como em `tests/sim-manutencao.test.ts`, depois de carregar a simulação da Manutenção):
  - `'simulação: documentos nas proporções'`: depois do `documentos.sql` com `today` fixo, `documentsBoard` conta vencidos 1–3, vencendo 3–6, faltando 2–6, encerrado ≥ 1, e só equipamentos `SIM-` têm documento `sim-doc-`.
  - `'simulação: recusas'`: segunda carga falha; sem `sim-%` falha.
  - `'simulação: remoção'`: `documentos-remove.sql` deixa zero `sim-doc-%` e mantém os 5 tipos; o `remove.sql` da Manutenção roda com documentos simulados carregados e termina sem `sim-doc-%`.
- [ ] **Passo 2: Rodar e ver falhar; implementar; rodar e ver passar** (com `tests/sim-manutencao.test.ts`).
- [ ] **Passo 3: Commit** — `Documentos: documentos na simulação da Manutenção`.

### Revisão final (depois das 7 tarefas)

- Suíte inteira (`npm test`), `npm run typecheck`, `npm run lint`, `npm run build`.
- Revisão do ramo inteiro contra o desenho e contra este plano, com as telas em 320, 390, 820 e 1280.
- Registrar as decisões tomadas na implementação em `/mnt/project-files/documentos/decisoes-entrega4.md`, para o usuário revisar.
