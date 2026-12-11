---
name: fim-de-sessao
description: Grava um resumo curto da sessão atual em .claude/memoria para retomar depois sem reler a conversa. Use quando o usuário disser "fim de sessão", "encerrar sessão", "faz o resumo da sessão", "salva na memória" ou chamar /fim-de-sessao.
---

# Fim de sessão: resumo para a memória

O objetivo é economizar tokens nas próximas sessões. Escreva o que for preciso para continuar o trabalho, e nada além disso.

## Passos
1. **Assunto.** Identifique os assuntos trabalhados na sessão. Cada assunto contínuo (um projeto ou uma funcionalidade) tem um arquivo em `.claude/memoria/projetos/<assunto-em-kebab>.md`.
   - Se o arquivo já existe, **atualize** em vez de duplicar.
2. **Escreva ou atualize o resumo do projeto.** Em português, direto e no máximo cerca de 80 linhas, com as seções:
   - **Status**: em andamento, pausado, concluído, aguardando validação; com a data.
   - **Onde está o código**: repositório, ramo, último commit, URL de teste, spec ou plano.
   - **O que foi decidido**: as regras de negócio aprovadas pelo usuário, em tópicos.
   - **Peças técnicas principais**: arquivos, migrações, tabelas, como testar.
   - **Pendências**: perguntas em aberto com as opções já propostas, e próximos passos.
   - Nunca grave senhas, tokens, chaves ou valores de variáveis de ambiente. Cite apenas o nome do segredo.
3. **Atualize o índice** `.claude/memoria/README.md`:
   - a linha do projeto (status e arquivo);
   - uma linha nova no topo de "Sessões" (data DD/MM/AAAA, assunto, arquivo);
   - novas regras permanentes que o usuário tenha dado na sessão.
4. **Sessões avulsas.** Uma sessão que não pertence a um projeto (dúvida pontual, correção rápida) vai em `.claude/memoria/sessoes/AAAA-MM-DD-<assunto>.md`, com no máximo 30 linhas.
5. **Grave no git e envie:**
   - Faça commit só dos arquivos de `.claude/memoria/`, no ramo de desenvolvimento da sessão, com a mensagem `Memória: resumo da sessão <assunto>` e as linhas de atribuição pedidas pelo sistema.
   - Faça um push normal (sem force).
   - Se o ramo não for `main`, avise o usuário que a memória só aparece nas próximas sessões depois do merge em `main`. **Pergunte antes de fazer o merge.**
6. **Responda ao usuário** em até 5 linhas: o que foi salvo, onde, e como retomar (`/retomar <assunto>`).
