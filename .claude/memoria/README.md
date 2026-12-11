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
- **Sessões:** no projeto do Claude (com coordenador), cada entrega ou ajuste tem a sua thread e, quando a entrega é publicada, a própria thread atualiza esta memória e o contexto geral, sem pedir "fim de sessão" (decidido em 09/12/2026). Fora desse projeto, continua valendo lembrar o "fim de sessão" ao terminar e começar o chat novo com `/retomar <assunto>`.

## Projetos
| Assunto | Status | Arquivo |
|---|---|---|
| **Contexto geral do Nautilus** (todas as frentes, regras, ambientes e fila) | Atualizado em 11/12/2026 | `projetos/nautilus-contexto-geral.md` |
| Comercial v2 · Portal do cliente (cadastro, classes, preços, pedido livre; depois recursos e BM) | Entrega 2 (pedido livre) no teste em 11/12/2026 (PR #56, migração 0045); Entregas 1 e 2 faltam a produção | `projetos/comercial-v2.md` |
| Manutenção · reformulação (Entregas 1 a 4 e novos alertas no teste com simulação; falta a produção) | Novos alertas (bloqueado, atraso, impacto apontado) publicados no teste em 10/12/2026 (PR #51, migração 0043) | `projetos/manutencao.md` |
| Abastecimento · varredura de usabilidade (6 itens) | Itens 1, 3, 4 e 6 na produção (PRs #54, #55, #57; migração 0046) e no teste em 11/12/2026; faltam 2 e 5 | `projetos/abastecimento-varredura.md` |
| Operação · Apontamento v2 | No teste desde 08/12/2026; falta a produção | `projetos/operacao-apontamento-v2.md` |
| Planejamento · Programação do dia (D+1, barras de HH Equinor/OCP) | Pausado em 04/12/2026, está no teste | `projetos/planejamento-programacao-do-dia.md` |

## Sessões (mais recente primeiro)
| Data | Assunto | Arquivo |
|---|---|---|
| 11/12/2026 | Banco: fora da produção da Vercel, só conecta com usuário próprio (PRs #61 e #62); prévias da Vercel pedem login. Detalhes de segurança ficam fora do repositório, que é público | `projetos/nautilus-contexto-geral.md` (seções 3 e 5.6b) |
| 11/12/2026 | Abastecimento: "Ambos" no Ritmo, tipo de abastecimento opcional, telas por pessoa (migração 0046) e hora do registro só com hora e minuto, na produção e no teste | `projetos/abastecimento-varredura.md` |
| 11/12/2026 | Comercial v2 Entrega 2: pedido livre no portal (equipamentos, documentos com ciente, responsável a bordo), conflitos, proposta por linha e contraproposta de período publicados no teste (PR #56, migração 0045) | `projetos/comercial-v2.md` |
| 11/12/2026 | Abastecimento: registro sem agendamento sem o campo de vínculo, aviso "Usar o agendamento" e mensagem clara do horímetro impossível (PR #53) | `projetos/abastecimento-varredura.md` |
| 10/12/2026 | Comercial v2 Entrega 1: cadastro do cliente no portal, classes Spot/Recorrente/Fixo e tabela de preços única publicados no teste (PR #52, migração 0044) | `projetos/comercial-v2.md` |
| 10/12/2026 | Novos alertas: equipamento bloqueado, etapa ou OS em atraso e impacto apontado na OS publicados no teste (PR #51, migração 0043) | `projetos/manutencao.md` |
| 10/12/2026 | Manutenção Entrega 4: documentos por equipamento com vencimento e avisos publicados no teste (PR #49, migração 0042) | `projetos/manutencao.md` |
| 10/12/2026 | Manutenção Entrega 3: notificações por perfil, pop-ups em fila e lembretes publicados no teste (PR #47, migração 0041) | `projetos/manutencao.md` |
| 09/12/2026 | Manutenção Entrega 2: tela de Indicadores (KPIs) e jornada 08h–20h publicadas no teste (PR #45, migração 0040) | `projetos/manutencao.md` |
| 09/12/2026 | Painel de preventivas: marcadores centrados, linha conectada e leitura sem fundo (PR #43, no teste) | `projetos/manutencao.md` |
| 08–09/12/2026 | Apontamento v2 e Manutenção Entrega 1 publicados no teste; simulação carregada; contexto geral para o projeto novo | `projetos/manutencao.md` |
| 04/12/2026 | Programação do dia: reformulação completa, pausada | `projetos/planejamento-programacao-do-dia.md` |
