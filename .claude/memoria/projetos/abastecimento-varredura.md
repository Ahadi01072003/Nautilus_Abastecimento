# Abastecimento · varredura de usabilidade e interações

## Estado (11/12/2026)
- **Conserto urgente publicado no teste (PR #53, sem migração).** Origem: o usuário foi barrado na PRODUÇÃO ao registrar abastecimento da ED-16-02 com 3.455 h (última leitura 231,9 h em 16/09/2026; histórico 58 → 124,8 → 191,6 → 208,1 → 231,9 h, uns 20 a 40 h/mês; o valor certo provavelmente era 345,5).
  - O gestor não vê mais o campo "Agendamento vinculado": "Registrar abastecimento" já abre como registro sem agendamento (com justificativa). O vínculo vem pela solicitação ("Executar") ou pelo botão "Usar o agendamento", que aparece quando o equipamento escolhido já tem agendamento e mantém o que foi digitado.
  - O abastecedor continua escolhendo entre os agendados; sem agendamento, vê o aviso "Nenhum abastecimento agendado no momento".
  - Horímetro: a regra do salto continua (não pode andar mais horas que o relógio desde a leitura anterior, com 1 h de folga). A mensagem agora mostra o valor, a última leitura com data/hora de Brasília, as horas passadas e o máximo possível, e sugere conferir a vírgula.
- **Decisão do usuário (11/12):** "mensagem clara, sem liberar". Ele tinha escolhido antes "gestor confirma o salto", mas o histórico mostrou que o salto barrado é sempre fisicamente impossível; confirmar só gravaria número errado e estragaria o ritmo de uso e as preventivas por hora da Manutenção (`usageRate`) e as horas dos KPIs.
- Na produção o conserto só chega quando o `teste` for para a produção. Contorno até lá: digitar o valor certo ou deixar o horímetro em branco (é opcional).

## Varredura completa (na fila, depois do Comercial v2 Entrega 2)
Pedido de 10/12/2026, mais um item de 11/12:
1. Visão geral › "Ritmo de abastecimento": opção "Ambos" (barras azul gás e verde diesel).
2. Solicitação: escolher o tipo macro do equipamento; o líder diz a TAG; tipo de abastecimento automático do cadastro.
3. Cadastro de equipamento: tipo de abastecimento deixa de ser obrigatório.
4. Permissões por pessoa em todos os módulos (ex.: líder solicita sem ver o estoque).
5. Tirar "Alertas e reposições"; estoque mínimo vira só pop-up no sino até haver reposição.
6. Registro sem agendamento sem o campo de vínculo (feito no PR #53).

Pendências achadas na revisão do PR #53 (para a varredura):
- A mesma mensagem genérica de salto existe na Manutenção (`lib/maintenance.ts:65`, vinda da trigger da 0012 sem `DETAIL`): reaproveitar a explicação do `checkMeter`.
- Solicitação em `requested` (ainda sem horário) não gera o aviso "Usar o agendamento".
- O abastecedor sem agendamento ainda vê o formulário inteiro (o botão fica desabilitado).
- "Troca de horímetro" (novo ponto de partida da contagem) como recurso futuro, se aparecer o caso real.
- Migrações: a 0045 é do Comercial v2 Entrega 2; a varredura usa a 0046 ou seguinte.
