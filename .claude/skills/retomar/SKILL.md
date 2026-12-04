---
name: retomar
description: Retoma um assunto salvo na memória do projeto (.claude/memoria) lendo só o resumo dele, sem reler conversas antigas. Use quando o usuário disser "retomar", "continuar o projeto X", "lembra do planejamento?", "vamos voltar no X" ou chamar /retomar <assunto>.
---

# Retomar um assunto da memória

1. Leia `.claude/memoria/README.md`, que é o índice e traz as regras permanentes do usuário.
2. Escolha o arquivo do assunto pedido.
   - Se o assunto for ambíguo ou não estiver no índice, mostre a lista de projetos do índice e pergunte qual é.
3. Leia **só** esse arquivo. Não leia transcrições, `sessoes/` inteiro nem o código antes de precisar.
4. Confira o estado real com comandos baratos: `git fetch` e `git log -1` no ramo citado.
   - Se o ramo ou o commit mudou, avise o usuário.
5. Responda em até 8 linhas:
   - onde o trabalho parou;
   - as pendências, com as opções já propostas;
   - a pergunta do próximo passo.
   - Siga as regras permanentes do índice: validar antes de codar e perguntar antes de produção ou merge.
