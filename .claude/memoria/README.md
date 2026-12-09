# Memória do projeto (índice)

Resumos curtos para retomar trabalho sem reler conversas antigas.

**Como usar:**
- Leia só este índice e depois só o arquivo do assunto pedido.
- Não leia `sessoes/` inteiro: abra apenas o resumo citado.
- `/retomar <assunto>` carrega um resumo.
- `/fim-de-sessao` grava o resumo da sessão atual.

## Regras permanentes do usuário
- **Comunicação:**
  - Conversar sempre em português.
  - Validar o desenho e as decisões com o usuário (perguntas de múltipla escolha) **antes** de mexer no código.
- **Produção e repositório:**
  - Perguntar antes de aplicar migração em PRODUÇÃO e antes de fazer merge de PR.
  - Sem force-push: integrar com merge e depois um push normal. Os PRs são squash.
  - Nunca descriptografar variáveis de ambiente da Vercel (a senha do banco de teste é sensível).
  - Não citar o identificador do modelo em commits e PRs.
- **Ambiente:** testar primeiro no ambiente de teste (ramo `teste`, schema `nautilus_teste`) e só depois em produção (schema `nautilus`).

## Projetos
| Assunto | Status | Arquivo |
|---|---|---|
| **Contexto geral do Nautilus** (todas as frentes, regras, ambientes e fila) | Atualizado em 09/12/2026 | `projetos/nautilus-contexto-geral.md` |
| Planejamento · Programação do dia (D+1, barras de HH Equinor/OCP) | Pausado em 04/12/2026, está no teste | `projetos/planejamento-programacao-do-dia.md` |

## Sessões (mais recente primeiro)
| Data | Assunto | Arquivo |
|---|---|---|
| 04/12/2026 | Programação do dia: reformulação completa, pausada | `projetos/planejamento-programacao-do-dia.md` |
