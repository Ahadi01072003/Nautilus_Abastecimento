# Comercial v2 · Entrega 2 · Pedido livre (equipamentos, documentos, valor por linha, conflitos e contraproposta)

Data: 11/12/2026 · Status: para aprovação (revisado por um construtor em 11/12) · Ambiente: teste (ramo `teste`, schema `nautilus_teste`)
Base: desenho geral `2026-12-08-portal-comercial-v2-design.md` (Parte B, aprovado em 08/12) e Entrega 1
(`2026-12-10-comercial-v2-entrega1-design.md`, no teste desde 10/12, PR #52, migração 0044).
Migração desta entrega: **0045** (combinada com a thread do Abastecimento, que usará 0046 ou seguinte).

## 1. Intenção

O usuário quer que o Comercial tenha **liberdade comercial**: o sistema não recusa nem decide nada sozinho, só organiza a
informação para o Comercial escolher o que for mais proveitoso para a base. A Entrega 1 deu o cadastro, as classes e os preços.
Esta entrega muda o **pedido**:

- o cliente pede qualquer dia e hora, sem ver ocupação;
- diz se vai usar equipamento da base (tipo, quantidade, horas);
- vê e aceita a documentação exigida pelo serviço ("Estou ciente");
- vê o valor estimado por linha já no pedido;
- o Comercial vê quem disputa o mesmo horário, decide a prioridade e manda contraproposta com outro período e outro valor.

Choques de equipamento com a Manutenção, escolha da TAG e reserva ficam para a Entrega 3; o Boletim de Medição, para a 4.

## 2. Objetivos, não objetivos e anti-objetivos

**Objetivos**
- B1. Pedido sem bloqueio de horário (a trava física continua só na confirmação do berço).
- B2. Documentos exigidos por serviço, editáveis no Comercial, com "Estou ciente" obrigatório no portal.
- B3. Linhas de equipamento no pedido: tipo + quantidade + horas estimadas de uso por unidade.
- B4. Valor por linha (serviço e cada equipamento), visto pelo cliente no pedido; o Comercial ajusta cada linha e/ou o total.
- B6. Conflitos de horário visíveis só ao Comercial, e contraproposta com outro período.
- B8. Responsável a bordo (nome e telefone) no pedido.
- Desenho geral §9.1 item 5: o cálculo de recobráveis do Financeiro passa a ignorar as OS que nasceram de pedido do portal.

**Não objetivos (ficam para depois)**
- Sinal de choque de equipamento (preventiva, corretiva, reserva), TAG na confirmação, reserva em `reservations` e dados de
  demonstração (Entrega 3).
- Boletim de Medição (Entrega 4).
- Upload de documentos pelo cliente; contraproposta do cliente (ele aceita ou recusa, e pode fazer um pedido novo).
- E-mail ligado no teste. Produção.

**Anti-objetivos (seria falha mesmo funcionando)**
- O sistema recusar ou esconder um pedido por causa de horário ocupado ou equipamento indisponível.
- O cliente ver pedidos, nomes, horários ou a quantidade de outros clientes, a ocupação dos berços, o tamanho da frota ou
  qualquer conflito.
- Preço engessado: qualquer valor de linha ou total precisa ser editável pelo Comercial na proposta.
- Uma proposta enviada mudar de valor ou período sozinha (por troca de classe, de tabela ou de jornada).
- Cobrar o mesmo equipamento no Comercial e no Financeiro.

## 3. Restrições

- Fluxo atual do pedido continua: em validação → proposta enviada → aceita → confirmada (com berço e OS), mais recusas e
  cancelamento. Toda transição é UPDATE condicionado à `version`; 0 linhas = 409 (`lib/bookings.ts`).
- O portal nunca recebe dado interno (classe, conflito, ocupação, nota interna, preço especial como "especial").
- Preço do pedido: congelado por linha no envio (classe de hoje ou preço especial); a fila ordena pela classe **de hoje**
  (decisão do usuário em 10/12).
- Testes no padrão do projeto (node:test + Postgres local); telas conferidas em celular (320, 390), tablet (820, 1024) e
  computador (1280, 1440).
- Regras do usuário: migração no `nautilus_teste`, push/merge para `teste` só com o ok dele; PR squash sem nome do modelo.

## 4. Abordagens consideradas (para guardar o pedido)

1. **Linhas do pedido em tabela própria, com o serviço também como linha (escolhida).** `berth_booking_lines` guarda o serviço
   e cada equipamento, com o valor/hora congelado, o calculado e o proposto. O pedido guarda o total. A Entrega 3 liga a TAG e
   a reserva à linha. Custo: a migração cria a linha do serviço dos pedidos antigos.
2. Equipamentos num campo JSON do pedido. Migração mínima, mas a Entrega 3 precisa consultar por tipo e ligar reserva a cada
   linha, e o banco não garante tipo existente nem quantidade válida. Descartada.
3. Tabela só para equipamentos, serviço nas colunas atuais do pedido. Evita migrar pedidos antigos, mas o valor por linha e a
   proposta por linha ficam com dois caminhos no código e na tela. Descartada.

Conflitos: calculados na leitura (função pura sobre os pedidos ativos e a ocupação), sem grupo gravado. Com 3 berços e poucos
pedidos por dia, não há custo; e nunca fica desatualizado.

## 5. Decisões do usuário

- **Como o Comercial vê os conflitos (cartão de 11/12):** selo na fila (com filtro "Em conflito") e quadro no pedido com os
  outros pedidos do mesmo horário, por classe, e quantos berços cabem. A fila não é reagrupada.
- **Como guardar o pedido:** linhas em tabela própria, com o serviço também como linha (abordagem 1, escolha do Claude,
  avisada em 11/12).
- **O que o Comercial muda nas linhas da proposta (cartão de 11/12):** tudo: quantidade, horas e valor de cada linha, tirar
  linhas e incluir um tipo que o cliente não pediu. O cliente vê o que mudou.
- Propostas do Claude enviadas em 11/12, valendo até o usuário corrigir:
  1. Horas de equipamento sugeridas = horas do período dentro da jornada da Manutenção (hoje 08h–20h); mínimo 1; se o período
     não toca a jornada, sugere as horas do período. Máximo = horas do período.
  2. Na proposta, o cliente vê cada linha com o valor ajustado e o total.
  3. Responsável a bordo obrigatório no envio; o Comercial corrige.
  4. Recobráveis ignoram OS do portal já nesta entrega.

### 5.1 Decisões do construtor (para o usuário conferir)
1. "Revisar proposta" também a partir de "aceita" (o último berço pode ter sido ocupado antes da confirmação).
2. Conflito pelas horas do próprio pedido, não do grupo inteiro.
3. Toda revisão parte da proposta anterior (linhas, valores, itens fora e período proposto); o pedido original do cliente
   fica visível como referência e é a base das sugestões quando o Comercial muda o período. (Trocado pelo usuário em
   11/12/2026, depois da revisão final: antes dizia "parte do pedido original".)
4. Recobráveis ignoram todas as OS do portal; nenhum número passado muda (produção sem portal; teste sem uso de equipamento
   nessas OS).
5. Até 10 unidades por tipo no pedido, sem mostrar ao cliente quantas a base tem.
6. Uma linha por tipo de equipamento.
7. Se o Comercial muda a lista de documentos enquanto o cliente preenche, o envio volta com "confira e marque de novo".
8. Listas de documentos sugeridas ficam com o selo "Sugestão" até o Comercial salvar o serviço; a semente vai só no teste.
9. A confirmação leva os equipamentos pedidos e o responsável a bordo para a descrição do planejamento.

## 6. Desenho

### 6.1 Dados (migração 0045)

- `portal_services.documents jsonb NOT NULL DEFAULT '[]'`: lista ordenada de `{name, description}` (nome até 120, descrição
  até 300, até 20 itens). `portal_services.documents_suggested int` (1 = lista sugerida pelo sistema e ainda não revisada;
  vira 0 quando o Comercial salva o serviço).
- `berth_bookings` ganha:
  - `documents_ack jsonb` e `documents_ack_at` (a lista que o cliente viu e quando marcou "ciente"; nulos se o serviço não
    tinha documentos);
  - `onboard_name`, `onboard_phone` (texto; obrigatórios nos pedidos novos pela aplicação; pedidos antigos ficam vazios);
  - `proposed_starts_at`, `proposed_ends_at` (contraproposta de período; nulos = mesmo período);
  - `requested_starts_at`, `requested_ends_at` (o período que o cliente pediu, gravado uma vez; o histórico mostra
    "de X para Y" depois do aceite).
- `berth_booking_lines`: `id`, `booking_id`, `position`, `kind` (`servico` | `equipamento`), `origin` (`cliente` |
  `comercial`), `equipment_type_id` (obrigatório no equipamento), `quantity` (serviço = 1; equipamento 1 a 10), `hours`
  (por unidade; serviço = horas do período), `hourly_cents` (congelado no envio; na linha incluída pelo Comercial, o preço de
  hoje do cliente na hora da proposta), `price_source` (`classe` | `especial`, só interno), `computed_cents`
  (= quantidade × horas × valor/hora).
  Proposta vigente, nulos antes dela: `in_proposal` (a linha está na proposta), `proposed_quantity`, `proposed_hours`,
  `proposed_cents`. Uma linha por tipo de equipamento no pedido. Exatamente uma linha `servico` por pedido, sempre na proposta.
  **Os campos do pedido original (`quantity`, `hours`, `hourly_cents`, `computed_cents`) nunca são sobrescritos:** são o
  "pedido do cliente". A proposta mora só nos campos `proposed_*`.
- `berth_bookings.computed_cents` passa a ser a soma das linhas calculadas do pedido original e não muda depois do envio;
  `proposed_cents` continua sendo o total proposto (o que vale). `berth_bookings.hours` segue o período vigente do pedido
  (muda no aceite de outro período); `hourly_cents` continua igual ao da linha do serviço.
- A migração cria a linha `servico` dos pedidos existentes a partir das colunas atuais (reaplicar não duplica).
- Tabela nova com o mesmo tratamento da 0044 no `nautilus_teste`: dono `nautilus_teste_app`, RLS ligado, sem política.

### 6.2 Portal · Novo pedido

Ordem da tela (um formulário só, como hoje):

1. **Serviço.** Cada opção mostra o valor/hora do cliente (classe de hoje ou preço especial, sem dizer qual).
   Ao escolher, se o serviço tem documentos, aparece "Documentação que você precisa providenciar" com a lista e a caixa
   obrigatória "Estou ciente da documentação necessária".
2. **Embarcação** (como hoje).
3. **Período.** A agenda mostra todas as horas como livres; só o passado, a hora em andamento e o que passa do horizonte de
   90 dias ficam cinza. Some o vermelho e o aviso "Há horários indisponíveis". Texto: "O Comercial confere a disponibilidade
   e responde com a proposta."
4. **Equipamentos da base** (opcional). Botão "Adicionar equipamento": tipo (só tipos ativos com preço, com o valor/hora do
   cliente), quantidade (1 a 10) e horas por unidade (sugestão pela jornada, ver §5; máximo = horas do período). Mudar o
   período reajusta só as horas que passarem do novo máximo.
5. **Responsável a bordo:** nome e telefone, obrigatórios.
6. **Observações** (como hoje).
7. **Resumo:** cada linha ("Içamento de equipamentos · 5 h × R$ 1.400,00 = R$ 7.000,00"; "Guindaste · 1 × 4 h × R$ 1.500,00
   = R$ 6.000,00") e o "Valor estimado". Abaixo: "Sem impostos. O valor final vem na proposta do Comercial."

Servidor (`bookings/submit`): não confere mais ocupação. Valida serviço ativo, período (horas cheias, futuro, horizonte),
embarcação, responsável, cada linha (tipo ativo com preço, quantidade, horas), o "ciente" quando há documentos e que a lista
vista é a atual (o cliente manda a versão da lista; se o Comercial mudou a lista no meio, 409 "A documentação deste serviço
mudou. Confira e marque de novo."). Grava a lista vista, as linhas com o valor/hora de hoje e o total calculado.

Leituras do portal: `services` passa a trazer o valor/hora do cliente e a lista de documentos com a versão; `equipment-types`
(novo) traz id, nome e valor/hora do cliente dos tipos ativos com preço, sem quantidade de unidades; `availability` deixa de
olhar a ocupação.

### 6.3 Portal · Meus pedidos

- Cada pedido mostra as linhas ("estimado" enquanto não há proposta), o responsável a bordo e a documentação marcada como
  ciente (data e lista).
- **Proposta:** cada linha com as horas e o valor proposto; se o total for diferente da soma, uma linha "Ajuste do Comercial"
  com a diferença; o total; o aviso de impostos; o texto do Comercial.
- Linhas mudadas pelo Comercial aparecem marcadas: "incluído pelo Comercial", "retirado da proposta" (riscado, sem valor) e
  quantidade ou horas diferentes do pedido ("você pediu 4 h").
- **Proposta com outro horário:** destaque "O Comercial propôs outro horário: de X para Y". Aceitar adota o novo período
  e a composição proposta (o pedido original do cliente fica guardado nas linhas e em `requested_*`). Se o novo período já começou na hora do
  aceite, 409: "O horário proposto já começou. Aguarde uma nova proposta do Comercial." (o pedido continua em
  "Proposta recebida" e o Comercial é avisado como hoje, pela resposta).

### 6.4 Comercial · Serviços

O diálogo do serviço ganha "Documentos exigidos do cliente": uma linha por documento (nome e descrição opcional), adicionar,
remover e reordenar. Lista sugerida mostra o selo "Sugestão do sistema · revise". Salvar audita antes/depois junto com o
serviço. A tabela de serviços mostra quantos documentos cada serviço exige.

Listas sugeridas para os 24 serviços do teste: semente própria, aplicada só no `nautilus_teste` (com o ok do usuário),
marcada como sugestão. O construtor propõe as listas com base no serviço (ex.: Inspeção subaquática → APR do cliente,
autorização de mergulho do armador, plano de mergulho) e registra a premissa.

### 6.5 Comercial · Pedidos

- **Fila:** como hoje (esperando ação primeiro, classe de hoje, quem pediu primeiro), sem reagrupar. Cada pedido em conflito
  ganha o selo "Conflito" (e o simultâneo que cabe, um selo discreto "Simultâneo"); o filtro "Em conflito N" entra nos chips. O valor da fila é o total (proposto ou calculado).
- **Detalhe:**
  - quadro de linhas: serviço e equipamentos com horas, valor/hora gravado, calculado e proposto; total. Linha cujo preço de
    hoje difere do gravado mostra "Hoje: R$ X/h" (como a Entrega 1 faz para o serviço);
  - documentação: "Cliente ciente em 11/12 10:32" com a lista vista (ou "Serviço sem documentos exigidos");
  - responsável a bordo, editável pelo Comercial enquanto o pedido não está encerrado (recusado ou cancelado);
  - quadro de conflito (§6.6).
- **Proposta (enviar ou revisar):**
  - período: início e fim (data e hora cheia), já preenchidos com o atual. Mudar recalcula as sugestões das linhas
    (serviço = horas do novo período; equipamento = o menor entre as horas **pedidas pelo cliente** e as do novo período) e o
    valor sugerido de cada uma pelo valor/hora gravado;
  - cada linha de equipamento: quantidade (1 a 10), horas (1 até as horas do período proposto), valor, e "Tirar da
    proposta"; botão "Incluir equipamento" (tipos ativos com preço, valor/hora de hoje do cliente). A linha do serviço só
    muda o valor (as horas são as do período);
  - valor de cada linha (preenchido com o sugerido ou com o da proposta anterior); botão "Usar a tabela de hoje" preenche
    as linhas com o preço de hoje;
  - total: soma das linhas, editável; se editado, mostra "Ajuste sobre as linhas: −R$ X" e o cliente vê a linha de ajuste;
  - texto ao cliente e nota interna, como hoje.
  - O servidor recebe, por linha, se está na proposta, a quantidade, as horas e o valor; as linhas incluídas; o total e o
    período. Valida limites (horas ≤ horas do período proposto; serviço sempre incluído, com as horas do período), grava os
    campos `proposed_*`, cria as linhas `origin=comercial` (numa revisão, a incluída que saiu é apagada; a do cliente fica
    com `in_proposal=0`), o total e o período proposto (nulo se igual ao atual).
  - Revisão (inclusive a partir de "aceita") parte da proposta anterior: cada linha como estava (na proposta ou fora,
    quantidade, horas e valor), o período proposto pendente e o total anterior; enquanto o Comercial não digita um total, o
    total = soma das linhas + o ajuste anterior. Ao mudar o período, as sugestões usam as horas pedidas pelo cliente.
  - Comparação mostrada ao Comercial: "Calculado para esta proposta" = Σ quantidade × horas × valor/hora das linhas na
    proposta; o total abaixo dele aparece como desconto, acima como acréscimo.
- **Revisar proposta também a partir de "aceita"** (decisão do construtor): se outro pedido ocupou o último berço antes da
  confirmação, o Comercial manda nova proposta com outro período em vez de cancelar. O pedido volta a "Proposta recebida".
- **Confirmar:** como hoje (escolhe o berço). A descrição do planejamento criado leva os equipamentos pedidos ("1× Guindaste,
  4 h") e o responsável a bordo, para o Planejamento ver. Sem TAG nem reserva (Entrega 3).

### 6.6 Conflitos de horário (só Comercial)

- Pedidos ativos: em validação, proposta enviada e aceita. Período efetivo: o proposto, se há contraproposta de período
  pendente; senão, o do pedido.
- Grupo: pedidos ativos cujos períodos se sobrepõem, direta ou em cadeia.
- Para cada hora do grupo: demanda = pedidos do grupo naquela hora + berços ativos já ocupados (pedidos confirmados e
  bloqueios); capacidade = berços ativos.
- Situação de cada pedido, pelas **horas do próprio pedido** (decisão do construtor: um pedido não herda o conflito de
  outra ponta da cadeia):
  - **Conflito**: alguma hora do pedido com demanda maior que a capacidade (inclui o pedido sozinho num horário sem berço
    livre);
  - **Simultâneo**: divide alguma hora com outro pedido ativo, mas todas as suas horas cabem;
  - sem selo: sozinho e com berço.
  O filtro "Em conflito N" conta os pedidos com situação Conflito.
- Quadro no detalhe: o pior trecho do próprio pedido ("Conflito de horário · 15/12 13h–15h · 3 pedidos para 2 berços livres
  (1 já ocupado)") e a lista dos pedidos do grupo, ordenada pela classe de hoje e por quem pediu primeiro: OS, cliente, selo
  da classe, período, situação e "Abrir". Os que dividem hora com este pedido vêm marcados.
- Nada disso sai em resposta do portal (teste de isolamento).

### 6.7 Financeiro

O cálculo de recobráveis (painel, OS e exportação) ignora **todas** as OS cujo número veio de um pedido do portal (a mesma
ligação usada na guarda de auditoria: `berth_bookings.os_number = work_orders.number`). Conferido em 11/12: a produção não tem
portal (`nautilus.berth_bookings` não existe) e as 2 OS do portal no teste não têm uso de equipamento, então nenhum número
passado muda. Na tela da OS do Financeiro, essas OS mostram
"OS do portal: cobrança pelo Comercial". O código das tarifas não muda.

### 6.8 Avisos e e-mail

- O aviso "Proposta aceita pelo cliente" diz "aceitou o novo horário" quando a proposta mudou o período.
- O e-mail da proposta (desligado no teste) passa a listar as linhas, o total e o novo período quando houver.

## 7. Testes (mínimo)

- Pedido sobreposto a outro pedido e a ocupação confirmada é aceito; `availability` não revela ocupação.
- Linhas: preço da classe, especial e congelado; tipo sem preço ou inativo recusado; quantidade e horas fora do limite
  recusadas; uma linha por tipo; total = soma.
- Documentos: "ciente" obrigatório quando há lista; lista gravada; lista trocada no meio = 409; serviço sem lista dispensa.
- Responsável obrigatório no envio; edição pelo Comercial; recusada em pedido encerrado.
- Proposta por linha e total; mudar quantidade e horas, tirar e incluir linha; serviço não sai nem muda horas; horas acima
  do período proposto recusadas; contraproposta com novo período; aceite adota período e composição e mantém o pedido
  original intacto; aceite com período já começado = 409; revisão a partir de "aceita" parte da proposta anterior.
- Conflitos: grupo em cadeia (a ponta que cabe fica Simultâneo), simultâneo que cabe, conflito por ocupação confirmada e por
  bloqueio, período proposto.
- Isolamento: nenhuma resposta do portal traz classe, conflito, `price_source`, nota interna, pedidos de outra empresa.
- Recobráveis: OS do portal fora do cálculo.
- Migração 0045: linha do serviço criada para pedidos antigos; reaplicação não duplica.

## 8. O que fica para o construtor

- Nomes finais de colunas, índices, rotas e textos menores; a forma da "versão" da lista de documentos.
- O máximo de itens e o tamanho dos campos de documento (proposta: 20 itens, 120/300 caracteres).
- Como a descrição do planejamento leva os equipamentos e o responsável (respeitando o tamanho do campo).
- Listas sugeridas de documentos (registrar premissas) e a semente de telas (`scripts/ui/seed-comercial.ts`).
- Atualizar `docs/api/portal-v1.yaml` com as rotas mudadas.

## 9. Riscos e limitações

- Sem choques ainda: um pedido pode ser confirmado com equipamento que a base não tem livre. A Entrega 3 resolve; até lá, a
  descrição do planejamento mostra os equipamentos pedidos.
- O período revisado no Planejamento não move a ocupação do berço (limitação já existente).
- Sem e-mail no teste: a contraproposta só aparece no portal.
