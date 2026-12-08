# Manual do Planejamento

Para quem planeja, lidera ou acompanha as atividades da base. Sem horário, sem nomes de pessoas: o Planejamento diz **o que** será feito em cada dia, **em que ordem** e **com quais recursos**.

## 1. A ideia em poucas linhas
- O planejador planeja sempre o dia seguinte (D+1).
- Às 16h, a reunião confere o dia e consolida.
- Na manhã seguinte, a liderança põe os nomes e a equipe executa na ordem, quando der.
- O limite do dia é o HH disponível da equipe. Passar do limite só avisa, não trava.

## 2. As duas barras
- Cada OS entra em uma barra: **Equinor** ou **OCP**.
- A barra vem do solicitante da OS.
- OCP, OCPT e OceanPact vão para a barra OCP.
- Equinor, SIA, Technip FMC e os demais vão para a barra Equinor.
- Ivo, Wilhan, Jorge e Kissila planejam a barra Equinor.
- Jefferson e Thiago Almeida planejam a barra OCP.
- A Gestão planeja as duas.
- Quem tem a permissão de planejamento sem restrição de barra também planeja as duas.
- Na Programação do dia, o seletor **Equinor | OCP | Ambas** escolhe o que aparece.
- A tela abre na sua barra e lembra a última escolha.

## 3. Planejar uma atividade
- Abra Planejamento de atividade, escolha o tipo e preencha.
- O rascunho se salva sozinho e pode ficar incompleto.
- O lançamento exige duração e equipe (a equipe é opcional se for de terceiros, ver seção 8).
- **Equipe da atividade**: funções e quantidade de pessoas, no topo do formulário. Vale para a OS inteira.
- **HH da OS no dia = duração por dia × total de pessoas.**
- Exemplo: 2 h por dia com 3 pessoas = 6 HH por dia.
- Ao escolher o dia de início, a barra de HH desse dia aparece ao vivo, já com o HH desta OS somado (duração × pessoas da equipe). Se a OS for de terceiros, ela soma 0 HH.

## 4. Duração por dia e total
- O campo se chama **Duração estimada por dia (h)**.
- Aceita de 0,25 a 24, de quarto em quarto de hora. Exemplos: 2 ou 1,5.
- Ao lado aparece o total, assim: `8 h/dia × 3 dias = 24 h`.
- Só contam os dias em que a barra tem expediente.
- Se o período não tiver nenhum dia com expediente, contam todos os dias do período.
- Se digitar mais de 24, a tela explica: `Este campo é por dia. Para 72 h em 3 dias, use 24 h/dia.`
- A tela sugere o valor por dia, mas o sistema **não divide sozinho**. Corrija o campo.
- A OS consome a duração e o HH em cada dia dela.
- O equipamento da OS usa essa mesma duração por dia.

## 5. HH disponível do dia
- O HH do dia é calculado pelo cadastro dos colaboradores: barra e escala de cada um.
- Supervisor e TST ficam fora do HH.
- O almoço de 1 hora é descontado.
- O dia é dividido em **janelas**. Em cada janela, conta quem está presente.
- A barra de HH mostra os trechos de cada janela, sem horário das atividades.

| Equipe | Seg a sex | Sábado | Domingo |
|---|---|---|---|
| Equinor ADM | 08 às 17 | 08 às 12 | sem expediente |
| Equinor Turno 2x2 | 08 às 20 | 08 às 20 | 08 às 20 |
| OCP ADM | 08 às 17 | sem expediente | sem expediente |

- Turno 2x2: um turno trabalha dois dias, o outro trabalha os dois seguintes.
- Exemplo: o Turno B trabalhou 17 e 18/11/2026 e o Turno A trabalha 19 e 20/11/2026, e assim por diante.
- A Gestão edita as jornadas no botão **Jornadas**.

### Ajustar o HH do dia
- Use quando o dia for diferente do calculado: falta, férias, reforço.
- Clique em **Ajustar HH do dia**, informe o HH e o motivo.
- O ajuste vale só para aquele dia e aquela barra.
- **Voltar ao calculado** desfaz o ajuste.
- Quem ajusta: o planejador da barra, a Gestão, ou quem tem a permissão de planejamento sem restrição de barra.
- Ajustar o HH de um **dia útil** muda só o HH. Não muda quais OS aparecem no dia.

## 6. As duas barras do dia
- **Barra de HH**: soma do HH das OS contra o HH disponível. É o limite.
- Quando passa, o trecho **Extra** mostra o excesso e uma linha avisa onde a lista passa do limite.
- **Duração programada**: soma das durações do dia. É só informativa.
- Há aviso quando uma atividade sozinha é maior que a jornada mais longa do dia (Equinor 11 h; OCP 8 h).
- OS de terceiros ficam fora da barra de duração e desse aviso.

## 7. OCP no sábado e no domingo
- Dia sem jornada tem **0 HH**.
- Toda OS planejada num dia assim aparece no trecho **Extra**.
- Uma OS só de sábado e domingo aparece no fim de semana e vai toda para o Extra.
- Se a equipe vier, o planejador ajusta o HH daquele dia. O dia passa a ter expediente com o HH ajustado.
- Uma OS de sexta a segunda **pula** sábado e domingo.
- Ela só aparece no fim de semana se o dia tiver HH ajustado.
- **Atenção**: numa OS só de sábado e domingo, ajustar o HH apenas do domingo faz a OS sair do sábado.
- Isso acontece porque ela passa a contar só no dia com expediente.
- Se a equipe vem nos dois dias, ajuste o HH dos dois.
- A barra Equinor não muda: o Turno 2x2 cobre todos os dias.

## 8. Executada por terceiros
- Marque a caixa **Executada por terceiros** no formulário da OS.
- A OS ganha o selo **Terceiros**.
- Ela **não consome HH**: aparece 0 HH.
- Ela **não entra na barra de duração**.
- A equipe da atividade fica **opcional**.
- A **duração continua obrigatória** para lançar.
- Os equipamentos da OS continuam nos recursos do dia, com as horas da OS.
- A marca se mantém quando a OS é revisada ou adiada.
- Mudar a OS para terceiros muda a consolidação: a reunião vê que algo mudou.

## 9. Programação do dia: lista e ordem
- Cada barra mostra as OS do dia numa lista numerada.
- **Arraste** o cartão para mudar a ordem, ou use as setas de subir e descer.
- A ordem vale para todos os dias da OS.
- Cada cartão mostra a OS, o título, as funções, os equipamentos, a duração e o HH.
- **Adiar** muda as datas da OS e mostra uma prévia antes.
- Rascunho: as datas mudam direto.
- OS lançada: o adiamento gera uma revisão da OS, com o motivo (mínimo de 3 letras).
- OS já iniciada não pode ser adiada por aqui: use a revisão da OS.

## 10. Selos
- **Emergencial**: a OS entrou no dia depois da consolidação.
- **Rascunho**: o cartão aparece com a borda tracejada e o selo **Não entra na consolidação** (ou **Revisão em rascunho**, se for revisão de OS lançada).
- O cabeçalho da barra também conta os rascunhos do dia (por exemplo, "2 rascunhos").
- **Sem duração**: OS lançada sem duração estimada (as antigas). Conta 0 HH até alguém informar.
- **Terceiros**: OS executada por terceiros.
- **Mudou depois da consolidação**: o dia foi alterado depois de consolidado.

## 11. Reunião das 16h e Consolidar
- Use **Modo reunião** para tela cheia, com a lista ordenável.
- Na reunião, confira o quê, a ordem e os recursos.
- Clique em **Consolidar**. A consolidação é **por barra**: cada barra consolida na sua reunião.
- Informe os participantes (obrigatório) e as observações.
- O sistema grava um retrato do dia: lista, ordem, HH, duração e recursos.
- O retrato não muda depois de gravado.
- Aparece o link **Relatório (PDF)**. Abra, imprima ou salve como PDF pelo navegador.
- Não há envio automático do relatório. Baixe e envie você mesmo.
- Se algo mudar depois, o dia mostra **Mudou depois da consolidação**.
- Clique em **Consolidar de novo**: nasce a versão seguinte (v2, v3...).
- As versões anteriores ficam guardadas e o relatório abre qualquer uma.
- Quem consolida: o planejador da barra, a Gestão, ou quem tem a permissão de planejamento sem restrição de barra.
- Rascunhos não entram na consolidação. Só OS lançada entra.

## 12. OS emergencial
- É emergencial a OS que entra num dia **depois** de ele ter sido consolidado.
- Vale para OS nova e para OS movida ou adiada para esse dia.
- É automático. O planejador não escolhe.
- Se ainda há espaço no HH, ela ocupa o espaço. Se não, vai para o trecho **Extra**.
- O selo aparece em todas as telas, na TV, no relatório e no Excel.
- Não altera o retrato já consolidado.
- Mudar duração, equipe ou ordem de uma OS já consolidada **não** a torna emergencial.
- Dia nunca consolidado (por exemplo, fim de semana sem reunião) não tem emergencial.

## 13. Recursos do dia
- Abra **Recursos do dia** em cada barra.
- **Funções**: em quantas atividades entram e de quantas pessoas cada uma precisa.
- **Equipamentos**: atividades que usam e soma das horas. Alerta se passar da jornada do dia ou se houver impedimento técnico aberto.
- **Materiais**: total do dia.
- O link **Lista de separação** abre a lista de materiais do dia.

## 14. Indicadores e Excel
- Abra a aba **Indicadores**. Mostra o dia e o mês até hoje, por barra.
- **Cumprimento do plano**: HH concluído ÷ HH consolidado na reunião.
- OS consolidada que foi adiada ou não foi concluída no dia conta como não cumprida.
- **Ocupação da equipe**: HH programado ÷ HH disponível.
- **Precisão da estimativa**: tempo real × duração estimada das OS concluídas. Nunca fica abaixo de zero.
- **Emergenciais**: quantidade e HH, mostrados à parte.
- **Exportar Excel**: traz, por dia e por barra, o HH disponível, programado, consolidado, concluído, os indicadores e os emergenciais.

## 15. TV e relatório
- A **TV e celular** abre em `/programacao`.
- Mostra só o que foi consolidado, na ordem da reunião, com HH e emergenciais marcados.
- Atualiza sozinha a cada minuto.
- Para uma barra só, use `/programacao?bar=equinor` ou `/programacao?bar=ocp`.
- O **relatório** abre pelo link **Relatório (PDF)** da barra e do dia.
- Ele mostra participantes, observações, lista e recursos da versão pedida, ou da última.

## 16. Resumo das regras
- Planeje o D+1, sem horário.
- Digite a duração **por dia**. O total aparece ao lado.
- HH = duração por dia × pessoas.
- Passar do limite avisa, não trava.
- Dia sem jornada tem 0 HH, e o que entra ali vai para Extra.
- Terceiros: 0 HH, fora da barra de duração, equipe opcional, duração obrigatória.
- Consolidou e entrou OS depois: é Emergencial.
