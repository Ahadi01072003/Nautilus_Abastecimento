# Módulo marítimo · M1 Fundação · Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar a fundação do portal do cliente: clientes aprovados pelo Comercial, usuários por convite, login com MFA, embarcações e documentos, projetos, avisos, a casca do portal e a trilha de auditoria, sem nenhum vazamento entre clientes.

**Architecture:** O portal fica dentro do Nautilus, em `app/portal/**`, com tema próprio, e só fala com `app/api/portal/v1/[...path]`. Sessão, cookie e tabela de usuários são separados dos internos. Toda consulta do portal filtra pelo `org_id` da sessão no servidor. A área interna ganha o módulo Comercial, com a tela "Clientes do portal", ligada à API interna existente (`app/api/[...path]`, prefixo `commercial/`).

**Tech Stack:** Next.js 16.3 (App Router), React 19.3, TypeScript 5.9, postgres.js 3.4 com `db().first/all/run/tx` e placeholders `?`, testes `node --test` com tsx em Postgres local descartável. Nova dependência: `qrcode@1.5.4` (+ `@types/qrcode`) para o QR do app autenticador.

**Spec:** `docs/superpowers/specs/2026-12-04-gestao-de-berco-portal-design.md` (aprovado). Requisitos do PDF: `docs/superpowers/specs/2026-12-04-gestao-de-berco-portal-requisitos.md`.

**Onde se trabalha:** worktree `/home/user/nt-teste`, ramo local `p1-teste`, publicado em `teste` (spec, seção 3: "Base de construção"). A primeira tarefa traz a spec e este plano para esse ramo.

## Global Constraints

- Todo texto de tela, erro e e-mail em português do Brasil.
- Migrações só aditivas, a partir de `0036`, sem depender de 0031 a 0033 (o `teste` não as tem).
- Datas e horas gravadas como texto ISO (padrão do projeto); datas civis como `AAAA-MM-DD`.
- Sessão do portal: cookie `nautilus_portal`, HttpOnly, Secure (em https), SameSite=Lax; 30 min por inatividade, 12 h no máximo.
- Senha: mesma política e hash do login interno (`checkPasswordPolicy`, `hashPassword` de `lib/auth.ts`).
- Bloqueio: 5 tentativas erradas bloqueiam por 15 min.
- MFA: código de 6 dígitos por e-mail, guardado só como hash, 10 min de validade e 5 tentativas; TOTP opcional, com o segredo cifrado em AES-GCM pela chave `PORTAL_TOTP_KEY`; o Comercial pode redefinir o MFA.
- Sem envio de e-mail disponível no ambiente, o portal exige TOTP no primeiro acesso.
- Convite: token de uso único, 7 dias.
- Isolamento: acesso a dado de outro cliente devolve 404, nunca 403 e nunca o dado.
- Toda escrita feita pelo portal ou sobre dados do portal grava uma linha em `portal_audits`, com autor, entidade, ação, valor anterior e novo, IP e hora. Essa tabela só aceita inserção.
- CSRF: toda requisição POST passa por `sameOrigin(req)` de `lib/security.ts`.
- Visual do portal: azul-marinho com um único acento, fundo claro, logotipo `/logo-color.svg`, WCAG 2.1 AA, desktop primeiro e responsivo, estados de carregamento, vazio e erro em toda tela. Use a skill `frontend-design:frontend-design` nas tarefas de tela.
- Comando de teste de um arquivo: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/<arquivo>.test.ts`. A suíte inteira: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`.
- Antes de rodar o `tsc` depois de trocar de ramo: `rm -rf .next`.

## Review Focus

1. **E-mail com maiúsculas ou espaços** no convite e no login: precisa ser o mesmo usuário (`" Ana@Cliente.COM "` = `ana@cliente.com`). Teste na Tarefa 3.
2. **Cliente suspenso ou usuário desativado com sessão aberta:** a próxima requisição tem de falhar na hora, sem esperar a sessão expirar. Teste na Tarefa 4.
3. **Convite reaproveitado:** um convite já usado, vencido, ou substituído por um reenvio não pode definir senha. Teste na Tarefa 3.
4. **Código TOTP repetido** dentro da mesma janela de 30 s, depois de já aceito: tem de ser recusado. Teste na Tarefa 3.
5. **Arquivo disfarçado** (nome `.pdf` com outro conteúdo) ou acima de 4 MB no documento da embarcação: recusado com mensagem clara (400 e 413). Teste na Tarefa 5.

---

### Task 1: Migração 0036 e acessos internos do Comercial

**Files:**
- Create: `db/migrations/0036_portal_fundacao.sql`
- Modify: `lib/permissions.ts` (tipo `Capability`, lista `capabilities`, novas funções, `modules()`)
- Modify: `app/registry.tsx:21` (`capabilityNames`)
- Create: `tests/portal-schema.test.ts`
- Copy: `docs/superpowers/specs/2026-12-04-gestao-de-berco-portal-design.md`, `docs/superpowers/specs/2026-12-04-gestao-de-berco-portal-requisitos.md` e este plano, do ramo `claude/modest-sagan-wn22pp` (`git checkout claude/modest-sagan-wn22pp -- <arquivos>`)

**Interfaces:**
- Produces (banco), todas com `id text PRIMARY KEY` salvo indicação:
  - `portal_clients(org_id text PK → requester_orgs, status CHECK IN ('em_analise','aprovado','suspenso') DEFAULT 'em_analise', suspended_reason text DEFAULT '', created_at, created_by → members, created_by_name, approved_at, approved_by → members, approved_by_name, terms_version int → portal_terms, terms_accepted_at, terms_accepted_by → portal_users, version int DEFAULT 0)`
  - `portal_terms(version int PK, body text NOT NULL CHECK (length(body) BETWEEN 20 AND 50000), created_at, created_by → members, created_by_name)`: só inserção.
  - `portal_users(org_id → portal_clients, name, email UNIQUE (CHECK email = lower(email)), role CHECK IN ('solicitante','aprovador','financeiro','leitor'), password_hash NULL, mfa_method CHECK IN ('email','totp') DEFAULT 'email', totp_secret text NULL, totp_confirmed int 0/1 DEFAULT 0, totp_last_step bigint NULL, failed_attempts int DEFAULT 0, locked_until text, active int 0/1 DEFAULT 1, created_at, created_by → members, password_changed_at, last_login_at)`
  - `portal_sessions(id = sha256 do token, user_id → portal_users ON DELETE CASCADE, created_at, expires_at, last_seen_at, mfa_ok int 0/1 DEFAULT 0, mfa_at)`, índice em `user_id` e em `expires_at`
  - `portal_invites(id = sha256 do token, user_id → portal_users, purpose CHECK IN ('convite','senha'), expires_at, used_at, created_at, created_by → members NULL)`
  - `portal_mfa_codes(session_id → portal_sessions ON DELETE CASCADE, code_hash, expires_at, attempts int DEFAULT 0, used_at, created_at)`
  - `client_projects(org_id → portal_clients, name, cost_center DEFAULT '', client_ref DEFAULT '', active int DEFAULT 1, created_at, created_by, created_by_name)`, `UNIQUE (org_id, lower(name))`
  - `vessels(org_id → portal_clients, name, imo char(7) CHECK (imo ~ '^\d{7}$'), mmsi text NULL CHECK (mmsi ~ '^\d{9}$'), flag DEFAULT '', loa_m numeric(6,2) CHECK (> 0), beam_m numeric(5,2) CHECK (> 0), draft_m numeric(5,2) CHECK (> 0), vessel_type DEFAULT '', agency DEFAULT '', active int DEFAULT 1, created_at, updated_at, version int DEFAULT 0)`, `UNIQUE (org_id, imo)`
  - `vessel_documents(vessel_id → vessels, doc_type, number DEFAULT '', valid_until text NULL CHECK (formato AAAA-MM-DD), file_name NULL, content_type NULL CHECK IN ('application/pdf','image/jpeg','image/png'), size_bytes int NULL, content bytea NULL, active int DEFAULT 1, created_at)`
  - `portal_notifications(user_id → portal_users ON DELETE CASCADE, kind, title, body, link DEFAULT '', created_at, read_at)`, índice `(user_id, read_at)`
  - `portal_audits(actor_kind CHECK IN ('membro','portal','sistema'), actor_id NULL, actor_name, org_id NULL, entity, entity_id, action, before jsonb NULL, after jsonb NULL, ip text NULL, created_at)`, índice `(org_id, created_at)`
  - Gatilho `nautilus_append_only()` em `portal_audits` e `portal_terms`: `RAISE EXCEPTION 'Registro somente de inclusão'` em UPDATE ou DELETE.
  - `member_capabilities` passa a aceitar também `'comercial','comercial_resp','berco'`.
- Produces (código, `lib/permissions.ts`):
  - `Capability` ganha `'comercial'|'comercial_resp'|'berco'`
  - `canCommercial(a:Member):boolean`: gestor, `comercial` ou `comercial_resp`
  - `isCommercialLead(a:Member):boolean`: gestor ou `comercial_resp`
  - `commercialModules=['com-clientes']`, liberada em `modules()` quando `canCommercial(a)`
  - `berco` não abre telas no M1: o módulo Berço chega no M2

- [ ] **Step 1: Trazer a spec e o plano para o ramo**

Run: `cd /home/user/nt-teste && git checkout claude/modest-sagan-wn22pp -- docs/superpowers/specs/2026-12-04-gestao-de-berco-portal-design.md docs/superpowers/specs/2026-12-04-gestao-de-berco-portal-requisitos.md docs/superpowers/plans/2026-12-04-maritimo-m1-fundacao.md && git status --short`
Expected: os três arquivos aparecem como novos.

- [ ] **Step 2: Escrever o teste que falha, `tests/portal-schema.test.ts`**

Testes (use `freshDatabase` e `addMember` de `tests/helpers.ts`):
- `'auditoria do portal só aceita inclusão'`: insere uma linha em `portal_audits`; `UPDATE` e `DELETE` rejeitam com `/somente de inclusão/`.
- `'condições gerais só aceitam inclusão'`: mesmo teste em `portal_terms`.
- `'membro aceita os acessos do Comercial'`: `UPDATE members SET capabilities='{comercial,comercial_resp,berco}'` passa; `'{vendas}'` rejeita (código `23514`).
- `'e-mail do usuário do portal é minúsculo e único'`: `'Ana@x.com'` rejeita; dois `'ana@x.com'` rejeitam com `23505`.
- `'embarcação: IMO de 7 dígitos, único por cliente'`: `'123'` rejeita; o mesmo IMO em dois clientes passa; repetido no mesmo cliente rejeita.
- `'permissões: Comercial vê Clientes do portal'`: `modules({...member,profile:'operator',capabilities:['comercial']})` contém `'com-clientes'`; `canCommercial` verdadeiro e `isCommercialLead` falso. Com `['comercial_resp']`, os dois verdadeiros. Com `['berco']`, nenhum dos dois e sem `'com-clientes'`.

- [ ] **Step 3: Rodar e ver falhar**

Run: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal-schema.test.ts`
Expected: FAIL (`relation "portal_audits" does not exist` e `canCommercial` inexistente).

- [ ] **Step 4: Escrever a migração e as permissões**

A migração começa com `SET LOCAL lock_timeout='15s';` e usa `IF NOT EXISTS` em tudo, como as anteriores. Ela termina fixando `search_path` das funções novas no esquema atual, como faz a 0029 nas linhas 118 a 123. Em `app/registry.tsx`, `capabilityNames` ganha `comercial:'Comercial'`, `comercial_resp:'Responsável Comercial'` e `berco:'Planejamento de berço'`.

- [ ] **Step 5: Rodar e ver passar; rodar a suíte**

Run: o comando do Step 3, depois `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test 2>&1 | tail -5`
Expected: o arquivo passa (6/6), e a suíte não tem falhas novas.

- [ ] **Step 6: Commit**

```bash
git add db/migrations/0036_portal_fundacao.sql lib/permissions.ts app/registry.tsx tests/portal-schema.test.ts docs/superpowers
git commit -m "Portal · migração 0036 e acessos do Comercial"
```

---

### Task 2: Regras puras: IMO, medidas, TOTP, cifra e códigos

**Files:**
- Create: `lib/portal-rules.ts`
- Create: `tests/portal-rules.test.ts`
- Modify: `package.json` (dependências `qrcode@1.5.4` e `@types/qrcode@1.5.5`)

**Interfaces:**
- Produces (`lib/portal-rules.ts`, sem acesso ao banco):
  - `imo(value:unknown):string`: aceita `"9074729"` ou `"IMO 9074729"`; devolve os 7 dígitos. Erro: `'IMO inválido: confira os 7 dígitos.'`
  - `mmsi(value:unknown):string|null`: vazio vira `null`; senão, exatamente 9 dígitos. Erro: `'MMSI deve ter 9 dígitos.'`
  - `meters(value:unknown,label:string,max:number):number`: maior que 0, até `max`, no máximo 2 casas. Limites usados: LOA 500, boca 80, calado 30.
  - `totpSecret():string`: 20 bytes aleatórios em base32 (RFC 4648, sem `=`).
  - `totpCode(secret:string,step:number):string`: HOTP SHA-1 de 6 dígitos (RFC 4226), com `step = floor(segundos/30)`.
  - `totpVerify(secret:string,code:string,nowMs:number,lastStep:number|null):number|null`: aceita os passos `step-1`, `step` e `step+1` que sejam maiores que `lastStep`; devolve o passo aceito ou `null`.
  - `otpauthUri(secret:string,email:string):string`: `otpauth://totp/Nautilus%20OceanPact:<email>?secret=<s>&issuer=Nautilus%20OceanPact&digits=6&period=30`
  - `totpQrSvg(uri:string):Promise<string>`: `QRCode.toString(uri,{type:'svg',margin:1})`
  - `sealSecret(plain:string):string` e `openSecret(sealed:string):string`: AES-256-GCM, formato `v1.<iv>.<tag>.<ct>` em base64url. A chave é `PORTAL_TOTP_KEY` (base64 de 32 bytes). Sem a chave: em produção, `AppError` 500 `'Chave do autenticador não configurada no servidor.'`; fora de produção, usa uma chave fixa de desenvolvimento.
  - `newCode():string`: 6 dígitos via `crypto.randomInt(0,1_000_000)`, com zeros à esquerda.
  - `hashCode(code:string,salt:string):string`: sha256 hex de `salt+':'+code`.
  - `maskEmail(email:string):string`: `'ana.souza@cliente.com'` vira `'an***@cliente.com'`.
  - `normalizeEmail(value:unknown):string`: `trim` e `toLowerCase`, depois `email()` de `lib/domain.ts`.

- [ ] **Step 1: Instalar a dependência**

Run: `npm install qrcode@1.5.4 && npm install -D @types/qrcode@1.5.5`
Expected: `package.json` e `package-lock.json` alterados, sem erro.

- [ ] **Step 2: Escrever o teste que falha, `tests/portal-rules.test.ts`**

```ts
test('IMO valida o dígito verificador',()=>{
 assert.equal(imo('9074729'),'9074729');
 assert.equal(imo('IMO 9074729'),'9074729');
 assert.throws(()=>imo('9074728'),/IMO inválido/);
 assert.throws(()=>imo('12345'),/IMO inválido/);
});
test('MMSI e medidas',()=>{
 assert.equal(mmsi(''),null);assert.equal(mmsi('710000000'),'710000000');assert.throws(()=>mmsi('7100'),/9 dígitos/);
 assert.equal(meters(85.5,'LOA',500),85.5);assert.throws(()=>meters(0,'LOA',500));assert.throws(()=>meters(501,'LOA',500));assert.throws(()=>meters(1.234,'Calado',30));
});
test('TOTP confere o vetor da RFC 6238',()=>{
 const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
 assert.equal(totpCode(secret,1),'287082');           // T=59 s
 assert.equal(totpCode(secret,37037036),'081804');    // T=1111111109 s
});
test('TOTP aceita a janela vizinha e recusa repetição',()=>{
 const s=totpSecret(),t=1_700_000_000_000,step=Math.floor(t/30000);
 assert.equal(totpVerify(s,totpCode(s,step-1),t,null),step-1);
 assert.equal(totpVerify(s,totpCode(s,step),t,step),null,'mesmo passo já usado');
 assert.equal(totpVerify(s,totpCode(s,step-2),t,null),null);
});
test('segredo cifrado volta igual e não aparece em claro',()=>{
 const sealed=sealSecret('ABCDEF');assert.match(sealed,/^v1\./);assert.ok(!sealed.includes('ABCDEF'));assert.equal(openSecret(sealed),'ABCDEF');
 assert.throws(()=>openSecret(sealed.slice(0,-2)+'xx'));
});
test('código, máscara e e-mail',()=>{
 assert.match(newCode(),/^\d{6}$/);
 assert.notEqual(hashCode('123456','a'),hashCode('123456','b'));
 assert.equal(maskEmail('ana.souza@cliente.com'),'an***@cliente.com');
 assert.equal(normalizeEmail(' Ana@Cliente.COM '),'ana@cliente.com');
});
```

- [ ] **Step 3: Rodar e ver falhar**

Run: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal-rules.test.ts`
Expected: FAIL (`Cannot find module '../lib/portal-rules'`).

- [ ] **Step 4: Implementar `lib/portal-rules.ts`**

O IMO segue a regra da IMO: soma dos 6 primeiros dígitos multiplicados por 7, 6, 5, 4, 3 e 2; o último dígito é essa soma módulo 10.

- [ ] **Step 5: Rodar e ver passar**

Run: o comando do Step 3.
Expected: PASS 6/6.

- [ ] **Step 6: Commit**

```bash
git add lib/portal-rules.ts tests/portal-rules.test.ts package.json package-lock.json
git commit -m "Portal · regras de IMO, medidas, TOTP e cifra"
```

---

### Task 3: Autenticação do portal: convite, login, MFA, sessão e senha

**Files:**
- Create: `lib/portal-mail.ts`
- Create: `lib/portal-audit.ts`
- Create: `lib/portal-auth.ts`
- Modify: `lib/security.ts` (limites novos no mapa `limits`)
- Create: `tests/portal-auth.test.ts`
- Modify: `tests/helpers.ts` (fábricas `addPortalClient` e `addPortalUser`)

**Interfaces:**
- Consumes: `hashPassword`, `verifyPassword`, `checkPasswordPolicy` (`lib/auth.ts`); `emailSetup`, `sendResendEmail` (`lib/resend.ts`); tudo de `lib/portal-rules.ts` (Tarefa 2).
- Produces:
  - `lib/portal-mail.ts`:
    - `type PortalMailer={available():boolean;send(to:string,subject:string,body:string,key:string):Promise<void>}`
    - `portalMailer():PortalMailer`: o padrão está disponível quando `EMAIL_ENABLED==='true'` e `emailSetup().ready`, e envia por `sendResendEmail`.
    - `setPortalMailer(m:PortalMailer|null):void`, para os testes.
  - `lib/portal-audit.ts`:
    - `type AuditActor={kind:'membro'|'portal'|'sistema';id:string|null;name:string}`
    - `portalAudit(ex:Executor,actor:AuditActor,e:{orgId:string|null;entity:string;entityId:string;action:string;before?:unknown;after?:unknown;ip?:string|null}):Promise<void>`
  - `lib/security.ts`: `limits` ganha `portal_read:120`, `portal_write:60`, `portal_login:10`, `portal_mfa:10`.
  - `lib/portal-auth.ts`:
    - Constantes: `PORTAL_COOKIE='nautilus_portal'`, `PORTAL_IDLE_MS=30*60_000`, `PORTAL_MAX_MS=12*3600_000`, `MFA_PENDING_MS=10*60_000`, `INVITE_MS=7*86400_000`, `RESET_MS=3600_000`, `CODE_MS=10*60_000`, `CODE_ATTEMPTS=5`, `MAX_FAILED=5`, `LOCK_MS=15*60_000`.
    - `type PortalRole='solicitante'|'aprovador'|'financeiro'|'leitor'`
    - `type PortalUser={id:string;org_id:string;name:string;email:string;role:PortalRole;mfa_method:'email'|'totp';totp_confirmed:number}`
    - `type PortalSession={user:PortalUser;sessionId:string;mfaOk:boolean}`
    - `type NextStep='mfa_email'|'mfa_totp'|'totp_enroll'`
    - `nextStep(user:PortalUser):NextStep`: TOTP confirmado vira `'mfa_totp'`; método e-mail com envio disponível vira `'mfa_email'`; o resto vira `'totp_enroll'`.
    - `portalLogin(email:unknown,password:unknown,ip:string|null):Promise<{token:string;next:NextStep}>`
    - `portalSession(token:string|undefined,opts?:{allowPendingMfa?:boolean}):Promise<PortalSession|null>`
    - `sendLoginCode(s:PortalSession):Promise<{sentTo:string}>`, que devolve o e-mail mascarado
    - `verifyLoginCode(s:PortalSession,code:unknown,ip:string|null):Promise<{ok:true}>`
    - `startTotp(s:PortalSession):Promise<{secret:string;uri:string;qrSvg:string}>`
    - `confirmTotp(s:PortalSession,code:unknown,ip:string|null):Promise<{ok:true}>`, que também marca `mfa_ok`
    - `verifyTotp(s:PortalSession,code:unknown,ip:string|null):Promise<{ok:true}>`
    - `portalLogout(token:string|undefined):Promise<void>`
    - `createInvite(ex:Executor,userId:string,purpose:'convite'|'senha',createdBy:string|null):Promise<string>`: invalida os convites abertos do mesmo usuário e propósito, e devolve o token.
    - `inviteInfo(token:unknown):Promise<{name:string;email:string;orgName:string;purpose:'convite'|'senha'}>`
    - `acceptInvite(token:unknown,password:unknown,ip:string|null):Promise<{email:string}>`
    - `requestPasswordReset(email:unknown,origin:string):Promise<{ok:true}>`
    - `changePortalPassword(s:PortalSession,current:unknown,next:unknown,ip:string|null):Promise<{ok:true}>`
    - `endUserSessions(ex:Executor,userId:string):Promise<void>` e `endOrgSessions(ex:Executor,orgId:string):Promise<void>`
  - `tests/helpers.ts`:
    - `addPortalClient(db,opts?:{status?:'em_analise'|'aprovado'|'suspenso';name?:string}):Promise<{orgId:string;memberId:string}>`: cria a org `cliente`, um gestor e o `portal_clients`.
    - `addPortalUser(db,orgId,opts?:{role?:PortalRole;email?:string;password?:string|null;mfa?:'email'|'totp'}):Promise<{id:string;email:string;password:string}>`

Regras que os testes fixam:
- Login com usuário inativo, cliente não aprovado, sem senha definida ou senha errada: sempre `401 'E-mail ou senha inválidos.'`. Na 5ª senha errada: `423`, com a mensagem de bloqueio de 15 min.
- Sessão com `mfa_ok=0`: só vale para as rotas de MFA, e por no máximo `MFA_PENDING_MS`. `portalSession(token)` sem `allowPendingMfa` devolve `null` para ela.
- O código por e-mail vale uma vez, por 10 min. Na 5ª tentativa errada o código é anulado (`429 'Código bloqueado. Peça um novo.'`).
- Com `mfa_method='email'` e sem envio de e-mail disponível, `nextStep` é `'totp_enroll'`, e `sendLoginCode` responde `409 'Envio de e-mail indisponível: use o app autenticador.'`.
- `requestPasswordReset` sempre responde `{ok:true}` para e-mail desconhecido (não revela quem existe). Sem envio de e-mail disponível, responde `409 'Recuperação por e-mail indisponível. Peça um novo convite ao Comercial.'`.
- Trocar ou redefinir a senha encerra as outras sessões do usuário.
- Cada login, MFA confirmado, convite aceito e troca de senha grava uma linha em `portal_audits`, com `actor.kind='portal'`, sem a senha e sem o código.

- [ ] **Step 1: Escrever o teste que falha, `tests/portal-auth.test.ts`**

Use um carteiro falso: `setPortalMailer({available:()=>mailOn,send:async(to,subject,body)=>{sent.push({to,subject,body})}})`. O código é lido do corpo com `/\b(\d{6})\b/`.

Testes:
- `'convite define a senha e não vale de novo'`: `createInvite` → `acceptInvite(token,'Barco2026x')` → `{email}`. Reusar o mesmo token: `400 /convite inválido ou vencido/i`. Um token anterior ao reenvio também falha.
- `'convite vencido não vale'`: depois de `UPDATE portal_invites SET expires_at` para o passado, `acceptInvite` → 400.
- `'login aceita e-mail com maiúsculas e espaços'`: `portalLogin(' ANA@Cliente.com ','Barco2026x',null)` → `next:'mfa_email'`.
- `'login recusa cliente não aprovado e bloqueia na 5ª senha errada'`: `em_analise` → 401; 4 erradas → 401; a 5ª → 423; a certa durante o bloqueio → 423.
- `'sessão sem MFA não acessa o portal'`: `portalSession(token)` → `null`; com `{allowPendingMfa:true}` → `mfaOk:false`.
- `'código por e-mail: uma vez, 10 min, 5 tentativas'`: envia → `sent[0].to==='ana@cliente.com'`; código errado 4× → 400; a 5ª errada → 429; o código certo depois disso → 400. Novo envio, código certo → `portalSession(token).mfaOk===true`; repetir o mesmo código → 400.
- `'sem e-mail, o primeiro acesso exige o app autenticador'`: `mailOn=false` → `next:'totp_enroll'`; `sendLoginCode` → 409; `startTotp` → `confirmTotp(totpCode(secret,passo atual))` → `mfaOk` verdadeiro e `mfa_method='totp'`. O mesmo código de novo em `verifyTotp`, numa sessão nova → 400 (repetição).
- `'segredo TOTP fica cifrado no banco'`: `totp_secret` começa com `v1.` e não contém o segredo devolvido por `startTotp`.
- `'sessão expira por inatividade e pelo máximo'`: com `last_seen_at`/`expires_at` 31 min no passado → `null`. Com `created_at` 12 h e 1 min no passado → `null`.
- `'troca de senha encerra as outras sessões'`: duas sessões; `changePortalPassword` na primeira → a segunda vira `null`.
- `'recuperação de senha não revela e-mail inexistente'`: `requestPasswordReset('ninguem@x.com')` → `{ok:true}`, nada enviado. Para usuário real → 1 envio, com o link `/portal/senha/`. Com `mailOn=false` → 409.
- `'auditoria do login sem segredos'`: depois de login e MFA, `portal_audits` tem as ações `'Login'` e `'MFA confirmado'`, e nenhuma linha contém a senha ou o código.

- [ ] **Step 2: Rodar e ver falhar**

Run: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal-auth.test.ts`
Expected: FAIL (`Cannot find module '../lib/portal-auth'`).

- [ ] **Step 3: Implementar `lib/portal-mail.ts`, `lib/portal-audit.ts`, `lib/portal-auth.ts` e os limites em `lib/security.ts`**

Token e id: `randomBytes(32).toString('base64url')`, guardado como `sha256 hex`, igual a `lib/auth.ts`. A senha nova passa por `checkPasswordPolicy(password, parte do e-mail antes do @)`. O link do e-mail usa `${origin}/portal/convite/<token>` e `${origin}/portal/senha/<token>`.

- [ ] **Step 4: Rodar e ver passar**

Run: o comando do Step 2.
Expected: PASS 12/12.

- [ ] **Step 5: Commit**

```bash
git add lib/portal-mail.ts lib/portal-audit.ts lib/portal-auth.ts lib/security.ts tests/portal-auth.test.ts tests/helpers.ts
git commit -m "Portal · convite, login, MFA por e-mail e app, sessão e senha"
```

---

### Task 4: Comercial: clientes do portal, usuários, projetos, embarcações e condições gerais

**Files:**
- Create: `lib/vessels.ts` (regras de embarcação e documento, usadas pelo Comercial e pelo portal)
- Create: `lib/portal-admin.ts`
- Modify: `app/api/[...path]/route.ts` (GET e POST com prefixo `commercial/`)
- Create: `tests/portal-admin.test.ts`

**Interfaces:**
- Consumes: `createInvite`, `endUserSessions`, `endOrgSessions` (Tarefa 3); `portalAudit` (Tarefa 3); `portalMailer` (Tarefa 3); `canCommercial`, `isCommercialLead`, `loadAccess` (Tarefa 1 e existente); `imo`, `mmsi`, `meters`, `normalizeEmail` (Tarefa 2).
- Produces:
  - `lib/vessels.ts`:
    - `type VesselInput={id?:string;name:unknown;imo:unknown;mmsi?:unknown;flag?:unknown;loa:unknown;beam:unknown;draft:unknown;vesselType?:unknown;agency?:unknown;active?:unknown;version?:number}`
    - `saveVessel(ex:Executor,orgId:string,input:VesselInput,actor:AuditActor,ip:string|null):Promise<{id:string}>`: grava com `version` otimista (`409 'Outra pessoa alterou esta embarcação. Atualize a tela.'`) e audita com antes e depois.
    - `listVessels(ex:Executor,orgId:string,today:string):Promise<Row[]>`: cada embarcação traz `documents[]`, sem o campo `content`, e cada documento traz `status`.
    - `documentStatus(validUntil:string|null,today:string):'sem_validade'|'ok'|'vencendo'|'vencido'`: `'vencendo'` quando faltam 30 dias ou menos.
    - `saveVesselDocument(ex:Executor,orgId:string,vesselId:string,meta:{docType:unknown;number?:unknown;validUntil?:unknown;fileName?:unknown},file:Uint8Array|null,actor:AuditActor,ip:string|null):Promise<{id:string}>`: o tipo do arquivo é conferido por `sniff` de `lib/finance-files.ts` (`400 'Envie PDF, JPG ou PNG.'`).
    - `removeVesselDocument(ex,orgId,documentId,actor,ip):Promise<{ok:true}>`, que só marca `active=0`
    - `vesselDocumentFile(ex,orgId,documentId):Promise<Response>`, com download de `Content-Disposition: attachment`
    - Toda função recebe `orgId` e filtra por ele. Embarcação ou documento de outra org: `404 'Não encontrado.'`.
  - `lib/portal-admin.ts`:
    - `commercialGet(path:string,url:URL,member:Member):Promise<unknown>`. Rotas:
      - `commercial/clients`: organizações `cliente` ativas, com o status do portal, ou `sem_portal`, e a contagem de usuários;
      - `commercial/client?org=`: cliente, usuários (sem hash nem segredo), projetos, embarcações com documentos e as 50 últimas linhas de `portal_audits` da org;
      - `commercial/terms`: versão vigente e histórico.
    - `commercialMutate(path:string,body:Row,member:Member,ip:string|null,origin:string):Promise<unknown>`. Rotas e quem pode:

| Rota | Corpo | Quem |
|---|---|---|
| `commercial/clients/create` | `{orgId}` | `canCommercial` |
| `commercial/clients/approve` | `{orgId,version}` | `isCommercialLead` |
| `commercial/clients/suspend` | `{orgId,reason,version}` | `isCommercialLead` |
| `commercial/clients/reactivate` | `{orgId,version}` | `isCommercialLead` |
| `commercial/users/invite` | `{orgId,name,email,role}` | `canCommercial` |
| `commercial/users/reinvite` | `{userId}` | `canCommercial` |
| `commercial/users/update` | `{userId,name,role,active}` | `canCommercial` |
| `commercial/users/reset-mfa` | `{userId,reason}` | `canCommercial` |
| `commercial/users/unlock` | `{userId}` | `canCommercial` |
| `commercial/projects/save` | `{id?,orgId,name,costCenter,clientRef,active}` | `canCommercial` |
| `commercial/vessels/save` | `{orgId,...VesselInput}` | `canCommercial` |
| `commercial/terms/publish` | `{body}` | `isCommercialLead` |

- O permissionamento usa o cadastro atual: `loadAccess(member)`, depois `canCommercial` e `isCommercialLead` sobre esse resultado. A falta de acesso responde 403 `'Seu acesso não permite esta ação.'`.

Regras que os testes fixam:
- `create` só aceita org `cliente` ativa e ainda sem portal. Nasce `em_analise`.
- O convite só sai para cliente `aprovado`. O e-mail é normalizado. Com envio de e-mail disponível, manda o link e devolve `{userId,sent:true}`. Sem envio, devolve `{userId,sent:false,link}`, para o Comercial entregar o link à mão. A auditoria registra qual dos dois aconteceu, nunca o token.
- `suspend` encerra todas as sessões da org (`endOrgSessions`). `update` com `active:false` encerra as do usuário.
- `reset-mfa` zera o segredo, `totp_confirmed=0`, `mfa_method='email'` e `totp_last_step`, encerra as sessões e exige um motivo de pelo menos 5 caracteres.
- `approve` cria um aviso em `portal_notifications` para cada usuário ativo da org (`kind:'cadastro_aprovado'`).
- `terms/publish` cria a versão `max+1`.
- Toda mutação audita com `actor.kind='membro'`, antes e depois.

- [ ] **Step 1: Escrever o teste que falha, `tests/portal-admin.test.ts`**

Testes:
- `'Comercial cria; só o Responsável aprova'`: membro `operator` com `['comercial']` cria (status `em_analise`) e recebe 403 em `approve`. Com `['comercial_resp']`, aprova. Org `interna` → 400.
- `'convite só para cliente aprovado e com link quando não há e-mail'`: em `em_analise` → 400. Aprovado, com carteiro indisponível → `sent:false` e `link` contendo `/portal/convite/`; `acceptInvite` com o token do link funciona. Com o carteiro disponível → `sent:true`, e `link` ausente.
- `'suspender derruba a sessão aberta na hora'` (Review Focus 2): usuário com sessão MFA válida; `suspend` → `portalSession(token)` vira `null`, e o login seguinte → 401.
- `'desativar usuário derruba a sessão'` (Review Focus 2): mesmo teste, com `users/update {active:false}`.
- `'redefinir MFA zera o app e exige motivo'`: motivo `'x'` → 400; com motivo válido, `totp_secret` vira `null`, `mfa_method='email'` e a sessão cai.
- `'embarcação: IMO validado, versão otimista e auditoria com antes e depois'`: salva; salvar com `version` antiga → 409; a auditoria tem `before.loa_m` e `after.loa_m` diferentes.
- `'documento: status por validade'`: `documentStatus('2026-12-20','2026-12-04')==='vencendo'`, `('2026-11-30',...)==='vencido'`, `('2027-02-01',...)==='ok'`, `(null,...)==='sem_validade'`.
- `'condições gerais: só o Responsável publica e a versão sobe'`: `comercial` → 403; `comercial_resp` publica duas vezes → versões 1 e 2.
- `'detalhe do cliente não expõe senha nem segredo'`: `JSON.stringify(await commercialGet('commercial/client',...))` não contém `password_hash`, `totp_secret` nem `pbkdf2`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal-admin.test.ts`
Expected: FAIL (`Cannot find module '../lib/portal-admin'`).

- [ ] **Step 3: Implementar `lib/vessels.ts` e `lib/portal-admin.ts` e ligar na rota interna**

Em `app/api/[...path]/route.ts`:
- GET: `if(path.startsWith('commercial/')){await rateLimit(member.id,'read');return json(await commercialGet(path,url,member));}`.
- POST, antes do `mutate` genérico: `if(path.startsWith('commercial/'))return json(await commercialMutate(path,body,member,ipOf(req),env().APP_URL||new URL(req.url).origin));`.
- `ipOf(req)` é o primeiro valor de `x-forwarded-for`, ou `null`, e fica em `lib/security.ts`.

- [ ] **Step 4: Rodar e ver passar; rodar a suíte**

Run: o comando do Step 2, depois a suíte inteira com `| tail -5`.
Expected: PASS 9/9, sem falhas novas na suíte.

- [ ] **Step 5: Commit**

```bash
git add lib/vessels.ts lib/portal-admin.ts lib/security.ts app/api/[...path]/route.ts tests/portal-admin.test.ts
git commit -m "Comercial · clientes do portal, usuários, projetos, embarcações e condições gerais"
```

---

### Task 5: API do portal

**Files:**
- Create: `lib/portal.ts`
- Create: `app/api/portal/v1/[...path]/route.ts`
- Create: `tests/portal.test.ts`
- Create: `docs/api/portal-v1.yaml` (OpenAPI 3.1 das rotas desta tarefa)

**Interfaces:**
- Consumes: Tarefas 3 e 4 (`portalSession`, `portalLogin`, MFA, convite, senha, `saveVessel`, `listVessels`, `saveVesselDocument`, `removeVesselDocument`, `vesselDocumentFile`, `documentStatus`, `portalAudit`); `readAttachmentBody` (`lib/finance-files.ts`); `boundedJSON`, `sameOrigin`, `rateLimit`, `clientKey`, `ipOf` (`lib/security.ts`).
- Produces:
  - `lib/portal.ts`:
    - `type Ctx={s:PortalSession;ip:string|null;origin:string}`
    - `PORTAL_GET:Record<string,(ctx:Ctx,url:URL)=>Promise<unknown>>` com as chaves `me`, `home`, `vessels`, `vessel`, `vessel-document`, `projects`, `notifications` e `terms`.
    - `PORTAL_POST:Record<string,(ctx:Ctx,body:Row)=>Promise<unknown>>` com as chaves `vessels/save`, `vessel-documents/remove`, `notifications/read`, `terms/accept`, `account/password` e `account/mfa`.
    - `PORTAL_ACTION_ROLES:Record<string,PortalRole[]>`:
      - `vessels/save`, `vessel-documents/upload` e `vessel-documents/remove`: Solicitante e Aprovador;
      - `terms/accept`: Aprovador;
      - `account/*` e `notifications/read`: todos.
      - Quem não tem o papel recebe `403 'Seu perfil no portal não permite esta ação.'`.
  - Respostas:
    - `me` → `{user:{name,email,role,mfaMethod},client:{name,acronym,status,termsAccepted:boolean,termsVersion}}`
    - `home` → `{documentsDue:[{vesselName,docType,validUntil,status}],unread:number,vessels:number,projects:number}`
    - `vessels` → `listVessels`
    - `vessel?id=` → uma embarcação, ou 404
    - `vessel-document?id=` → o arquivo, ou 404
    - `projects` → os ativos
    - `notifications` → as 50 últimas, com `read`
    - `terms` → `{version,body,accepted:boolean}`
  - Rota `app/api/portal/v1/[...path]/route.ts`, com `runtime='nodejs'`, `dynamic='force-dynamic'` e `Cache-Control: no-store`:
    - **Públicas:**
      - POST `auth/login`, `auth/invite/accept`, `auth/password/forgot` e `auth/password/reset`;
      - GET `auth/invite?token=`, que responde `inviteInfo`.
      - Usam `rateLimit(clientKey(req),'portal_login')`.
    - **Com sessão pendente de MFA:** POST `auth/mfa/send`, `auth/mfa/verify`, `auth/totp/start`, `auth/totp/confirm`, `auth/totp/verify` e `auth/logout`. Usam `rateLimit(sessionId,'portal_mfa')`.
    - **Upload binário:** `vessel-documents/upload?vesselId=&docType=&number=&validUntil=&fileName=`, com o corpo lido por `readAttachmentBody`, como o anexo do Financeiro.
    - **O resto** exige sessão com MFA: `rateLimit(user.id,'portal_read'|'portal_write')`, e todo POST passa por `sameOrigin`.
    - Sem sessão: `401 {error:'Sua sessão expirou. Entre novamente.',code:'AUTH_REQUIRED'}`. Sessão sem MFA: `401 {code:'MFA_REQUIRED'}`.
    - O login grava o cookie `nautilus_portal` com `maxAge = PORTAL_MAX_MS/1000`, e o logout apaga.
    - Rota desconhecida: 404.
    - Os erros do Postgres usam a mesma tradução da rota interna. Extraia a função `error()` de `app/api/[...path]/route.ts` para `lib/api-error.ts` e use nas duas.

- [ ] **Step 1: Escrever o teste que falha, `tests/portal.test.ts`**

O teste chama `GET`/`POST` exportados pela rota com `new Request('http://localhost/api/portal/v1/...',{headers:{Origin:'http://localhost',Cookie:'nautilus_portal=<token>'}})`. Para isso, a rota lê o cookie do cabeçalho `Cookie` da própria requisição e grava ou apaga com o cabeçalho `Set-Cookie` da resposta, sem usar `next/headers`, que só funciona dentro do Next.

Testes:
- `'sem cookie, 401 com AUTH_REQUIRED; cookie da área interna não vale'`: um token de `createSession` (sessão interna) enviado como `nautilus_portal` → 401.
- `'sessão sem MFA recebe MFA_REQUIRED fora das rotas de MFA'`.
- `'Leitor não cadastra embarcação; Solicitante cadastra'`: Leitor → 403. Solicitante → 200, e a linha em `portal_audits` tem `actor_kind='portal'`.
- `'só o Aprovador aceita as condições gerais'`: Solicitante → 403. Aprovador → `portal_clients.terms_version` = versão vigente e `terms_accepted_by` = o usuário.
- `'documento: tipo conferido pelo conteúdo e limite de 4 MB'` (Review Focus 5): corpo `MZ...` com `fileName=a.pdf` → `400 /PDF, JPG ou PNG/`; um PDF válido (`%PDF-1.4`) → 200; 4 MB + 1 byte → 413.
- `'POST sem Origin do próprio site é recusado'` → 403.
- `'início mostra documento vencendo'`: documento com validade em 10 dias → aparece em `home.documentsDue`, com `status:'vencendo'`.
- `'nenhuma resposta traz preço'`: para cada rota de `PORTAL_GET` com dados de exemplo, o JSON não contém as chaves `price`, `valor`, `cents` nem `amount`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal.test.ts`
Expected: FAIL (módulo inexistente).

- [ ] **Step 3: Implementar `lib/api-error.ts`, `lib/portal.ts`, a rota e `docs/api/portal-v1.yaml`**

- [ ] **Step 4: Rodar e ver passar; rodar a suíte e o tsc**

Run: o comando do Step 2; a suíte; `rm -rf .next && npx tsc --noEmit`.
Expected: PASS 8/8, a suíte sem falhas novas, o tsc sem erros.

- [ ] **Step 5: Commit**

```bash
git add lib/api-error.ts lib/portal.ts "app/api/portal/v1/[...path]/route.ts" "app/api/[...path]/route.ts" tests/portal.test.ts docs/api/portal-v1.yaml
git commit -m "Portal · API v1 com sessão, MFA, papéis e documentos"
```

---

### Task 6: Teste de vazamento entre clientes

**Files:**
- Create: `tests/portal-isolation.test.ts`

**Interfaces:**
- Consumes: `PORTAL_GET` e `PORTAL_POST` (Tarefa 5); os handlers da rota; `addPortalClient` e `addPortalUser` (Tarefa 3).

- [ ] **Step 1: Escrever o teste, `tests/portal-isolation.test.ts`**

Montagem:
- clientes A e B aprovados, cada um com um Aprovador com MFA confirmado;
- A tem embarcação, documento com arquivo, projeto e aviso.

Testes:
- `'cada rota de leitura do portal: B nunca vê dado de A'`: percorre `Object.keys(PORTAL_GET)` e chama cada uma com a sessão de B. Nas rotas com `?id=`, passa os ids de A (embarcação e documento). Espera, por rota, 404 ou uma resposta cujo JSON não contém nenhum id nem nome de A (nome da embarcação, IMO, nome do projeto, título do aviso).
- `'cada rota de escrita do portal: B não altera dado de A'`: `vessels/save` com o `id` da embarcação de A, `vessel-documents/remove` com o id do documento de A e `notifications/read` com o id do aviso de A → 404. Depois, os dados de A estão iguais aos de antes.
- `'rotas novas entram no teste'`: `Object.keys(PORTAL_GET).length` e `Object.keys(PORTAL_POST).length` são iguais aos números de rotas listados no próprio teste. Uma rota nova obriga a atualizar o teste, e com isso a pensar no isolamento dela.

- [ ] **Step 2: Rodar**

Run: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres node --import tsx --test tests/portal-isolation.test.ts`
Expected: PASS 3/3. Se alguma rota vazar, a correção vai em `lib/portal.ts` ou `lib/vessels.ts`, com o teste ficando vermelho antes e verde depois, e o teste não muda.

- [ ] **Step 3: Commit**

```bash
git add tests/portal-isolation.test.ts
git commit -m "Portal · teste de vazamento entre clientes em todas as rotas"
```

---

### Task 7: Telas do portal

**Files:**
- Create: `app/portal/portal.css`
- Create: `app/portal/layout.tsx` (carrega `portal.css`, título "Portal do cliente · OceanPact", sem a barra lateral interna)
- Create: `app/portal/portal-kit.tsx` (cliente: `portalLoad<T>(path)`, `portalPost(path,body)`, `PortalShell` com o cabeçalho, a navegação Início, Cadastros, Notificações e Conta, e o botão Sair; redireciona para `/portal/entrar` ao receber 401)
- Create: `app/portal/entrar/page.tsx` (e-mail e senha → MFA por código, app ou cadastro do app com o QR, conforme `next`; link "Esqueci a senha")
- Create: `app/portal/convite/[token]/page.tsx` (mostra nome, e-mail e cliente; define a senha; segue para entrar)
- Create: `app/portal/senha/page.tsx` (pede o e-mail) e `app/portal/senha/[token]/page.tsx` (define a nova senha)
- Create: `app/portal/page.tsx` (Início: documentos vencendo, contadores e avisos não lidos; aviso para o Aprovador aceitar as condições gerais quando faltar)
- Create: `app/portal/cadastros/page.tsx` (embarcações com documentos e status, formulário de embarcação, envio de documento, projetos só para leitura; ações escondidas para Financeiro e Leitor)
- Create: `app/portal/notificacoes/page.tsx`
- Create: `app/portal/conta/page.tsx` (troca de senha, método de MFA, condições gerais com o botão de aceite para o Aprovador)

**Interfaces:**
- Consumes: as rotas da Tarefa 5, só pelo prefixo `/api/portal/v1/`. Nenhuma tela do portal importa `app/kit.tsx`, `app/workspace.tsx` nem chama `/api/` sem `portal/v1`.

- [ ] **Step 1: Carregar a skill de design**

Invoque `frontend-design:frontend-design`. Direção fixada pela spec, seção 13:
- azul-marinho `#0B1F3A` como base, um único acento e fundo claro;
- tipografia com as fontes já carregadas em `app/layout.tsx` (Archivo para títulos, Instrument Sans para texto);
- cartões com respiro, foco visível, contraste AA;
- estados de carregamento, vazio e erro em toda tela;
- desktop primeiro, responsivo até 360 px.

- [ ] **Step 2: Preparar banco e servidor locais**

Run:

```bash
psql postgres://postgres@127.0.0.1:55432/postgres -c "DROP DATABASE IF EXISTS vis_portal" -c "CREATE DATABASE vis_portal"
DATABASE_URL=postgres://postgres@127.0.0.1:55432/vis_portal node scripts/migrate.mjs | tail -1
```

Depois, crie um script `.cjs` no scratchpad que semeia:
- o gestor `demo.gestor` / `Demo@2026` (como `scripts/create-admin.mjs`);
- as orgs "Cliente Alfa" e "Cliente Beta" (`cliente`), aprovadas no portal;
- um Aprovador em cada (`aprovador@alfa.com`, `aprovador@beta.com`, senha `Barco2026x`);
- uma embarcação com documento vencendo em Alfa.

Inicie com `DATABASE_URL=postgres://postgres@127.0.0.1:55432/vis_portal DEFAULT_PASSWORD=Primeiro@2026 EMAIL_ENABLED=false npx next dev -p 3100`.
Expected: `Banco atualizado.` e o servidor de pé.

- [ ] **Step 3: Implementar as telas**

- [ ] **Step 4: Verificar no navegador**

Script Playwright `.cjs` no scratchpad:
1. Entra em `/portal/entrar` como `aprovador@alfa.com`. Sem e-mail, cai no cadastro do app: lê o segredo da tela, gera o código com `totpCode` e confirma.
2. Abre Início, Cadastros, Notificações e Conta, em 1440×900 e em 390×844, com `deviceScaleFactor:1`.
3. Confere que nenhuma página mostra "Cliente Beta".
4. Confere que Sair leva a `/portal/entrar`.

Olhe cada captura.
Expected: as telas renderizam sem erro no console, a de 390 px sem rolagem horizontal, e o contraste AA nos textos (confira com `axe-core` via `npx @axe-core/cli` ou inspeção das cores).

- [ ] **Step 5: tsc e lint**

Run: `rm -rf .next && npx tsc --noEmit && npm run lint 2>&1 | tail -3`
Expected: sem erros.

- [ ] **Step 6: Commit**

```bash
git add app/portal
git commit -m "Portal · telas de acesso, início, cadastros, avisos e conta"
```

---

### Task 8: Tela interna "Clientes do portal"

**Files:**
- Create: `app/commercial-clients.tsx`
- Modify: `app/navigation.tsx` (módulo `{id:'comercial',label:'Comercial',icon:Briefcase,screens:[{id:'com-clientes',label:'Clientes do portal',icon:Building2,subtitle:'Cadastro aprovado, usuários e convites, MFA, projetos, embarcações e condições gerais de cada cliente.'}]}`, antes de Cadastros gerais)
- Modify: `app/workspace.tsx` (`{view==='com-clientes'&&<CommercialClients refreshKey={registryTick} lead={...}/>}`)

**Interfaces:**
- Consumes: as rotas `commercial/*` da Tarefa 4, via `load` e `post` de `app/kit.tsx`. `actor.capabilities` decide o que aparece: o Responsável vê Aprovar, Suspender e Publicar condições gerais.
- Comportamento da tela:
  - lista de clientes (organizações `cliente`) com o status do portal e as ações por status;
  - no detalhe, abas Usuários, Projetos, Embarcações, Condições gerais e Histórico (de `portal_audits`);
  - convite sem e-mail mostra o link num diálogo, com o botão Copiar e o aviso "Entregue este link só ao próprio usuário. Ele vale 7 dias e uma única vez.";
  - redefinir MFA e suspender pedem motivo.

- [ ] **Step 1: Implementar a tela, a navegação e a ligação no workspace**

Siga os componentes da casa: `Panel`/`n-panel`, `Badge`, `Empty`, `Field`, `Choice`, `Dialog` e `Table`, como em `app/registry.tsx`.

- [ ] **Step 2: Verificar no navegador**

Script Playwright no mesmo servidor da Tarefa 7, entrando como `demo.gestor`:
1. Comercial › Clientes do portal.
2. Cria o portal para uma terceira org cliente e aprova.
3. Convida `solicitante@alfa.com` e confere que o diálogo mostra o link.
4. Abre o link numa segunda página do navegador, define a senha e confere que chega ao cadastro do app.
5. Volta, redefine o MFA desse usuário com motivo.
6. Confere a aba Histórico com as ações.

Olhe as capturas em 1440×900.
Expected: o fluxo completo funciona e o histórico lista "Portal criado", "Cadastro aprovado", "Convite gerado (link entregue manualmente)" e "MFA redefinido".

- [ ] **Step 3: tsc, lint e suíte**

Run: `rm -rf .next && npx tsc --noEmit && npm run lint 2>&1 | tail -3 && TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test 2>&1 | tail -5`
Expected: tudo verde.

- [ ] **Step 4: Commit**

```bash
git add app/commercial-clients.tsx app/navigation.tsx app/workspace.tsx
git commit -m "Comercial · tela Clientes do portal"
```

---

### Task 9: Publicação no site de teste

**Files:** nenhum arquivo novo. Esta tarefa mexe fora do repositório e **pede confirmação ao usuário** antes de cada passo externo.

- [ ] **Step 1: Verificação final local**

Run: `rm -rf .next && npx tsc --noEmit && npm run lint 2>&1 | tail -3 && TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test 2>&1 | tail -5`
Expected: verde.

- [ ] **Step 2: Chave do autenticador no Vercel (pedir confirmação)**

Gere uma chave com `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Crie a variável `PORTAL_TOTP_KEY`, tipo sensível, só em Preview e no ramo `teste`, no projeto `prj_2zWRkr5RTtNZfUCOjuGHUAP6sFRD` do time `team_EAzpT0nFAjzMPJX8UqjfcBVL` (`create_project_env`). O valor não aparece na conversa.
Expected: a variável existe no ramo `teste`.

- [ ] **Step 3: Migração no esquema de teste (pedir confirmação)**

Aplique o conteúdo de `db/migrations/0036_portal_fundacao.sql` no esquema `nautilus_teste` do projeto Supabase `jmcghnptoagvjcgugzlf`, precedido de `SET search_path TO nautilus_teste;`, e registre `0036_portal_fundacao.sql` em `nautilus_teste.schema_migrations`.
Expected: `SELECT count(*) FROM nautilus_teste.portal_audits` responde 0, e a linha da migração existe.

- [ ] **Step 4: Publicar**

Run: `git push origin HEAD:teste`
Expected: o push aceito, e o deploy do ramo `teste` no Vercel em `READY` (`list_deployments`).

- [ ] **Step 5: Conferir no site de teste**

No `https://nautilus-abastecimentos-git-teste-thiagoathaide6-8092.vercel.app`:
1. Entra como gestor, abre Comercial › Clientes do portal e cria o portal para uma org cliente de teste.
2. Aprova e convida um usuário de teste. Sem e-mail no teste, sai o link.
3. Aceita o convite, cadastra o app autenticador e abre Início e Cadastros.

Expected: o fluxo funciona no ambiente publicado, sem erros em `get_runtime_errors`.
