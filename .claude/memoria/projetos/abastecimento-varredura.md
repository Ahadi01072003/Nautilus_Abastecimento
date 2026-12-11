# Abastecimento · varredura de usabilidade e interações

## Estado (11/12/2026, tarde)
- **Na produção (`main`, direto, decisão do usuário: "o Abastecimento vai direto para a produção"):**
  - PR #54: o conserto do PR #53 (registro sem agendamento e mensagem do horímetro).
  - PR #55 + migração `0046_telas_por_pessoa` aplicada no schema `nautilus` (dono `nautilus_app`, registrada em `schema_migrations`): itens 1, 3 e 4.
  - PR #57: data e hora do registro só com hora e minuto (pedido do usuário: "é só hora e minuto").
- **No teste:** o mesmo porte (PR do ramo `claude/project-thread-5cvbsd`), com a 0046 no `nautilus_teste`. Próxima migração livre: 0047.
- Itens 2 (solicitação por tipo macro) e 5 (tirar "Alertas e reposições", estoque mínimo no sino) esperam a Manutenção (tipo macro, 0039) e o sino (0041) irem para a produção.

## Decisões do usuário (11/12)
- Item 1: "Ambos" com duas escalas: diesel verde (#2b8a3e) à esquerda em L, gás azul (#1d58a6) à direita em cilindros. Cartões de estoque na mesma cor, escolhida pelo nome do combustível.
- Item 3: equipamento sem combustível SOME do Abastecimento (seletores, solicitação, registro).
- Item 4: telas por pessoa com padrão do perfil; o gestor SÓ RETIRA telas do padrão (`members.hidden_screens`), nunca acrescenta. O servidor bloqueia cada rota e página (`lib/screen-routes.ts`; rota sem mapa = 403 para quem não é gestor; o teste exige toda rota no mapa). Painel central: aviso sem tela de destino aparece sem link (planejador e operador continuam vendo os avisos da Manutenção). Sino e e-mail respeitam as telas. Leitura tolerante `to_jsonb(m)->'hidden_screens'`.
- Mudança visível aceita: o planejador passa a baixar conjuntos de OS na Exportação.
- TV da Programação (decisão do usuário, 11/12): quem tem a Programação do dia RETIRADA também perde a TV, a separação, o relatório e a consolidação (`programBlocked` em `lib/screen-routes.ts`), mesmo vendo as telas de OS. Quem nunca teve a Programação do dia (operador, acompanhamento) segue abrindo a TV. Só no teste (a produção não tem a Programação do dia).

## Histórico do conserto urgente (PR #53)
- **Conserto urgente publicado no teste (PR #53, sem migração).** Origem: o usuário foi barrado na PRODUÇÃO ao registrar abastecimento da ED-16-02 com 3.455 h (última leitura 231,9 h em 16/09/2026; histórico 58 → 124,8 → 191,6 → 208,1 → 231,9 h, uns 20 a 40 h/mês; o valor certo provavelmente era 345,5).
  - O gestor não vê mais o campo "Agendamento vinculado": "Registrar abastecimento" já abre como registro sem agendamento (com justificativa). O vínculo vem pela solicitação ("Executar") ou pelo botão "Usar o agendamento", que aparece quando o equipamento escolhido já tem agendamento e mantém o que foi digitado.
  - O abastecedor continua escolhendo entre os agendados; sem agendamento, vê o aviso "Nenhum abastecimento agendado no momento".
  - Horímetro: a regra do salto continua (não pode andar mais horas que o relógio desde a leitura anterior, com 1 h de folga). A mensagem agora mostra o valor, a última leitura com data/hora de Brasília, as horas passadas e o máximo possível, e sugere conferir a vírgula.
- **Decisão do usuário (11/12):** "mensagem clara, sem liberar". Ele tinha escolhido antes "gestor confirma o salto", mas o histórico mostrou que o salto barrado é sempre fisicamente impossível; confirmar só gravaria número errado e estragaria o ritmo de uso e as preventivas por hora da Manutenção (`usageRate`) e as horas dos KPIs.

## Varredura completa (itens)
Pedido de 10/12/2026, mais um item de 11/12:
1. Visão geral › "Ritmo de abastecimento": opção "Ambos" (barras azul gás e verde diesel).
2. Solicitação: escolher o tipo macro do equipamento; o líder diz a TAG; tipo de abastecimento automático do cadastro.
3. Cadastro de equipamento: tipo de abastecimento deixa de ser obrigatório.
4. Permissões por pessoa em todos os módulos (ex.: líder solicita sem ver o estoque).
5. Tirar "Alertas e reposições"; estoque mínimo vira só pop-up no sino até haver reposição.
6. Registro sem agendamento sem o campo de vínculo (PR #53 no teste, PR #54 na produção).

Feitos: 1, 3, 4 e 6 (produção e teste). Faltam 2 e 5.

Pendências achadas na revisão do PR #53 (para a varredura):
- A mesma mensagem genérica de salto existe na Manutenção (`lib/maintenance.ts:65`, vinda da trigger da 0012 sem `DETAIL`): reaproveitar a explicação do `checkMeter`.
- Solicitação em `requested` (ainda sem horário) não gera o aviso "Usar o agendamento".
- O abastecedor sem agendamento ainda vê o formulário inteiro (o botão fica desabilitado).
- "Troca de horímetro" (novo ponto de partida da contagem) como recurso futuro, se aparecer o caso real.
