# Manutenção · Entrega 1: tipo macro, checklist do equipamento com horímetro, custo da corretiva e simulação

Status: aprovado pelo usuário em 08/12/2026.

## 1. Contexto e porquê

O usuário quer reformular o módulo de Manutenção e demonstrar tudo com dados simulados, no ambiente de teste.
São quatro entregas, nesta ordem (decisão do usuário):

1. **Base (este documento):**
   - tipo macro dos equipamentos;
   - checklist do equipamento com horímetro;
   - custo e lucro cessante da corretiva;
   - histórico simulado.
2. **Tela de KPIs:**
   - MTBF, MTTR, disponibilidade, confiabilidade;
   - valor das corretivas e principais não conformidades por equipamento;
   - filtro por tipo macro, ilustrações e animação de entrada.
3. **Notificações por perfil,** com pop-up animado no canto superior direito que leva direto à tela.
4. **Documentações por equipamento,** com vencimento, alerta diário a partir de 3 dias antes e alerta de vencido.

Depois vem a Parte A do Portal/Comercial (`2026-12-08-portal-comercial-v2-design.md`).

Esta entrega cria os dados de que os KPIs precisam. Cada um vem de uma fonte:
- **horas de operação:** o horímetro informado nos checklists;
- **falhas:** as corretivas, com horímetro, tempo parado e custo;
- **não conformidades por equipamento:** as respostas dos checklists.

Hoje nada disso existe com volume:
- o banco de teste tem 13 equipamentos e nenhum plano, corretiva, leitura ou modelo de checklist;
- o checklist só existe dentro de uma OS e não pede horímetro;
- a corretiva não tem custo.

## 2. Objetivos

- **Tipo macro:** todo equipamento pertence a um dos 6 tipos macro:
  - Empilhadeiras;
  - Guindastes treliçados;
  - Guindastes de apoio;
  - Ponte rolante;
  - PEMT;
  - PTA.
- **Checklist do equipamento:** existe fora de uma OS e pede o horímetro. Cada preenchimento atualiza a leitura do equipamento e, com ela, a barra das preventivas por horas.
- **Não conformidade crítica:** impede o equipamento e abre uma corretiva sozinha. As demais ficam registradas, entram no ranking e viram corretiva com um clique.
- **Corretiva:** registra origem, horímetro da falha, tempo parado, custo de peças e de mão de obra, e lucro cessante.
- **Simulação:** o `nautilus_teste` ganha uns 6 meses de histórico simulado, que pode ser apagado inteiro depois.

## 3. Não objetivos (ficam para as próximas entregas ou para depois)

- A tela de KPIs e o redesenho visual do módulo (Entrega 2). Aqui as telas novas seguem o visual atual (`sonar.css`).
- Notificações e pop-up (Entrega 3). Documentações e certificados (Entrega 4).
- QR code no equipamento, foto no checklist e uso sem internet.
- Mudar o checklist feito dentro da OS. Ele continua igual e sem horímetro.

## 4. Anti-objetivos (seria fracasso mesmo funcionando)

- Dado simulado chegar à produção, ou se misturar ao real sem jeito de apagar.
- Quebrar os checklists da Operação. Os testes atuais da Operação continuam passando sem mudança.
- Leitura de horímetro inválida entrar pelo checklist, ou seja, menor que a última ou que avança mais rápido que o relógio. Hoje o banco já recusa isso (`reading_guard`), e o checklist tem que mostrar o motivo de forma clara.

## 5. Decisões do usuário (como decididas)

1. **Ordem:** Manutenção primeiro (base → KPIs → notificações → documentações) e o Comercial Parte A depois.
2. **Frota simulada:**
   - mantém os 13 equipamentos reais do teste;
   - cria equipamentos fictícios, marcados `SIM-`, até ter de 4 a 6 por tipo macro, incluindo PEMT e guindastes de apoio.
3. **Valor da corretiva ("núcleo cessante"):** a corretiva registra o custo direto (peças e mão de obra). O sistema calcula o **lucro cessante = horas parado × valor/hora do tipo de equipamento**. O KPI mostra os dois valores e o total.
4. **Não conformidade no checklist:**
   - item crítico não conforme impede o equipamento e abre uma corretiva automaticamente;
   - as demais ficam registradas, entram no ranking de inconformidades, e o manutentor abre a corretiva com um clique.
5. **Checklist do equipamento:** aproveita o checklist da Operação (modelos, versões, item crítico). Ele passa a existir também ligado direto ao equipamento, sem OS, com horímetro.
6. **Não conformidade crítica repetida é uma falha nova.**
   - Cada não conformidade crítica abre o seu próprio impedimento e a sua própria corretiva, mesmo que o mesmo item do mesmo equipamento já tenha corretiva aberta. Vale também para duas não conformidades críticas no mesmo checklist.
   - O MTBF conta cada uma como falha.
   - O tempo parado em que duas paradas do mesmo equipamento se sobrepõem conta **uma vez só** no lucro cessante e na disponibilidade.
7. **Tempo parado:**
   - começa na hora da falha informada, que pode estar no passado, como na corretiva registrada depois do fato;
   - termina quando o equipamento volta a operar: na conclusão da corretiva ou na liberação técnica, o que vier primeiro;
   - a corretiva registrada depois pode informar o início e o fim da parada.
8. **Custos lançados depois:** depois de concluída a corretiva, só os campos de custo (peças e mão de obra) continuam editáveis, pela Manutenção e pelo gestor, com registro de quem mudou, quando e de quanto para quanto. O resto continua travado.
9. **Remoção da simulação mantém a configuração:**
   - sai só o simulado: histórico, planos simulados, equipamentos `SIM-` e pessoas "SIM";
   - ficam o tipo macro dos tipos reais, o valor/hora e os modelos de checklist por tipo macro, prontos para uso real.

## 6. Abordagens consideradas

- **A. Aproveitar o checklist da Operação (escolhida).** É uma regra só de item crítico, a que impede o equipamento até a liberação técnica. O ranking enxerga também os checklists das OS, e os KPIs leem um lugar só. O custo é mexer com cuidado nas tabelas e nas travas do checklist.
- **B. Inspeção separada só da Manutenção.** Não encosta na Operação. Em troca, duplica modelos, versões e a regra de item crítico, e os checklists das OS ficam fora do ranking.
- **Carga da simulação:** um script gera SQL marcado como simulado, com um SQL de remoção (escolhido). Descartado: um botão "gerar demonstração" no produto, porque é código a mais e há risco de chegar à produção.

## 7. Desenho

### 7.1 Tipo macro e valor/hora

- **Tipo macro:** lista fixa com 6 valores, que o usuário não edita:
  - `empilhadeira`;
  - `guindaste_trelicado`;
  - `guindaste_apoio`;
  - `ponte_rolante`;
  - `pemt`;
  - `pta`.

  O tipo macro fica no **tipo de equipamento** (`equipment_types`). Cada equipamento herda o tipo macro do seu tipo, e o cadastro de tipo de equipamento ganha o campo "Tipo macro".
- **Valor/hora:** o tipo de equipamento também ganha "Valor/hora (R$)", que é a base do lucro cessante. Ele fica editável pelo gestor e pela Manutenção. Depois pode passar a vir da tabela de preço do Comercial.
- **Classificação dos tipos que já existem no teste** (minha decisão, o usuário pode corrigir):

  | Tipo hoje | Tipo macro |
  |---|---|
  | Empilhadeira | Empilhadeiras |
  | Guindaste (GR-100T, GR-160T, GR-250T) | Guindastes treliçados |
  | Pórtico, Ponte 130t, Ponte 50t | Ponte rolante |
  | PTA | PTA |

- **Tipo sem tipo macro:** pode existir até alguém classificar. Ele aparece no cadastro como "sem tipo macro" e, nos KPIs, num grupo "Outros".

### 7.2 Checklist do equipamento (fora da OS)

- **Modelos:**
  - um modelo de checklist por tipo macro, com momento `pre_uso`, de 10 a 14 itens e alguns críticos (proposta no Anexo A);
  - modelos, versões e perguntas usam as tabelas que já existem;
  - o construtor decide como ligar o modelo ao tipo macro: um novo alvo de ligação em `checklist_links` ou a ligação a cada tipo de equipamento do macro.
- **Preenchimento:**
  - a pessoa escolhe o equipamento, informa o **horímetro** (obrigatório) e responde Conforme, Não conforme ou Não se aplica, com observação;
  - o formulário é feito primeiro para o celular, com toques de pelo menos 44 px;
  - se o equipamento está impedido, o checklist mostra o aviso antes de começar, mas deixa preencher.
- **Quem preenche:**
  - quem tem Operação ou Manutenção, e o gestor;
  - "Acompanhamento" **interno** (sem limite de organização) só consulta, read-only (decisão de 09/12/2026);
  - "Acompanhamento" de cliente externo (com limite de organização) não vê os checklists, porque são dado da frota, sem escopo de organização (decisão de 09/12/2026);
  - o operador chega ao "Preencher checklist" em no máximo 2 toques no celular, seja pela Operação, seja pela Manutenção;
  - o construtor decide onde fica no menu.
- **Banco:**
  - `checklist_instances` deixa de exigir OS: vale **OS** ou **equipamento + horímetro**;
  - o checklist da OS continua exatamente como hoje;
  - as travas que protegem checklist concluído continuam valendo.
- **Ao concluir:**
  - o horímetro vira uma leitura do equipamento (`equipment_readings`, tipo horímetro, origem `checklist`);
  - a barra das preventivas por horas já lê essas leituras, então anda sozinha;
  - se o banco recusar a leitura, o checklist não é concluído e a mensagem explica, por exemplo: "Horímetro 1.230 h é menor que a última leitura (1.245 h em 07/12 14:10)".
- **Não conformidade crítica** (alvo equipamento):
  - o **impedimento** continua **imediato**, como hoje, quando a resposta é salva: impedimento `nc_critica` e interrupção das etapas em execução que usam o equipamento;
  - a **corretiva** só abre quando o checklist é **concluído com horímetro válido** (minha decisão). Assim, um toque errado num rascunho ou um checklist abandonado não viram falha contada;
  - ela abre parada (seção 7.3), com origem "checklist", ligada à resposta e ao horímetro, e com o início da parada na hora da resposta;
  - repetição conta como falha nova (decisão 6): uma corretiva por não conformidade crítica, mesmo que o mesmo item já tenha corretiva aberta.
- **Rascunho com não conformidade crítica abandonado:** o impedimento fica, como hoje, e é tratado pela liberação técnica.
- **Liberação** (minha decisão):
  - concluir a corretiva faz a liberação técnica do impedimento `nc_critica` que ela trata;
  - a liberação técnica avulsa de hoje continua existindo e também encerra o impedimento. Nesse caso a parada da corretiva termina na liberação (decisão 7), e a corretiva continua aberta até ser concluída.
- **Não conformidade comum:**
  - fica registrada;
  - aparece na lista "Não conformidades em aberto" da Manutenção, **agrupada por equipamento + item**, com a quantidade, a primeira e a última data e a última observação (minha decisão: uma linha por pneu gasto por dia encheria a lista);
  - **Abrir corretiva** traz equipamento, item, observação e horímetro preenchidos. **Sem ação** pede motivo obrigatório. Os dois encerram o grupo inteiro e ficam registrados;
  - uma nova não conformidade do mesmo item depois disso abre um grupo novo.
- **Não conformidades de checklists de OS:** entram **só no ranking** de inconformidades e não aparecem na lista "em aberto" (minha decisão). Elas nem sempre têm equipamento, e na produção o histórico antigo encheria a lista no primeiro dia. A regra de não conformidade crítica dentro da OS continua a de hoje.

### 7.3 Corretiva

- **Campos novos:**
  - **origem:** checklist, falha na operação, inspeção ou outro;
  - ligação ao checklist e à pergunta, quando vier de checklist;
  - **custo de peças (R$)** e **custo de mão de obra (R$)**, opcionais e preenchidos ao concluir.
- **Campos que já existem:**
  - horímetro da falha (`reading`);
  - "parado" (`stopped`).
- **Parada** (decisão 7): **início e fim da parada** ficam em campos próprios, separados do início e do fim do trabalho da corretiva.
  - O início é a hora da falha informada.
  - O fim é a conclusão da corretiva ou a liberação técnica, o que vier primeiro.
  - A corretiva registrada depois do fato pode informar os dois. Hoje ela é forçada a "não parada", e isso muda.
  - Enquanto a parada está aberta, ela conta até agora.
- **Horas paradas do equipamento** (lucro cessante e disponibilidade): é a **união** dos intervalos de parada do equipamento, então a sobreposição conta uma vez só (decisão 6).
  - Regra aprovada em 09/12/2026: a hora sobreposta conta uma vez só e vai para a corretiva **concluída primeiro** (ordem de congelamento).
  - O valor congelado nunca muda.
  - Os congelamentos do mesmo equipamento são serializados.
  - Assim a soma dos lucros cessantes das corretivas bate com o total do equipamento.
- **Lucro cessante:**
  - é horas paradas (como acima) × valor/hora do tipo do equipamento;
  - **fica congelado ao concluir**, para o histórico não mudar se o valor/hora mudar depois;
  - se o tipo não tem valor/hora, o lucro cessante fica em branco e aparece como "sem valor/hora".
- **Custos** (decisão 8):
  - opcionais ao concluir;
  - depois de concluída, só peças e mão de obra continuam editáveis, pela Manutenção e pelo gestor, com auditoria de quem, quando e valor antigo → novo;
  - a trava do registro concluído ganha essa única exceção.
- **Telas:**
  - Corretivas e o registro mostram origem, custos, parada e lucro cessante;
  - concluir a corretiva pede os custos, sem obrigar;
  - a corretiva concluída tem "Lançar custos".

### 7.4 Preventivas por horas

O motor de ciclo atual não muda. A diferença é que agora há leituras frequentes, com um checklist por dia de uso, e a barra fica viva. A simulação cria planos por horas em todos os equipamentos (Anexo B).

### 7.5 O que os KPIs da Entrega 2 vão ler (para a base guardar o necessário)

- **MTBF** = horas de operação no período, pela diferença de horímetro, ÷ número de corretivas no período. Cada não conformidade crítica conta (decisão 6).
- **MTTR** = média do tempo de reparo de cada corretiva concluída, ou seja, do início ao fim da parada dela.
- **Horas paradas do equipamento** (disponibilidade e lucro cessante) = união das paradas, sem contar duas vezes.
- **Disponibilidade e confiabilidade:** a fórmula exata é decidida na Entrega 2. As duas usam apenas horas de operação, horas paradas e número de falhas, que esta base já guarda.
- **Valor** = custo de peças + mão de obra + lucro cessante.
- **Principais não conformidades:** contagem de respostas Não conforme por item e por equipamento, ou por tipo macro, no período.

### 7.6 Simulação no `nautilus_teste`

- **Geração:**
  - um script em `scripts/sim/` gera um arquivo SQL;
  - é determinístico, com semente fixa e "hoje" fixado na geração;
  - o histórico vai de **08/06/2026 a 08/12/2026**.
- **Frota:** de 4 a 6 equipamentos por tipo macro, uns 27 no total. Os reais ficam como estão, e os fictícios ganham tag `SIM-…` e descrição "(simulado)".

  | Tipo macro | Reais | Simulados | Total |
  |---|---|---|---|
  | Empilhadeiras | 5 | 1 | 6 |
  | Guindastes treliçados | 3 | 1 | 4 |
  | Guindastes de apoio | 0 | 4 | 4 |
  | Ponte rolante | 4 | 1 | 5 |
  | PEMT | 0 | 4 | 4 |
  | PTA | 1 | 3 | 4 |
- **Pessoas:** alguns operadores e manutentores simulados, com nome iniciado por "SIM", que assinam checklists e corretivas.
- **Checklists:**
  - um por dia de uso, de segunda a sábado, com pausas;
  - o horímetro avança de 3 a 9 h por dia, conforme o tipo;
  - fica entre uns 45 e uns 150 checklists por equipamento. Uma empilhadeira tem uns 45 por baixo uso, como no exemplo do usuário.
- **Padrões de não conformidade:**
  - cada equipamento tem 2 ou 3 itens "crônicos", com chance maior de falhar;
  - alguns equipamentos são bons e outros problemáticos, para os KPIs mostrarem contraste.
- **Corretivas:**
  - vêm das não conformidades críticas e de falhas na operação;
  - duram de 2 a 30 h, com custos dentro de faixas por tipo macro (Anexo B);
  - 2 ou 3 continuam abertas hoje, com o equipamento parado agora.
- **Preventivas:** executadas perto do vencimento, algumas com atraso. Hoje fica uma mistura de em dia, pendente e atrasada.
- **Marcação e remoção:**
  - toda linha simulada tem id iniciado por `sim-` e chave de operação `sim:`;
  - um SQL de remoção apaga, numa transação, só essas linhas, na ordem das dependências, desligando as travas apenas durante a remoção;
  - os 13 equipamentos reais ficam, sem o histórico simulado;
  - **a configuração fica** (decisão 9): o tipo macro dos tipos reais, o valor/hora e os modelos de checklist. Essa configuração não leva o prefixo `sim-`.
- **Uso real de equipamento simulado no teste** (minha decisão): os equipamentos `SIM-` ficam visíveis nos outros módulos do teste, como planejamento e agenda, para a demonstração ser realista.
  - Antes de apagar, o SQL de remoção **lista** as linhas reais que dependem de algo simulado, por exemplo uma reserva num `SIM-` ou uma corretiva aberta a partir de uma não conformidade simulada.
  - Esse equipamento simulado é **desativado em vez de apagado**, e o resto do simulado sai normalmente.
  - Nada real é apagado.
- **Produção** (minha decisão): a migração só cria a estrutura:
  - colunas e tabelas;
  - a lista de tipos macro;
  - o checklist sem OS;
  - os campos novos da corretiva.

  Ela **não** classifica tipos, não define valor/hora e não cria modelos de checklist. Na produção os tipos começam "sem tipo macro" até alguém classificar, e os modelos do Anexo A só entram com o ok do usuário.
- **Aplicação:**
  1. primeiro no banco local de telas (`nautilus_ui`), para conferir as telas;
  2. depois no `nautilus_teste` pelo Supabase, com o ok do usuário, em partes de menos de 2 MB;
  3. **nunca** na produção.

### 7.7 Telas desta entrega

- **Cadastro de tipo de equipamento:** tipo macro e valor/hora.
- **Checklists (novo):**
  - lista com filtro por equipamento, tipo macro, período e "com não conformidade";
  - Preencher checklist;
  - detalhe do checklist.
- **Não conformidades em aberto (novo):** lista com Abrir corretiva e Sem ação.
- **Corretivas:** origem, custos, tempo parado e lucro cessante.
- **Painel de preventivas:** sem mudança de tela, só passa a ter dados.

## 8. Testes e verificação

- **Testes de unidade e banco:**
  - checklist sem OS com horímetro;
  - recusa de horímetro inválido, com a mensagem clara;
  - leitura criada ao concluir;
  - não conformidade crítica que impede na hora e só abre a corretiva na conclusão com horímetro válido;
  - não conformidade crítica repetida que abre outra corretiva;
  - concluir a corretiva libera o impedimento;
  - liberação técnica avulsa que termina a parada sem concluir a corretiva;
  - parada sobreposta contada uma vez no lucro cessante;
  - corretiva registrada depois com início e fim da parada;
  - não conformidade comum agrupada por equipamento + item, que vira corretiva ou recebe "Sem ação" com motivo, encerrando o grupo;
  - custos lançados depois da conclusão, com auditoria, sem permitir mudar mais nada;
  - lucro cessante congelado;
  - classificação por tipo macro.
- **Remoção:** com uma reserva real num `SIM-`, a remoção lista e desativa, sem apagar nada real.
- **Suíte:** a suíte atual verde, incluindo todos os testes de checklist da Operação.
- **Simulação:**
  - o script roda no `nautilus_ui`;
  - as telas são conferidas nas larguras de celular, tablet e computador;
  - a remoção é testada, apagando e reaplicando.

## 9. Deixado para o construtor

- Nomes de tabelas e colunas, a migração (0039 em diante) e os índices.
- Como ligar o modelo ao tipo macro.
- Onde as telas ficam no menu, respeitando os 2 toques do operador.
- Os textos menores.
- As distribuições exatas da simulação, dentro das faixas do Anexo B.

## Anexo A · Itens propostos do checklist por tipo macro (C = crítico)

- **Empilhadeiras:**
  - freio de serviço (C);
  - freio de estacionamento (C);
  - garfos e correntes, sem trinca ou desgaste (C);
  - vazamento hidráulico;
  - buzina e alarme de ré (C);
  - pneus;
  - luzes e giroflex;
  - cinto de segurança (C);
  - nível de óleo;
  - bateria/GLP, conexões e fixação;
  - extintor;
  - direção.
- **Guindastes treliçados:**
  - limitador de momento de carga (LMI) (C);
  - cabos de aço (C);
  - moitão e gancho com trava (C);
  - lança e treliças, sem empeno ou solda trincada (C);
  - freios do guincho (C);
  - patolas ou esteiras;
  - vazamentos;
  - nível de óleo e combustível;
  - anemômetro;
  - alarmes e buzina;
  - extintor;
  - cabine e comunicação.
- **Guindastes de apoio:**
  - limitador de carga (C);
  - cabo de aço (C);
  - gancho e trava (C);
  - patolas e sapatas (C);
  - sistema hidráulico, vazamentos;
  - pneus;
  - freios do veículo (C);
  - luzes e sinalização;
  - nível de óleo;
  - extintor;
  - alarme de ré.
- **Ponte rolante:**
  - fim de curso de elevação (C);
  - freio de elevação (C);
  - cabo de aço e tambor (C);
  - gancho e trava (C);
  - botoeira e parada de emergência (C);
  - trilhos e batentes;
  - sirene e giroflex;
  - redutor, ruído e vazamento;
  - rodas e truques.
- **PEMT:**
  - parada de emergência (C);
  - comando de descida de emergência (C);
  - guarda-corpo e portinhola (C);
  - sensor de inclinação (C);
  - pneus;
  - bateria e carregador;
  - vazamentos hidráulicos;
  - alarme de movimento;
  - ponto de ancoragem do cinto (C);
  - placa de capacidade.
- **PTA:**
  - parada de emergência (C);
  - descida de emergência (C);
  - cesto e guarda-corpo (C);
  - ponto de ancoragem (C);
  - sensor de inclinação e limitador de carga (C);
  - patolas;
  - lança e articulações;
  - vazamentos;
  - pneus;
  - comandos inferiores e superiores;
  - alarme.

## Anexo B · Faixas propostas da simulação

| Tipo macro | Horas/dia | Preventiva por horas (intervalo / tolerância) | Corretiva: duração | Custo peças + mão de obra | Valor/hora (lucro cessante) |
|---|---|---|---|---|---|
| Empilhadeiras | 3–8 | 250 h / 25 h | 2–12 h | R$ 300–6.000 | R$ 180 |
| Guindastes treliçados | 4–9 | 500 h / 50 h | 6–30 h | R$ 2.000–45.000 | R$ 1.500 |
| Guindastes de apoio | 3–8 | 500 h / 50 h | 4–20 h | R$ 1.000–20.000 | R$ 650 |
| Ponte rolante | 4–9 | 400 h / 40 h | 3–16 h | R$ 800–15.000 | R$ 500 |
| PEMT | 2–6 | 250 h / 25 h | 2–10 h | R$ 300–5.000 | R$ 150 |
| PTA | 2–7 | 250 h / 25 h | 2–12 h | R$ 400–8.000 | R$ 250 |

Os valores/hora são estimativas para a demonstração. O usuário pode trocar antes da carga.
