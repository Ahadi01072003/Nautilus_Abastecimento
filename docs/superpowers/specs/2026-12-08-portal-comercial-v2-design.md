# Portal e Comercial v2 · cadastro próprio, classes de cliente, pedido livre, recursos da base e Boletim de Medição

Data: 08/12/2026 · Status: rascunho para aprovação · Ambiente: teste (ramo `teste`, schema `nautilus_teste`)
Base: portal enxuto (spec `2026-12-04-portal-enxuto-design.md`, já publicado no teste em `7ebe07a`).

## 1. Intenção

O portal enxuto deixou o cliente pedir berço numa grade e o Comercial propor preço e confirmar. Agora o usuário quer que o
módulo dê **liberdade comercial**: o sistema não decide nada sozinho, só organiza a informação para o Comercial escolher o que
for mais proveitoso para a base.

- O cliente se cadastra sozinho e o Comercial aprova e classifica.
- O preço depende da classe do cliente (Spot, Recorrente, Fixo) e pode ser ajustado por cliente.
- O cliente pede **qualquer dia e hora**. Pedidos no mesmo período chegam todos ao Comercial, que dá a prioridade
  (Fixo > Recorrente > Spot como sugestão) e manda contraproposta de outro horário a quem perdeu.
- O pedido diz quais equipamentos da base serão usados. O sistema cruza com a Manutenção (preventiva programada, corretiva,
  equipamento parado) e com as reservas de outras OS, e avisa **só o Comercial**, que negocia com os outros setores.
- Toda OS que nasce do portal termina com um **Boletim de Medição (BM)** em PDF, com assinaturas.
- O módulo Financeiro (recobráveis) fica **fora**: o preço de equipamento passa a morar no Comercial, e o Financeiro pode deixar
  de existir no futuro.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Cadastro próprio do cliente (pessoa + empresa) com aprovação do Comercial; vários usuários por empresa (CNPJ).
- Três classes de cliente; o Comercial troca a classe quando quiser.
- Tabela de preço por classe para **serviços** e para **tipos de equipamento**, e preço especial por cliente (valor/hora por item).
- Pedido sem bloqueio de horário; tela de conflitos para o Comercial; contraproposta com outro período e preço.
- Documentos exigidos por serviço, mostrados ao cliente com "Estou ciente" obrigatório.
- Equipamento por tipo e quantidade no pedido; sinal de choque de recurso só para o Comercial; reserva da unidade (TAG) ao confirmar.
- BM em PDF ao fim da OS, só com dados operacionais, com campos de assinatura; o Comercial anexa a versão assinada.
- Dados simulados no teste: equipamentos com preventivas, uma corretiva, OS com reserva, e dois pedidos de demonstração
  (um com equipamento em choque, outro com equipamento livre).
- Ajustes pendentes do Planejamento (Parte P).

**Não-objetivos (ficam para depois)**
- Saldo de contrato do cliente Fixo (horas ou atracações consumidas). Nesta fase Fixo = tabela mais barata + prioridade.
- Envio de documentos pelo portal (upload). Nesta fase o cliente só vê a lista e marca "ciente".
- Assinatura eletrônica do BM.
- Valores em R$ no BM.
- Produção: nada vai para o schema `nautilus` sem pedido explícito do usuário.

**Anti-objetivos (seria falha mesmo funcionando)**
- O sistema recusar ou esconder um pedido do cliente por causa de horário ocupado ou equipamento indisponível.
- O cliente ver pedidos, nomes ou horários de outros clientes, ou ver os choques de equipamento e o estado da frota.
- Preço "engessado": qualquer valor (tabela da classe, preço especial, valor da proposta) tem que ser editável pelo Comercial.
- Cobrar equipamento em dois lugares (Comercial e Financeiro).

## 3. Abordagens consideradas

1. **Estender o portal enxuto (escolhida).** Mantém pedido → proposta → aceite → confirmação → OS e acrescenta classe,
   tabelas, recursos, conflitos e BM sobre as tabelas que já existem (`berth_bookings`, `portal_services`, `equipment`,
   `maintenance_*`, `reservations`, `equipment_uses`). Menor risco: o fluxo já está testado e publicado.
2. Reescrever como "módulo de contratos" com cadastro de contratos e consumo de saldo. Descartada nesta fase: o usuário escolheu
   não controlar saldo agora.
3. Integrar preço de equipamento ao Financeiro (recobráveis). Descartada pelo usuário: o Financeiro sai da jogada.

Entrega **por etapas**, cada uma publicada no teste e validada antes da próxima: **P → A → B → C**.

---

## 4. Parte P · Ajustes do Planejamento

Decisões do usuário (pendências da spec `2026-11-17-programacao-do-dia-design.md`):

### P1. Duração de OS de vários dias
- O campo continua **horas por dia** (0,25 a 24). Rótulo: "Duração estimada por dia (h)".
- Ao lado, o total calculado: "8 h/dia × 3 dias = 24 h". Os dias contados são os dias do período da OS em que a barra
  dela tem expediente (mesma regra de `lib/capacity.ts`); fim de semana OCP conta só se houver OS nele (ver P2).
- Se o usuário digitar mais de 24, a mensagem explica: "Este campo é por dia. Para 72 h em 3 dias, use 24 h/dia." (sem dividir sozinho).

### P2. OCP no sábado e domingo
- No sábado e domingo a barra OCP **existe com 0 HH**: toda OS planejada ali aparece como "Extra".
- O planejador pode ajustar o HH desse dia (o ajuste de HH do dia que já existe) se a equipe vier em hora extra.
- Nova caixa na OS: **"Executada por terceiros"**. Efeitos: selo "Terceiros" no card, **não consome HH** nem duração da
  barra, e a "Equipe da atividade" deixa de ser obrigatória.
- Dias da OS: OS só de fim de semana entra no fim de semana; OS de sexta a segunda **pula** sábado e domingo na barra OCP
  (não aparece como Extra nesses dias), a não ser que o planejador ajuste HH para o dia (aí aparece).
- Equinor não muda (o 2x2 já cobre todos os dias).

### P3. Manual
Depois de P publicado, um manual de uso do Planejamento em texto (regras do D+1, barras, HH, reunião das 16h,
consolidação, emergencial, indicadores, P1 e P2).

---

## 5. Parte A · Cadastro próprio, classes e tabelas de preço

### A1. Cadastro próprio (portal)
- `/portal/entrar` ganha "Primeiro acesso? Cadastre-se".
- Formulário:
  - Empresa: razão social, nome fantasia (opcional), CNPJ (validado com dígitos), telefone, cidade, UF.
  - Pessoa: nome, e-mail (login), telefone, cargo, senha (mesmas regras de senha do portal), aceite de termos de uso.
- Se o CNPJ **já existe** como cliente: não cria empresa; vira **pedido de acesso** àquela empresa (sem mostrar ao
  solicitante dados da empresa além do nome que ele digitou).
- Depois de enviar, o usuário consegue entrar, mas só vê "Cadastro em análise pelo Comercial" (não pede nada).
- Recusa: o usuário vê "Cadastro não aprovado" + motivo; não consegue pedir.
- Anti-abuso: limite de cadastros por IP e por e-mail (mesmo mecanismo de limite do login do portal); e-mail repetido recusado
  sem revelar se a conta existe ("Se este e-mail puder ser usado, você receberá a confirmação" não é necessário: o e-mail
  está desligado no teste; mensagem genérica "Não foi possível concluir o cadastro com estes dados").
- O convite feito pelo Comercial (fluxo atual) continua existindo como alternativa.

### A2. Aprovação (Comercial › Clientes)
- Aba "Cadastros em análise" com contador no menu.
- Empresa nova: o Comercial confere, **escolhe a classe** (Spot / Recorrente / Fixo) e aprova, ou recusa com motivo.
  Aprovar cria/ativa a organização (`requester_orgs`), o cliente do portal e ativa o usuário.
- Pedido de acesso a empresa existente: aprova (vincula o usuário) ou recusa com motivo.
- Tudo auditado (quem aprovou, quando, classe escolhida).

### A3. Classes de cliente
- `spot`, `recorrente`, `fixo`. Toda empresa cliente tem uma classe (padrão ao aprovar: escolha obrigatória do Comercial).
- O Comercial troca a classe na ficha do cliente a qualquer momento. A troca vale para **pedidos novos e propostas
  revisadas**; propostas já enviadas mantêm o valor enviado.
- Histórico de troca de classe (quem, quando, de → para) visível na ficha.

### A4. Tabelas de preço
- **Serviço:** cada serviço do portal tem 3 valores/hora: Spot, Recorrente, Fixo.
- **Tipo de equipamento:** cada tipo (Guindaste, Empilhadeira, PTA, Pórtico, Ponte 50t, Ponte 130t…) tem 3 valores/hora.
  Tela nova "Comercial › Equipamentos (preços)". Um tipo sem preço não aparece para o cliente no pedido.
- **Preço especial por cliente:** na ficha do cliente, lista de "valor/hora especial" por serviço e por tipo de equipamento.
  Item com preço especial usa o especial; os demais usam a tabela da classe.
- Valores iniciais no teste:
  - Serviços: o valor cadastrado em 07/12 (R$ 180 a R$ 1.800/h) vira **Spot**; **Recorrente = Spot −10%**, **Fixo = Spot −20%**,
    arredondados para a dezena de reais.
  - Equipamentos: Spot estimado de mercado por tipo (o construtor propõe e registra a fonte/premissa), Recorrente −10%, Fixo −20%.
- Toda alteração de preço é auditada. O preço usado num pedido é **congelado no pedido** (por linha) no momento do envio,
  e recalculado só quando o Comercial revisa a proposta.

### A5. Prioridade
Ordem sugerida em toda lista do Comercial: **Fixo > Recorrente > Spot**, e dentro da mesma classe, quem pediu primeiro.
É só ordenação e selo: nada é recusado ou confirmado automaticamente.

---

## 6. Parte B · Pedido livre, documentos, recursos, conflitos e demonstração

### B1. Pedido sem bloqueio
- A grade do portal mostra **todas as horas como disponíveis** (só o passado e a hora em andamento ficam cinza, regra atual).
  O cliente não vê ocupação nem pedidos de outros.
- O servidor **não recusa** pedido por sobreposição com outros pedidos ou com ocupação confirmada. Continuam valendo: período
  em horas cheias, início no futuro, fim depois do início, horizonte de 90 dias, cliente aprovado.
- A trava física continua só na **confirmação**: um berço não recebe duas embarcações ao mesmo tempo (gatilho atual de
  `berth_occupancy`). O Comercial resolve escolhendo outro berço ou mandando contraproposta.

### B2. Documentos exigidos por serviço
- Em "Comercial › Serviços", cada serviço tem uma lista de documentos exigidos do cliente (texto livre, um por linha,
  com descrição opcional). Ex.: Inspeção subaquática → "APR do cliente", "Autorização de mergulho do armador",
  "Plano de mergulho".
- No portal, ao escolher o serviço, aparece "Documentação que você precisa providenciar" com a lista e a caixa obrigatória
  "Estou ciente da documentação necessária". O aceite (data/hora e a lista vista) fica gravado no pedido.
- Serviço sem documentos cadastrados: não mostra a seção nem a caixa.
- O construtor propõe listas iniciais plausíveis para os 24 serviços no teste (marcadas como sugestão, editáveis).

### B3. Equipamentos no pedido
- No pedido, seção "Vai usar equipamento da base?" (opcional): o cliente adiciona linhas **tipo + quantidade + horas
  estimadas de uso** (padrão = horas do período do pedido; mínimo 1, máximo = horas do período).
- Só aparecem tipos ativos com preço. O cliente vê o valor/hora do tipo para a classe dele (ou especial).
- O cliente **nunca** vê disponibilidade, TAGs, manutenção ou choques.

### B4. Valor do pedido
- Valor estimado = serviço (horas do período × valor/hora do serviço) + Σ equipamentos (horas estimadas × quantidade ×
  valor/hora do tipo).
- O portal mostra o detalhamento por linha e o total. O Comercial pode ajustar **cada linha** e/ou o total na proposta
  (o total ajustado é o que vale; o detalhamento original fica registrado).

### B5. Choques de recurso (só Comercial)
Para cada linha de equipamento do pedido, o sistema calcula quantas unidades **ativas** daquele tipo estão livres no período
e por quê as outras não estão. Uma unidade fica **indisponível** no período se houver qualquer um destes:

| Motivo | Fonte | Regra |
|---|---|---|
| Corretiva em andamento / parado | `maintenance_records` (corretiva, `em_andamento`) e `equipment_impediments` abertos | indisponível do início até ser liberado (sem fim previsto = indisponível em qualquer período futuro até liberar) |
| Preventiva programada | `maintenance_plans` ativos, método `dias` | o próximo vencimento (com a mesma conta de `lib/maintenance-cycle.ts`) cai dentro do período ± tolerância → indisponível no dia do vencimento, pela duração estimada do plano (sem duração: o dia todo) |
| Preventiva por horímetro/odômetro | `maintenance_plans` ativos não `dias` | sem data exata: se a projeção pela taxa de uso (`usageRate`) prevê vencimento no período, vira **alerta** "preventiva pode vencer" (não conta como indisponível) |
| Reserva de outra OS | `reservations` não liberadas | sobreposição de período com a reserva |
| Pedido confirmado | equipamentos reservados por outros pedidos do portal | mesma regra da reserva (os pedidos confirmados geram reservas, ver B7) |

Sinal mostrado ao Comercial em cada pedido e na tela de conflitos:
- **Verde** "Equipamento livre": livres ≥ quantidade pedida.
- **Amarelo** "Atenção": livres ≥ quantidade, mas há alerta (preventiva por horímetro próxima, ou outro pedido
  **ainda não confirmado** pedindo o mesmo tipo no mesmo período).
- **Vermelho** "Choque de recurso": livres < quantidade. Lista cada unidade indisponível com o motivo e o período
  (ex.: "GD-01 · preventiva programada 15/12 · Plano 250 h", "GD-02 · reservado OS 1234 · 15/12 08:00–18:00").
O choque **não impede** proposta nem confirmação: é informação para o Comercial negociar com Manutenção/Planejamento.

### B6. Conflitos de horário e contraproposta (Comercial › Pedidos)
- Pedidos ativos (em validação, proposta enviada, aceita) que se sobrepõem no tempo formam um **grupo de conflito**.
  A lista mostra o grupo junto, ordenado por classe (A5), com o selo de cada classe e o sinal de recurso (B5).
- Ao lado, quantos berços estão livres no período (só para o Comercial). Se há berço para todos, o grupo aparece como
  "Simultâneos (cabem N berços)", não como conflito.
- **Contraproposta:** ao propor, o Comercial pode mudar o **período** (início/fim) além do preço e do texto. O cliente vê
  "Proposta com outro horário: de X para Y" e aceita ou recusa. Aceitar adota o novo período. Valores das linhas são
  recalculados pelas horas do novo período (o Comercial pode ajustar antes de enviar).
- Recusa com motivo continua disponível.

### B7. Confirmação com recursos
- Ao confirmar (escolhendo o berço), para cada linha de equipamento o Comercial escolhe a(s) **unidade(s) (TAG)** do tipo.
  A lista mostra primeiro as livres; as indisponíveis aparecem com o motivo e podem ser escolhidas mesmo assim
  (o Comercial é quem decide), com um aviso explícito.
- A confirmação cria a OS (fluxo atual) e uma **reserva** (`reservations`) para cada unidade escolhida, ligada ao
  planejamento/etapa da OS criada, no período do pedido. Assim os próximos pedidos e o Planejamento já veem a unidade ocupada.
- Cancelar o pedido/OS libera as reservas (com motivo).

### B8. Responsável a bordo
O pedido pede nome e telefone do responsável a bordo (vai para o BM). O Comercial pode corrigir.

### B9. Dados simulados no teste (demonstração)
Criados por script SQL revisado, aplicado só no `nautilus_teste`, com autoria registrada e marcados como simulação
(prefixo "[SIM]" nas descrições/notas) para poderem ser removidos depois:
- **Equipamentos:** usar os 13 existentes, sem criar unidades fictícias (ver 9.1, item 6).
- **Preventivas:** planos por `dias` em algumas unidades, com um vencimento caindo na data do pedido de demonstração em choque.
  Um plano por horímetro com leituras que projetam vencimento próximo (para o amarelo).
- **Corretiva:** uma corretiva em andamento (com impedimento aberto) em outra unidade do mesmo tipo.
- **OS com reserva:** uma OS do Planejamento com reserva da terceira unidade no mesmo período.
- **Clientes:** três empresas de demonstração, uma por classe, com usuário do portal; uma com preço especial em um serviço.
- **Pedido A (choque):** cliente Spot, Içamento de equipamentos, data futura próxima, 10:00–15:00, 1 Guindaste → vermelho.
- **Pedido B (livre):** cliente Fixo, Manutenção elétrica, outra data, 1 Empilhadeira → verde.
- **Pedido C (conflito de horário):** cliente Recorrente no mesmo período do pedido A, para mostrar o grupo de conflito e a
  ordenação Fixo > Recorrente > Spot.
O roteiro de demonstração (passo a passo de onde clicar) acompanha a entrega.

---

## 7. Parte C · Boletim de Medição (BM)

- Gerado para **toda OS que nasceu de pedido do portal**, quando a OS é concluída (ou cancelada após iniciar).
- Conteúdo (só dados operacionais, **sem R$**):
  - cabeçalho: número da OS e do pedido, cliente, embarcação (nome, IMO, bandeira), serviço, berço, responsável a bordo;
  - período previsto (pedido) e período real (início e fim da OS);
  - o que foi feito: etapas da OS com início, fim e horas de cada uma (se houver etapas), observações dos apontamentos;
  - equipamentos: TAG, tipo, início, fim e horas de uso (de `equipment_uses`), e total por equipamento;
  - horas totais da atividade;
  - campos de assinatura: **Responsável pela embarcação** e **Responsável pela base** (nome, cargo, data, assinatura).
- Fluxo: o Comercial abre o BM da OS, confere, gera o **PDF** (versão imutável numerada, como nas consolidações) e,
  depois de assinado no papel/PDF, **anexa a versão assinada**. Situações: "A emitir" → "Emitido" → "Assinado".
- Correção: gerar nova versão (a anterior fica no histórico).
- O cliente vê no portal, em "Meus pedidos", o BM emitido/assinado para baixar.

---

## 8. Regras de acesso
- Tudo do Comercial exige o acesso `comercial` (gestor passa). Choques de recurso, TAGs, manutenção e grupos de conflito
  nunca saem em resposta do portal.
- Manutenção e Planejamento não mudam permissões; o Comercial só **lê** manutenção/reservas e só **cria** reservas na
  confirmação do pedido.

## 9. O que fica para o construtor decidir
- Nomes de tabelas/colunas, migração 0037+ (uma por parte), índices, telas e textos menores.
- Como o preço "congelado por linha" é guardado (linhas do pedido em tabela própria é o mais simples).
- Ajustes no gatilho/visão de ocupação para permitir pedidos sobrepostos (a trava fica só na confirmação).
- Biblioteca/abordagem do PDF: reaproveitar a usada na consolidação do D+1 e nos relatórios existentes.
- Valores iniciais de equipamento e listas de documentos sugeridas (registrar premissas).
- Testes no padrão do projeto (node:test + PG local), incluindo: pedido sobreposto aceito; cliente não vê ocupação nem
  choque; cálculo de choques por cada motivo; preço por classe/especial/congelado; contraproposta com novo período;
  reserva criada e liberada; BM com etapas e equipamentos.

## 9.1 Decisões da revisão do construtor · validadas pelo usuário em 08/12/2026
1. **Unidade indisponível escolhida na confirmação (B7).** A regra de reserva de equipamento usada por Planejamento e
   Operação (gatilho de `reservations`: recusa equipamento com impedimento aberto e mais de 12 h/dia) **não muda**.
   O Comercial pode escolher a unidade mesmo assim; a escolha fica gravada na linha do pedido. Se o gatilho aceitar,
   cria a reserva; se recusar, o pedido é confirmado com a linha marcada **"Unidade escolhida sem reserva · tratar com
   Manutenção/Planejamento"**, visível ao Comercial e no planejamento da OS.
2. **"Reservado por outra OS" segue a regra por dia do Planejamento.** Uma unidade está ocupada num dia quando as reservas
   dela somadas (`hours_per_day`) mais o pedido passariam de 12 h. As horas estimadas do pedido viram
   `hours_per_day = min(12, arredondar para cima(horas estimadas ÷ dias do período))`. A reserva fica na **primeira etapa
   incluída** do planejamento criado pela confirmação. O sinal (B5) usa exatamente essa conta, para não divergir do banco.
3. **CNPJ.** `requester_orgs` ganha a coluna CNPJ (opcional, única quando preenchida). O cadastro procura a empresa pelo CNPJ.
   Se não achar, vai como empresa nova em análise. Na aprovação, o Comercial vê empresas com nome parecido e escolhe entre
   **criar nova** ou **vincular à existente**, gravando o CNPJ nela. Isso também resolve o nome repetido.
4. **Preventiva por dias.** Considera **todos** os vencimentos dentro do horizonte de 90 dias. A unidade fica indisponível no
   **dia do vencimento**, se esse dia cair dentro do período do pedido. A tolerância não entra na conta.
   - Preventiva **vencida e não feita**: sinal amarelo "preventiva vencida".
   - Preventiva **em andamento**: indisponível até ser concluída, como a corretiva.
5. **Financeiro.** O código do Financeiro não muda. Para não cobrar duas vezes, o cálculo de recobráveis **ignora as OS que
   nasceram de pedido do portal**.
6. **Demonstração.** Usa os guindastes **reais** do banco de teste, sem criar equipamento fictício. Preventiva, corretiva e
   reserva de OS são marcadas "[SIM]" para remover depois. No período do pedido A, **todos** os guindastes ativos ficam
   indisponíveis, por motivos variados. Assim o vermelho é garantido.

## 10. Riscos e limitações conhecidas
- Preventiva por horímetro só gera alerta (sem data). Corretiva sem previsão de fim bloqueia a unidade até ser liberada.
- O período da OS revisado no Planejamento não move a ocupação do berço (limitação já existente, spec §12.1 do portal enxuto)
  e também não move as reservas criadas na confirmação.
- E-mail continua desligado no teste: aprovação de cadastro e contrapropostas aparecem só no portal.
