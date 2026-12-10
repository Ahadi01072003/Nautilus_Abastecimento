# Comercial v2 · Entrega 1 (cadastro próprio, classes e preços) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o cliente se cadastra sozinho no portal e o Comercial aprova escolhendo a classe (Spot, Recorrente, Fixo); serviços e tipos de equipamento têm preço por classe e preço especial por cliente; o pedido congela o preço da classe; três avisos novos no sino para o Comercial.

**Architecture:** uma migração (0044) com a estrutura e os valores iniciais. Regras puras em `lib/cnpj.ts` e `lib/commercial-pricing.ts` (usadas no servidor e nas telas). Servidor do Comercial em `lib/commercial-prices.ts` (preços e classe) e `lib/portal-signup.ts` (cadastro e aprovação), ligados às rotas fixas de `lib/portal-admin.ts`; a rota pública `signup` entra em `app/api/portal/v1/[...path]/route.ts`. O valor/hora do tipo (`equipment_types.hourly_cents`) passa a ser o Spot, editado só pelo Comercial; o lucro cessante continua lendo esse campo.

**Tech Stack:** Next.js 16.3, React 19, TypeScript, postgres.js, `node:test` com banco real (`tests/helpers.ts`, `freshDatabase`).

**Spec:** `docs/superpowers/specs/2026-12-10-comercial-v2-entrega1-design.md` (base: `2026-12-08-portal-comercial-v2-design.md`, Parte A).

## Global Constraints

- Textos, nomes de teste e comentários em português, no estilo denso do repositório (ver `lib/portal-admin.ts`, `lib/bookings.ts`).
- Classes: `spot` | `recorrente` | `fixo`; rótulos `Spot`, `Recorrente`, `Fixo`; prioridade Fixo > Recorrente > Spot, depois quem pediu primeiro.
- Valores em centavos, inteiros de 0 a 100000000. Recorrente = Spot × 0,9 e Fixo = Spot × 0,8, arredondados para a dezena de reais (múltiplo de 1000 centavos, meio para cima): 65000 → 59000 e 52000; 15000 → 14000 e 12000; 25000 → 23000 e 20000. Em TypeScript, só aritmética inteira (`Math.round(spot*9/10000)*1000`, `Math.round(spot*8/10000)*1000`); no SQL, `round(x*0.9/1000.0)*1000` (numérico exato).
- CNPJ guardado só com 14 dígitos; raiz = 8 primeiros. Uma empresa pode ter vários CNPJs; um CNPJ é de uma empresa só.
- Cadastro sem senha: o usuário do portal nasce na aprovação, sem senha, com o convite de 7 dias (`createInvite(tx,userId,'convite',actorId)`), link mostrado ao Comercial e enviado por e-mail só se `portalMailer().available()`.
- Limites do cadastro: ação `portal_signup` em `rateLimit` = 3 por minuto por `clientKey`; no máximo 10 em análise com o mesmo CNPJ; no máximo 100 em análise no total.
- Textos exatos:
  - sucesso do cadastro: `Cadastro enviado. O Comercial da Nautilus vai analisar. Quando for aprovado, você receberá um link para criar a sua senha.`
  - recusa genérica: `Não foi possível concluir o cadastro com estes dados.`
  - teto: `Cadastro temporariamente indisponível. Tente mais tarde.`
  - criar usuário com e-mail em análise: `Este e-mail tem um cadastro em análise. Analise-o na aba Cadastros.`
  - valor/hora fora do Comercial: `O valor/hora agora é o preço Spot do tipo, definido no Comercial › Equipamentos.`
  - aviso de domínio: `E-mail de domínio diferente dos usuários desta empresa: confirme com o cliente antes de aprovar.`
  - tela de equipamentos: `O Spot é também a base do lucro cessante da Manutenção.`
  - ao salvar Spot diferente: `Este valor também muda a estimativa de lucro cessante das corretivas em andamento.`
  - leitura na Manutenção/Cadastros: `R$ 1.500,00/h · preço Spot, definido pelo Comercial` (sem preço: `Sem preço · definido pelo Comercial`).
  - sugestão por raiz: `Mesmo grupo pela raiz do CNPJ`.
- Ações de auditoria novas (exatas): `Comercial: cadastro aprovado`, `Comercial: cadastro recusado`, `Comercial: cadastro reaberto`, `Comercial: classe do cliente alterada`, `Comercial: serviço salvo`, `Comercial: preço do tipo de equipamento alterado`, `Comercial: preço especial alterado`, `Comercial: CNPJ vinculado à empresa`. A empresa nova criada na aprovação usa a ação existente `Comercial: empresa cliente cadastrada` (depois de inserir `portal_clients` com `created_by` = quem aprova).
- Avisos novos (catálogo, nesta ordem no fim de `ALERT_ORDER`): `portal_cadastro` "Cadastro do portal em análise", `portal_pedido` "Novo pedido do portal", `portal_resposta` "Proposta respondida pelo cliente"; módulo `comercial` ("Comercial"); gravidade `info`; `repeats:true`; `orgId:null` (o Comercial vê todos os clientes).
- Migração nova: `db/migrations/0044_comercial_cadastro_precos.sql`, com `SET LOCAL lock_timeout='15s';` no topo, idempotente (`IF NOT EXISTS`, `UPDATE … WHERE … IS NULL`), e o bloco final que fixa o `search_path` das funções `nautilus_%` (copiar da 0043).
- Sem force-push; não citar o identificador do modelo em commits.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npx tsx --test tests/<arquivo>.test.ts`. Ao fim de cada tarefa: `npm run typecheck` e `npm run lint` (o lint já tem 1 erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`; não piorar).
- Telas: toques de 44 px no celular, tabelas viram cartões abaixo de 760 px (padrão `data-label` do Comercial), conferidas em 320, 390, 820 e 1280 px.

## Review Focus

1. **CNPJ digitado com máscara, espaços ou colado com texto** (`12.345.678/0001-90 `): esperado aceitar e guardar `12345678000190`; CNPJ com 14 dígitos iguais (`11111111111111`) passa no cálculo ingênuo e tem de ser recusado (Tarefa 1).
2. **Dois cadastros com o mesmo e-mail enviados ao mesmo tempo:** um passa e o outro recebe a recusa genérica, sem erro 500 (índice único + tradução do `23505`; Tarefa 4).
3. **Aprovar duas vezes (duas abas do Comercial):** a segunda recebe 409 "Outra pessoa já analisou este cadastro. Atualize a tela." e nada é criado em dobro (versão do cadastro; Tarefa 4).
4. **Tipo de equipamento sem preço:** a tela mostra "Sem preço", a Manutenção mostra `Sem preço · definido pelo Comercial`, o lucro cessante continua `null` sem erro (Tarefas 2 e 8).
5. **Classe trocada entre o envio do pedido e a proposta:** o pedido mantém o valor congelado e a classe do envio; o detalhe mostra "Pela tabela de hoje" só quando o valor muda (Tarefa 3).

---

### Task 1: Migração 0044 e regras puras (CNPJ, classes e preços derivados)

**Files:**
- Create: `db/migrations/0044_comercial_cadastro_precos.sql`
- Create: `lib/cnpj.ts`, `lib/commercial-pricing.ts`
- Modify: `lib/alert-types.ts` (só o catálogo dos 3 tipos novos, ver Step 3)
- Test: `tests/commercial-schema.test.ts` (novo), `tests/commercial-pricing.test.ts` (novo, puro)

**Interfaces:**
- Produces (`lib/cnpj.ts`): `cnpjDigits(v:unknown):string` (tira tudo que não é dígito; `AppError('CNPJ inválido.')` se não tiver 14 dígitos, se forem todos iguais ou se os verificadores não conferirem); `isValidCnpj(d:string):boolean`; `cnpjRoot(d:string):string`; `formatCnpj(d:string):string` (`12.345.678/0001-90`).
- Produces (`lib/commercial-pricing.ts`, sem importar `db` em tempo de execução): `type ClientClass='spot'|'recorrente'|'fixo'`; `CLIENT_CLASSES:ClientClass[]` (ordem de exibição spot, recorrente, fixo); `CLASS_LABEL`; `CLASS_RANK:{fixo:0,recorrente:1,spot:2}`; `isClientClass(v:unknown):v is ClientClass`; `type PriceTriple={spotCents:number;recorrenteCents:number;fixoCents:number}`; `derivedPrices(spotCents:number):{recorrenteCents:number;fixoCents:number}`; `classPrice(t:PriceTriple,c:ClientClass):number`; `priceTriple(input:{spotCents:unknown;recorrenteCents:unknown;fixoCents:unknown}):PriceTriple` (`AppError('Valor por hora inválido.')`).
- Produces (banco):
  - `org_cnpjs(cnpj char(14) PRIMARY KEY CHECK (cnpj ~ '^\d{14}$'), org_id text NOT NULL REFERENCES requester_orgs(id), created_at text NOT NULL, created_by text REFERENCES members(id), created_by_name text NOT NULL DEFAULT '')`, índices em `org_id` e em `substr(cnpj,1,8)`.
  - `portal_clients.client_class text NOT NULL DEFAULT 'spot' CHECK (client_class IN ('spot','recorrente','fixo'))`.
  - `portal_client_class_history(id text PK, org_id text NOT NULL REFERENCES portal_clients(org_id), from_class text NULL, to_class text NOT NULL, reason text NOT NULL DEFAULT '', changed_at text NOT NULL, changed_by text REFERENCES members(id), changed_by_name text NOT NULL DEFAULT '')` (`from_class` nulo = classe dada na abertura do portal).
  - `portal_signups(id text PK, kind text CHECK IN ('empresa_nova','acesso'), cnpj char(14) NOT NULL CHECK dígitos, legal_name, trade_name DEFAULT '', company_phone, city, uf char(2), person_name, email CHECK (email=lower(email)), person_phone, job_title, terms_version int, terms_accepted_at text, target_org_id text REFERENCES requester_orgs(id), status text NOT NULL DEFAULT 'em_analise' CHECK IN ('em_analise','aprovado','recusado'), refuse_reason text NOT NULL DEFAULT '', decided_at, decided_by REFERENCES members(id), decided_by_name, result_org_id REFERENCES requester_orgs(id), result_user_id REFERENCES portal_users(id), created_at text NOT NULL, version int NOT NULL DEFAULT 0, CHECK (kind='empresa_nova' OR target_org_id IS NOT NULL))`; índice único parcial `(email) WHERE status IN ('em_analise','recusado')`; índice `(status,created_at)`; índice `(cnpj) WHERE status='em_analise'`. `target_org_id` = empresa do acesso, ou a sugestão (CNPJ exato ou raiz) na empresa nova.
  - `portal_services.recorrente_cents`, `fixo_cents` (preenchidos pela regra e depois `NOT NULL`, mesma faixa).
  - `equipment_types.recorrente_cents`, `fixo_cents` (preenchidos onde `hourly_cents` não é nulo) e `CHECK ((hourly_cents IS NULL)=(recorrente_cents IS NULL) AND (hourly_cents IS NULL)=(fixo_cents IS NULL))`.
  - `portal_client_prices(id text PK, org_id text NOT NULL REFERENCES portal_clients(org_id), service_id text REFERENCES portal_services(id), equipment_type_id text REFERENCES equipment_types(id), hourly_cents int NOT NULL CHECK faixa, updated_at text NOT NULL, updated_by text REFERENCES members(id), updated_by_name text NOT NULL DEFAULT '', CHECK ((service_id IS NULL)<>(equipment_type_id IS NULL)))`; únicos parciais `(org_id,service_id)` e `(org_id,equipment_type_id)`.
  - `berth_bookings.client_class text NOT NULL DEFAULT 'spot'` com o mesmo CHECK, preenchido com a classe atual da empresa.
  - `nautilus_audit_actor_guard()`: corpo igual ao da **0042** (a versão mais nova) mais a cláusula `('comercial' = ANY(capabilities) AND NEW.action IN (<as 8 ações novas dos Global Constraints>))`.
  - `alert_profile_defaults` do perfil `manager`: acrescenta os 3 tipos novos no fim (ordem do catálogo); `members` com `alert_types` não nulo e `'comercial' = ANY(capabilities)` ganham os 3 tipos, sem repetir (mesma técnica da 0043).

- [ ] **Step 1: Testes que falham**
  - `tests/commercial-pricing.test.ts`: `cnpjDigits('12.345.678/0001-90 ')`… use um CNPJ válido de exemplo (`11.222.333/0001-81` → `11222333000181`); `cnpjDigits('11111111111111')` lança; `cnpjDigits('11222333000180')` lança; `cnpjRoot('11222333000181')==='11222333'`; `formatCnpj('11222333000181')==='11.222.333/0001-81'`; `derivedPrices(65000)` → `{recorrenteCents:59000,fixoCents:52000}`; `derivedPrices(150000)` → `{135000,120000}`; `derivedPrices(15000)` → `{14000,12000}`; `classPrice({spotCents:100,recorrenteCents:90,fixoCents:80},'fixo')===80`; `priceTriple({spotCents:-1,…})` lança.
  - `tests/commercial-schema.test.ts` (com `freshDatabase`):
    - `migração 0044: arredondamento do SQL igual ao de derivedPrices` — para 15000, 25000, 65000 e 150000, `SELECT round(x*0.9/1000.0)*1000, round(x*0.8/1000.0)*1000` bate com `derivedPrices(x)`.
    - `migração 0044: tipo com os três valores ou nenhum` — `hourly_cents=25000,recorrente_cents=23000,fixo_cents=20000` passa; `hourly_cents=25000` com os outros nulos é recusado (`23514`); os três nulos passam.
    - `migração 0044: CNPJ único entre empresas` — o mesmo CNPJ em duas empresas falha com `23505`; duas linhas de CNPJ na mesma empresa passam.
    - `migração 0044: cadastro com e-mail em aberto é único` — dois `portal_signups` `em_analise` com o mesmo e-mail falham com `23505`; um `aprovado` e um `em_analise` passam.
    - `migração 0044: auditoria do Comercial` — membro `operator` com `capabilities=['comercial']` grava `Comercial: classe do cliente alterada`; sem o acesso, a mesma ação é recusada com "Auditoria sem autorização".
    - `migração 0044: avisos` — `alert_profile_defaults` de `manager` termina com `portal_cadastro, portal_pedido, portal_resposta`; um membro com `alert_types=['nc_critica']` e `capabilities=['comercial']` ganha os 3 ao rodar de novo os `UPDATE members` da 0044 (técnica de `tests/documents-schema.test.ts:72`); rodar duas vezes não repete; lista `'{}'` continua vazia.
    - `migração 0044: pedidos recebem a classe` — um pedido criado por `seedBooking` (`tests/helpers.ts`) tem `client_class='spot'`.
- [ ] **Step 2: Rodar e ver falhar** — `npx tsx --test tests/commercial-pricing.test.ts tests/commercial-schema.test.ts`. Esperado: FAIL (módulos e colunas não existem).
- [ ] **Step 3: Implementar** os dois módulos e a migração. Preenchimento: `UPDATE portal_services SET recorrente_cents=round(hourly_cents*0.9/1000.0)*1000, fixo_cents=round(hourly_cents*0.8/1000.0)*1000 WHERE recorrente_cents IS NULL`; o mesmo em `equipment_types` com `AND hourly_cents IS NOT NULL`. Os 3 tipos de aviso entram na migração só nos padrões e nas listas; o catálogo (`lib/alert-types.ts`) é da Tarefa 5 — o teste `migração 0041: tabelas e padrões por perfil`, que compara o banco com `DEFAULT_PROFILE_TYPES`, vai falhar até lá: nesta tarefa, acrescente os 3 tipos já ao `AlertType`, `ALERT_TYPES`, `ALERT_ORDER` e a `DEFAULT_PROFILE_TYPES.manager` (módulo `comercial`, `MODULE_LABEL.comercial='Comercial'`, `targetFor` devolvendo `null` para eles por enquanto) para o catálogo e o banco ficarem iguais desde já.
- [ ] **Step 4: Rodar e ver passar** — os dois arquivos, mais `tests/alert-types.test.ts`, `tests/alerts-config.test.ts`, `tests/documents-schema.test.ts`, `tests/portal-schema.test.ts`.
- [ ] **Step 5: Commit** — `Comercial v2: migração 0044 (CNPJs, classes, cadastros, preços) e regras puras`.

### Task 2: Tabelas de preço (serviços e tipos de equipamento) e o valor/hora só no Comercial

**Files:**
- Create: `lib/commercial-prices.ts`
- Modify: `lib/portal-services.ts` (`saveService` com os três valores e auditoria), `lib/portal-admin.ts` (rotas), `lib/registry.ts` (`registry/equipment-types`), `lib/maintenance.ts` (`saveEquipmentType`), `scripts/sim/manutencao-sql.ts` (tipos com os três valores)
- Modify (testes que gravam `hourlyValue`): `tests/alerts-maint.test.ts`, `tests/alerts-novos.test.ts`, `tests/maintenance-kpis.test.ts`, `tests/maintenance-kpis-deploy.test.ts`, `tests/equipment-checklist.test.ts`, `tests/maintenance.test.ts`, `tests/helpers.ts`
- Test: `tests/commercial-prices.test.ts` (novo)

**Interfaces:**
- Consumes: `priceTriple`, `derivedPrices` (Tarefa 1).
- Produces (`lib/commercial-prices.ts`):
  - `listEquipmentPrices(ex:Executor):Promise<Row[]>` → tipos ativos `{id,name,macro_type,units:number,hourly_cents,recorrente_cents,fixo_cents,updated_at}` por nome.
  - `saveEquipmentPrices(ex:Database,actor:Member,input:{id:unknown;updatedAt:unknown;prices:{spotCents:unknown;recorrenteCents:unknown;fixoCents:unknown}|null}):Promise<{id:string;spotChanged:boolean}>` (`null` limpa os três; 409 com `updated_at` diferente; auditoria `Comercial: preço do tipo de equipamento alterado` com antes/depois).
- Produces (`saveService`): entrada ganha `recorrenteCents` e `fixoCents` (obrigatórios); grava os três; auditoria `Comercial: serviço salvo` com antes/depois. `actor` deixa de ser ignorado.
- Produces (rotas Comercial): `GET commercial/equipment-prices`, `POST commercial/equipment-prices/save` (`{id,updatedAt,prices}`); `commercial/services/save` passa `recorrenteCents`, `fixoCents`.
- Produces (`tests/helpers.ts`): `priceType(database:Database,typeId:string,spotCents:number|null):Promise<void>` (grava os três com `derivedPrices`, ou os três nulos).

- [ ] **Step 1: Testes que falham** (`tests/commercial-prices.test.ts`):
  - `serviço: salva Spot, Recorrente e Fixo e audita` — `commercial/services/save` com os três; a lista volta com os três; `audit_log` tem `Comercial: serviço salvo` com `before`/`after`.
  - `serviço: Recorrente ou Fixo faltando é recusado` — 400 `Valor por hora inválido.`
  - `tipo: Comercial grava os três; limpar grava os três nulos` — e `updatedAt` velho dá 409.
  - `tipo: sem acesso comercial recusado` — 403.
  - `lucro cessante usa o Spot` — corretiva concluída de 4 h num tipo com Spot 25000 tem `lost_cents=100000` (adaptar o caso de `tests/maintenance.test.ts:163`, que hoje muda o valor pela rota da Manutenção).
  - `Manutenção e Cadastros não mudam mais o valor/hora` — `maint/equipment-type` e `registry/equipment-types` com `hourlyValue` dão 400 com o texto exato dos Global Constraints; sem `hourlyValue`, o tipo macro continua sendo salvo.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** Trocar, nos testes listados, `hourlyValue:'180,00'` (e afins) por `priceType(db,typeId,18000)` depois de criar o tipo. Nas telas, só parar de enviar `hourlyValue` (`app/registry.tsx` no salvar do tipo; `app/maintenance.tsx` no diálogo), para o ramo não ficar com uma tela que sempre falha; a troca visual para "só leitura" é da Tarefa 8. No simulador, os `INSERT`/`UPDATE` de `equipment_types` gravam também `recorrente_cents` e `fixo_cents` com a mesma regra (função `derivedPrices`), para não violar o CHECK.
- [ ] **Step 4: Rodar e ver passar** — `tests/commercial-prices.test.ts` e todos os arquivos de teste modificados, mais `tests/sim-manutencao.test.ts`, `tests/registry.test.ts`, `tests/portal-admin.test.ts`, `tests/berths.test.ts`.
- [ ] **Step 5: Commit** — `Comercial v2: preços por classe de serviços e tipos; valor/hora só no Comercial`.

### Task 3: Classe do cliente, preço especial e o pedido com o preço da classe

**Files:**
- Modify: `lib/commercial-prices.ts`, `lib/portal-admin.ts` (`commercial/client`, rotas novas), `lib/bookings.ts` (`submitBooking`, `listBookings`, `bookingDetail`)
- Test: `tests/commercial-prices.test.ts`, `tests/bookings.test.ts`

**Interfaces:**
- Consumes: `ClientClass`, `CLASS_RANK`, `classPrice` (Tarefa 1).
- Produces (`lib/commercial-prices.ts`):
  - `setClientClass(ex:Database,actor:Member,input:{orgId:unknown;clientClass:unknown;reason?:unknown}):Promise<{orgId:string;clientClass:ClientClass}>` (mesma classe = 400 `O cliente já está nesta classe.`; grava histórico e auditoria `Comercial: classe do cliente alterada`).
  - `saveClientPrice(ex:Database,actor:Member,input:{orgId:unknown;kind:'servico'|'equipamento';itemId:unknown;hourlyCents:unknown}):Promise<{id:string}>` (insere ou atualiza o do item; auditoria `Comercial: preço especial alterado`); `removeClientPrice(ex:Database,actor:Member,input:{id:unknown}):Promise<{ok:true}>` (mesma auditoria, `after:null`).
  - `servicePriceFor(ex:Executor,orgId:string,serviceId:string):Promise<{hourlyCents:number;clientClass:ClientClass;source:'classe'|'especial'}>`.
- Produces (rotas): `POST commercial/clients/class`, `commercial/client-prices/save`, `commercial/client-prices/remove`. `GET commercial/client` passa a trazer `client.client_class`, `cnpjs:[{cnpj,created_at}]`, `classHistory:[…]` (mais novo primeiro) e `prices:[{id,kind,item_id,item_name,hourly_cents,class_cents}]` (`class_cents` = valor da tabela da classe atual, ou `null` para tipo sem preço).
- Produces (`lib/bookings.ts`): `submitBooking` grava `hourly_cents` de `servicePriceFor` e `client_class`; `bookingDetail` e `listBookings` trazem `current_hourly_cents` (preço de hoje pela classe atual e especial) e `org_class` (classe atual); `listBookings` sem filtro ordena: status `em_validacao`, `proposta_enviada`, `aceita` primeiro, por `CLASS_RANK` da classe atual e `created_at` crescente; os demais por `created_at` decrescente (com filtro de status, a mesma regra dentro do status).

- [ ] **Step 1: Testes que falham**
  - `classe: troca com histórico e auditoria`; `classe: mesma classe recusada`; `classe: sem acesso comercial recusado`.
  - `preço especial: serviço usa o especial; remover volta à classe` — cliente Fixo, serviço Spot 100000/Recorrente 90000/Fixo 80000, especial 70000: `servicePriceFor` → `{hourlyCents:70000,source:'especial',clientClass:'fixo'}`; removido → `80000`/`classe`.
  - `preço especial: tipo de equipamento sem preço aceita especial; class_cents null na ficha`.
  - `pedido: congela o preço da classe e a classe do envio` (em `tests/bookings.test.ts`) — cliente Recorrente: `hourly_cents=90000`, `computed_cents=horas*90000`, `client_class='recorrente'`; depois de trocar a classe para Fixo, o pedido não muda e o detalhe traz `current_hourly_cents=80000`, `org_class='fixo'`.
  - `pedidos: ordem Fixo > Recorrente > Spot nos que esperam o Comercial` — três pedidos `em_validacao` criados Spot, Fixo, Recorrente (nessa ordem) e um `confirmada` mais novo: a lista vem Fixo, Recorrente, Spot e depois o confirmado.
  - O teste existente `tests/bookings.test.ts:73` passa a esperar o preço Spot do serviço (a classe padrão é Spot): ajustar só se o valor mudar.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `tests/commercial-prices.test.ts`, `tests/bookings.test.ts`, `tests/portal-admin.test.ts`, `tests/portal.test.ts`, `tests/portal-isolation.test.ts` (o cliente nunca recebe `client_class`, `current_hourly_cents` nem preço).
- [ ] **Step 5: Commit** — `Comercial v2: classe do cliente, preço especial e pedido pelo preço da classe`.

### Task 4: Cadastro próprio e aprovação (servidor)

**Files:**
- Create: `lib/portal-signup.ts`, `lib/portal-terms.ts`
- Modify: `lib/portal.ts` (`PUBLIC_POST` ganha `signup`), `app/api/portal/v1/[...path]/route.ts` (`publicPost`: `signup` usa `rateLimit(clientKey(req),'portal_signup')` em vez de `portal_login`), `lib/security.ts` (`portal_signup:3`), `lib/portal-admin.ts` (rotas; `commercial/users/create` recusa e-mail em análise; `commercial/counts`)
- Test: `tests/portal-signup.test.ts` (novo)

**Interfaces:**
- Consumes: `cnpjDigits`, `cnpjRoot`, `isClientClass` (Tarefa 1); `createInvite` (`lib/portal-auth.ts`); `linkBase`/`linkOf` de `lib/portal-admin.ts` (exportar os dois ou mover para `lib/portal.ts`).
- Produces (`lib/portal-terms.ts`): `TERMS_VERSION=1`; `TERMS_TITLE`; `TERMS_SECTIONS:{title:string;text:string}[]` (texto provisório: uso do portal, responsabilidade pelas informações, dados pessoais e LGPD, contato; primeira linha "Texto provisório, sujeito a revisão.").
- Produces (`lib/portal-signup.ts`):
  - `submitSignup(ex:Database,input:Row):Promise<{ok:true;message:string}>` — campos `cnpj, legalName, tradeName?, companyPhone, city, uf, personName, jobTitle, personPhone, email, acceptTerms===true` (UF entre as 27 siglas; textos até 120; telefone 8 a 20 caracteres de dígitos, espaço, `()+-`); classifica: CNPJ exato de empresa com `portal_clients.active=1` → `acesso` com `target_org_id`; CNPJ exato sem portal ou mesma raiz → `empresa_nova` com `target_org_id` da sugestão (a do CNPJ exato vence a da raiz; com várias da raiz, a mais antiga); senão `empresa_nova` sem alvo. Recusa genérica (400) para e-mail em `portal_users`, e-mail num cadastro em análise ou recusado, `23505` do índice. Teto: 10 em análise com o mesmo CNPJ e 100 no total (503 com o texto do teto). Devolve a mensagem de sucesso exata.
  - `similarOrgs(name:string,orgs:{id:string;name:string}[]):string[]` (puro; ids de empresas cujo nome normalizado — minúsculas, sem acento, sem `ltda`, `s.a.`, `sa`, `eireli`, `me`, `do`, `da`, `de`, `brasil` — compartilha uma palavra de 4 ou mais letras, ou contém o outro).
  - `pendingSignups(ex:Executor):Promise<number>`.
  - `listSignups(ex:Executor,status:'em_analise'|'recusado'):Promise<Row[]>` (em análise: mais antigos primeiro; recusados: decididos mais novos primeiro; inclui `target_org_name`).
  - `signupDetail(ex:Executor,id:string):Promise<{signup:Row;suggestions:{orgId:string;name:string;acronym:string;reason:'cnpj'|'raiz'|'nome';hasPortal:boolean;clientClass:ClientClass|null}[];users:{name:string;email:string}[];domainWarning:boolean}>` (`users` e `domainWarning` só no `acesso`: domínio do e-mail diferente do de todos os usuários ativos da empresa; sem usuários, `false`).
  - `approveSignup(ex:Database,actor:Member,input:{id:unknown;version:unknown;mode?:'nova'|'vincular';orgId?:unknown;newOrg?:unknown;clientClass?:unknown}):Promise<{orgId:string;userId:string;link:string;mail:{to:string;name:string;link:string}}>` — `acesso`: cria o usuário na empresa alvo (portal ativo exigido). `empresa_nova` + `nova`: cria a empresa como em `commercial/clients/create` (mesmas validações de nome, sigla e cor, `newOrgFields`), o CNPJ em `org_cnpjs`, o portal com a classe e a linha de histórico (`from_class` nulo). `empresa_nova` + `vincular`: empresa `cliente` ativa; grava o CNPJ (409 `Este CNPJ já é de outra empresa.` se for de outra; já dela = nada); abre o portal com a classe se não houver (se houver, a classe não muda e `clientClass` é ignorada). Classe obrigatória quando o portal é aberto (`400 Escolha a classe do cliente.`). Em todos: usuário sem senha (`portal_users`), convite, `status='aprovado'`, `result_org_id`, `result_user_id`, `decided_*`, `version+1` condicionado à versão enviada (409 `Outra pessoa já analisou este cadastro. Atualize a tela.`), auditoria `Comercial: cadastro aprovado` (e `Comercial: CNPJ vinculado à empresa` quando grava CNPJ). E-mail `23505` em `portal_users` → 409 `Este e-mail já tem acesso ao portal.`
  - `refuseSignup(ex:Database,actor:Member,input:{id:unknown;version:unknown;reason:unknown}):Promise<{ok:true;mail:{to:string;name:string;reason:string}}>` (motivo obrigatório até 500; auditoria).
  - `reopenSignup(ex:Database,actor:Member,input:{id:unknown;version:unknown}):Promise<{ok:true}>` (só `recusado`; limpa o motivo; auditoria; respeita o teto de 100).
- Produces (rotas Comercial): `GET commercial/signups?status=`, `GET commercial/signup?id=`, `POST commercial/signups/approve|refuse|reopen`; `commercial/counts` → `{pending:number;signups:number}`. Aprovar e recusar enviam e-mail depois da resposta só com o e-mail ligado (como `mailLater`), com os textos: aprovação "Seu cadastro no portal Nautilus foi aprovado. Para criar a sua senha, acesse: <link> (o link vale por 7 dias e pode ser usado uma vez)."; recusa "Seu cadastro no portal Nautilus não foi aprovado. Motivo: <motivo>".

- [ ] **Step 1: Testes que falham** (`tests/portal-signup.test.ts`, com `setPortalMailer` falso e `APP_URL` definido como em `tests/portal-admin.test.ts`):
  - `cadastro: empresa nova com CNPJ desconhecido` (mensagem exata; linha `em_analise`, `kind='empresa_nova'`, `target_org_id` nulo, `terms_version=1`).
  - `cadastro: CNPJ de cliente com portal vira acesso; sem portal e mesma raiz viram empresa nova com sugestão` — e a resposta ao cliente é igual nos três (mesmo objeto).
  - `cadastro: e-mail com conta, em análise ou recusado recebe a recusa genérica`; `cadastro: termos não aceitos, CNPJ inválido e UF inválida têm mensagem clara`.
  - `cadastro: dois envios simultâneos com o mesmo e-mail` (`Promise.allSettled`): um ok, outro 400 genérico.
  - `cadastro: teto por CNPJ (11º) e teto geral (101º)` — inserir em massa por SQL e conferir o 503.
  - `rota: signup sem sessão, limitado a 3 por minuto por endereço` — chamar o `POST` da rota com o mesmo `x-forwarded-for` 4 vezes: a 4ª é 429.
  - `similarOrgs: Navemar Offshore Ltda acha Navemar; Equinor Brasil Energia acha Equinor; Ltda sozinho não acha nada`.
  - `aprovar empresa nova: cria empresa, CNPJ, portal com a classe, histórico, usuário sem senha e convite que define a senha` (`acceptInvite(token,…)` e depois `portalLogin` funcionam).
  - `aprovar vinculando: grava o CNPJ; CNPJ de outra empresa dá 409; portal existente mantém a classe`.
  - `aprovar acesso: usuário na empresa alvo; domainWarning quando o domínio difere`.
  - `aprovar duas vezes: a segunda dá 409 e nada é criado em dobro`.
  - `recusar e reabrir; e-mails só com o e-mail ligado` (com `mailOn=false`, nada em `sent`).
  - `criar usuário com e-mail em análise é recusado` (texto exato).
  - `contador: commercial/counts traz signups`.
  - `quem está em análise não entra` — `portalLogin` com o e-mail do cadastro dá 401 `E-mail ou senha inválidos.`
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — `tests/portal-signup.test.ts`, `tests/portal-admin.test.ts` (o teste da linha 48 lista as rotas fixas: acrescentar as novas das Tarefas 2 a 4), `tests/portal-auth.test.ts`, `tests/portal.test.ts`, `tests/portal-isolation.test.ts`.
- [ ] **Step 5: Commit** — `Comercial v2: cadastro próprio no portal e aprovação pelo Comercial`.

### Task 5: Avisos do Comercial no sino

**Files:**
- Modify: `lib/alert-types.ts` (`AlertRefs.signup`, `AlertRefs.booking`, `targetFor`, `RESOLVERS`, padrão por acesso), `lib/alerts.ts` (padrão por acesso em `insertAlert` e na linha 117), `lib/alert-jobs.ts` (`CAUSES`), `app/alert-settings.tsx` (padrão por acesso no formulário), `lib/portal-signup.ts` (emissão), `lib/bookings.ts` (emissão em `submitBooking` e `answerProposal`, este passando a rodar numa transação)
- Test: `tests/alerts-comercial.test.ts` (novo), `tests/alert-types.test.ts`

**Interfaces:**
- Consumes: catálogo da Tarefa 1; `submitSignup`, `submitBooking`, `answerProposal`.
- Produces (`lib/alert-types.ts`): `COMMERCIAL_TYPES:AlertType[]=['portal_cadastro','portal_pedido','portal_resposta']`; `defaultTypesFor(profileDefaults:string[],capabilities:string[]):string[]` (os do perfil mais `COMMERCIAL_TYPES` quando `capabilities` inclui `comercial`, na ordem do catálogo); `targetFor`: os três exigem `canCommercial(a)`; `portal_cadastro` → `{view:'com-clientes',filtro:'cadastros'}`; os outros dois → `{view:'com-pedidos'}`; `RESOLVERS` dos três = `canCommercial`.
- Produces (`lib/alert-jobs.ts` `CAUSES`): `portal_cadastro` ref `signup`, aberto com `status='em_analise'`; `portal_pedido` ref `booking`, aberto com `status='em_validacao'`; `portal_resposta` ref `booking`, aberto com `status='aceita'`.
- Emissão (`emitAlert`, `orgId:null`, `actorId:null`): cadastro → `dedupeKey:'portal_cadastro:'+id`, título `Cadastro do portal em análise`, detalhe `<razão social> · <nome da pessoa>`; pedido → `'portal_pedido:'+id`, título `Novo pedido do portal`, detalhe `<sigla> · <serviço> · <dd/mm HH:mm> a <dd/mm HH:mm>` (`brShort`); resposta → `'portal_resposta:'+id+':'+proposal_version`, título `Proposta aceita pelo cliente` ou `Proposta recusada pelo cliente`, detalhe `<sigla> · pedido <os_number>`.
- A tela abre `com-clientes` na aba Cadastros quando `filtro==='cadastros'` (Tarefa 7 lê o filtro).

- [ ] **Step 1: Testes que falham** (`tests/alerts-comercial.test.ts`):
  - `padrão: Gestão e quem tem acesso comercial recebem os três; operador sem o acesso não recebe` (inclusive um `planner` com `comercial`).
  - `lista personalizada vence o padrão por acesso` (lista sem os três = não recebe).
  - `cadastro enviado gera aviso com destino na aba Cadastros; aprovar resolve a causa e para o lembrete`.
  - `pedido novo gera aviso; proposta enviada resolve`.
  - `proposta aceita gera aviso que lembra até confirmar; recusada pelo cliente não lembra`.
  - `aviso nunca derruba o cadastro ou o pedido` (tabela de recibos travada ou removida num ponto de salvamento: a ação conclui).
  - Em `tests/alert-types.test.ts`: `targetFor` dos três para `comercial` e `null` para quem não tem.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar** — o novo, `tests/alert-types.test.ts`, `tests/alerts*.test.ts`, `tests/bookings.test.ts`, `tests/portal-signup.test.ts`.
- [ ] **Step 5: Commit** — `Comercial v2: avisos de cadastro, pedido e resposta no sino`.

### Task 6: Telas do portal (cadastro e termos)

**Files:**
- Create: `app/portal/cadastro/page.tsx`, `app/portal/termos/page.tsx`
- Modify: `app/portal/entrar/page.tsx` (link "Primeiro acesso? Cadastre sua empresa" ao lado de "Esqueci a senha"; o texto "Use o e-mail cadastrado pelo Comercial da Nautilus." vira "Use o e-mail do seu cadastro."), `app/portal/portal.css`

**Interfaces:**
- Consumes: `POST signup` (Tarefa 4), `TERMS_*` (Tarefa 4), `formatCnpj` (máscara enquanto digita; Tarefa 1).

- [ ] **Step 1:** Formulário em `AccessFrame` (padrão de `entrar`), grupos "Empresa" e "Você" como no esboço 7.8 do desenho; UF como lista das 27 siglas; caixa de termos com link que abre `/portal/termos` em outra aba; erros do servidor em `Alert`; depois do sucesso, só a mensagem exata e o link "Voltar para entrar". Campos com `autoComplete` certo (`organization`, `email`, `tel`, `name`, `organization-title`, `address-level2`).
- [ ] **Step 2:** Página de termos com `TERMS_TITLE`, as seções e "Versão 1".
- [ ] **Step 3:** `npm run typecheck`, `npm run lint`, `npm run build` passam.
- [ ] **Step 4: Commit** — `Comercial v2: telas de cadastro e termos do portal`.

### Task 7: Tela Comercial › Clientes do portal (abas, análise e ficha)

**Files:**
- Modify: `app/commercial-clients.tsx` (se passar de ~400 linhas, separar `app/commercial-signups.tsx` com as abas de cadastros e os diálogos de análise), `app/commercial.css`, `app/workspace.tsx` (hoje `openLink` trata qualquer `l.filtro` como Documentos da Manutenção: passar a decidir pelo `l.view` — `man-documentos` segue como está; `com-clientes` com `filtro==='cadastros'` abre a aba Cadastros; contador `com-clientes` = `signups` de `commercial/counts`)

**Interfaces:**
- Consumes: rotas das Tarefas 3 e 4; `CLASS_LABEL`, `CLIENT_CLASSES`, `formatCnpj`.

- [ ] **Step 1:** Abas `Clientes` | `Cadastros em análise (n)` | `Recusados`. Lista de cadastros (cartões no celular) com data, tipo, empresa, CNPJ formatado e pessoa; botão Analisar.
- [ ] **Step 2:** Diálogo de empresa nova: dados enviados; "Empresas parecidas já cadastradas" com o motivo (`CNPJ igual`, `Mesmo grupo pela raiz do CNPJ`, `Nome parecido`) e, se houver, a primeira já marcada em "Vincular a"; "Criar empresa nova" com nome (pré-preenchido: nome fantasia ou razão social), sigla (sugestão: iniciais em maiúsculas, até 12) e cor; classe em três botões (obrigatória quando o portal será aberto; escondida ao vincular a empresa que já tem portal, com a nota "A empresa já tem portal: a classe dela não muda (Fixo)."); Aprovar e Recusar (motivo obrigatório). Depois de aprovar, o link para entrega manual (componente que a tela já usa para convites).
- [ ] **Step 3:** Diálogo de acesso: pessoa, empresa com a classe, usuários ativos com e-mail, o aviso de domínio (texto exato) quando `domainWarning`; Aprovar e Recusar.
- [ ] **Step 4:** Recusados: motivo, quem e quando, "Reabrir análise".
- [ ] **Step 5:** Ficha do cliente: CNPJs formatados; selo da classe e "Trocar classe" (diálogo com as três e motivo opcional); seção "Preços especiais" (tabela: item, tipo Serviço/Equipamento, valor da classe, especial, editar, remover; "+ Preço especial" escolhe serviço ou tipo e o valor); seção "Histórico de classe".
- [ ] **Step 6:** `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] **Step 7: Commit** — `Comercial v2: análise de cadastros, classe e preços especiais na tela de clientes`.

### Task 8: Telas de preços, pedidos e o valor/hora só para leitura

**Files:**
- Create: `app/commercial-equipment.tsx`
- Modify: `app/commercial-services.tsx` (colunas Spot, Recorrente, Fixo; formulário com os três e o botão "Preencher Recorrente e Fixo com −10% e −20%", que usa `derivedPrices`), `app/commercial-bookings.tsx` (selo da classe do envio em cada pedido; no diálogo de proposta, "Pela tabela de hoje: R$ X/h" quando `current_hourly_cents≠hourly_cents`; e "Classe atual: Fixo" quando `org_class≠client_class`), `app/maintenance.tsx` (diálogo vira "Tipo macro por tipo", valor só para leitura com o texto exato), `app/registry.tsx` (formulário de tipo: valor só para leitura, sem enviar `hourlyValue`), `app/navigation.tsx` (tela `com-equipamentos`, rótulo `Equipamentos`, ícone `Truck`, subtítulo `Preço por hora de cada tipo de equipamento por classe de cliente. O Spot é também a base do lucro cessante.`; depois de `com-servicos`), `lib/access.ts` (`commercialModules` ganha `com-equipamentos`), `app/workspace.tsx`, `app/commercial.css`

**Interfaces:**
- Consumes: rotas das Tarefas 2 e 3; `derivedPrices`, `CLASS_LABEL`.

- [ ] **Step 1:** Comercial › Equipamentos: tabela (cartões no celular) com tipo, tipo macro, unidades ativas, Spot, Recorrente, Fixo ("Sem preço" quando nulo) e Editar; aviso fixo com o texto exato; diálogo com os três valores, o botão de −10%/−20%, "Remover preço" (limpa os três) e, ao salvar com Spot diferente, o aviso exato antes de confirmar.
- [ ] **Step 2:** Serviços, Pedidos, Manutenção e Cadastros como descrito em Files.
- [ ] **Step 3:** `npm run typecheck`, `npm run lint`, `npm run build`; testes de acesso (`tests/finance.test.ts` usa `modules`; se algum teste lista os módulos do Comercial, atualizar).
- [ ] **Step 4: Commit** — `Comercial v2: telas de preços por classe, selo nos pedidos e valor/hora só para leitura`.

### Task 9: Conferência das telas e roteiro de demonstração

**Files:**
- Create: `scripts/ui/seed-comercial.ts` (no banco `nautilus_ui`: 2 cadastros em análise — empresa nova com nome parecido de uma existente e acesso com domínio diferente —, 1 recusado, um cliente Fixo com 2 preços especiais e histórico de classe, 3 pedidos `em_validacao` de classes diferentes)
- Create: `/mnt/project-files/comercial-v2/telas/` (capturas e `report.json`), `/mnt/project-files/comercial-v2/roteiro-entrega1.md` (passo a passo para o usuário testar no teste)

- [ ] **Step 1:** Subir o banco `nautilus_ui` (migrar, `uiteste`, `seed-comercial`), `npm run build` e `next start -p 3137`.
- [ ] **Step 2:** `node scripts/ui/check-telas.cjs --base http://127.0.0.1:3137 --user uiteste --pass Primeiro@2026 --modules com-clientes,com-servicos,com-equipamentos,com-pedidos,man-corretivas,cad-equipamentos --widths 320,390,820,1280 --out /mnt/project-files/comercial-v2/telas` e capturas do portal (`/portal/cadastro`, `/portal/termos`, `/portal/entrar`) nas quatro larguras com Playwright; diálogos de análise e de preço abertos em 390 e 1280.
- [ ] **Step 3:** Corrigir o que falhar (rolagem lateral, toques menores que 44 px, texto cortado) e repetir só as telas que falharam.
- [ ] **Step 4:** Escrever o roteiro (cadastrar pelo portal, analisar, entregar o link, trocar a classe, preço especial, pedido e ordem na lista, avisos no sino).
- [ ] **Step 5: Commit** do script de semente — `Comercial v2: semente das telas da Entrega 1`.
