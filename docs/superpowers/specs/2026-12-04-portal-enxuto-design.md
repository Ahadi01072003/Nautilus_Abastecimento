# Portal do cliente enxuto: agendamento de berço com proposta: design

> Substitui, para o portal, o M1 "Fundação" e as fases M2–M3 de
> `2026-12-04-gestao-de-berco-portal-design.md`. O M1 completo está só no ambiente de teste e nunca foi
> à produção. Escala, BM e pré-fatura (M4) ficam fora deste documento.

## 1. Por quê

O usuário viu o M1 no site de teste e achou o portal complicado e maximalista. O que importa para ele é um
fluxo só:

> o cliente entra, diz o que quer fazer, coloca os dados básicos da embarcação, escolhe início e fim e vê a
> disponibilidade dos berços pelos agendamentos confirmados; isso chega no Comercial como uma OS para
> validação com o preço já calculado pelos serviços cadastrados.

O Comercial também precisa **controlar e gerenciar os berços** dentro do Nautilus.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**
- O cliente faz o pedido inteiro em poucos passos, numa tela.
- A agenda de disponibilidade é **visual**, como a agenda de convidados do Outlook: linhas são horas, colunas
  são dias, verde é livre e vermelho é bloqueado.
- O preço chega ao Comercial já calculado ("mastigado"). O Comercial pode ajustar antes de mandar a proposta.
- O cliente aceita ou recusa a proposta no portal. Com o aceite, o Comercial confirma o agendamento e a OS
  segue o fluxo normal da Operação.
- Um berço nunca fica com dois agendamentos confirmados no mesmo horário. Isso é garantido no banco.
- O cliente A nunca vê dados do cliente B. Na agenda, ele só vê verde ou vermelho.

**Não objetivos**
- MFA e app autenticador, termos e condições gerais, projetos, documentos da embarcação, notificações no
  portal e trilha de auditoria completa (o M1 tinha; sai).
- Medidas da embarcação (comprimento, boca, calado) e validação de "cabe no berço" (usuário: dado "micro").
- Contratos por cliente, faixas noturno/feriado, mínimos e o motor de cálculo da spec anterior. O preço é
  só horas × valor/hora do serviço.
- Escolha de berço pelo cliente (usuário: abordagem A).
- Reserva provisória com vencimento, prorrogação e avisos.
- Escala, BM, pré-fatura (M4).

**Antiobjetivos (seria falha mesmo funcionando)**
- O portal voltar a ter cara de sistema interno ou exigir passos que o usuário não pediu.
- O cliente ver nome, serviço ou embarcação de outro cliente na agenda.
- Dois confirmados no mesmo berço e horário.
- Quebrar o que já roda (Planejamento, Operação, Financeiro).

## 3. Decisões tomadas com o usuário

| Tema | Decisão |
|---|---|
| Fluxo | Pedido → OS em validação com preço calculado → Comercial ajusta o preço se precisar e envia a proposta → cliente aceita ou recusa no portal → com o aceite, o Comercial confirma o agendamento e a OS segue |
| Disponibilidade | Dos **berços**, como um todo (abordagem A). Uma hora é verde se pelo menos um berço ativo está livre. O Comercial escolhe o berço |
| Agenda visual | Linhas = horas, colunas = dias. Verde = disponível, vermelho = bloqueado. Estilo agenda de convidados do Outlook |
| O que bloqueia | Só agendamentos **confirmados** e bloqueios de berço. Pedidos em validação ou com proposta enviada não bloqueiam |
| Embarcação | Nome e outras informações. Sem medidas |
| Preço | O cliente não vê preço no envio. O Comercial vê o preço calculado, pode ajustar e manda a proposta. O cliente vê a proposta com o valor |
| Berços | O Comercial cadastra e gerencia os berços (ativar, desativar, bloquear períodos) |
| Construção | Enxugar o M1 existente: reaproveitar login, clientes e embarcações. Reescrever a migração 0036 na versão menor, já que ela só existe no teste |

## 4. Abordagens consideradas

1. **Enxugar o M1 (escolhida).** Reaproveita o login, `portal_clients`, `portal_users` e `vessels`. Remove
   o resto. A 0036 é reescrita no lugar, porque nunca foi aplicada na produção. No `nautilus_teste`, as
   tabelas do portal são apagadas e a versão nova é aplicada.
2. **Manter o M1 inteiro e esconder o que sobra.** É mais rápido de entregar, mas deixa código morto e
   regras de MFA e termos interferindo no login. Descartada.
3. **Começar do zero.** Perde o login com bloqueio e o isolamento por cliente já testados. Descartada.

## 5. O que o cliente vê (portal `/portal`)

Visual atual do portal: azul-marinho, um acento, logo OceanPact branco. Telas:

1. **Entrar:** e-mail e senha. "Esqueci a senha" envia link quando há e-mail. Sem e-mail, o cliente pede ao
   Comercial um link novo.
2. **Novo pedido**, uma tela só, de cima para baixo:
   - **Serviço:** escolher um dos serviços ativos (nome e descrição, sem preço).
   - **Embarcação:** escolher uma já usada ou cadastrar uma nova. Campos: nome (obrigatório), IMO (opcional,
     7 dígitos), bandeira (opcional) e observações (opcional).
   - **Período, na agenda visual:**
     ```
                 Seg 07   Ter 08   Qua 09   Qui 10   Sex 11  ▶
       00:00     🟩       🟥       🟩       🟩       🟩
       ...
       08:00     🟩       🟥       🟦       🟩       🟥
       09:00     🟥       🟩       🟦       🟩       🟥
     ```
     - Linhas de 00h a 23h (operação 24 h) e colunas por dia. 14 dias por tela, com setas, até 90 dias à
       frente. Horas passadas aparecem em cinza.
     - 🟩 pelo menos um berço ativo livre; 🟥 nenhum livre (confirmado ou bloqueio); 🟦 o período escolhido.
     - O cliente clica na hora de início e na hora final (inclusive), e o período pode atravessar dias. Se
       houver vermelho no meio, aparece "Há horários indisponíveis no período" e o envio não libera.
     - A seleção é por hora cheia: início às HH:00 e fim às HH:00 da hora seguinte à última clicada.
     - No celular, a grade mostra 3 dias e rola na horizontal.
   - **Observações** do pedido (opcional) e o botão **Enviar pedido**.
3. **Meus pedidos:** lista com número da OS, serviço, embarcação, período e situação. Situações vistas pelo
   cliente: Em análise, Proposta recebida, Aguardando confirmação, Confirmado, Recusado, Cancelado.
   - **Proposta recebida:** mostra o valor e um texto curto do Comercial, com os botões **Aceitar** e
     **Recusar** (motivo opcional).
4. **Conta:** nome, e-mail, trocar senha, sair.

Sem Início, sem Notificações, sem Cadastros separados.

## 6. O que o Comercial vê (área interna)

Acesso `comercial` (já existe no M1). As telas ficam em **Comercial**:

1. **Pedidos do portal:** fila com filtros por situação. O detalhe mostra o cliente, o serviço, a embarcação,
   o período, as observações e o **preço calculado**:
   `horas × valor/hora = total`, com as horas arredondadas para cima à hora cheia. Ações por situação:
   - Em validação: **ajustar o valor** (campo pré-preenchido com o calculado, mais uma justificativa opcional
     visível só internamente e um texto para o cliente) e **Enviar proposta**, ou **Recusar** (motivo
     obrigatório, visível ao cliente).
   - Aceito pelo cliente: **Confirmar agendamento**. O sistema mostra os berços ativos livres no período e o
     Comercial escolhe um. Se nenhum estiver livre, a confirmação é recusada com "Nenhum berço livre no
     período", e o Comercial pode recusar o pedido ou combinar outro período com o cliente fora do sistema.
   - Proposta enviada: **Cancelar** (motivo).
   - Confirmado: **Cancelar** (motivo). Libera o berço e cancela a OS.
2. **Berços:** lista com nome, ativo ou inativo, e uma **visão de ocupação** (mesma grade hora × dia,
   uma linha por berço por dia ou uma grade por berço, à escolha do construtor), mostrando o cliente e a OS
   nos confirmados. **Bloqueios:** período (início e fim por hora) e motivo. Um bloqueio não pode cobrir um
   confirmado.
3. **Serviços:** nome, descrição, **valor por hora (R$)**, tipo de atividade vinculado (para lançar a OS) e
   ativo ou inativo. Mudar o valor não altera pedidos já enviados (o preço calculado é gravado no envio).
4. **Clientes do portal:** cadastrar a empresa (a partir de uma empresa já cadastrada em Solicitantes ou uma
   nova), criar e desativar usuários e gerar link de definição de senha. Sem aprovação em duas etapas e sem
   termos: cliente cadastrado é cliente ativo.

## 7. Estados do pedido

```
em_validacao ──Enviar proposta──▶ proposta_enviada ──Cliente aceita──▶ aceita ──Confirmar──▶ confirmada
     │                                 │       │                         │                     │
     └──Recusar──▶ recusada            │       └──Cliente recusa──▶ recusada_cliente           └──Cancelar──▶ cancelada
                                       └──Cancelar──▶ cancelada         └──Cancelar──▶ cancelada
```

Só `confirmada` ocupa berço. Cada transição grava quem, quando e o valor (para o histórico do pedido).

## 8. A "OS em validação"

Hoje uma OS (`work_orders`) só existe a partir de um planejamento lançado e começa em `programada`. Para o
pedido "chegar como OS" sem mexer nesse modelo:

- No envio, o pedido **reserva o número da OS** (`nextval('work_order_number_seq')`) e aparece em todo lugar
  como "OS 1234 · em validação".
- Na **confirmação**, o sistema lança a OS de verdade com **esse mesmo número**, na mesma transação, usando o
  tipo de atividade do serviço, o cliente, o período confirmado e o local do berço. A OS segue para a
  Operação como as demais. Se o pedido nunca for confirmado, o número fica sem OS, como uma OS cancelada.
- O planejador não precisa intervir (decisão anterior do usuário: "o agendamento comercial já funciona como
  planejamento").

## 9. Modelo de dados (migração 0036 reescrita)

Mantém, enxugadas: `portal_clients` (org, ativo), `portal_users` (sem colunas de MFA/TOTP), `portal_sessions`
(sem MFA), `portal_invites` (definir senha), `vessels` (sem medidas: nome, IMO opcional, bandeira,
observações) e a constraint de acessos dos membros.

Novas:
- `berths`: nome, local (`locations`), ativo, ordem.
- `berth_blocks`: berço, início, fim, motivo, quem criou.
- `portal_services`: nome, descrição, valor/hora em centavos, tipo de atividade, ativo.
- `berth_bookings` (o pedido): número da OS reservado, cliente, usuário, serviço, embarcação, início e fim,
  observações, horas, valor/hora gravado, valor calculado, valor proposto, texto da proposta, situação, berço
  (só quando confirmado), `work_order_id` (quando confirmado), motivos, versão e carimbos de quem e quando
  em cada passo.
- `berth_occupancy`: berço, início, fim, origem (pedido confirmado ou bloqueio). Garantia no banco: um
  gatilho trava a linha do berço (`FOR NO KEY UPDATE`) e recusa período sobreposto. A extensão `btree_gist`, que a
  restrição `EXCLUDE` exigiria, não está instalada no Supabase (ver decisão 4 da seção 12).

Sai: `portal_terms`, `portal_mfa_codes`, `client_projects`, `vessel_documents`, `portal_notifications` e
`portal_audits`. O histórico fica nos carimbos do próprio pedido.

## 10. Regras que os testes fixam

- **Disponibilidade:** uma hora é verde se existe ao menos um berço ativo sem confirmado nem bloqueio
  naquela hora. Hora passada não é selecionável.
- **Envio:** recusa período com hora vermelha, período no passado, além de 90 dias, fim antes do início ou
  serviço inativo.
- **Preço:** `⌈horas⌉ × valor/hora`, gravado no envio. O ajuste do Comercial vira o valor proposto.
- **Corrida:** dois Comerciais confirmando dois pedidos no mesmo berço e horário: só um passa, o outro recebe
  "Berço ocupado no período".
- **Isolamento:** o cliente B não lê, aceita, recusa nem vê pedido, embarcação ou proposta do cliente A
  (404). A agenda do portal não devolve nome, serviço nem cliente.
- **Aceite:** só o cliente dono aceita, só em `proposta_enviada`. Com o aceite repetido ou em outra situação,
  responde 409.
- **Confirmação:** cria a OS com o número reservado, o berço e o período; cancelar o confirmado cancela a OS
  e libera o berço.

## 11. Segurança mínima (mantida do M1)

Cookie de sessão HttpOnly, SameSite=Lax; checagem de origem em todo POST; bloqueio após 5 senhas erradas por
15 min; o cliente sempre vem da sessão, nunca do corpo; links de senha só com `APP_URL`.

## 12. Decisões minhas (o usuário pode corrigir)

1. **OS na confirmação = OS normal.** A confirmação cria um planejamento já lançado a partir da versão
   vigente do fluxo do tipo de atividade do serviço, com etapas, checklists e o gancho de lançamento, pelo
   mesmo caminho do lançamento do planejamento (`lib/planning.ts`). A OS fica igual às outras na Operação e
   pode ser revisada depois. Antes da confirmação não existe linha em `work_orders`: só o número reservado
   no pedido. `launched_by` é o membro do Comercial que confirmou.
2. **Horário de São Paulo.** A grade, as horas e as datas são America/Sao_Paulo (sem horário de verão hoje).
   No banco, início e fim ficam como instantes (`timestamptz`), fim exclusivo. A OS do porto leva o horário
   cheio em `planned_start`/`planned_end`. As telas do planejamento por dia mostram essa OS em cada dia que
   ela toca, sem contar horas na capacidade do planejamento por dia nesta fase.
3. **Um só conjunto de berços.** Todos os berços ativos formam uma única disponibilidade (a Base Açu). Cada
   berço aponta para o seu local, que vira o local da OS. Serviço não filtra berço.
4. **Uma tabela de ocupação.** Confirmados e bloqueios gravam uma linha em `berth_occupancy` (berço, período,
   origem) com um único gatilho de sobreposição que trava o berço. Assim a regra "nunca sobrepor" vale para os dois casos.
5. **Desativar berço** com confirmado futuro é recusado ("Há agendamentos confirmados neste berço").
6. **Revisar proposta.** Em `proposta_enviada`, o Comercial pode **revisar** o valor e o texto. A proposta
   antiga deixa de valer e o cliente vê a nova. Depois de `aceita`, o valor não muda: só cancelar.
7. **Cancelar confirmado** só enquanto a OS estiver `programada`. Com a OS em andamento ou depois, a ação é
   recusada e o caso segue pela Operação.
8. **Dados do M1 no teste** são descartáveis: as tabelas do portal no `nautilus_teste` são apagadas e a 0036
   nova é aplicada. A 0036 não existe na produção (conferido), então reescrevê-la é seguro.
9. **E-mail ao cliente** (quando o e-mail estiver ligado): proposta recebida, agendamento confirmado e pedido
   recusado ou cancelado, com um link para "Meus pedidos". No teste o e-mail fica desligado. No Comercial, o
   menu mostra a quantidade de pedidos esperando ação.
10. **Quem confirma** é quem tem o acesso `comercial`. Não precisa do acesso de planejador.

## 13. O que fica para o construtor

- O desenho exato da visão de ocupação dos berços no Comercial.
- O texto das mensagens e os rótulos.
- Como reaproveitar o código de lançamento de OS do planejamento (`lib/planning.ts`) na confirmação.
- A ordem das tarefas e o que remover do código do M1 (telas, rotas, testes) sem quebrar o resto.
