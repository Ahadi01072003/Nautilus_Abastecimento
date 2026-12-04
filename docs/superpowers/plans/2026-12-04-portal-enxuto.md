# Portal enxuto · agendamento de berço com proposta · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar o portal do M1 por um fluxo único: o cliente pede um serviço para a embarcação num período livre da agenda visual; o Comercial valida o preço calculado, manda a proposta, o cliente aceita e o Comercial confirma o berço, lançando a OS.

**Architecture:** Enxugar o M1 no ramo `p1-teste`. Reescrever `0036_portal_fundacao.sql` na versão menor, porque ela só existe no `nautilus_teste`. Regras de negócio em `lib/` como funções puras ou com `Executor`, testadas contra Postgres real. As rotas seguem os padrões atuais: `app/api/portal/v1/[...path]` para o cliente e `commercial/*` em `app/api/[...path]` para o Comercial. As telas são client components no estilo atual do portal (`app/portal/portal.css`) e do sistema interno.

**Tech Stack:** Next.js 16.3, React 19.3, TS 5.9, postgres.js (`db().first/all/run/tx`, placeholders `?`), `node:test` + `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-04-portal-enxuto-design.md`

## Global Constraints

- Ler `node_modules/next/dist/docs/` antes de mexer em rotas e páginas (AGENTS.md).
- Horário: grade, horas e datas em America/Sao_Paulo. Instantes no banco em `timestamptz`, com fim exclusivo e sempre em hora cheia (minuto, segundo e milissegundo zero).
- Agenda: linhas de 00h a 23h; 14 dias por tela no desktop e 3 no celular; horizonte de 90 dias a partir de hoje (SP). Hora passada não é selecionável.
- Verde = existe pelo menos um berço ativo sem ocupação naquela hora. Ocupação = pedido `confirmada` ou bloqueio. Pedidos em outras situações não ocupam.
- Preço: `horas × valor_hora_centavos`, com horas = (fim − início) / 1 h, sempre inteiro. Gravado no envio (`hourly_cents`, `computed_cents`).
- Situações: `em_validacao`, `proposta_enviada`, `aceita`, `confirmada`, `recusada`, `recusada_cliente`, `cancelada`.
- Rótulos para o cliente: Em análise, Proposta recebida, Aguardando confirmação, Confirmado, Recusado, Recusado por você, Cancelado.
- Embarcação: nome obrigatório (até 120); IMO opcional (7 dígitos); bandeira opcional (até 60); observações opcionais (até 500). Sem medidas.
- O cliente nunca vê preço antes da proposta. A agenda do portal só devolve livre/ocupado, nunca nome, serviço ou cliente.
- O cliente vem sempre da sessão. Recurso de outro cliente responde 404.
- Segurança mantida do M1: cookie `nautilus_portal` HttpOnly, SameSite=Lax, Path=/, Secure em https; `sameOrigin` em todo POST; 5 senhas erradas bloqueiam por 15 min; links de senha só com `APP_URL` (`trustedOrigin`).
- O acesso interno é `comercial`, que já existe. A constraint `member_capabilities` continua com a lista atual.
- Valores sem impostos. A proposta mostra "Impostos conforme a legislação, destacados na nota fiscal".
- Migrações aditivas fora do portal: nada fora das tabelas do portal pode ser alterado ou apagado.
- Mensagens de erro em português, curtas, com `AppError(msg, status)`.

## Review Focus

1. **Período que atravessa a meia-noite ou vários dias.** Precisa ser aceito, ocupar todas as horas e calcular as horas corretamente (teste no Task 4: 22h → 02h do dia seguinte = 4 h).
2. **Envio com a agenda desatualizada.** Alguém confirmou outro pedido depois que a grade carregou. O envio continua aceito, porque só o confirmado ocupa. Mas a confirmação desse pedido precisa achar berço livre ou recusar com "Nenhum berço livre no período" (teste no Task 4).
3. **Aceite duplo ou fora de hora.** Clique duplo em Aceitar, ou aceitar uma proposta já revisada. A proposta revisada troca a versão, e o aceite de uma versão antiga responde 409 (teste no Task 4).
4. **Berço desativado com confirmado futuro**, ou bloqueio sobre confirmado. Os dois devem ser recusados (teste no Task 3).
5. **Seleção em hora passada ou além de 90 dias**, inclusive pela API direta. Responde 400 (teste no Task 4).

---

## File Structure

| Arquivo | Responsabilidade |
|---|---|
| `db/migrations/0036_portal_fundacao.sql` | Reescrita: tabelas do portal enxuto, berços, ocupação, serviços e pedidos |
| `lib/portal-auth.ts` | Login, sessão, convite/definir senha, esqueci a senha, trocar senha (sem MFA) |
| `lib/portal-rules.ts` | Só validação: `imo`, `normalizeEmail` |
| `lib/vessels.ts` | Embarcação enxuta (salvar, listar) |
| `lib/berths.ts` | Berços, bloqueios, ocupação, disponibilidade |
| `lib/portal-services.ts` | Cadastro de serviços |
| `lib/bookings.ts` | Pedido: envio, preço, proposta, aceite/recusa, confirmação, cancelamento |
| `lib/planning.ts` | Extrair `launchDraft(tx,a,planId,key,number?)` do `planning/launch` |
| `lib/portal-admin.ts` | Rotas `commercial/*` (clientes, usuários, berços, serviços, pedidos) |
| `lib/portal.ts` + `app/api/portal/v1/[...path]/route.ts` | Rotas do portal |
| `app/portal/**` | Telas: entrar, definir senha, novo pedido, meus pedidos, conta |
| `app/portal/agenda-grid.tsx` | Grade visual hora × dia |
| `app/commercial-*.tsx` | Telas: pedidos, berços, serviços, clientes |
| Removidos | `lib/portal-audit.ts`, `app/portal/{cadastros,notificacoes,totp.tsx}`, documentos, termos, projetos, MFA, `qrcode` |

---

### Task 1: Migração 0036 enxuta e teste de esquema

**Files:**
- Modify (reescrever): `db/migrations/0036_portal_fundacao.sql`
- Modify (reescrever): `tests/portal-schema.test.ts`

**Interfaces:**
- Produces, em tabelas:
  - `portal_clients(org_id PK→requester_orgs, active int, created_at, created_by→members, created_by_name)`.
  - `portal_users(id, org_id→portal_clients, name, email UNIQUE lower, password_hash, failed_attempts, locked_until, active, created_at, created_by, password_changed_at, last_login_at)`.
  - `portal_sessions(id, user_id, created_at, expires_at, last_seen_at)`.
  - `portal_invites(id, user_id, purpose IN ('convite','senha'), expires_at, used_at, created_at, created_by)`.
  - `vessels(id, org_id, name, imo char(7) NULL, flag, notes, active, created_at, updated_at, version)`, com `UNIQUE(org_id, lower(name))`.
  - `berths(id, name UNIQUE lower, location_id→locations NOT NULL, active, position int, created_at, updated_at, version)`.
  - `berth_blocks(id, berth_id, starts_at timestamptz, ends_at timestamptz, reason, created_at, created_by, created_by_name, removed_at, removed_by)`.
  - `portal_services(id, name UNIQUE lower, description, hourly_cents int CHECK 0..100000000, activity_type_id→activity_types NOT NULL, active, created_at, updated_at, version)`.
  - `berth_bookings(id, os_number int UNIQUE NOT NULL, org_id, user_id, service_id, vessel_id, starts_at, ends_at, hours int, hourly_cents, computed_cents, proposed_cents, proposal_text, internal_note, proposal_version int DEFAULT 0, status, berth_id NULL, work_order_id NULL, refuse_reason, client_reason, cancel_reason, notes, created_at, proposed_at, proposed_by, proposed_by_name, answered_at, confirmed_at, confirmed_by, confirmed_by_name, closed_at, closed_by, closed_by_name, version)`.
  - `berth_occupancy(id, berth_id, starts_at, ends_at, booking_id NULL UNIQUE, block_id NULL UNIQUE, CHECK exatamente um de booking_id/block_id)`.
  - Gatilho `nautilus_berth_occupancy_guard` BEFORE INSERT OR UPDATE em `berth_occupancy`: `PERFORM 1 FROM berths WHERE id=NEW.berth_id FOR UPDATE`, e `RAISE EXCEPTION 'Berço ocupado no período' USING ERRCODE='23P01'` se existir outra linha do mesmo berço com `starts_at < NEW.ends_at AND ends_at > NEW.starts_at`.

- [ ] **Step 1: Reescrever o teste de esquema.** Testes:
  - `berth_occupancy recusa sobreposição no mesmo berço` (insere 08–12 e 11–13 no mesmo berço: rejeita com código `23P01`; em outro berço aceita; 12–14 encostado aceita);
  - `berth_bookings.status só aceita as 7 situações`;
  - `starts_at e ends_at precisam ser hora cheia e fim > início` (CHECK `date_trunc('hour',x)=x`);
  - `tabelas removidas não existem` (`portal_terms`, `portal_mfa_codes`, `client_projects`, `vessel_documents`, `portal_notifications`, `portal_audits`);
  - `migração roda duas vezes sem erro`.
- [ ] **Step 2: Rodar** `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal-schema.test.ts`. Expected: FAIL.
- [ ] **Step 3: Reescrever a 0036.**
  - Começa com `SET LOCAL lock_timeout='15s';` e mantém o bloco `member_capabilities` atual.
  - Cria as tabelas acima com `IF NOT EXISTS`, CHECKs (status, hora cheia, `ends_at > starts_at`, IMO `^\d{7}$`) e índices: `berth_bookings(org_id, created_at)`, `berth_bookings(status)`, `berth_occupancy(berth_id, starts_at)`.
  - Termina com o bloco atual que fixa o `search_path` das funções `nautilus_%`.
  - Não usa `btree_gist`.
- [ ] **Step 4: Rodar** de novo. Expected: PASS.
- [ ] **Step 5: Commit** `Portal enxuto · migração 0036 reescrita (berços, ocupação, serviços, pedidos)`.

### Task 2: Login sem MFA, embarcação enxuta e limpeza do M1

**Files:**
- Modify: `lib/portal-auth.ts`, `lib/portal-rules.ts`, `lib/vessels.ts`, `lib/db.ts` (tirar `PORTAL_TOTP_KEY` de `Env`), `package.json` (tirar `qrcode` e `@types/qrcode`), `tests/helpers.ts`
- Delete: `lib/portal-audit.ts`, `tests/portal-rules.test.ts` (no lugar, testes de `imo` em `tests/portal-auth.test.ts`)
- Modify (enxugar): `tests/portal-auth.test.ts`

**Interfaces:**
- Produces:
  - `portalLogin(email, password, ip): Promise<{token:string}>`;
  - `portalSession(token): Promise<PortalSession|null>`, com `PortalSession={user:PortalUser;sessionId:string}` e `PortalUser={id;org_id;name;email}`;
  - `portalLogout`, `createInvite(ex,userId,purpose,createdBy)`, `inviteInfo`, `acceptInvite`, `requestPasswordReset`, `changePortalPassword(s,current,next,ip)`, `checkCurrentPassword`, `endUserSessions`, `endOrgSessions`;
  - `saveVessel(ex, orgId, {id?,name,imo?,flag?,notes?,version?}): Promise<{id}>` e `listVessels(ex, orgId): Promise<Row[]>`;
  - `imo(v): string|null` (vazio → null), `normalizeEmail`.
- Remove: tudo de MFA/TOTP, códigos, `sealSecret`, papéis do portal (`PortalRole`), auditoria do portal.

- [ ] **Step 1: Enxugar `tests/portal-auth.test.ts`.**
  - Manter: login certo, senha errada conta tentativa, 5 erros bloqueiam 15 min, sessão expira por inatividade e por máximo, convite aceita senha uma vez só, reset sem e-mail não revela usuário, troca de senha exige a atual e conta no bloqueio, sessão de usuário inativo é recusada.
  - Remover os testes de MFA, TOTP e código.
  - Adicionar: `login devolve só {token}` (`assert.deepEqual(Object.keys(r), ['token'])`); `imo vazio vira null`; `imo com 6 dígitos é recusado`.
- [ ] **Step 2: Rodar** o arquivo. Expected: FAIL (o login ainda devolve `next`).
- [ ] **Step 3: Implementar.** A sessão nasce completa no login. `lib/vessels.ts` fica só com `saveVessel` e `listVessels`, gravando `notes`. `flag` vira texto livre.
- [ ] **Step 4: Rodar** o arquivo e `npm test`. Expected: o arquivo passa. Outros arquivos do portal podem quebrar e são reescritos nos Tasks 3–6: anotar os nomes no relatório.
- [ ] **Step 5: Commit** `Portal enxuto · login sem MFA e embarcação sem medidas`.

### Task 3: Berços, bloqueios, disponibilidade e serviços

**Files:**
- Create: `lib/berths.ts`, `lib/portal-services.ts`, `tests/berths.test.ts`

**Interfaces:**
- Produces (`lib/berths.ts`):
  - `type Hour = string` (ISO em hora cheia, UTC);
  - `hourRange(startsAt:string, endsAt:string): {starts:Date; ends:Date; hours:number}`: valida hora cheia, `ends > starts` e até 90 dias; erro `'Período inválido.'`;
  - `saveBerth(ex, actor, {id?, name, locationId, active, position?, version?}): Promise<{id}>`: desativar com ocupação futura de pedido → `AppError('Há agendamentos confirmados neste berço.', 409)`;
  - `listBerths(ex): Promise<Row[]>`;
  - `addBlock(ex, actor, {berthId, startsAt, endsAt, reason}): Promise<{id}>`: grava `berth_blocks` + `berth_occupancy`; sobreposição (`23P01`) → `AppError('O período se sobrepõe a um agendamento ou bloqueio.', 409)`;
  - `removeBlock(ex, actor, blockId)`: marca `removed_at` e apaga a linha de ocupação;
  - `availability(ex, fromDate:string /*AAAA-MM-DD SP*/, days:number, nowMs?:number): Promise<{from:string; days:{date:string; free:boolean[]}[]}>`: 24 posições por dia (00h–23h SP); `free=false` para hora passada, fora do horizonte de 90 dias ou sem berço ativo livre; `days` limitado a 1..31;
  - `freeBerths(ex, startsAt, endsAt): Promise<{id;name}[]>`: berços ativos sem ocupação no período;
  - `occupancy(ex, fromDate, days): Promise<{berthId;berthName;startsAt;endsAt;kind:'pedido'|'bloqueio';label:string}[]>`: só para o Comercial; `label` é "OS 1234 · Cliente" ou o motivo do bloqueio.
- Produces (`lib/portal-services.ts`):
  - `saveService(ex, actor, {id?, name, description, hourlyCents, activityTypeId, active, version?})`, com `hourlyCents` inteiro de 0 a 100000000 e tipo de atividade ativo;
  - `listServices(ex, {activeOnly}): Promise<Row[]>`.

- [ ] **Step 1: Escrever `tests/berths.test.ts`:**
  - `availability marca vermelho só quando todos os berços estão ocupados` (2 berços: ocupa só um das 08h às 10h → horas 8 e 9 verdes; ocupa os dois → vermelhas);
  - `bloqueio também ocupa` e `berço inativo não conta como livre`;
  - `hora passada e além de 90 dias vêm false` (com `nowMs` fixo);
  - `availability usa o dia de São Paulo` (ocupação das 02h às 03h UTC aparece às 23h do dia anterior em SP);
  - `bloqueio sobre ocupação existente é recusado com 409`;
  - `desativar berço com confirmado futuro é recusado; com confirmado passado é aceito`;
  - `freeBerths exclui ocupados e inativos`;
  - `saveService recusa valor negativo e tipo de atividade inativo`.
  - Para criar ocupação de pedido, inserir direto em `berth_occupancy` com um `berth_bookings` mínimo (helper `seedBooking` em `tests/helpers.ts`).
- [ ] **Step 2: Rodar.** Expected: FAIL (módulo inexistente).
- [ ] **Step 3: Implementar** `lib/berths.ts` e `lib/portal-services.ts`. `availability` faz uma consulta das ocupações no intervalo e marca por hora em memória.
- [ ] **Step 4: Rodar.** Expected: PASS.
- [ ] **Step 5: Commit** `Portal enxuto · berços, bloqueios, disponibilidade e serviços`.

### Task 4: Pedidos (envio, proposta, aceite, confirmação com OS, cancelamento)

**Files:**
- Create: `lib/bookings.ts`, `tests/bookings.test.ts`
- Modify: `lib/planning.ts`: extrair o miolo da transação de `planning/launch` para `export async function launchDraft(tx:Executor, a:Member, planId:string, key:string, number?:number): Promise<{workOrderId:string; number:number}>`. O `planning/launch` passa a usar essa função sem mudar de comportamento. Com `number`, insere `work_orders.number` explícito.

**Interfaces:**
- Consumes: `hourRange`, `freeBerths` (Task 3); `createDraftFrom`, `launchDraft` (`lib/planning.ts`); `portalMailer` (`lib/portal-mail.ts`).
- Produces:
  - `submitBooking(ex, s:PortalSession, {serviceId, vesselId?, vessel?:{name,imo?,flag?,notes?}, startsAt, endsAt, notes?}, nowMs?): Promise<{id; osNumber}>`:
    - reserva `nextval('work_order_number_seq')`, grava `hours`, `hourly_cents` e `computed_cents`;
    - recusa período passado ou além de 90 dias (400 `'Escolha um período a partir da próxima hora e em até 90 dias.'`);
    - recusa período com hora sem berço livre (409 `'Há horários indisponíveis no período.'`);
    - recusa serviço inativo (400) e embarcação de outro cliente (404).
  - `listMyBookings(ex, s)`: sem `computed_cents`, `internal_note` nem `hourly_cents`. `proposed_cents` e `proposal_text` só aparecem a partir de `proposta_enviada`.
  - `proposeBooking(ex, actor, {id, proposedCents, proposalText, internalNote?, version})`: vale em `em_validacao` e em `proposta_enviada` (revisão). Incrementa `proposal_version` e envia e-mail "Proposta recebida".
  - `refuseBooking(ex, actor, {id, reason, version})`: só em `em_validacao`; motivo obrigatório.
  - `answerProposal(ex, s, {id, accept:boolean, proposalVersion, reason?})`: só o dono, só em `proposta_enviada` e com `proposalVersion` igual ao atual; senão 409 `'Esta proposta mudou ou já foi respondida. Atualize a tela.'`. Aceite → `aceita`; recusa → `recusada_cliente`.
  - `confirmBooking(ex, actor:Member, {id, berthId, version})`: só em `aceita`. Na mesma transação:
    1. insere `berth_occupancy`; com `23P01`, responde 409 `'Berço ocupado no período.'`;
    2. `createDraftFrom(tx, actor, service.activity_type_id, {org_id, location_id: berth.location_id, description})`;
    3. grava as datas por hora no plano e nas etapas incluídas (`planned_start`/`planned_end` = período do pedido);
    4. `launchDraft(tx, actor, pid, 'booking:'+id, os_number)`;
    5. grava `berth_id`, `work_order_id` e `confirmed_*`;
    6. envia e-mail "Agendamento confirmado".
    - Sem nenhum berço livre: 409 `'Nenhum berço livre no período.'`.
  - `cancelBooking(ex, actor, {id, reason, version})`: em `proposta_enviada` ou `aceita` só muda a situação. Em `confirmada`, só com a OS `programada`: cancela a OS (mesmo efeito do cancelamento de OS existente) e apaga a ocupação. Senão 409 `'A OS já começou. Trate o cancelamento pela Operação.'`.
  - `bookingDetail(ex, id)`, `listBookings(ex, {status?})` (Comercial) e `bookingCounts(ex): Promise<{pending:number}>` (em_validacao + aceita).

- [ ] **Step 1: Escrever `tests/bookings.test.ts`:**
  - `envio calcula horas × valor/hora` (22h → 02h do dia seguinte, serviço R$ 1.500,00/h → `hours=4`, `computed_cents=600000`);
  - `envio recusa hora vermelha, passado, além de 90 dias, fim antes do início e minutos quebrados`;
  - `envio com embarcação nova grava a embarcação do cliente da sessão`;
  - `listMyBookings não expõe preço antes da proposta`;
  - `revisar proposta troca a versão e o aceite da versão antiga dá 409`;
  - `aceite duplo dá 409 na segunda vez`;
  - `cliente B não aceita pedido do cliente A (404)`;
  - `confirmação lança a OS com o número reservado, o local do berço e o período por hora`, conferindo `work_orders.number = os_number`, `status='programada'`, `planned_start` e `os_steps` criados;
  - `duas confirmações no mesmo berço e período: só uma passa` (`Promise.allSettled` com duas transações);
  - `confirmação sem berço livre dá 'Nenhum berço livre no período.'`;
  - `cancelar confirmado com OS programada cancela a OS e libera o berço; com OS em andamento dá 409`;
  - `proposta envia e-mail quando o e-mail está disponível` (`setPortalMailer` falso).
- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Extrair `launchDraft`** e rodar `tests/planning*.test.ts`. Expected: PASS, sem mudança de comportamento.
- [ ] **Step 4: Implementar `lib/bookings.ts`.** Toda transição usa `UPDATE … WHERE id=? AND version=? AND status IN (…)` e responde 409 quando nenhuma linha muda. O e-mail vai por `after()` só na rota (Task 5). Aqui fica uma função `bookingMail(kind, booking)` que monta o assunto e o corpo.
- [ ] **Step 5: Rodar** o arquivo e `npm test`. Expected: PASS nos arquivos dos Tasks 1–4.
- [ ] **Step 6: Commit** `Portal enxuto · pedidos com proposta e OS lançada na confirmação`.

### Task 5: Rotas do portal e do Comercial, OpenAPI e isolamento

**Files:**
- Modify (reescrever): `lib/portal.ts`, `app/api/portal/v1/[...path]/route.ts`, `lib/portal-admin.ts`, `docs/api/portal-v1.yaml`
- Modify (reescrever): `tests/portal.test.ts`, `tests/portal-admin.test.ts`, `tests/portal-isolation.test.ts`

**Interfaces:**
- Portal GET:
  - `me` → `{user:{name,email}, org:{name}}`;
  - `services` → serviços ativos `{id,name,description}`;
  - `vessels`;
  - `availability?from=AAAA-MM-DD&days=N`;
  - `bookings`;
  - `invite?token=`.
- Portal POST:
  - `auth/login`, `auth/logout`, `auth/password/forgot`, `auth/invite/accept`;
  - `account/password`;
  - `bookings/submit`, `bookings/answer`.
- Comercial GET:
  - `commercial/clients`, `commercial/client?orgId=`;
  - `commercial/berths`, `commercial/occupancy?from=&days=`;
  - `commercial/services`;
  - `commercial/bookings?status=`, `commercial/booking?id=`, `commercial/booking/free-berths?id=`;
  - `commercial/counts`.
- Comercial POST:
  - `commercial/clients/create`, `commercial/clients/deactivate`, `commercial/clients/reactivate`;
  - `commercial/users/create` (cria e devolve o link de senha), `commercial/users/deactivate`, `commercial/users/password-link`;
  - `commercial/berths/save`, `commercial/blocks/add`, `commercial/blocks/remove`;
  - `commercial/services/save`;
  - `commercial/bookings/propose`, `commercial/bookings/refuse`, `commercial/bookings/confirm`, `commercial/bookings/cancel`.
- Todas as rotas `commercial/*` exigem `comercial` (`requireAny(member,['comercial'])`).

- [ ] **Step 1: Reescrever os testes:**
  - `portal.test.ts`: login → submit → bookings, pelo handler da rota, com cookie e origem;
  - POST sem origem válida → 403;
  - `availability` sem sessão → 401;
  - `availability` nunca contém `org`, `name` nem `service` (`JSON.stringify` não contém o nome do cliente A).
  - `portal-admin.test.ts`: sem `comercial` → 403; criar cliente e usuário devolve link só com `APP_URL`.
  - `portal-isolation.test.ts`: B não lê nem responde pedido de A; `vessels` de B não traz as de A; envio de B com `vesselId` de A → 404; lista fixa de rotas GET/POST do portal (falha se alguém adicionar rota sem atualizar o teste).
- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.** E-mails por `after()` em `bookings/propose`, `confirm`, `refuse` e `cancel`, só quando `portalMailer().available()`. Atualizar o OpenAPI para as rotas acima.
- [ ] **Step 4: Rodar** os três arquivos e `npm test`. Expected: tudo passa.
- [ ] **Step 5: Commit** `Portal enxuto · rotas do portal e do Comercial`.

### Task 6: Telas do portal (entrar, novo pedido com agenda visual, meus pedidos, conta)

**Files:**
- Create: `app/portal/agenda-grid.tsx`, `app/portal/pedidos/page.tsx`
- Modify: `app/portal/page.tsx` (vira "Novo pedido"), `app/portal/entrar/page.tsx` (só e-mail e senha), `app/portal/conta/page.tsx` (nome, e-mail, trocar senha, sair), `app/portal/portal-kit.tsx` (navegação: Novo pedido, Meus pedidos, Conta), `app/portal/portal.css`
- Delete: `app/portal/cadastros/`, `app/portal/notificacoes/`, `app/portal/totp.tsx`

**Interfaces:**
- `AgendaGrid({from, days, free, selection, onSelect})`:
  - `free: {date; free:boolean[]}[]`;
  - `selection: {startsAt; endsAt}|null`;
  - `onSelect(startsAt, endsAt)` depois de dois cliques (início e última hora, inclusive);
  - um terceiro clique recomeça a seleção.
- Cores por token no `:root` do portal: livre verde, ocupado vermelho, passado cinza, selecionado azul. Cada célula traz `aria-label` com "Seg 07/12, 08:00, disponível".
- Grade navegável por teclado (setas mexem o foco, Enter seleciona).

- [ ] **Step 1:** Ler o guia de páginas client do Next em `node_modules/next/dist/docs/`.
- [ ] **Step 2: Implementar `AgendaGrid`.**
  - 14 colunas quando a largura é ≥ 900 px, 3 abaixo disso.
  - Setas ◀ ▶ trocam o bloco de dias, sem passar de hoje+89.
  - A seleção que contém célula vermelha mostra "Há horários indisponíveis no período" e não libera o envio.
  - Legenda: Disponível, Indisponível, Seu período.
- [ ] **Step 3: Implementar "Novo pedido":**
  - serviço (lista com nome e descrição);
  - embarcação (escolher ou "Nova embarcação" com os 4 campos);
  - agenda;
  - observações;
  - Enviar.
  - Depois do envio, mostra "Pedido OS 1234 enviado. O Comercial vai analisar e enviar a proposta." e um link para Meus pedidos.
- [ ] **Step 4: Implementar "Meus pedidos":**
  - lista com OS, serviço, embarcação, período em SP e situação, usando os rótulos das Global Constraints;
  - "Proposta recebida" abre o valor, o texto e o aviso de impostos, com os botões Aceitar e Recusar (motivo opcional) e envio de `proposalVersion`.
- [ ] **Step 5: Verificação visual.**
  - `npm run build`.
  - Subir o servidor local com o banco de teste local e capturar com Playwright (desktop 1440 e celular 390): entrar, novo pedido com seleção válida e inválida, meus pedidos com proposta.
  - Salvar no scratchpad `enxuto-shots/`.
- [ ] **Step 6: Commit** `Portal enxuto · telas do cliente com agenda visual`.

### Task 7: Telas do Comercial (pedidos, berços com ocupação, serviços, clientes)

**Files:**
- Create: `app/commercial-bookings.tsx`, `app/commercial-berths.tsx`, `app/commercial-services.tsx`
- Modify: `app/commercial-clients.tsx` (sem aprovação, termos, MFA nem projetos), `app/navigation.tsx` (Comercial › Pedidos do portal, Berços, Serviços, Clientes do portal; contador de `commercial/counts` em Pedidos), `app/workspace.tsx`, `app/registry.tsx`

**Interfaces:**
- Consome as rotas `commercial/*` do Task 5.

- [ ] **Step 1: Pedidos do portal.**
  - Fila com filtro por situação.
  - Detalhe com cliente, serviço, embarcação, período e o bloco de preço `4 h × R$ 1.500,00 = R$ 6.000,00`.
  - Ações por situação, como na seção 6 da spec:
    - **Enviar/Revisar proposta**: valor pré-preenchido, texto ao cliente e nota interna;
    - **Recusar**: motivo obrigatório;
    - **Confirmar agendamento**: lista de `free-berths` com escolha de um;
    - **Cancelar**.
  - Toda ação manda `version` e trata 409 com "Outra pessoa alterou este pedido. Atualize."
- [ ] **Step 2: Berços.**
  - Lista com edição de nome, local, ativo e ordem.
  - Visão de ocupação: grade hora × dia de 7 dias, uma faixa por berço, com rótulo OS/cliente ou motivo do bloqueio.
  - Adicionar e remover bloqueio.
- [ ] **Step 3: Serviços.** Lista e formulário com nome, descrição, valor/hora em R$ (convertido para centavos), tipo de atividade e ativo.
- [ ] **Step 4: Clientes do portal.**
  - Criar cliente a partir de uma empresa de Solicitantes ou de uma nova.
  - Ativar e desativar.
  - Usuários: criar (mostra o link para entrega manual quando não há e-mail), desativar e gerar link de senha.
- [ ] **Step 5: Verificação visual.** `npm run build`, capturas Playwright das 4 telas em 1440 e 390 e teste do fluxo inteiro no navegador local: cliente pede → Comercial propõe → cliente aceita → Comercial confirma → OS aparece na Operação.
- [ ] **Step 6: Commit** `Portal enxuto · telas do Comercial`.

### Task 8: Publicação no teste (com confirmação do usuário a cada passo externo)

**Files:** nenhum código, salvo correções.

- [ ] **Step 1:** `npm test` completo e `npm run build`. Expected: tudo verde.
- [ ] **Step 2: Pedir confirmação ao usuário** (AskUserQuestion) para três passos:
  - (a) apagar as tabelas do portal do M1 no `nautilus_teste`, apagar a linha `0036_portal_fundacao.sql` de `schema_migrations` e aplicar a 0036 nova com `SET LOCAL ROLE nautilus_teste_app; SET LOCAL search_path TO nautilus_teste;` numa transação;
  - (b) `git push origin HEAD:teste`;
  - (c) remover do Vercel a variável `PORTAL_TOTP_KEY`, que não é mais usada.
- [ ] **Step 3:** Executar só o que for aprovado.
- [ ] **Step 4: Conferir.**
  - Deploy READY.
  - `/portal/entrar` com status 200.
  - `/api/portal/v1/availability` sem sessão com status 401.
  - `get_runtime_errors` vazio.
  - Passar ao usuário o roteiro: criar berço, serviço, cliente e usuário → pedir pelo portal → propor → aceitar → confirmar.
