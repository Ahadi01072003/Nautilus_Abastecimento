# Manutenção · Entrega 2: tela de indicadores (KPIs) da frota

Status: aprovado pelo usuário em 09/12/2026. Passou pela revisão do construtor (Bruno) e da engenheira de confiabilidade (Rita) em 09/12; os achados estão incorporados.
Mockup aprovado no visual claro: https://claude.ai/artifact/W9337GbwoYiTgKfg3rW3Hg (fonte em `/mnt/project-files/manutencao-kpis/mockup/`).
Inspirações do usuário: `/mnt/project-files/manutencao-kpis/inspiracoes/` (EquipFlow e Spectra).

## 1. Para quem e por quê

- **Quem usa:** o gestor do usuário (perfil gestor). Quem tem o módulo Manutenção também vê.
- **O que ele precisa ver, num período livre de dias** (palavras do usuário):
  - os **principais ofensores**, isto é, os equipamentos que mais pesam;
  - **como andam os equipamentos**;
  - **os principais problemas de cada um** ("se tenho 45 checklists de uma empilhadeira, quais são as principais inconformidades dela?").
- A Entrega 1 (no teste desde 09/12) já guarda o que a tela precisa: horímetro pelos checklists e abastecimentos, corretivas com parada, custos e lucro cessante, preventivas e as respostas dos checklists.

## 2. Objetivos

- Uma tela nova no módulo Manutenção, **"Indicadores"**, com dois níveis:
  1. **Frota:** indicadores do conjunto, ranking de ofensores, principais não conformidades, evolução no período e quem está parado agora.
  2. **Equipamento:** ao tocar num equipamento, a página dele com os mesmos indicadores, os principais problemas, horas por dia, custo por mês, manutenções do período e a próxima preventiva.
- Filtro por **tipo macro**: um toque filtra todos os visuais da frota, sem esperar o servidor.
- **Período livre:** atalhos de 7, 30, 90 e 180 dias e um intervalo de datas escolhido. A tela abre nos últimos 30 dias.
- **Comparação** de cada indicador com o período anterior do mesmo tamanho.
- Visual **claro** (o "papel frio" do Sonar), com ilustrações dos tipos macro e animação de entrada.
- **Correção da Entrega 1:** o lucro cessante passa a contar só as horas da jornada.

## 3. Não objetivos

- Redesenhar as outras telas da Manutenção. O desenho da Entrega 1 dizia que a Entrega 2 redesenharia o módulo inteiro, mas o pedido do usuário é só a tela de indicadores.
- Exportar os indicadores em Excel ou PDF, ou imprimir a tela.
- Mostrar a alocação atual do equipamento nas OS (aparece no EquipFlow, mas fica para depois).
- Metas por indicador, com cores de "dentro" ou "fora da meta".
- Mudar o Painel central.
- Notificações (Entrega 3) e documentações (Entrega 4).

## 4. Anti-objetivos (seria fracasso mesmo funcionando)

- Um número da tela que não bate com os registros. Por exemplo, o valor do ranking diferente da soma das corretivas do equipamento.
- Confiabilidade de 100% ou MTBF enorme para equipamento sem dado: sem horímetro ou sem falha, a tela diz isso em palavras.
- Animação que esconde o número, atrasa o uso ou roda para quem pediu menos movimento no sistema.
- Tela lenta: o primeiro carregamento passa de 2 s com a frota simulada, ou o filtro por tipo macro espera o servidor.
- Dado simulado chegando à produção.

## 5. Decisões do usuário (como decididas, 09/12/2026)

1. **Ranking dos ofensores:** uma chave alterna entre **valor total (R$)**, **horas paradas** e **número de falhas**, e a tela abre em R$.
2. **Jornada da base:** 12 h por dia, **das 08h às 20h, todos os dias** (igual ao Turno da Equinor no Planejamento). A disponibilidade e a utilização contam só as horas da jornada.
3. **Preventiva para o equipamento:** ela conta como indisponibilidade.
4. **Lucro cessante só na jornada:** corrige a Entrega 1 antes da produção. A simulação do teste é gerada de novo e recarregada, com o ok do usuário.
5. **Lista completa:** além dos 8 piores, o ranking tem "Ver todos", com todos os equipamentos do filtro.
6. **Abordagem:** uma consulta traz os números de cada equipamento no período, e a tela soma por tipo macro (seção 6).
7. **Visual claro** (opção B do mockup).
8. **Fórmulas** (seção 7.2): propostas em 09/12, e o usuário não mudou nenhuma. A regra de falha contesta o desenho da Entrega 1, que contava toda corretiva como falha.

## 6. Abordagens consideradas

- **A. O servidor entrega os números de cada equipamento e a tela soma (escolhida).** Uma consulta por período traz, para cada equipamento, as horas, falhas, paradas, custos e não conformidades, já do período atual e do anterior. O toque no tipo macro só refaz as somas na tela. O filtro fica instantâneo, a animação roda sem espera e as somas saem certas, porque o MTBF de um grupo é a soma das horas ÷ a soma das falhas, e não a média dos MTBFs. Com algumas dezenas de equipamentos, tudo cabe numa resposta.
- **B. O servidor recalcula a cada toque.** A tela é mais simples, mas cada filtro espera a resposta e a animação recomeça depois.
- **C. Resumo diário calculado de noite.** É rápido em períodos longos, mas o dia de hoje fica de fora, e um custo lançado depois exige recálculo. Também exige tabela, rotina e migração a mais para uma frota pequena.

## 7. Desenho

### 7.1 Jornada

- **Configuração da frota:** início e fim da jornada, no horário de São Paulo (`lib/sp-date.ts`), valendo para todos os dias. O padrão é **08:00 às 20:00**.
  - Fica numa configuração própria da Manutenção, com migração nova.
  - A Manutenção e o gestor editam num diálogo "Jornada da frota", na tela de indicadores, como o diálogo "Valor/hora por tipo". A mudança fica na auditoria.
- **Hora de jornada:** uma hora dentro da janela da jornada. São 12 h por dia, sem desconto de almoço, porque o equipamento fica à disposição a jornada toda (minha decisão; o Turno do Planejamento desconta almoço porque conta pessoas).
- **Hora parada:** uma hora de jornada em que o equipamento estava parado. Vale para a disponibilidade, o MTTR, as horas paradas do ranking e o lucro cessante.
- **Mudar a jornada:**
  - os indicadores de qualquer período passam a usar a jornada nova (minha decisão: não há histórico de jornadas);
  - o lucro cessante já congelado não muda, como na Entrega 1.

### 7.2 Fórmulas

Todas são calculadas por equipamento e somadas para o grupo. O período vai do início do primeiro dia ao fim do último, no horário de São Paulo, e **termina agora** quando inclui hoje: hora de jornada ainda por vir não conta.

**Quais equipamentos entram:** os ativos hoje, com o período inteiro (minha decisão). A tabela `equipment` não guarda data de cadastro nem de desativação, então um equipamento inativo some da tela e um equipamento novo conta o período todo como disponível.

1. **Falha:** corretiva **com parada** e não anulada, contada no período em que a parada começou.
   - A corretiva sem parada aparece à parte, como "reparo sem parada", e não entra no MTBF nem na confiabilidade.
2. **Horas de operação:** pelo horímetro (`equipment_meter` com `kind='horimetro'`, que junta checklists, leituras manuais e abastecimentos). É a maior leitura até o fim do período menos a maior leitura antes do início. Sem leitura antes do início, usa a primeira leitura do período.
   - Sem leitura no período: a tela diz "sem horímetro no período".
   - Leituras sem avanço: a operação é 0 h, e a tela diz "sem operação no período", que é diferente de não ter leitura.
   - A operação vai até a última leitura do período, e a tela mostra "operação até a leitura de dd/mm".
   - **Leitura inconsistente:** se a operação passa das horas corridas do período (24 h por dia), o equipamento fica marcado "leitura inconsistente", com o atalho para as leituras, e sai das somas de MTBF, confiabilidade e utilização do grupo. Isso pega, por exemplo, um horímetro de abastecimento digitado com um zero a mais.
3. **MTBF** = horas de operação ÷ falhas. Sem falha, mostra "sem falhas" e "mais de X h de operação". Com falha e sem horímetro, mostra "sem horímetro", nunca 0 h.
4. **MTTR** = média das horas paradas, na jornada, das corretivas cuja parada terminou no período. Cada corretiva usa a sua parada inteira, mesmo a parte antes do início do período.
   - O rótulo diz "na jornada", porque uma parada de sexta 18h a segunda 10h conta 28 h, e não as 64 h corridas.
   - Uma falha fora da jornada (22h às 06h) conta como falha com 0 h parada.
   - As paradas ainda abertas não entram, e a tela diz quantas são ("2 paradas abertas, fora da média").
5. **Disponibilidade física** = (horas de jornada − horas paradas) ÷ horas de jornada.
   - As horas paradas são a **união** das paradas das corretivas (não anuladas) e das preventivas (não anuladas, do início ao fim do registro), recortada pela jornada e pelo período.
   - Uma parada ou preventiva ainda aberta conta até agora.
   - As horas de jornada de um equipamento começam no dia do cadastro dele, se ele foi criado dentro do período.
6. **Confiabilidade** = e^(−12 ÷ MTBF): a chance de passar **12 h de operação** sem falhar (o rótulo diz "de operação", porque um equipamento que roda 5 h por dia leva mais de dois dias para somar 12 h). Sem falha ou sem horímetro, a tela não mostra porcentagem e explica o motivo.
7. **Valor** = peças + mão de obra + lucro cessante das corretivas não anuladas cuja falha caiu no período (o início da parada, ou o início da corretiva quando não houve parada).
   - A corretiva concluída usa o lucro cessante congelado.
   - A corretiva aberta usa o lucro cessante até o fim da parada, pela regra da seção 7.6 e pelo valor/hora atual, e aparece marcada "em curso". Se a parada ainda está aberta, conta até agora. Se a liberação técnica já encerrou a parada, o valor para ali, mesmo com a corretiva aberta.
   - Tipo sem valor/hora: o lucro cessante fica em branco e a tela avisa "sem valor/hora".
   - A tela conta as corretivas concluídas sem custo lançado ("3 corretivas sem custo lançado"), para o gestor saber que o valor está por baixo.
   - A corretiva sem parada entra no valor, mas não no MTBF, e a tela explica isso no cartão.
8. **Utilização** = horas de operação ÷ (horas de jornada − horas paradas). Acima de 100%, a tela mostra o valor e avisa que o equipamento operou fora da jornada. Sem hora disponível (parado o período todo), mostra "—" e "parado o período todo".
9. **Comparação:** cada indicador também é calculado no período anterior do mesmo tamanho. A variação aparece em % com a palavra "melhor" ou "pior", e não só pela cor. Para MTTR e valor, cair é melhor.
   - **Ajuste de 10/12:** seta, cor e palavra seguem o resultado, não o sentido do número. Melhorou é ▲ em verde ("12% melhor"); piorou é ▼ em vermelho ("12% pior"). Sempre em %, sem sinal de mais ou menos.
   - **Amostra pequena** (minha decisão): com menos de 3 falhas no período ou no anterior, MTBF, MTTR e confiabilidade aparecem como número bruto ("1 falha em 62 h de operação"), sem % de variação e sem cor.
   - Se o período anterior começa antes do primeiro registro do sistema, a tela diz "sem dado para comparar".
10. **Corretiva e preventiva sobrepostas:** na divisão do cartão de disponibilidade, a hora em comum fica com a corretiva. As horas paradas do ranking são só das corretivas, assim a soma bate com o lucro cessante.

### 7.3 Tela da frota

O mockup mostra a disposição. Na ordem:

- **Cabeçalho:** título, período, "comparado aos N dias anteriores", "jornada das 08h às 20h" e os atalhos de período com "Escolher datas".
- **Filtro por tipo macro:** "Todos" e um botão por tipo macro, com a ilustração e a quantidade de equipamentos. "Outros" aparece quando há tipo sem tipo macro.
- **Cartões principais:**
  - **valor das corretivas,** em destaque (cartão escuro), com a ilustração do tipo e a divisão em peças, mão de obra e lucro cessante. Com o filtro "Todos", a ilustração é o símbolo da OceanPact (ajuste de 10/12);
  - **disponibilidade física,** com o anel e as horas de jornada, de parada por corretiva e de parada por preventiva;
  - **MTBF e MTTR,** com o número de falhas e de reparos sem parada;
  - **confiabilidade de 12 h e utilização.**
- **Principais ofensores:** os 8 primeiros, com a chave R$, horas paradas e falhas. Cada linha também mostra os outros dois números em letra menor, para a empilhadeira que quebra muito não sumir atrás dos guindastes caros. O primeiro fica em laranja. Tocar abre a página do equipamento.
  - **"Ver todos"** (decisão do usuário, 09/12) abre a lista completa dos equipamentos do filtro, com disponibilidade, falhas, horas paradas, valor e situação agora. A lista ordena por qualquer coluna e cada linha abre a página do equipamento. No celular, cada equipamento vira um bloco com os números em duas linhas.
- **Valor das corretivas ao longo do período:** barras por dia (até 14 dias), por semana (até 120 dias) ou por mês, com o pico em laranja e uma linha que diz o pico e o equipamento que mais pesou nele.
- **Principais não conformidades:** os 6 itens com mais não conformidades no período. Cada linha mostra a quantidade, o % dos checklists, as corretivas abertas por aquele item e o valor delas.
- **Situação agora:** equipamentos com impedimento aberto, parada de corretiva aberta ou preventiva em andamento, com o tempo desde o início. Não segue o período, e o título diz isso. Preventiva aberta há mais de 3 dias ganha o aviso "preventiva aberta há N dias: confira se já terminou".
- **Corretivas no período:** com parada, sem parada, em curso agora, sem custo lançado e paradas abertas fora do MTTR.

### 7.4 Página do equipamento

- Volta para a frota, guardando o período e o filtro.
- **Cabeçalho:** etiqueta, descrição, tipo macro e a situação agora (operando, parado por corretiva, impedido ou em preventiva).
- **Barras do topo:**
  - utilização no período;
  - próxima preventiva, pelo critério atual do equipamento (o mesmo do Painel de preventivas).
- **Cartão do equipamento:** ilustração do tipo macro, tipo, valor/hora, último horímetro e checklists no período.
- **Horas de operação e de parada:** por dia (até 14 dias), por semana (até 120 dias) ou por mês, como o gráfico da frota.
  - A operação de cada intervalo é a diferença entre a última leitura dele e a última leitura anterior. Ela cai no intervalo da leitura (minha decisão).
  - Intervalo sem leitura fica vazio e marcado "sem leitura", sem dividir horas que ninguém mediu.
- **Custo por mês:** valor das corretivas por mês, com o pico em destaque.
- **Indicadores:** disponibilidade, MTBF, MTTR, confiabilidade e valor do equipamento.
- **Principais problemas:** os itens do checklist com mais não conformidades no período. Cada linha mostra a quantidade e o % dos checklists, se o item é crítico, as falhas e as horas paradas que ele causou e o valor.
- **Manutenções no período:** corretivas e preventivas em ordem de data, com a parada e o valor.

### 7.5 Dados e servidor

- **Consultas novas, só de leitura:**
  - **`maint/kpis?from=&to=`:** para cada equipamento ativo no período, os números da seção 7.2 do período atual e do anterior, as não conformidades por item, o valor por intervalo do gráfico e quem está parado agora. A tela soma o que estiver filtrado.
  - **`maint/kpis/equipment?id=&from=&to=`:** a página do equipamento.
- **Período:** no máximo 366 dias. Datas inválidas ou fim antes do início são recusados com mensagem clara.
- **Não conformidades:**
  - entram as respostas "Não conforme" dos checklists concluídos do equipamento e dos checklists de OS concluídos que têm equipamento;
  - o item é o texto da pergunta normalizado (`lower(btrim(texto))`, como a lista "Não conformidades em aberto" já faz), somado entre versões e modelos do mesmo tipo macro;
  - o "% dos checklists" é NC ÷ checklists concluídos que responderam o item com Conforme ou Não conforme ("Não se aplica" fica fora);
  - a ordem é pela quantidade de NC, e o % aparece ao lado;
  - as corretivas do item são as ligadas por `checklist_question_id` a uma pergunta de mesmo texto normalizado.
- **Quem acessa:** quem tem o módulo Manutenção e o gestor, como as outras telas do módulo. O Acompanhamento interno não vê esta tela (minha decisão: ela mostra valores em R$).
- **Desempenho:** com a frota simulada (27 equipamentos e 6 meses), a consulta de 180 dias responde em menos de 1 s no teste.

### 7.6 Correção do lucro cessante (Entrega 1)

- A hora parada da corretiva passa a ser recortada pela jornada antes da regra de sobreposição da Entrega 1. A regra de sobreposição continua igual: a hora em comum fica com a corretiva concluída primeiro.
- Uma corretiva de sexta 18h até segunda 10h passa a contar 2 h na sexta, 12 h no sábado, 12 h no domingo e 2 h na segunda, ou seja, 28 h em vez de 64 h.
- O mesmo cálculo serve ao servidor, à simulação e ao lucro "em curso" da tela, no mesmo arquivo puro (`lib/maintenance-cost.ts`).
- **No teste:**
  - a simulação é gerada de novo e recarregada, com o ok do usuário;
  - as corretivas reais do teste concluídas antes da mudança ficam com o valor antigo (minha decisão: na produção ainda não há nenhuma). Uma corretiva nova sobreposta a uma dessas pode descontar hora fora da jornada; é aceito só no teste.
- `exclusiveHours` passa a receber a jornada, e `frozenLoss` passa a ler a configuração da jornada.

### 7.7 Visual e movimento

- **Identidade:** o Sonar claro do sistema (`app/globals.css`): fundo papel, cartões claros, títulos em Archivo expandida, números em JetBrains Mono. O cartão de destaque é escuro (abismo), com detalhes em verde-limão, e o pico ou o primeiro do ranking ficam em laranja.
- **Ilustrações:** desenhadas em SVG no próprio código, uma por tipo macro e uma para "Outros". O mockup traz as 6.
  - PEMT é a plataforma tesoura e PTA é a articulada ou telescópica, como na simulação.
  - A ilustração é do **tipo macro**, não do tipo de equipamento. Um tipo de equipamento novo herda a ilustração do tipo macro escolhido no cadastro, sem trabalho a mais. Tipo sem tipo macro aparece em "Outros", com a ilustração genérica. Um sétimo tipo macro exigiria mudar o código, porque a lista é fixa desde a Entrega 1.
- **Gráficos:** feitos à mão em SVG e CSS, sem biblioteca nova, como os gráficos que o sistema já tem.
- **Animação:**
  - os cartões sobem e aparecem em sequência;
  - os números contam até o valor;
  - as barras crescem;
  - o anel se completa.
  - Ao trocar o período, o filtro ou a chave do ranking, os números e as barras animam de novo, e os cartões não.
  - Com "reduzir movimento" ligado no aparelho, tudo aparece pronto, inclusive a contagem dos números e as barras.
- **Telas:**
  - conferidas em 320, 390, 820 e 1280 px;
  - toques de pelo menos 44 px;
  - no celular, uma coluna, e os filtros rolam na horizontal;
  - no celular, as tabelas não escondem colunas: o % dos checklists, as corretivas e o valor descem para uma segunda linha;
  - em 320 px, a chave do ranking ocupa a largura toda e pode quebrar em duas linhas, e os gráficos com muitas barras mostram um rótulo sim, outro não;
  - texto com contraste de pelo menos 4,5:1;
  - os gráficos têm descrição para leitor de tela.

### 7.8 Menu

- "Indicadores" entra como a primeira tela do módulo Manutenção.

## 8. O que fica para o construtor

- Onde calcular cada parte (SQL ou TypeScript), desde que as fórmulas da seção 7.2 sejam funções puras testáveis e o recorte da jornada seja um só para o lucro cessante e para os indicadores.
- A forma exata da resposta das consultas e a tabela ou coluna da configuração da jornada.
- O componente do seletor de datas.
- Os textos de apoio dos cartões, mantendo o sentido do mockup.

## 9. Testes e entrega

- **Testes de unidade:**
  - recorte da jornada, inclusive a parada que atravessa noites e a que começa fora da jornada;
  - união das paradas e cada fórmula da seção 7.2, com os casos sem falha, sem horímetro, sem avanço do horímetro, leitura inconsistente, parado o período todo, parada aberta, parada encerrada pela liberação técnica e período que inclui hoje.
- **Testes com banco:**
  - as consultas novas;
  - a recusa de período inválido e de acesso sem permissão;
  - o lucro cessante congelado na jornada.
- **Telas:** conferidas com `scripts/ui/check-telas.cjs` nas 4 larguras, com o banco local `nautilus_ui` refeito do zero.
- **Equipe:** um agente implementa e outro testa, revisa e confere as telas. Os dois têm personalidade própria e contestam um ao outro e o pedido.
- **Publicação no teste,** cada passo com o ok do usuário:
  1. a migração nova no `nautilus_teste`;
  2. o push para o ramo `teste`;
  3. a simulação gerada de novo e recarregada.
