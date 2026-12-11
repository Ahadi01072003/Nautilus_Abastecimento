# Comercial v2 · Entrega 2 (pedido livre) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o cliente pede qualquer dia e hora, com documentos "ciente", equipamentos da base e responsável a bordo, vendo o valor estimado por linha; o Comercial vê os conflitos de horário (selo e quadro), monta a proposta mudando tudo nas linhas e pode propor outro período; o Financeiro deixa de cobrar recobrável de OS do portal.

**Architecture:** uma migração (0045) com as linhas do pedido (`berth_booking_lines`, serviço também como linha), documentos do serviço e colunas novas do pedido. Regras puras em `lib/booking-lines.ts` (linhas, horas sugeridas, documentos) e `lib/booking-conflicts.ts` (conflitos), usadas no servidor e nas telas. Servidor em `lib/bookings.ts`, `lib/portal-services.ts`, `lib/commercial-prices.ts`, `lib/portal.ts`, `lib/portal-admin.ts` e `lib/finance.ts`; telas em `app/portal/page.tsx`, `app/portal/pedidos/page.tsx`, `app/commercial-bookings.tsx` e `app/commercial-services.tsx`.

**Tech Stack:** Next.js 16.3, React 19, TypeScript, postgres.js, `node:test` com banco real (`tests/helpers.ts`, `freshDatabase`).

**Spec:** `docs/superpowers/specs/2026-12-11-comercial-v2-entrega2-design.md` (base: `2026-12-08-portal-comercial-v2-design.md`, Parte B).

## Global Constraints

- Textos, nomes de teste e comentários em português, no estilo denso do repositório (ver `lib/bookings.ts`, `lib/commercial-prices.ts`).
- Valores em centavos inteiros. Valor/hora de 0 a 100000000. Valor de uma linha e total de 0 a 100000000000 (`MAX_CENTS` de `lib/bookings.ts`); linha acima disso: `AppError('Valor muito alto: confira quantidade e horas.')`.
- Linha = quantidade × horas por unidade × valor/hora. Serviço: quantidade 1, horas = horas do período. Equipamento: quantidade 1 a 10 (`MAX_UNITS=10`), horas 1 até as horas do período. Uma linha por tipo de equipamento; exatamente uma linha de serviço por pedido.
- Horas sugeridas de equipamento = horas do período dentro da jornada da Manutenção (`jornadaSetting(ex)` em `lib/maintenance.ts`, hoje 08h–20h; conta com `jornadaHours` de `lib/maintenance-jornada.ts`); se der 0, as horas do período; mínimo 1.
- Documentos do serviço: até 20 (`MAX_DOCS=20`), nome 1 a 120 caracteres, descrição até 300, espaços das pontas tirados.
- O portal nunca recebe: `client_class`, `org_class`, `price_source`, `especial`, `internal_note`, `current_hourly_cents`, `hourly_cents`, `computed_cents`, `recorrente`, `fixo`, nada de conflito, ocupação, berço livre, quantidade de unidades da frota. No portal, o valor/hora se chama `price_cents` e o calculado, `estimate_cents`.
- Pedidos ativos (para conflito): `em_validacao`, `proposta_enviada`, `aceita`. Proposta pode ser enviada ou revisada nessas três situações.
- O pedido original do cliente (`quantity`, `hours`, `hourly_cents`, `computed_cents` das linhas; `berth_bookings.computed_cents`) nunca é sobrescrito depois do envio. A proposta mora em `in_proposal`, `proposed_quantity`, `proposed_hours`, `proposed_cents`.
- Textos exatos:
  - seção do portal: `Documentação que você precisa providenciar`; caixa: `Estou ciente da documentação necessária`;
  - sem "ciente": `Marque que está ciente da documentação necessária.`; lista mudou: `A documentação deste serviço mudou. Confira e marque de novo.` (409);
  - agenda: `O Comercial confere a disponibilidade e responde com a proposta.`;
  - equipamento: título `Equipamentos da base` (opcional), botão `Adicionar equipamento`; tipo inválido, inativo ou sem preço: `Equipamento indisponível. Escolha outro tipo.`; `Quantidade inválida: de 1 a 10.`; `Horas de uso inválidas: de 1 até as horas do período.`; tipo repetido: `Cada tipo de equipamento entra uma vez só. Ajuste a quantidade.`;
  - responsável: título `Responsável a bordo`, campos `Nome` e `Telefone`; faltando: `Informe o nome e o telefone do responsável a bordo.`; telefone com menos de 8 ou mais de 20 dígitos: `Telefone do responsável inválido.`;
  - resumo: `Valor estimado`; `Sem impostos. O valor final vem na proposta do Comercial.`;
  - proposta com outro horário: `O Comercial propôs outro horário: de {período atual} para {período proposto}.`;
  - aceite com período já começado: `O horário proposto já começou. Aguarde uma nova proposta do Comercial.` (409);
  - marcas de linha no portal: `incluído pelo Comercial`, `retirado da proposta`, `você pediu {n} h`, `você pediu {n}` (quantidade); linha da diferença: `Ajuste do Comercial`;
  - Comercial: selos `Conflito` e `Simultâneo`; chip `Em conflito`; quadro `Conflito de horário` (ou `Pedidos no mesmo horário` no simultâneo); botões `Incluir equipamento`, `Tirar da proposta`, `Usar a tabela de hoje`; `Calculado para esta proposta`; `Ajuste sobre as linhas`;
  - revisar depois do aceite: `O cliente já aceitou. Revisar manda uma proposta nova e o pedido volta a esperar a resposta dele.`;
  - tipo repetido na proposta: `Esse tipo já está no pedido: use a linha dele.`; serviço fora da proposta: `O serviço não sai da proposta.`;
  - Financeiro: `OS do portal: cobrança pelo Comercial.`;
  - aviso ao Comercial no aceite de outro período: detalhe termina com ` · aceitou o novo horário`.
- Migração nova: `db/migrations/0045_comercial_pedido_livre.sql`, com `SET LOCAL lock_timeout='15s';` no topo, idempotente, RLS e `REVOKE` da tabela nova como no bloco da 0044, e o bloco final que fixa o `search_path` das funções `nautilus_%` (copiar da 0044). Sem ação de auditoria nova (o serviço continua com `Comercial: serviço salvo`).
- Sem force-push; não citar o identificador do modelo em commits (trailer só `Claude-Session: …`).
- Entre a Tarefa 3 e a 7 a tela do portal não manda o responsável, e entre a 4 e a 8 a do Comercial não manda as linhas: aceito no ramo, porque nada é publicado antes do fim. Os testes de servidor de cada tarefa têm de passar.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npx tsx --test tests/<arquivo>.test.ts`. Ao fim de cada tarefa: `npm run typecheck` e `npm run lint` (o lint já tem 1 erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`; não piorar).
- Telas: toques de 44 px no celular, tabelas viram cartões abaixo de 760 px (padrão `data-label` do Comercial), conferidas em 320, 390, 820, 1024 e 1280 px com `scripts/ui/check-telas.cjs`.

## Review Focus

1. **Cliente encurta o período depois de pôr equipamentos:** as horas acima do novo máximo caem para o máximo na hora, sem sumir a linha e sem o envio voltar com erro (Tarefa 7; o servidor recusa o que passar, Tarefa 3).
2. **Comercial propõe período no passado, além do horizonte de 90 dias ou com minutos quebrados:** 400 com a mensagem da regra atual (`Escolha um período a partir da próxima hora e em até 90 dias.` / `Período inválido.`) e nada gravado (Tarefa 4).
3. **Tipo de equipamento desativado ou sem preço depois do envio:** o pedido mantém a linha com o valor congelado; o detalhe mostra "Hoje: sem preço"; `Usar a tabela de hoje` não mexe nessa linha; aceitar continua funcionando (Tarefa 4).
4. **Telefone com máscara ou +55** (`+55 (22) 99999-0000`): aceito como digitado (aparado), validado pela contagem de dígitos (Tarefa 3).
5. **Linha de documento em branco no diálogo do serviço:** a tela descarta linhas com nome vazio antes de salvar; o servidor recusa nome vazio (Tarefa 2).

---

### Task 1: Migração 0045 e regras puras das linhas e documentos

**Files:**
- Create: `db/migrations/0045_comercial_pedido_livre.sql`, `lib/booking-lines.ts`
- Test: `tests/booking-lines.test.ts` (novo, puro), `tests/pedido-livre-schema.test.ts` (novo)

**Interfaces:**
- Produces (`lib/booking-lines.ts`, sem `db` nem `node:` em tempo de execução, importável pelas telas):
  `MAX_UNITS=10`; `MAX_DOCS=20`; `type ServiceDocument={name:string;description:string}`;
  `normalizeDocuments(v:unknown):ServiceDocument[]` (array obrigatório; `AppError('Documentos inválidos.')` para formato errado; `AppError('Até 20 documentos por serviço.')`; `AppError('Informe o nome de cada documento.')`; nome > 120 ou descrição > 300: `AppError('Documento com texto longo demais.')`);
  `lineCents(quantity:number,hours:number,hourlyCents:number):number` (lança `Valor muito alto: confira quantidade e horas.` acima de 100000000000);
  `periodHoursOf(startsAt:string,endsAt:string):number`;
  `suggestedHours(startsAt:string,endsAt:string,j:Jornada):number`.
- Produces (banco):
  - `portal_services.documents jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents)='array')`, `portal_services.documents_suggested smallint NOT NULL DEFAULT 0 CHECK (IN (0,1))`;
  - `berth_bookings`: `documents_ack jsonb` (array ou nulo), `documents_ack_at text`, `onboard_name text NOT NULL DEFAULT ''`, `onboard_phone text NOT NULL DEFAULT ''`, `proposed_starts_at timestamptz`, `proposed_ends_at timestamptz` (os dois juntos ou nenhum, hora cheia, fim > início), `requested_starts_at timestamptz`, `requested_ends_at timestamptz` (idem);
  - `berth_booking_lines(id text PK, booking_id text NOT NULL REFERENCES berth_bookings(id), position int NOT NULL, kind text NOT NULL CHECK IN ('servico','equipamento'), origin text NOT NULL DEFAULT 'cliente' CHECK IN ('cliente','comercial'), equipment_type_id text REFERENCES equipment_types(id), quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 10), hours int NOT NULL CHECK (hours > 0), hourly_cents int NOT NULL CHECK faixa, price_source text NOT NULL DEFAULT 'classe' CHECK IN ('classe','especial'), computed_cents bigint NOT NULL CHECK (>=0), in_proposal smallint CHECK (IN (0,1)), proposed_quantity int CHECK (BETWEEN 1 AND 10), proposed_hours int CHECK (>0), proposed_cents bigint CHECK (>=0), created_at text NOT NULL, CHECK ((kind='servico')=(equipment_type_id IS NULL)), CHECK (kind='equipamento' OR quantity=1), CHECK (kind='equipamento' OR origin='cliente'))`; único parcial `(booking_id) WHERE kind='servico'`; único `(booking_id,equipment_type_id)`; índice `(booking_id,position)`.
  - Preenchimento: uma linha `servico` (`position 0`, `quantity 1`, `hours`, `hourly_cents`, `computed_cents` do pedido; `in_proposal=1`, `proposed_quantity=1`, `proposed_hours=hours`, `proposed_cents=proposed_cents` quando `proposal_version>0`) para cada pedido sem linha de serviço; `requested_*` = período do pedido onde nulo. Reaplicar não muda nada.

- [ ] **Step 1: Testes que falham**
  - `tests/booking-lines.test.ts`: `lineCents(2,4,150000)===1200000`; `lineCents(10,2160,100000000)` lança `/Valor muito alto/`; `periodHoursOf('2030-01-16T01:00:00Z','2030-01-16T05:00:00Z')===4`; `suggestedHours` com jornada 08:00–20:00: período 10h–15h SP (`2030-01-15T13:00Z`→`18:00Z`) = 5; três dias inteiros 00h→00h = 36; 22h–02h SP (`2030-01-16T01:00Z`→`05:00Z`) = 4 (fora da jornada, vale o período); 19h–21h SP = 1; `normalizeDocuments([{name:'  APR do cliente ',description:''}])` → `[{name:'APR do cliente',description:''}]`; nome vazio lança `/Informe o nome/`; 21 itens lança `/Até 20/`; `normalizeDocuments('x')` lança `/Documentos inválidos/`; `normalizeDocuments([{name:'a'.repeat(121)}])` lança `/longo demais/`.
  - `tests/pedido-livre-schema.test.ts` (com `freshDatabase` e `seedBooking`):
    - `migração 0045: linha do serviço criada para pedidos antigos e reaplicação não duplica` — apagar as linhas, rodar o SQL da 0045 de novo (leitura do arquivo como em `tests/commercial-schema.test.ts:33`), conferir 1 linha `servico` com horas, valor/hora e calculado do pedido e `requested_starts_at` = `starts_at`; rodar de novo = ainda 1.
    - `migração 0045: uma linha de serviço por pedido e um tipo por pedido` — segunda linha `servico` falha `23505`; mesmo `equipment_type_id` duas vezes falha `23505`; `servico` com `equipment_type_id` falha `23514`; equipamento com `quantity=11` falha `23514`.
    - `migração 0045: período proposto anda junto` — só `proposed_starts_at` falha `23514`.
- [ ] **Step 2: Rodar e ver falhar** — `npx tsx --test tests/booking-lines.test.ts tests/pedido-livre-schema.test.ts` (com o `TEST_DATABASE_URL` dos Global Constraints): FAIL (módulo e colunas não existem).
- [ ] **Step 3: Implementar** a migração e `lib/booking-lines.ts`. `suggestedHours` usa `jornadaHours(fromMs,toMs,j)` e arredonda para baixo; o tipo `Jornada` vem de `lib/maintenance-jornada.ts` (import de tipo só).
- [ ] **Step 4: Rodar e ver passar** — os dois arquivos, mais `tests/bookings.test.ts` e `tests/commercial-schema.test.ts` (nada antigo quebra).
- [ ] **Step 5: Commit** — `git add db/migrations/0045_comercial_pedido_livre.sql lib/booking-lines.ts tests/booking-lines.test.ts tests/pedido-livre-schema.test.ts && git commit -m "Comercial v2 E2: migração 0045 e regras das linhas do pedido"`.

### Task 2: Documentos exigidos no serviço (Comercial › Serviços) e listas sugeridas

**Files:**
- Modify: `lib/portal-services.ts`, `lib/portal-admin.ts` (rota `commercial/services/save` passa `documents`), `app/commercial-services.tsx`, `app/commercial.css`
- Create: `scripts/sim/comercial-documentos.ts` (listas sugeridas e o SQL para o `nautilus_teste`)
- Test: `tests/service-documents.test.ts` (novo)

**Interfaces:**
- Consumes: `normalizeDocuments`, `MAX_DOCS` (Tarefa 1).
- Produces: `saveService(db,actor,input)` aceita `documents?:unknown` (ausente = mantém a lista atual; presente = normaliza e grava, e `documents_suggested` vira 0 sempre que o diálogo salva); o `before`/`after` da auditoria `Comercial: serviço salvo` inclui `documents`. `listServices` traz `documents` e `documents_suggested`. `documentsVersion(list:ServiceDocument[]):string` em `lib/portal-services.ts` (sha-256 hex, 16 primeiros caracteres, de `JSON.stringify(list)`). `SUGGESTED_DOCUMENTS:Record<string,ServiceDocument[]>` (chave = nome do serviço, como no teste: os 24 nomes ativos do `nautilus_teste`) e `suggestedDocumentsSql():string` em `scripts/sim/comercial-documentos.ts`: um `UPDATE portal_services SET documents=…, documents_suggested=1 WHERE lower(name)=lower(…) AND documents='[]'::jsonb` por serviço.

- [ ] **Step 1: Testes que falham** (`tests/service-documents.test.ts`):
  - `serviço guarda a lista de documentos normalizada e audita antes e depois` — salvar com `[{name:' APR ',description:'Análise preliminar'}]` grava `[{name:'APR',description:'Análise preliminar'}]`; a auditoria tem `before.documents` e `after.documents`.
  - `salvar sem documents mantém a lista; salvar o diálogo tira o selo de sugestão` — `documents_suggested=1` vira 0 ao salvar com `documents`.
  - `nome em branco é recusado` (`/Informe o nome de cada documento/`).
  - `documentsVersion muda quando a lista muda e não muda ao salvar igual`.
  - `listas sugeridas: SQL idempotente e só onde a lista está vazia` — criar 2 serviços com nomes de `SUGGESTED_DOCUMENTS` (um já com lista própria), rodar `suggestedDocumentsSql()` duas vezes: o vazio recebe a lista com `documents_suggested=1`, o outro fica igual; toda lista sugerida passa por `normalizeDocuments`; as 24 chaves existem.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** Servidor como nas Interfaces. Tela: no diálogo do serviço, seção "Documentos exigidos do cliente" (uma linha por documento com nome e descrição, botões subir, descer e remover com 44 px no celular, "Adicionar documento" até 20), linhas com nome vazio descartadas antes de enviar; selo `Sugestão do sistema · revise` quando `documents_suggested=1`; a tabela ganha a coluna "Documentos" com a contagem (`data-label`). Listas sugeridas: o construtor escreve as 24 listas (2 a 4 documentos plausíveis por serviço; ex.: Inspeção subaquática → APR do cliente, Autorização de mergulho do armador, Plano de mergulho) e registra a premissa no cabeçalho do arquivo.
- [ ] **Step 4: Rodar e ver passar**; `typecheck` e `lint`.
- [ ] **Step 5: Commit** — `Comercial v2 E2: documentos exigidos por serviço`.

### Task 3: Envio do pedido livre (servidor e leituras do portal)

**Files:**
- Modify: `lib/bookings.ts` (`submitBooking`, `listMyBookings`), `lib/commercial-prices.ts`, `lib/berths.ts` (`availability` sem ocupação), `lib/portal.ts` (leituras e corpo do envio), `docs/api/portal-v1.yaml`
- Test: `tests/pedido-livre.test.ts` (novo), `tests/bookings.test.ts` (o teste "envio recusa hora vermelha…" vira "pedido sobreposto é aceito"), `tests/portal-isolation.test.ts`, `tests/portal.test.ts`

**Interfaces:**
- Consumes: Tarefas 1 e 2.
- Produces:
  - `equipmentPriceFor(ex:Executor,orgId:string,typeId:string):Promise<{hourlyCents:number;source:'classe'|'especial'}|null>` em `lib/commercial-prices.ts` (null = tipo inexistente, inativo ou sem os três preços).
  - `submitBooking(ex,s,input:{serviceId;vesselId?;vessel?;startsAt;endsAt;notes?;equipment?:unknown;documentsAck?:unknown;documentsVersion?:unknown;onboard?:unknown},nowMs)` → `{id,osNumber}`. `equipment` = `[{typeId,quantity,hours}]` (ausente = nenhum). Não consulta mais `berth_occupancy`.
  - Leituras do portal: `services` → `{id,name,description,price_cents,documents,documents_version}[]`; `equipment-types` (rota nova) → `{jornada:{start,end},types:{id,name,price_cents}[]}` (jornada de `jornadaSetting`, para a tela sugerir as horas; tipos ativos com preço, por nome); `availability` → mesmo formato, `free` = só a regra de tempo (agora até o horizonte), mesmo sem berço ativo.
  - `listMyBookings` acrescenta: `onboard_name`, `onboard_phone`, `documents_ack` (lista ou nulo), `documents_ack_at`, `requested_starts_at`, `requested_ends_at`, `estimate_cents` (= `computed_cents` do pedido), `proposed_starts_at`/`proposed_ends_at` (só com proposta vigente), `lines:[{id,kind,name,origin,quantity,hours,price_cents,estimate_cents,proposal:{included,quantity,hours,cents}|null}]` (`proposal` só quando `proposal_version>0`; linha `origin='comercial'` só existe com proposta).

- [ ] **Step 1: Testes que falham**
  - `tests/pedido-livre.test.ts`:
    - `pedido sobreposto a outro pedido, a um confirmado e a um bloqueio é aceito` (um só berço ativo, com um pedido confirmado numa parte do período e um bloqueio na outra: o envio passa, e um segundo envio no mesmo período também).
    - `linhas: serviço e equipamentos com o preço da classe e o especial, total = soma` — cliente Recorrente, tipo com 3 preços, preço especial noutro tipo; linhas gravadas com `hourly_cents`, `price_source`, `computed_cents`; `berth_bookings.computed_cents` = soma.
    - `equipamento inválido, inativo ou sem preço é recusado` (`/Equipamento indisponível/`); `quantidade 0 e 11 recusadas`; `horas 0 e acima do período recusadas`; `tipo repetido recusado` (`/entra uma vez só/`).
    - `documentos: ciente obrigatório, lista gravada, lista trocada no meio dá 409, serviço sem lista dispensa` (`documents_ack` = lista do banco, `documents_ack_at` preenchido).
    - `responsável a bordo obrigatório; telefone com máscara aceito; poucos dígitos recusado`.
    - `listMyBookings: linhas com price_cents e estimate_cents, sem proposta antes da proposta`.
  - `tests/portal-isolation.test.ts` `o cliente nunca recebe classe nem preço (nem o dele)` vira `o cliente nunca recebe classe, origem do preço nem dado interno`: FORBIDDEN dos Global Constraints, em `bookings`, `services`, `equipment-types`, `me`, `vessels`; `equipment-types` sem `units` nem quantidade de unidades; a lista fixa de rotas inclui `equipment-types`.
  - `tests/portal.test.ts` `availability nunca contém…`: com todos os berços ocupados numa hora futura, `free` é `true` nessa hora.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** Ordem dentro da transação do envio: valida tudo (inclusive preços das linhas) antes de `nextval('work_order_number_seq')`, para um envio recusado não gastar número de OS. Telefone: guarda aparado como digitado, valida 8 a 20 dígitos. A versão da lista vem de `documentsVersion`. O aviso `portal_pedido` não muda. Atualizar `docs/api/portal-v1.yaml` (rotas `services`, `equipment-types`, `availability`, `bookings`, `bookings/submit`).
- [ ] **Step 4: Rodar e ver passar** — os quatro arquivos e `tests/portal-admin.test.ts`; `typecheck` e `lint`.
- [ ] **Step 5: Commit** — `Comercial v2 E2: pedido livre com equipamentos, documentos e responsável`.

### Task 4: Proposta por linha, contraproposta de período e confirmação

**Files:**
- Modify: `lib/bookings.ts` (`proposeBooking`, `answerProposal`, `bookingDetail`, `confirmBooking`, `bookingMail`, nova `setOnboard`), `lib/portal-admin.ts` (corpo de `commercial/bookings/propose`, rota `commercial/bookings/onboard`), `lib/portal.ts` (`bookings/answer` passa `nowMs` padrão)
- Test: `tests/proposta-linhas.test.ts` (novo), `tests/bookings.test.ts` (o `propose` auxiliar passa a mandar linhas)

**Interfaces:**
- Consumes: Tarefas 1 e 3 (`equipmentPriceFor`, `lineCents`, `periodHoursOf`).
- Produces:
  - `proposeBooking(ex,actor,input:{id;version;proposedCents:unknown;proposalText?;internalNote?;period?:{startsAt:string;endsAt:string}|null;lines:{id:string;included:boolean;quantity:number;hours:number;cents:number}[];added?:{typeId:string;quantity:number;hours:number;cents:number}[]},nowMs=Date.now())` → `{id,proposalVersion,mail}`. `lines` traz **todas** as linhas atuais do pedido (as do cliente e as incluídas antes); incluída que vem com `included:false` é apagada; a do cliente fica `in_proposal=0`. Serviço: `included` obrigatório, horas = horas do período proposto (o servidor ignora as enviadas), quantidade 1. Equipamento: horas 1 até as do período proposto. Incluída: tipo ativo com preço (`hourly_cents` = `equipmentPriceFor` de hoje, `origin='comercial'`, `quantity`/`hours`/`computed_cents` = os da proposta). Período igual ao atual grava nulo. Situações: `em_validacao`, `proposta_enviada`, `aceita` (volta a `proposta_enviada`).
  - `answerProposal(ex,s,input,nowMs=Date.now())`: aceite com período proposto adota `starts_at`/`ends_at`/`hours`, grava `requested_*` se nulos e limpa `proposed_starts_at/ends_at`; período proposto que já começou → 409 com o texto exato. O aviso `portal_resposta` ganha ` · aceitou o novo horário` quando houve período.
  - `setOnboard(ex,actor,{id;version;name;phone})` → `{id}`; recusada em `recusada`, `recusada_cliente`, `cancelada`; incrementa `version`.
  - `bookingDetail` acrescenta `lines` (com `type_name`, `type_active`, `today_hourly_cents` = preço de hoje do cliente ou nulo), `documents_ack`, `documents_ack_at`, `onboard_*`, `requested_*`, `proposed_*`.
  - `confirmBooking`: a descrição do planejamento vira `Pedido do portal · {serviço} · {embarcação} · {berço}` + ` · Equipamentos: 1× Guindaste (4 h), 2× Empilhadeira (3 h)` (composição da proposta aceita) + ` · Responsável a bordo: {nome} ({telefone})`, cortada em 2000.
  - `bookingMail('proposta',…)`: lista as linhas na proposta e o período proposto quando houver (`BookingMailData` ganha `lines` e `proposedPeriod`).

- [ ] **Step 1: Testes que falham** (`tests/proposta-linhas.test.ts`):
  - `proposta grava valor por linha e total; cliente vê as linhas da proposta`.
  - `Comercial muda quantidade e horas, tira linha do cliente e inclui tipo novo` — `in_proposal=0` na tirada, incluída com `origin='comercial'` e preço de hoje; `listMyBookings` mostra as quatro situações; o pedido original (`quantity`, `hours`, `computed_cents`) fica igual.
  - `revisão apaga a incluída que saiu e mantém a do cliente com in_proposal=0`.
  - `serviço não sai da proposta`; `horas acima do período proposto recusadas`; `tipo repetido na proposta recusado`; `linha de outro pedido ou linha faltando dá 409 Este pedido mudou. Atualize a tela.`
  - `contraproposta de período: aceite adota período e composição e guarda o pedido`; `período proposto no passado ou além do horizonte recusado na proposta`; `aceite com período já começado dá 409 e o pedido fica em proposta_enviada`.
  - `revisar a partir de aceita volta a proposta_enviada e o aceite antigo dá 409`.
  - `tipo desativado depois do envio: linha mantém o valor; detalhe traz today_hourly_cents nulo; aceite funciona`.
  - `responsável: Comercial corrige; pedido cancelado recusa`.
  - `confirmação leva equipamentos aceitos e responsável na descrição do planejamento`.
  - `aviso de resposta diz aceitou o novo horário`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** como nas Interfaces, tudo numa transação, com o UPDATE do pedido condicionado à `version` como hoje.
- [ ] **Step 4: Rodar e ver passar** — `tests/proposta-linhas.test.ts`, `tests/bookings.test.ts`, `tests/portal.test.ts`, `tests/alerts-comercial.test.ts`; `typecheck` e `lint`.
- [ ] **Step 5: Commit** — `Comercial v2 E2: proposta por linha e contraproposta de período`.

### Task 5: Conflitos de horário (só Comercial)

**Files:**
- Create: `lib/booking-conflicts.ts`
- Modify: `lib/bookings.ts` (`listBookings` e `bookingDetail`)
- Test: `tests/booking-conflicts.test.ts` (novo: puro e com banco)

**Interfaces:**
- Produces (`lib/booking-conflicts.ts`, puro): `type ConflictBooking={id:string;startsMs:number;endsMs:number}`; `type Busy={berthId:string;startsMs:number;endsMs:number}`; `type Stretch={startsMs:number;endsMs:number;requests:number;occupied:number;capacity:number}`; `type ConflictInfo={state:'conflito'|'simultaneo'|null;groupIds:string[];overlapIds:string[];worst:Stretch|null}`; `conflicts(bookings:ConflictBooking[],busy:Busy[],capacity:number):Map<string,ConflictInfo>`.
  Regra (spec §6.6): grupo = componentes ligados por sobreposição; por hora, `requests` = pedidos do grupo naquela hora, `occupied` = berços distintos de `busy` naquela hora; Conflito se alguma hora **do próprio pedido** tem `requests+occupied>capacity`; Simultâneo se divide hora com outro e cabe; `worst` = o trecho contínuo mais longo, dentro do pedido, com o maior `requests+occupied` (Conflito) ou com outro pedido junto (Simultâneo).
- Produces (`lib/bookings.ts`): `listBookings` acrescenta `conflict_state:'conflito'|'simultaneo'|null` a cada pedido ativo (nulo nos demais). `bookingDetail` acrescenta `conflict:{state,worst,group:{id,os_number,org_name,org_class,status,starts_at,ends_at,overlaps:boolean}[]}|null` (grupo ordenado pela classe de hoje e por quem pediu primeiro, sem o próprio pedido). Período efetivo: o proposto, se houver; senão o do pedido. `busy` = `berth_occupancy` de berços ativos; `capacity` = berços ativos.

- [ ] **Step 1: Testes que falham**
  - puros: `cadeia A 08–12, B 11–15, C e D 13–15 com 2 berços: A Simultâneo, B, C e D Conflito`; `dois pedidos que cabem em 3 berços: Simultâneo`; `pedido sozinho com todos os berços ocupados numa hora: Conflito com occupied=capacity`; `pedido sozinho e livre: null`; `worst do conflito é o trecho 13h–15h com requests 3, capacity 2`.
  - com banco: `listBookings marca conflito e usa o período proposto`; `bookingDetail traz o grupo ordenado por classe de hoje`; `bloqueio de berço conta como ocupado`; `pedidos encerrados não entram`.
  - `tests/portal-isolation.test.ts`: nenhuma resposta do portal contém `conflict`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** (uma consulta dos pedidos ativos e outra da ocupação na janela deles; cálculo por hora em memória).
- [ ] **Step 4: Rodar e ver passar**; `typecheck` e `lint`.
- [ ] **Step 5: Commit** — `Comercial v2 E2: conflitos de horário`.

### Task 6: Financeiro ignora as OS do portal

**Files:**
- Modify: `lib/finance.ts` (e `lib/exports.ts`, se a exportação de recobráveis consulta `equipment_uses`/`reservations` direto), a tela da OS do Financeiro que usa `orderUses` (achar por `finance/order` em `app/`)
- Test: `tests/finance-portal.test.ts` (novo)

**Interfaces:**
- Produces: em toda consulta de `lib/finance.ts`/`lib/exports.ts` que alimenta o motor de diárias ou o previsto (`usesNear`, `forecast`, `dailyRows`, `forecastRows`, `financePanel`, `newDailies` e as de exportação), o filtro `NOT EXISTS (SELECT 1 FROM berth_bookings k WHERE k.os_number=w.number)`. `orderUses` devolve `portal:true` para OS do portal (e nenhuma diária); a tela mostra `OS do portal: cobrança pelo Comercial.`

- [ ] **Step 1: Testes que falham** — `OS do portal com uso de equipamento e tarifa: sem diária no painel, nas diárias e no previsto`; `OS comum do mesmo cliente e equipamento continua com diária e não junta com o uso da OS do portal`; `orderUses da OS do portal traz portal:true`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — o novo e `tests/finance*.test.ts`, `tests/recoverables.test.ts` (a flake conhecida é `tests/finance.test.ts` "banco: uso não é apagado…"); `typecheck` e `lint`.
- [ ] **Step 5: Commit** — `Comercial v2 E2: recobráveis ignoram OS do portal`.

### Task 7: Telas do portal (Novo pedido e Meus pedidos)

**Files:**
- Modify: `app/portal/page.tsx`, `app/portal/pedidos/page.tsx`, `app/portal/agenda-grid.tsx` (legenda sem vermelho), `app/portal/portal.css`, `lib/agenda-time.ts` (só se a legenda/estado precisar)
- Test: `tests/agenda-time.test.ts` (se mexer), `tests/booking-lines.test.ts` (helper de tela, se criar)

**Interfaces:**
- Consumes: leituras e envio da Tarefa 3 (a jornada da sugestão vem de `equipment-types`); `listMyBookings` da Tarefa 4; `MAX_UNITS`, `suggestedHours`, `lineCents` (Tarefa 1). O servidor não depende da sugestão: ela só preenche o campo.

- [ ] **Step 1:** Novo pedido na ordem do spec §6.2 (serviço com o valor/hora; documentos e "ciente" logo abaixo do serviço escolhido; embarcação; período com o texto exato; equipamentos com tipo, quantidade 1 a 10 e horas; responsável; observações; resumo com as linhas e o `Valor estimado`). Mudar o período corta as horas acima do novo máximo e atualiza as sugestões que o cliente não mexeu. 409 de documentos recarrega a lista do serviço e desmarca o "ciente". Botão "Enviar pedido" só pede o que falta (texto atual "Para enviar, escolha …" ganha "o responsável a bordo" e "o ciente da documentação").
- [ ] **Step 2:** Meus pedidos com as linhas (estimado), responsável e documentação ciente; proposta com linhas, marcas, `Ajuste do Comercial`, total e o destaque de outro horário; 409 do aceite mostra o texto do servidor.
- [ ] **Step 3: Conferir telas** — semente local (Tarefa 9 pode ser adiantada) e `check-telas.cjs` nas larguras dos Global Constraints, com o portal (`/portal`, `/portal/pedidos`); capturas em `/mnt/project-files/comercial-v2/entrega2/telas/`.
- [ ] **Step 4:** `typecheck`, `lint` e os testes das Tarefas 3 e 4.
- [ ] **Step 5: Commit** — `Comercial v2 E2: telas do portal do pedido livre`.

### Task 8: Telas do Comercial (Pedidos)

**Files:**
- Modify: `app/commercial-bookings.tsx`, `app/commercial.css`, `lib/commercial-ui.ts` (cálculos da proposta, puros)
- Test: `tests/commercial-ui.test.ts`

**Interfaces:**
- Consumes: Tarefas 4 e 5.
- Produces (`lib/commercial-ui.ts`): `proposalDraft(detail:R,period:{startsAt:string;endsAt:string}):DraftLine[]` (sugestões por linha pela regra do spec §6.5: serviço = horas do período; equipamento = menor entre as horas pedidas pelo cliente e as do período; valor = quantidade × horas × valor/hora gravado; parte do pedido original, não da composição aceita); `todayPrices(lines:DraftLine[],detail:R):DraftLine[]` (troca o valor pelo de hoje onde `today_hourly_cents` não é nulo); `draftTotal(lines:DraftLine[]):number`; `conflictSummary(worst:Stretch,state:'conflito'|'simultaneo'):string` (ex.: `15/12 13h–15h · 3 pedidos para 1 berço livre (1 de 2 já ocupado)`).

- [ ] **Step 1: Testes que falham** (`tests/commercial-ui.test.ts`): `proposalDraft` com período mais curto corta as horas; com período mais longo volta às horas pedidas pelo cliente (não às já propostas); `todayPrices` mantém a linha sem preço de hoje; `draftTotal`; `conflictSummary` no singular e no plural.
- [ ] **Step 2: Rodar e ver falhar; Step 3: implementar** os helpers e a tela: selo `Conflito`/`Simultâneo` e chip `Em conflito` na fila; no detalhe, quadro de linhas (pedido e proposta, "Hoje: R$ X/h" ou "Hoje: sem preço"), documentação ciente, responsável editável (rota `commercial/bookings/onboard`), quadro de conflito com "Abrir" (abre o pedido na mesma tela); formulário da proposta com período (data e hora cheia), linhas editáveis (quantidade, horas, valor, `Tirar da proposta`), `Incluir equipamento` (tipos de `commercial/equipment-prices` com preço), `Usar a tabela de hoje`, `Calculado para esta proposta`, total editável com `Ajuste sobre as linhas`, texto e nota; botão de revisar também em `aceita`, com o aviso exato.
- [ ] **Step 4: Conferir telas** — `check-telas.cjs` no módulo do Comercial (pedidos) nas larguras, com o diálogo/formulário aberto; capturas na mesma pasta.
- [ ] **Step 5:** `typecheck`, `lint`, testes; **commit** — `Comercial v2 E2: telas do Comercial para pedido livre`.

### Task 9: Semente de telas, roteiro de teste e conferência final

**Files:**
- Modify: `scripts/ui/seed-comercial.ts` (pedidos com linhas, documentos, responsável, um grupo em conflito, um simultâneo, uma contraproposta com outro período e linhas mudadas)
- Create: `/mnt/project-files/comercial-v2/roteiro-entrega2.md` (passo a passo no site de teste, como o `roteiro-entrega1.md`)

- [ ] **Step 1:** Semente idempotente pelas funções do sistema (envio, proposta, aceite), só no `nautilus_ui`.
- [ ] **Step 2:** Rodar `check-telas.cjs` em todas as telas mexidas (portal: novo pedido, meus pedidos; Comercial: pedidos, serviços) em 320, 390, 820, 1024 e 1280; zero falhas.
- [ ] **Step 3:** Roteiro de teste para o usuário (o que clicar no teste, com os dados que existem lá) e a lista de dados a criar no `nautilus_teste` depois da migração (as listas sugeridas da Tarefa 2).
- [ ] **Step 4:** Suíte inteira (`npm test` com o `TEST_DATABASE_URL`), `typecheck`, `lint`.
- [ ] **Step 5: Commit** — `Comercial v2 E2: semente de telas e roteiro`.
