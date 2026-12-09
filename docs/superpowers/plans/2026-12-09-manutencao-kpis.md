# Manutenção · Entrega 2 (tela de indicadores) · plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** tela "Indicadores" no módulo Manutenção (frota e página do equipamento) com MTBF, MTTR, disponibilidade, confiabilidade, utilização, valor das corretivas, ofensores e principais não conformidades, mais a correção do lucro cessante para contar só a jornada.

**Architecture:** funções puras para a jornada (`lib/maintenance-jornada.ts`) e para as fórmulas (`lib/maintenance-kpis-calc.ts`), usadas no servidor e na tela. O servidor (`lib/maintenance-kpis.ts`) devolve um bloco somável por equipamento (período atual e anterior); a tela soma o que o filtro de tipo macro pede, sem nova consulta. Gráficos e ilustrações em SVG/CSS próprios.

**Tech Stack:** Next.js 16.3, React 19, TypeScript, postgres.js, `node:test` com Postgres local, Playwright só no `scripts/ui/check-telas.cjs`.

**Spec:** `docs/superpowers/specs/2026-12-09-manutencao-kpis-design.md` (aprovado em 09/12/2026). Mockup: `/mnt/project-files/manutencao-kpis/mockup/` (visual claro = `Main.dc.html` com `theme="claro"` e `Equipamento.dc.html` com `theme="claro"`).

## Global Constraints

- Jornada padrão `08:00`–`20:00`, horário de São Paulo (UTC−3 fixo, `SP_OFFSET_HOURS` de `lib/sp-date.ts`), todos os dias, 12 h sem desconto de almoço; fim sempre depois do início (sem jornada que vira a noite).
- Confiabilidade sempre com t = **12 h de operação**; amostra pequena = **menos de 3 falhas**; período máximo **366 dias**; preventiva aberta há **mais de 3 dias** ganha aviso.
- Falha = corretiva **com parada** (`downtime_start` não nulo) e não anulada. Registros `anulada` nunca entram em nada.
- Horímetro só de `equipment_meter` com `kind='horimetro'`.
- Sem biblioteca nova (gráficos, datas e animação feitos à mão). `prefers-reduced-motion: reduce` desliga toda animação, inclusive contagem e barras.
- Toques de pelo menos 44 px; contraste de texto 4,5:1; telas conferidas em 320, 390, 820 e 1280 px; nenhuma rolagem lateral.
- Cores do Sonar claro (`app/globals.css`): fundo `--paper`, cartões `--surface`, texto `--ink`/`--ink-2`, cartão de destaque `--abyss` com `--signal`, pico/primeiro do ranking `--orange`, anel e barras de bem `--accent-ink` (#087f77). Fontes `--f-display` (títulos), `--f-mono` (números), `--f-body`.
- Textos em português, como no mockup. Não citar o identificador do modelo em commits. Commits com as linhas de atribuição pedidas pelo sistema.
- Acesso: gestor ou quem tem o acesso `manutencao`. Planejamento, Operação e Acompanhamento recebem 403 nas consultas novas.
- Testes: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm test`; `npm run typecheck`; `npm run lint` (já existe 1 erro em `app/planning.tsx:151` e 4 avisos em `lib/portal-auth.ts`; não piorar). Flake conhecida: `tests/finance.test.ts` "banco: uso não é apagado…".

## Review Focus

1. Parada que atravessa noites e fim de semana: as horas paradas e o lucro cessante contam só 08–20 (sexta 18h → segunda 10h = 28 h). Teste na Task 1 e na Task 2.
2. Período que termina hoje: horas de jornada futuras não contam (disponibilidade não sobe sozinha). Teste na Task 4.
3. Horímetro de abastecimento digitado errado (operação maior que as horas corridas do período): o equipamento sai das somas de MTBF, confiabilidade e utilização e aparece "leitura inconsistente". Teste nas Tasks 3 e 4.
4. Corretiva aberta cuja parada já terminou pela liberação técnica: o valor "em curso" para no `downtime_end`, não cresce. Teste na Task 4.
5. Celular a 320 px: chave do ranking, tabelas de não conformidades e lista "Ver todos" sem rolagem lateral e sem esconder % e valor. Checagem na Task 9.

## Equipe (instrução do projeto)

- **Bruno** (implementador, pragmático, modelo médio): implementa cada tarefa com TDD.
- **Rita** (testadora e revisora, engenheira de confiabilidade e de telas, cética, modelo médio): revisa cada tarefa contra o spec, procura casos de borda, roda os testes, confere as telas nas 4 larguras e contesta o Bruno e o pedido quando houver erro.
- Os dois trocam achados pelo coordenador da sessão; divergência que mude o que o usuário decidiu volta para o usuário.
- Revisão final do ramo inteiro com o modelo mais capaz.

---

### Task 1: Jornada (funções puras) e lucro cessante recortado

**Files:**
- Create: `lib/maintenance-jornada.ts`
- Modify: `lib/maintenance-cost.ts` (`exclusiveHours`)
- Test: `tests/maintenance-jornada.test.ts`, `tests/maintenance-cost.test.ts`

**Interfaces:**
- Produces:
  - `type Jornada={start:string,end:string}` (`'HH:MM'`, São Paulo); `const DEFAULT_JORNADA:Jornada={start:'08:00',end:'20:00'}`
  - `jornadaOf(v:unknown):Jornada` (lança `AppError('Jornada inválida: …')`; aceita `end='24:00'`; exige `end>start`)
  - `type Interval=[number,number]` (ms UTC, fim exclusivo)
  - `union(list:Interval[]):Interval[]` (ordenado, sem sobreposição)
  - `jornadaWindows(fromMs:number,toMs:number,j:Jornada):Interval[]`
  - `jornadaHours(fromMs:number,toMs:number,j:Jornada):number`
  - `hoursInJornada(list:Interval[],fromMs:number,toMs:number,j:Jornada):number` (união de `list` ∩ período ∩ jornada, em horas, 2 casas)
  - `exclusiveHours(own:Span,frozen:Span[],nowIso:string,jornada?:Jornada):number` — sem `jornada`, igual a hoje (24 h); com `jornada`, a parte de `own` fora da união de `frozen`, recortada pela jornada.

- [ ] **Step 1: Write the failing tests** (`tests/maintenance-jornada.test.ts`; instantes em UTC, SP = UTC−3)

```ts
const J=DEFAULT_JORNADA,ms=(iso:string)=>Date.parse(iso);
test('dia inteiro em SP tem 12 h de jornada',()=>assert.equal(jornadaHours(ms('2026-12-05T03:00:00Z'),ms('2026-12-06T03:00:00Z'),J),12));
test('sexta 18h → segunda 10h (SP) = 28 h',()=>assert.equal(hoursInJornada([[ms('2026-12-04T21:00:00Z'),ms('2026-12-07T13:00:00Z')]],0,ms('2027-01-01T00:00:00Z'),J),28));
test('parada da noite 22h → 06h = 0 h',()=>assert.equal(hoursInJornada([[ms('2026-12-05T01:00:00Z'),ms('2026-12-05T09:00:00Z')]],0,ms('2027-01-01T00:00:00Z'),J),0));
test('sobreposição conta uma vez',()=>assert.equal(hoursInJornada([[ms('2026-12-05T12:00:00Z'),ms('2026-12-05T16:00:00Z')],[ms('2026-12-05T14:00:00Z'),ms('2026-12-05T18:00:00Z')]],0,ms('2027-01-01T00:00:00Z'),J),6));
test('recorte pelo período',()=>assert.equal(hoursInJornada([[ms('2026-12-04T21:00:00Z'),ms('2026-12-07T13:00:00Z')]],ms('2026-12-05T03:00:00Z'),ms('2026-12-06T03:00:00Z'),J),12));
test('union junta e ordena',()=>assert.deepEqual(union([[20,30],[0,10],[5,15]]),[[0,15],[20,30]]));
test('jornadaOf valida',()=>{assert.deepEqual(jornadaOf({start:'08:00',end:'20:00'}),J);assert.deepEqual(jornadaOf({start:'06:00',end:'24:00'}),{start:'06:00',end:'24:00'});for(const b of [{start:'20:00',end:'08:00'},{start:'8:00',end:'20:00'},{start:'08:00',end:'08:00'},null])assert.throws(()=>jornadaOf(b),/Jornada inválida/);});
```

Em `tests/maintenance-cost.test.ts`, os testes atuais ficam como estão (sem jornada) e entram:

```ts
const fri18={id:'x',start:'2026-12-04T21:00:00.000Z',end:'2026-12-07T13:00:00.000Z'};
test('com jornada: sexta 18h → segunda 10h = 28 h',()=>assert.equal(exclusiveHours(fri18,[],'2026-12-08T00:00:00.000Z',DEFAULT_JORNADA),28));
test('com jornada: congelada no sábado inteiro (SP) desconta 12 h',()=>assert.equal(exclusiveHours(fri18,[{id:'a',start:'2026-12-05T03:00:00.000Z',end:'2026-12-06T03:00:00.000Z'}],'2026-12-08T00:00:00.000Z',DEFAULT_JORNADA),16));
```

- [ ] **Step 2:** `node --import tsx --test tests/maintenance-jornada.test.ts tests/maintenance-cost.test.ts` → FAIL (módulo inexistente).
- [ ] **Step 3:** implementar `lib/maintenance-jornada.ts` (janela de cada dia local = `[dia 00:00 SP + start, dia 00:00 SP + end)`, usando `SP_OFFSET_HOURS`) e o parâmetro opcional em `exclusiveHours` (calcular os trechos de `own` não cobertos e somar `hoursInJornada` deles).
- [ ] **Step 4:** mesmos testes → PASS.
- [ ] **Step 5:** commit `feat(manutenção): jornada da frota e lucro cessante recortado pela jornada (funções puras)`.

### Task 2: Configuração da jornada, congelamento e simulação

**Files:**
- Create: `db/migrations/0040_manutencao_kpis.sql`
- Modify: `lib/maintenance.ts` (`frozenLoss`, `maintenanceMutate`, nova `saveJornada`), `scripts/sim/manutencao-model.ts` (linha ~565), `tests/sim-manutencao.test.ts` (checagem da união na linha ~198)
- Test: `tests/maintenance-kpis.test.ts` (novo, parte de banco)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - tabela `maintenance_settings(id text PK CHECK (id='frota'), jornada_start text, jornada_end text, updated_at text NOT NULL, updated_by text REFERENCES members(id), updated_by_name text)` com `CHECK` de `HH:MM` e de `jornada_end > jornada_start`, linha `'frota'` 08:00–20:00 inserida pela migração, RLS ligado e `REVOKE` de `anon`/`authenticated` como na 0039; cabeçalho e `SET LOCAL lock_timeout='15s'` como na 0039.
  - `jornadaSetting(ex:Executor):Promise<Jornada>` em `lib/maintenance.ts` (sem linha → `DEFAULT_JORNADA`).
  - `POST maint/jornada` `{start,end,updatedAt}` → `{jornada,updatedAt}`; só gestor ou `manutencao`; conflito de `updatedAt` → 409; auditoria `'Manutenção: jornada da frota atualizada'` com antes e depois (a regra de auditoria da 0039 já aceita `Manutenção:%`).
  - `frozenLoss` passa `await jornadaSetting(tx)` para `exclusiveHours`.
  - A simulação usa `DEFAULT_JORNADA` no `exclusiveHours`; a checagem da união em `tests/sim-manutencao.test.ts` passa a comparar com `hoursInJornada(spans,…)`.

- [ ] **Step 1: Write the failing tests** em `tests/maintenance-kpis.test.ts` (banco novo por arquivo, `freshDatabase`):
  - `'jornada padrão 08:00–20:00 vem da migração'`: `SELECT jornada_start,jornada_end FROM maintenance_settings` = `08:00`, `20:00`.
  - `'concluir corretiva de sexta 18h a segunda 10h congela 28 h'`: tipo com `hourly_cents=18000`; corretiva com parada `2026-11-06T21:00:00Z`→`2026-11-09T13:00:00Z` concluída → `lost_hours=28`, `lost_cents=504000`.
  - `'maint/jornada: Manutenção altera, Operação recebe 403, updatedAt velho recebe 409, auditoria registra antes e depois'`.
  - `'maint/jornada recusa 20:00→08:00 com 400 /Jornada inválida/'`.
- [ ] **Step 2:** rodar o arquivo → FAIL.
- [ ] **Step 3:** migração, `jornadaSetting`, `saveJornada`, rota em `maintenanceMutate`, `frozenLoss` e simulação.
- [ ] **Step 4:** `node --import tsx --test tests/maintenance-kpis.test.ts tests/maintenance.test.ts tests/maintenance-base.test.ts tests/sim-manutencao.test.ts` → PASS.
- [ ] **Step 5:** commit `feat(manutenção): jornada da frota configurável e lucro cessante congelado só na jornada`.

### Task 3: Fórmulas (funções puras)

**Files:**
- Create: `lib/maintenance-kpis-calc.ts`
- Test: `tests/maintenance-kpis-calc.test.ts`

**Interfaces:**
- Produces:
  - `type Block={jornadaH:number,opH:number|null,opNoAdvance:boolean,opInconsistent:boolean,lastReadingAt:string|null,failures:number,noStop:number,repairH:number,repairN:number,openStops:number,downCorrH:number,downPrevH:number,partsCents:number,laborCents:number,lostCents:number,noCost:number,noHourly:boolean,inCourse:number}`
  - `emptyBlock():Block`
  - `type Totals` = somas de `Block` mais `validOpH`, `validFailures`, `validJornadaH`, `validDownH` (só equipamentos com `opH!=null && !opInconsistent`), `noMeter` (equipamentos com falha e sem horímetro), `inconsistent` (quantidade)
  - `sumBlocks(list:Block[]):Totals`
  - `type Kpis={availability:number|null,mtbf:number|null,mttr:number|null,reliability:number|null,utilization:number|null,valueCents:number,failures:number,smallSample:boolean}`
  - `kpisOf(t:Totals):Kpis`
  - `variation(cur:number|null,prev:number|null,better:'up'|'down'):{pct:number,word:'melhor'|'pior'}|null`
  - `bucketsOf(fromDay:string,toDay:string):{unit:'dia'|'semana'|'mes',starts:string[],labels:string[]}`
  - constantes `RELIABILITY_HOURS=12`, `SMALL_SAMPLE=3`, `MAX_DAYS=366`

- [ ] **Step 1: Write the failing tests**

```ts
const A={...emptyBlock(),jornadaH:360,opH:120,failures:3,repairH:18,repairN:3,downCorrH:15,downPrevH:6,partsCents:100000,laborCents:50000,lostCents:270000};
const B={...emptyBlock(),jornadaH:360,opH:200,failures:1,repairH:4,repairN:1,downCorrH:4};
test('um equipamento',()=>{const k=kpisOf(sumBlocks([A]));assert.equal(k.mtbf,40);assert.equal(k.mttr,6);assert.ok(Math.abs(k.availability!-339/360)<1e-9);assert.ok(Math.abs(k.reliability!-Math.exp(-12/40))<1e-9);assert.ok(Math.abs(k.utilization!-120/339)<1e-9);assert.equal(k.valueCents,420000);assert.equal(k.smallSample,false);});
test('grupo soma horas e falhas, não faz média de MTBF',()=>assert.equal(kpisOf(sumBlocks([A,B])).mtbf,80));
test('amostra pequena abaixo de 3 falhas',()=>assert.equal(kpisOf(sumBlocks([B])).smallSample,true));
test('sem falha: MTBF e confiabilidade nulos',()=>{const k=kpisOf(sumBlocks([{...B,failures:0,repairH:0,repairN:0}]));assert.equal(k.mtbf,null);assert.equal(k.reliability,null);});
test('falha sem horímetro fica fora do MTBF e conta em noMeter',()=>{const t=sumBlocks([A,{...B,opH:null,failures:2}]);assert.equal(t.noMeter,1);assert.equal(kpisOf(t).mtbf,40);});
test('leitura inconsistente sai de MTBF e utilização',()=>{const t=sumBlocks([A,{...B,opInconsistent:true}]);assert.equal(t.inconsistent,1);assert.equal(kpisOf(t).mtbf,40);});
test('parado o período todo: utilização nula',()=>assert.equal(kpisOf(sumBlocks([{...B,downCorrH:360}])).utilization,null));
test('variação',()=>{assert.deepEqual(variation(80,100,'up'),{pct:-20,word:'pior'});assert.deepEqual(variation(5,10,'down'),{pct:-50,word:'melhor'});assert.equal(variation(5,0,'up'),null);assert.equal(variation(null,10,'up'),null);});
test('intervalos do gráfico',()=>{assert.equal(bucketsOf('2026-12-01','2026-12-14').unit,'dia');assert.deepEqual(bucketsOf('2026-11-10','2026-12-09').starts,['2026-11-10','2026-11-17','2026-11-24','2026-12-01','2026-12-08']);assert.deepEqual(bucketsOf('2026-06-12','2026-12-09').starts,['2026-06-01','2026-07-01','2026-08-01','2026-09-01','2026-10-01','2026-11-01','2026-12-01']);});
```

- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar (`availability=(jornadaH−downCorrH−downPrevH)/jornadaH`, nulo com `jornadaH=0`; `utilization=validOpH/(validJornadaH−validDownH)`, nulo com denominador ≤ 0; `mttr=repairH/repairN`; `reliability=e^(−12/mtbf)`; `variation` com `pct` arredondado a inteiro e nulo quando `prev` é 0 ou nulo).
- [ ] **Step 4:** rodar → PASS.
- [ ] **Step 5:** commit `feat(manutenção): fórmulas dos indicadores (funções puras)`.

### Task 4: Consulta da frota `maint/kpis`

**Files:**
- Create: `lib/maintenance-kpis.ts`
- Modify: `app/api/[...path]/route.ts` (GET, antes do `maint/` genérico, com `rateLimit(member.id,'read')`)
- Test: `tests/maintenance-kpis.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3, `preventiveRows` não é usado aqui.
- Produces:
  - `periodOf(url:URL,nowMs:number):{from:string,to:string,days:number,startMs:number,endMs:number,prevFrom:string,prevTo:string,prevStartMs:number,prevEndMs:number}` — `from`/`to` em `AAAA-MM-DD` (padrão: últimos 30 dias até hoje em SP); `endMs` limitado a `nowMs`; erro 400 `'Período inválido: …'` para data ruim, fim antes do início ou mais de 366 dias.
  - `blocksFor(ex:Executor,equipmentIds:string[],startMs:number,endMs:number,nowMs:number,j:Jornada):Promise<Map<string,Block>>` (reaproveitado na Task 5)
  - `maintenanceKpis(member:Member,url:URL)` →
    `{period,jornada,jornadaUpdatedAt,canEdit,comparable:boolean,equipment:{id,tag,description,macro:MacroType|null,typeName,cur:Block,prev:Block}[],ncs:{equipmentId,itemKey,itemText,critical:boolean,nc:number,answered:number,correctives:number,valueCents:number}[],buckets:{unit,starts,labels},valueByBucket:{equipmentId,cents:number[]}[],now:{equipmentId,tag,kind:'corretiva'|'impedimento'|'preventiva',text,since:string,staleDays:number|null}[],generatedAt}`
  - Regras dos números: as do spec, seção 7.2 (cada uma com o seu teste abaixo). `comparable=false` quando `prevStartMs` é anterior ao primeiro registro de manutenção, checklist ou leitura.

- [ ] **Step 1: Write the failing tests** (frota de teste montada no `before`: `E1` empilhadeira valor/hora R$ 180; `E2` sem tipo macro; período fixo `from=2026-11-01&to=2026-11-14`, no passado)
  - `'operação pela maior leitura até o fim menos a maior antes do início'`: leituras E1 `2026-10-31` 100 h, `2026-11-05` 130 h, `2026-11-20` 150 h → `cur.opH=30`; odômetro de 9999 no mesmo período não muda nada.
  - `'sem leitura no período: opH nulo; leitura sem avanço: opNoAdvance'`.
  - `'horímetro maior que as horas corridas marca opInconsistent'`: leitura de 1000 h dentro de 14 dias.
  - `'falha conta pela parada que começou no período; sem parada vai para noStop; anulada fica fora'`.
  - `'parada de sexta 18h a segunda 10h: downCorrH=28, repairH=28, repairN=1'` (`2026-11-06T21:00Z`→`2026-11-09T13:00Z`).
  - `'preventiva 09h–12h dentro de uma parada de corretiva não soma de novo'`: `downPrevH` desconta a parte já em corretiva.
  - `'parada aberta conta em openStops e fica fora do MTTR'`.
  - `'valor em curso para no fim da parada da liberação técnica'`: corretiva aberta com `downtime_end` preenchido → `lostCents` = horas na jornada até o `downtime_end` × 18000, igual em duas consultas com 1 min de intervalo.
  - `'concluída sem peças nem mão de obra conta em noCost'`.
  - `'período que termina hoje não conta jornada futura'`: `to=hoje` → `cur.jornadaH` ≤ horas de jornada decorridas até agora.
  - `'NC por texto normalizado entre versões: Pneus 2 NC em 4 checklists respondidos; NA fora'` e `'corretiva ligada ao item soma em correctives e valueCents'`.
  - `'situação agora lista preventiva aberta há 4 dias com staleDays=4'`.
  - `'período inválido → 400; 400 dias → 400; Operação → 403; Manutenção e gestor → 200'`.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar. Consultas em lote por período (não por equipamento): equipamentos ativos com tipo e macro; leituras `kind='horimetro'` até `endMs`; corretivas e preventivas não anuladas que tocam `[prevStartMs, endMs]`; respostas NC/C de checklists concluídos com equipamento; impedimentos abertos. Contas em TypeScript com as funções das Tasks 1 e 3.
- [ ] **Step 4:** rodar → PASS; medir no banco local com a simulação (Task 9) que 180 dias respondem em menos de 1 s.
- [ ] **Step 5:** commit `feat(manutenção): consulta dos indicadores da frota`.

### Task 5: Consulta do equipamento `maint/kpis/equipment`

**Files:**
- Modify: `lib/maintenance-kpis.ts`, `app/api/[...path]/route.ts`
- Test: `tests/maintenance-kpis.test.ts`

**Interfaces:**
- Consumes: `periodOf`, `blocksFor` (Task 4), `preventiveRows` de `lib/maintenance.ts`, `bucketsOf` (Task 3).
- Produces: `maintenanceKpisEquipment(member:Member,url:URL)` (`id`, `from`, `to`) →
  `{period,jornada,equipment:{id,tag,description,macro,typeName,hourlyCents:number|null,lastReading:{value:number,readAt:string}|null,checklists:number,status:'operando'|'corretiva'|'impedido'|'preventiva'},cur:Block,prev:Block,comparable:boolean,nextPreventive:{name:string,remaining:number|null,unit:string,label:string}|null,hours:{unit,labels:string[],op:(number|null)[],down:number[]},monthly:{labels:string[],cents:number[]},problems:{itemText,critical:boolean,nc:number,answered:number,failures:number,downH:number,valueCents:number}[],maintenance:{id,kind:'corretiva'|'preventiva',at:string,title:string,stopped:boolean,downH:number,valueCents:number|null,status:string}[]}`
  - `hours.op[i]`: diferença entre a última leitura do intervalo e a última anterior, no intervalo da leitura; `null` quando o intervalo não tem leitura.
  - `nextPreventive`: o critério ativo do equipamento com menor `remaining` em `preventiveRows()`.
  - Equipamento inexistente ou inativo → 404.

- [ ] **Step 1: Write the failing tests:** `'horas por intervalo: leitura a cada 3 dias deixa os dias sem leitura como null'`; `'problemas ordenados por NC com falhas, horas e valor do item'`; `'manutenções em ordem de data com preventiva e corretiva sem parada'`; `'próxima preventiva vem do critério com menor folga'`; `'id inexistente → 404'`; `'Operação → 403'`.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar → PASS.
- [ ] **Step 5:** commit `feat(manutenção): consulta dos indicadores do equipamento`.

### Task 6: Peças visuais (ilustrações, anel, barras, contagem)

**Files:**
- Create: `app/kpi-visuals.tsx`, `app/kpis.css` (importado pela tela da Task 7)

**Interfaces:**
- Produces:
  - `MacroArt({macro,size,ink,body,accent}:{macro:MacroType|null,size:number,ink:string,body:string,accent:string})` — 6 desenhos copiados de `Ilustra.dc.html` do mockup (viewBox `0 0 160 110`) e um sétimo, genérico, para `null` ("Outros"); `aria-hidden`.
  - `Ring({value,size,label}:{value:number|null,size:number,label:string})` — SVG com `role="img"` e `aria-label`.
  - `Bars({items,height,label}:{items:{label:string,value:number|null,highlight?:boolean,top?:string}[],height:number,label:string})` — barras com rótulo um sim, outro não quando há mais de 8; valor `null` mostra "sem leitura".
  - `useCountUp(target:number,runKey:string,ms?:number):number` — conta de 0 ao alvo em ~1,1 s, recomeça quando `runKey` muda, devolve o alvo direto com `prefers-reduced-motion: reduce`.
  - `useReducedMotion():boolean`.
  - CSS: `.kpi` (raiz com `container-type:inline-size`), grade de 4 → 2 → 1 colunas em `@container` 1080 e 640 px, cartão com animação `kpi-rise` em sequência por `--i`, tudo desligado em `prefers-reduced-motion`.
- [ ] **Step 1:** implementar e rodar `npm run typecheck` e `npm run lint` → sem erro novo.
- [ ] **Step 2:** commit `feat(manutenção): ilustrações dos tipos macro e gráficos dos indicadores`.

### Task 7: Tela da frota, menu e diálogo da jornada

**Files:**
- Create: `app/maintenance-kpis.tsx`
- Modify: `app/navigation.tsx` (tela `man-kpis` "Indicadores", ícone `ChartColumn` do lucide, primeira do módulo, subtítulo `'MTBF, MTTR, disponibilidade, confiabilidade, ofensores e principais não conformidades da frota, no período que você escolher.'`), `lib/permissions.ts` (`'man-kpis'` no início de `maintenanceModules`), `app/workspace.tsx` (`{view==='man-kpis'&&<MaintenanceKpis refreshKey={registryTick}/>}`)

**Interfaces:**
- Consumes: Tasks 3, 4 e 6; `load`, `post` de `app/kit.tsx`; `Dialog` de `components/ui/dialog`.
- Produces: `MaintenanceKpis({refreshKey}:{refreshKey:number})`; estado `{days:7|30|90|180|null, from, to, macro:MacroType|'todos'|'outros', rank:'valor'|'horas'|'falhas', showAll:boolean, equipmentId:string|null}`; abrir um equipamento renderiza `EquipmentKpis` (Task 8) com `onBack` que devolve o mesmo estado.
- Conteúdo e ordem: seção 7.3 do spec e o mockup claro, com estes textos fixos: título `Como anda a frota`; `comparado aos N dias anteriores`; `jornada das HHh às HHh` (botão "Jornada" abre o diálogo para quem `canEdit`); atalhos `7 dias`, `30 dias`, `90 dias`, `180 dias`, `Escolher datas` (dois `<input type="date">` com rótulo); variação `+N% melhor`/`−N% pior`; amostra pequena `N falha(s) em X h de operação`; `sem falhas`, `sem horímetro`, `leitura inconsistente`, `sem dado para comparar`, `N corretivas sem custo lançado`, `N paradas abertas, fora da média`, `Situação agora (não segue o período)`.
- Ranking: 8 primeiros pela chave; cada linha com a etiqueta, o tipo macro, a barra, o número da chave e, em letra menor, os outros dois; botão `Ver todos (N)` abre a tabela completa ordenável (colunas: equipamento, disponibilidade, falhas, horas paradas, valor, situação), que no celular vira blocos de duas linhas.
- [ ] **Step 1:** implementar; `npm run typecheck`, `npm run lint` sem erro novo.
- [ ] **Step 2:** conferência rápida no `nautilus_ui` (Task 9 prepara o banco) a 390 e 1280 px.
- [ ] **Step 3:** commit `feat(manutenção): tela de indicadores da frota`.

### Task 8: Página do equipamento

**Files:**
- Modify: `app/maintenance-kpis.tsx` (`EquipmentKpis`)

**Interfaces:**
- Consumes: Task 5 e Task 6.
- Produces: `EquipmentKpis({id,from,to,onBack}:{id:string,from:string,to:string,onBack:()=>void})`, conteúdo da seção 7.4 do spec e do `Equipamento.dc.html` claro: voltar `Indicadores`, cabeçalho com situação, barras de utilização e de próxima preventiva, cartão escuro com `MacroArt`, `Horas de operação e de parada`, `Custo por mês`, 5 indicadores, `Principais problemas` (`em N checklists`) e `Manutenções no período`. No celular, as linhas de problemas mostram NC, %, falhas e valor em duas linhas, sem esconder colunas.
- [ ] **Step 1:** implementar; `npm run typecheck`, `npm run lint`.
- [ ] **Step 2:** commit `feat(manutenção): página do equipamento nos indicadores`.

### Task 9: Banco de telas, simulação e conferência nas 4 larguras

**Files:**
- Modify (se preciso): `scripts/ui/check-telas.cjs` só para aceitar `man-kpis` sem mudar as outras checagens.

- [ ] **Step 1:** subir o Postgres local na porta 55432 (`pg_ctl` com o diretório `/var/lib/postgresql/nautilus-test`; criar com `initdb` se não existir) e rodar a suíte completa → só a flake conhecida pode falhar.
- [ ] **Step 2:** refazer o `nautilus_ui` do zero: `DROP/CREATE DATABASE nautilus_ui`, `DATABASE_URL=… npm run db:migrate`, criar o gestor `uiteste`/`Primeiro@2026` (`npm run db:create-admin`), gerar a simulação com `npx tsx scripts/sim/manutencao-sim.ts --out /tmp/sim --today <hoje> --skip-real all` e aplicar os `apply-*.sql` com `psql`.
- [ ] **Step 3:** `npm run build` e `npx next start -p 3137`; medir `maint/kpis` de 180 dias (< 1 s).
- [ ] **Step 4:** `node scripts/ui/check-telas.cjs --base http://127.0.0.1:3137 --user uiteste --pass Primeiro@2026 --modules man-kpis --widths 320,390,820,1280 --out /tmp/telas-kpis --dialogs "man-kpis:Jornada"` → `report.json` sem falha; Rita olha os PNGs e confere os 5 itens do Review Focus.
- [ ] **Step 5:** corrigir o que aparecer, repetir o Step 4, commit `fix(manutenção): ajustes de tela dos indicadores`.

### Task 10: Revisão final e publicação no teste

- [ ] **Step 1:** revisão do ramo inteiro com o modelo mais capaz, contra o spec e o Review Focus; corrigir os achados.
- [ ] **Step 2:** suíte completa, `typecheck` e `lint` uma última vez.
- [ ] **Step 3:** push do ramo de desenvolvimento e PR para `teste` (squash). **Pedir o ok do usuário antes de cada passo externo:** merge do PR, migração `0040_manutencao_kpis.sql` no `nautilus_teste` (pelo `execute_sql`, com `SET LOCAL ROLE nautilus_teste_app` e o registro em `schema_migrations`), e a simulação gerada de novo e recarregada (`remove.sql` antes, em partes de ~380 KB).
- [ ] **Step 4:** lembrar o usuário de mandar "fim de sessão" para atualizar a memória e o contexto, e de abrir a próxima entrega com `/retomar manutenção`.
