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
- **Sessões:** sempre lembrar o usuário de dizer "fim de sessão" ao terminar e de começar o chat novo com `/retomar <assunto>` (ele não quer isso automático). Uma sessão por entrega, dentro do projeto do Claude Code que usa só o repositório Nautilus_Abastecimento.

## Projetos
| Assunto | Status | Arquivo |
|---|---|---|
| **Contexto geral do Nautilus** (todas as frentes, regras, ambientes e fila) | Atualizado em 09/12/2026 | `projetos/nautilus-contexto-geral.md` |
| Manutenção · reformulação (Entrega 1 no teste com simulação; próximas: KPIs, notificações, documentações) | Entrega 1 e ajuste dos marcadores no teste em 09/12/2026; próxima: Entrega 2 (KPIs) | `projetos/manutencao.md` |
| Operação · Apontamento v2 | No teste desde 08/12/2026; falta a produção | `projetos/operacao-apontamento-v2.md` |
| Planejamento · Programação do dia (D+1, barras de HH Equinor/OCP) | Pausado em 04/12/2026, está no teste | `projetos/planejamento-programacao-do-dia.md` |

## Sessões (mais recente primeiro)
| Data | Assunto | Arquivo |
|---|---|---|
| 09/12/2026 | Painel de preventivas: marcadores centrados, linha conectada e leitura sem fundo (PR #43, no teste) | `projetos/manutencao.md` |
| 08–09/12/2026 | Apontamento v2 e Manutenção Entrega 1 publicados no teste; simulação carregada; contexto geral para o projeto novo | `projetos/manutencao.md` |
| 04/12/2026 | Programação do dia: reformulação completa, pausada | `projetos/planejamento-programacao-do-dia.md` |
