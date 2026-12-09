# Manutenção · Entrega 3: notificações por perfil, com pop-up e sino

Status: aprovado pelo usuário em 09/12/2026. Passou pela revisão do construtor (Bruno) em 09/12; os achados estão incorporados e marcados como "decisão da revisão".

## 1. Para quem e por quê

- **Pedido do usuário:** no cadastro de usuários, vincular o perfil a tipos de notificação. Um pop-up dinâmico no canto superior direito, com fade e movimento vertical, mostra as informações básicas do alerta. Clicar leva direto à tela (OS, Manutenção, Agendamento e outras).
- **Hoje:** o sistema só avisa por e-mail e só no Abastecimento (`lib/notifications.ts`: solicitação, agendamento, realização, estoque mínimo e cancelamento). O Painel central (`lib/central.ts`) calcula as pendências de cada pessoa, com link para a tela, mas só quando ela abre o painel. Nada chega na hora.
- **O que muda:** quem precisa agir fica sabendo no momento em que acontece, dentro do sistema, sem abrir o Painel central. Exemplos: o mantenedor sabe da NC crítica, o operador sabe da OS cancelada, o abastecedor sabe do agendamento.

## 2. Objetivos

- **Dez tipos de notificação** em três módulos: Manutenção, OS e Abastecimento (seção 7.1).
- **Padrão por perfil e ajuste por pessoa:** cada perfil tem os seus tipos marcados, e o gestor marca ou desmarca no cadastro de cada usuário.
- **Pop-up** no canto superior direito, com fade e movimento vertical, que leva direto à tela e, quando existe, ao item: a OS ou a corretiva.
- **Sino** no topo de todas as telas, com a lista dos avisos e a contagem dos não lidos. Assim, o aviso que chega com a pessoa fora do sistema não se perde.
- **Rotina diária das 08h** gerando os avisos de prazo (preventiva atrasada). A Entrega 4 usa a mesma rotina para os documentos.

## 3. Não objetivos

- E-mail para os tipos novos. Os e-mails do Abastecimento continuam como estão, com as mesmas opções no cadastro.
- Notificação no celular com o sistema fechado (push do navegador ou app), WhatsApp e som.
- Tipos do Financeiro, da Ferramentaria e do Comercial. A estrutura aceita tipos novos sem refazer nada.
- A própria pessoa mudar as suas preferências. Quem decide é o gestor no cadastro.
- Tempo real abaixo de 30 segundos.
- Mudar o Painel central.

## 4. Anti-objetivos (seria fracasso mesmo funcionando)

- **Avalanche:** a rotina das 08h, ou uma rajada de ações, cobrindo a tela de pop-ups.
- Aviso para quem não pode abrir a tela de destino, ou que leva a uma tela vazia ou proibida.
- Cliente externo (Acompanhamento com escopo de organizações) vendo aviso de OS de outra organização.
- A ação que gera o aviso ficar lenta ou falhar por causa do aviso.
- Aviso duplicado por duplo clique, nova tentativa ou rotina rodando duas vezes.
- Pop-up que esconde o botão que a pessoa estava usando no celular e não sai do caminho.

## 5. Decisões do usuário (como decididas, 09/12/2026)

1. **Vínculo:** cada perfil já vem com seus tipos marcados e, no cadastro da pessoa, o gestor marca ou desmarca. Cobre quem tem acesso adicional.
2. **Alcance:** Manutenção, OS e Abastecimento, com os 10 tipos da seção 7.1.
3. **Sem objeção às propostas da conversa:** sino com a lista e os não lidos; no máximo 3 pop-ups na tela e o resto como "+N"; o pop-up some em 8 s e o crítico fica até fechar; só recebe quem pode abrir a tela de destino; aviso só no sistema. *(A fila e o tempo do pop-up foram trocados pela decisão 4.)*
4. **Mudança de 09/12, 19h13:** todos os pop-ups aparecem, em sequência, de 4 a 5 s cada; a lista do sino continua; os avisos de alerta reaparecem a cada hora até a causa ser resolvida (7.4 e 7.9). Nos cartões seguintes: o lembrete vai **só para quem resolve a causa**, e a corretiva aberta repete **sempre, até concluir**, com o equipamento parado ou não.

## 6. Abordagens consideradas

- **A. Aviso gravado no banco, na mesma transação da ação, e a tela consulta a cada 30 s (escolhida).** É o mesmo caminho dos e-mails de hoje (`enqueue` dentro da transação): se a ação falhar, o aviso não nasce; se der certo, o aviso existe. A tela pergunta "há algo novo?" a cada 30 s, só com a aba visível, numa consulta curta. O servidor confere o acesso atual da pessoa a cada consulta, como já faz em todo o sistema.
- **B. Tempo real (WebSocket ou Supabase Realtime).** A Vercel não mantém conexão aberta numa função, e o Realtime exigiria abrir o banco para o navegador, fora do modelo atual em que o servidor confere cada acesso. Ganha poucos segundos a um custo alto.
- **C. Tirar os avisos do Painel central, comparando o estado entre consultas.** O Painel central mostra o que está pendente agora, não o que aconteceu. Não tem histórico nem "lido", e não pega eventos que não deixam pendência, como "OS lançada" ou "equipamento liberado".

## 7. Desenho

### 7.1 Os 10 tipos

| Tipo | Quando nasce | Gravidade | Quem pode receber | Leva a |
|---|---|---|---|---|
| **NC crítica** | Ao abrir o impedimento por NC crítica de equipamento, no checklist do equipamento ou da OS (`criticalNcImpediment`). A resposta repetida (`repeated`) não avisa | Crítico | Manutenção, Planejamento ou Operação | Corretivas (abre a corretiva, se já existir) · senão Painel de OS · senão Painel central |
| **Corretiva aberta** | Ao criar a corretiva (`openCorrective` e a corretiva aberta pela tela), menos a que nasce de NC crítica, porque o aviso da NC crítica já cobriu | Atenção | Manutenção | Corretivas, com a corretiva aberta |
| **Equipamento liberado** | Quando a liberação, por qualquer caminho, deixa o equipamento sem nenhum impedimento aberto. Uma vez por equipamento, conferido na mesma transação | Ok (verde) | Manutenção, Planejamento ou Operação | Igual à NC crítica |
| **Preventiva atrasada** | Na rotina das 08h, para cada preventiva que passou a "atrasada" desde a última rotina | Atenção | Manutenção | Painel de preventivas |
| **OS lançada** | No lançamento da OS (`launchDraft`), inclusive a lançada pelo Comercial | Informação | Quem consulta OS, dentro do escopo de organizações | Apontamentos da OS · senão Lista de OS programadas |
| **OS cancelada** | No cancelamento (`cancelOrderInTx`) | Atenção | Igual à OS lançada | Igual à OS lançada |
| **Impacto que pausa a OS** | Ao registrar uma ocorrência com `pauses_os=1` | Crítico | Igual à OS lançada | Igual à OS lançada |
| **Nova solicitação de abastecimento** | Junto do `enqueue('requested')` de hoje | Informação | Quem agenda (Planejador com Abastecimento, ou Gestão) | Solicitações |
| **Abastecimento agendado** | Junto do `enqueue('scheduled')` de hoje | Informação | Quem registra (Abastecedor ou Gestão) | Solicitações |
| **Estoque mínimo** | Junto do `enqueueMinimum` de hoje | Atenção | Gestão | Alertas e reposições |

- "Quem pode receber" segue as regras do Painel central e de `permissions.ts`. "Leva a" é a primeira tela da lista que a pessoa pode abrir.
- **Decisões da revisão:**
  - **Um clique, um aviso:** a NC crítica abre a corretiva ao concluir o checklist, e essa corretiva não gera um segundo aviso. O aviso da NC crítica leva à corretiva assim que ela existir.
  - **Só NC crítica de equipamento avisa.** A NC crítica da atividade bloqueia a etapa da OS e não impede equipamento, então fica de fora (já aparece na OS).
  - **Equipamento liberado cobre todos os caminhos de liberação:** Condição técnica (`lib/condition.ts`), conclusão da corretiva e liberação em lote (`lib/maintenance.ts`). A conferência "não sobrou impedimento aberto" roda dentro da transação, para avisar uma vez por equipamento e não uma vez por impedimento.
- **O texto do aviso** é gravado quando ele nasce, para o histórico continuar legível mesmo se a OS ou o equipamento mudarem depois:
  - NC crítica: "ED-16-02 impedido por NC crítica" · "“Freio de estacionamento” · checklist de Ana Souza · OS-0123";
  - Corretiva aberta: "Corretiva aberta · ED-16-02" · falha, origem e se o equipamento está parado;
  - Equipamento liberado: "ED-16-02 liberado" · quem liberou e o motivo;
  - Preventiva atrasada: um aviso por rotina, "3 preventivas atrasadas" · "ED-16-02, EG-4,5-01 e PTA-001" (ver 7.6);
  - OS: "OS-0123 lançada", "OS-0123 cancelada" ou "OS-0123 pausada por impacto" · título, organização e o motivo ou a categoria do impacto;
  - Abastecimento: equipamento, combustível e quem pediu, ou a data e a hora do agendamento; no estoque mínimo, o saldo e o mínimo.

### 7.2 Quem recebe

Recebe quem cumpre todas as condições:

1. **Ativo.**
2. **Tem o tipo marcado:** a lista personalizada da pessoa ou, sem ela, o padrão do perfil.
3. **Pode abrir a tela de destino** (coluna "Quem pode receber").
4. **Dentro do escopo:** todo aviso ligado a uma OS (os três tipos de OS e a NC crítica que veio de um checklist de OS) grava a organização da OS. Quem tem escopo de organizações só recebe esses avisos se a organização estiver no escopo (escopo vazio significa todas). Decisão da revisão: sem isso, a NC crítica citaria a OS de outra organização.
5. **Não é quem fez a ação:** quem cancela a OS não recebe "OS cancelada".

- A lista de destinatários é montada quando o aviso nasce, na mesma transação.
- As condições 1, 3 e 4 são conferidas de novo a cada consulta, no cadastro atual. Revogar um acesso esconde os avisos daquele módulo na hora.

**Padrão proposto por perfil** (o gestor muda depois, seção 7.3):

| Tipo | Gestão | Planejador | Operador | Mantenedor | Abastecedor | Almoxarife |
|---|---|---|---|---|---|---|
| NC crítica | ✓ | ✓ | ✓ | ✓ | | |
| Corretiva aberta | ✓ | | | ✓ | | |
| Equipamento liberado | ✓ | ✓ | ✓ | ✓ | | |
| Preventiva atrasada | ✓ | | | ✓ | | |
| OS lançada | | | ✓ | | | |
| OS cancelada | ✓ | ✓ | ✓ | | | |
| Impacto que pausa a OS | ✓ | ✓ | | | | |
| Nova solicitação de abastecimento | ✓ | ✓ | | | | |
| Abastecimento agendado | | | | | ✓ | |
| Estoque mínimo | ✓ | | | | | |

- A Gestão não recebe "OS lançada" por padrão, porque são muitas por dia.
- Um tipo marcado que a pessoa não pode receber (por exemplo, o Planejador sem o acesso Abastecimento e "Nova solicitação") simplesmente não chega a ela, e o cadastro mostra isso.

### 7.3 Cadastro

**No cadastro da pessoa** (Cadastros gerais › Colaboradores e funções › Usuários e acessos, diálogo do usuário, só a Gestão):

- Uma seção nova, **"Notificações no sistema"**, depois dos acessos, com os 10 tipos agrupados por módulo, cada um com uma chave.
- Mostra só os tipos que o perfil e os acessos da pessoa permitem. Ao mudar o perfil ou os acessos, a lista se atualiza na hora.
- Um selo diz **"Padrão do perfil"** ou **"Personalizado"**:
  - qualquer chave mudada deixa a pessoa como personalizada;
  - o botão **"Voltar ao padrão do perfil"** apaga a personalização.
- **Pessoa no padrão segue o perfil:** quando a Gestão muda o padrão do perfil, quem não foi personalizado acompanha.
- As opções "Receber … por e-mail" continuam onde estão e passam a dizer claramente que são por e-mail.

**Padrões por perfil:** um botão **"Notificações por perfil"** na mesma aba abre um diálogo:

- escolha do perfil;
- as chaves dos 10 tipos;
- quantas pessoas seguem esse padrão.

```
Notificações por perfil
Perfil: [ Mantenedor        ▾ ]   6 pessoas seguem este padrão
MANUTENÇÃO
  NC crítica ..................... [■]
  Corretiva aberta ............... [■]
  Equipamento liberado ........... [■]
  Preventiva atrasada ............ [■]
OS
  OS lançada ..................... [ ]
  ...
                         [Cancelar] [Salvar]
```

### 7.4 Pop-up

- **Posição:**
  - no computador e no tablet: canto superior direito, logo abaixo da barra do topo, com 360 px de largura;
  - no celular (até 767 px): ocupa a largura com 12 px de margem, logo abaixo da barra.
- **Conteúdo:**
  - faixa de cor da gravidade à esquerda;
  - módulo e há quanto tempo ("MANUTENÇÃO · agora");
  - título em negrito (até 2 linhas);
  - detalhe (até 2 linhas);
  - botão de fechar com área de toque de 44 px.
- **Ação:** tocar no cartão leva à tela (e ao item) e marca o aviso como lido. O "X" só fecha, e o aviso continua não lido no sino.
- **Tempo (decisão 4):** cada cartão fica 5 s, com uma linha fina mostrando o tempo restante. O tempo pausa com o mouse, o foco ou o dedo em cima. O crítico também passa em 5 s e volta como lembrete (7.9).
- **Fila (decisão 4):**
  - todos os avisos aparecem, um cartão por vez, na ordem de chegada; o crítico passa à frente dos que ainda esperam;
  - com mais de um na fila, o cartão mostra o contador "2 de 7";
  - "Pular" dispensa o resto da fila, e os avisos continuam no sino; o "X" fecha só o cartão da vez;
  - o aviso que chega com a fila andando entra no fim dela.
- **Abrir o sistema:** os lembretes vencidos (7.9) entram na fila. Os outros não lidos, que não repetem, viram um único cartão no fim da fila, "Você tem N avisos não lidos", que abre o sino. Esse cartão aparece uma vez por sessão do navegador.
- **Acessibilidade:**
  - a região é anunciada ao leitor de tela (educado; o crítico, com prioridade);
  - fechar pelo teclado com Esc.

```
                                   ┌──────────────────────────────────────┐
                                   ▌ MANUTENÇÃO · agora          2 de 7 ✕ │
                                   ▌ ED-16-02 impedido por NC crítica     │
                                   ▌ “Freio de estacionamento” · checklist│
                                   ▌ de Ana Souza                 Pular › │
                                   ▌▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔          │
                                   └──────────────────────────────────────┘
```

### 7.5 Sino

- **Para todos:** fica na barra do topo, à direita, para todos os perfis, com um selo vermelho que mostra quantos não lidos há (9+ acima de 9).
- **Substitui o sino de hoje da Gestão,** que só levava a Alertas e reposições. Essa tela continua no menu, com a contagem dela.
- **O painel:**
  - abre como um painel suspenso no computador e como uma folha de baixo para cima no celular;
  - traz os 50 avisos mais recentes, com os não lidos destacados (ponto e fundo);
  - cada linha mostra o ícone do módulo, o título, o detalhe curto e o tempo ("há 5 min", "ontem 14:20");
  - tocar numa linha leva à tela e marca como lida;
  - no alto, "Marcar todas como lidas".
- **Lista vazia:** "Nenhum aviso por enquanto. Você recebe aqui o que o seu perfil acompanha."
- **Guarda:** os avisos ficam 90 dias.

```
┌ Avisos ─────────────── Marcar todas como lidas ┐
│ ● ED-16-02 impedido por NC crítica   há 2 min  │
│   Manutenção · “Freio de estacionamento”       │
│ ● OS-0123 cancelada                  há 1 h    │
│   OS · Içamento de módulo                      │
│   3 preventivas atrasadas            hoje 08:00│
│   Manutenção · ED-16-02, EG-4,5-01 e PTA-001   │
└────────────────────────────────────────────────┘
```

### 7.6 Rotina das 08h

- **Quem dispara:** o cron de hoje (`/api/cron/notifications`, 08h de Brasília) passa a rodar também a rotina dos avisos de prazo.
- **No teste:** a Vercel só roda cron na produção, e o site de teste é um deploy de prévia. Por isso, a consulta do sino também dispara a rotina, se ela ainda não rodou hoje e já passou das 08h. A rotina roda uma vez por dia, mesmo com várias pessoas consultando ao mesmo tempo.
- **Preventiva atrasada:**
  - avisa só a preventiva que **passou a** atrasada (plano + marco ainda não avisado), e não repete todo dia;
  - as novas atrasadas do dia viram **um único aviso** por rotina: "3 preventivas atrasadas", com até 3 etiquetas e "e mais N";
  - sem nenhuma nova atrasada, não há aviso;
  - **primeira rotina** (no teste e na produção): as atrasadas que já existem viram esse mesmo aviso único, por exemplo "27 preventivas atrasadas". Por ser um aviso só, não há avalanche (decisão da revisão);
  - a preventiva "pendente" (venceu, mas ainda dentro da tolerância) não avisa nesta entrega.
- **Limpeza:** a rotina apaga os avisos com mais de 90 dias.
- **Entrega 4:** os documentos vencendo e vencidos entram nesta mesma rotina.

### 7.7 Dados e servidor

**Migração `0041_notificacoes.sql`:**

- `alert_profile_defaults`: `profile` (chave), `types text[]`, `updated_at`, `updated_by`. Já vem com o padrão da tabela 7.2.
- `members.alert_types text[]`: nulo significa "segue o perfil".
- `alerts`:
  - `id`, `type`, `severity`, `title`, `detail`;
  - `refs jsonb`, com os ids de que o link precisa: `os`, `registro`, `equipment`;
  - `org_id`, nulo fora das OS;
  - `dedupe_key text UNIQUE`;
  - `created_at`, `actor_id`.
- `alert_receipts`:
  - `alert_id`, `member_id` (chave composta), `created_at`, `read_at`;
  - índice `(member_id, created_at DESC)`.
- O registro do que a rotina já avisou (plano + marco) e de quando ela rodou.
- **Lembretes (7.9):** `alerts.resolved_at` (nulo enquanto a causa não foi vista resolvida), `alert_receipts.shown_at` (último pop-up mostrado à pessoa; nulo = nunca) e `alert_preventive_seen.alert_id` (o aviso que cobriu a preventiva).

**Código:**

- `lib/alert-types.ts`, usado pelo servidor e pela tela: o catálogo dos 10 tipos (rótulo, módulo, gravidade, quem pode receber, lista de telas de destino).
- `lib/alerts.ts`:
  - `emitAlert(tx, tipo, dados)`, chamada dentro da transação de cada ação: grava o aviso e os destinatários num `INSERT … SELECT`. A `dedupe_key` faz o duplo clique e a nova tentativa virarem um só aviso;
  - consultas do sino e marcação de lido;
  - a rotina diária.

**Rotas** (no `app/api/[...path]/route.ts`):

- `GET alerts/poll?after=…`: não lidos, os avisos novos desde o cursor (no máximo 10) e os lembretes vencidos da pessoa (7.9). Já filtrado pelo acesso atual, e cada aviso volta com a tela e os parâmetros do link desta pessoa. Tem limite de consultas próprio, para não disputar o limite `read` com o estado, o Painel central e a Manutenção (decisão da revisão).
- `GET alerts`: os 50 mais recentes e os não lidos.
- `POST alerts/read`: `{ids}` ou `{all:true}`, só os avisos da própria pessoa.
- `GET` e `POST alerts/profile-defaults`: só a Gestão.
- O salvamento do usuário (`members`) passa a aceitar `alertTypes` (lista ou nulo) e grava isso na auditoria.

**Telas:**

- `app/alerts.tsx`, com o sino, o painel e a pilha de pop-ups, montado no topo do `workspace.tsx`. Usa o `navigate` e o `openOrder` que já existem.
- **Corretivas** passam a ler `?registro=` na URL e abrir a corretiva, como Apontamentos já lê `?os=`.
- O cadastro do usuário e o diálogo dos padrões ficam em `app/registry.tsx`.

### 7.8 Visual e movimento

- **Cores e tipografia:** as do sistema (`nautilus.css`):
  - crítico: `#bc424a`;
  - atenção: `#946113`;
  - informação: `#17627f`;
  - ok: `#277562`;
  - cartão claro (`--surface`) com sombra leve.
- **Entrada:** opacidade de 0 a 1 e descida de 12 px, em 220 ms (ease-out).
- **Saída:** opacidade a 0 e subida de 8 px, em 180 ms. O próximo da fila entra logo depois.
- **Menos movimento:** quem pediu menos movimento no sistema vê só o fade, sem deslocamento.
- **Sem conflito com os avisos de hoje:** os toasts de "Salvo com sucesso" ficam no canto inferior direito, então o pop-up não briga com eles.

### 7.9 Lembretes até resolver a causa (decisão 4)

- **O que repete:** só o aviso cuja causa continua aberta. OS lançada, OS cancelada, abastecimento agendado e equipamento liberado aparecem uma vez.

| Tipo | A causa fica aberta enquanto | Quem é lembrado (quem resolve) |
|---|---|---|
| NC crítica | o impedimento não foi liberado | quem tem Manutenção, e a Gestão |
| Corretiva aberta | a corretiva está em andamento, com o equipamento parado ou não | quem tem Manutenção, e a Gestão |
| Preventiva atrasada | alguma preventiva do aviso continua atrasada no mesmo marco | quem tem Manutenção, e a Gestão |
| Impacto que pausa a OS | a ocorrência que pausou a OS continua aberta | quem tem Planejamento, e a Gestão |
| Nova solicitação de abastecimento | a solicitação não foi agendada nem cancelada | quem agenda (Planejador com Abastecimento, ou Gestão) |
| Estoque mínimo | a reposição está aberta, em compra ou parcial | a Gestão |

- O item que sumiu, foi anulado ou ficou inativo (plano, equipamento) conta como causa resolvida.
- **Quando:** de hora em hora, contando do último pop-up mostrado à pessoa. Ler, tocar ou fechar o aviso não para o lembrete. Só resolver a causa para.
- **Quem:** dos destinatários do aviso, só quem resolve (coluna acima), conferido a cada consulta no cadastro atual e com o tipo ainda marcado. Os demais veem o aviso uma vez e na lista.
- **O autor que resolve também é lembrado** (decisão minha): quem abre a corretiva não recebe o aviso na hora, mas recebe o lembrete uma hora depois se ela continuar aberta. Assim o gestor único que causou o estoque mínimo não fica sem lembrete.
- **Só com o sistema aberto:** quem estava fora vê os lembretes vencidos ao entrar (7.4). Uma aba mostra o lembrete; as outras abas e aparelhos da mesma pessoa não o repetem na mesma hora.
- **Cartão:** igual ao do aviso, com "lembrete" e a hora em que o aviso nasceu: "MANUTENÇÃO · lembrete · desde 14:20".
- **Conferência da causa:** na consulta do sino, só para os lembretes vencidos da pessoa, e na rotina das 08h para todos os avisos em aberto. A causa resolvida grava `resolved_at`, e o aviso para de repetir.
- **Guarda:** a limpeza de 90 dias não apaga aviso com causa ainda aberta.
- **No impacto que pausa a OS,** quem finaliza o impacto no sistema é a Operação. O lembrete segue o cartão aprovado (Planejamento e Gestão).

## 8. O que fica para o construtor

- Ler o guia do Next.js em `node_modules/next/dist/docs/` antes de codar (AGENTS.md) e seguir o estilo compacto do código existente.
- **O ponto exato de cada gancho** dentro das transações existentes:
  - "Equipamento liberado": hoje, em `lib/condition.ts`, a contagem dos impedimentos que sobraram roda fora da transação. O gancho precisa dela dentro;
  - "OS lançada" cobre o lançamento normal, a revisão e o do Comercial. O construtor decide se a revisão lançada avisa: a proposta é avisar só a OS nova, não a revisão.
- **O formato do cursor** do `alerts/poll`.
- **A simulação** (`SIM-`) entra por SQL e não gera aviso. Isso está certo e não deve mudar.

## 9. Testes e entrega

- **Testes no banco:**
  - padrão do perfil, personalização e volta ao padrão;
  - quem não pode abrir a tela não recebe;
  - escopo de organizações nas OS;
  - o autor não recebe;
  - revogar o acesso esconde na hora;
  - cada um dos 10 ganchos gera exatamente um aviso, e a transação desfeita não gera nenhum;
  - duplo clique gera um aviso só;
  - a rotina é idempotente, junta as preventivas num aviso e não repete o marco;
  - `alerts/read` não marca aviso de outra pessoa;
  - a limpeza de 90 dias.
- **Telas** conferidas em 320, 390, 820 e 1280 com `scripts/ui/check-telas.cjs`: o sino, o painel, a pilha de pop-ups com o "+N", o diálogo do usuário e o diálogo dos padrões.
- **Implementação:**
  - um implementador e um revisor com personalidades próprias, que se contestam;
  - os revisores também conferem as telas;
  - a revisão final fica com o modelo mais forte.
- **Publicação no teste,** cada passo com o ok do usuário:
  1. migração `0041` no `nautilus_teste`;
  2. PR para o ramo `teste`;
  3. atualização da memória do repositório e do contexto geral.
