# Comercial v2 · Portal do cliente (cadastro, classes, preços, pedido livre, recursos, BM)

## Status
- **Desenho geral:** aprovado em 08/12/2026 (`docs/superpowers/specs/2026-12-08-portal-comercial-v2-design.md`). A Parte P (ajustes do Planejamento) já estava no teste (migração 0037).
- **Entrega 1 (cadastro próprio, classes e preços):** no teste em 10/12/2026 (PR #52, migração `0044_comercial_cadastro_precos.sql`; 840 testes). Falta a produção.
- **Próximas entregas (divisão proposta em 10/12, o usuário não corrigiu):**
  2. pedido livre (equipamentos, documentos "ciente", valor por linha, conflitos, contraproposta);
  3. recursos (choques com a Manutenção, TAG e reserva, demonstração nos `SIM-`);
  4. Boletim de Medição.

## Onde está
- Desenho da Entrega 1: `docs/superpowers/specs/2026-12-10-comercial-v2-entrega1-design.md`.
- Plano: `docs/superpowers/plans/2026-12-10-comercial-v2-entrega1.md`.
- Roteiro de teste, decisões no caminho, revisões e capturas: `/mnt/project-files/comercial-v2/`, em `roteiro-entrega1.md`, `decisoes-entrega1.md`, `sdd/` e `telas/final/`.
- Código principal:
  - `lib/portal-signup.ts`, `lib/portal-terms.ts`, `lib/cnpj.ts`, `lib/commercial-pricing.ts`, `lib/commercial-prices.ts`;
  - telas: `app/portal/cadastro`, `app/commercial-signups.tsx`, `app/commercial-clients.tsx`, `app/commercial-client-sheet.tsx`, `app/commercial-equipment.tsx`;
  - semente das telas: `scripts/ui/seed-comercial.ts`.

## Decidido pelo usuário (10/12/2026)
- **Uma tabela de preços só, no Comercial.** O valor/hora da Manutenção (`equipment_types.hourly_cents`) é o Spot. O lucro cessante usa esse valor. Cadastros e Manutenção só consultam.
- **Senha só depois da aprovação**, por link de convite (prova o e-mail). Quem está em análise não entra.
- **Mesma empresa com vários CNPJs.** Filial pela raiz de 8 dígitos aparece como "mesmo grupo" para vincular.
- **Fila de pedidos pela classe DE HOJE do cliente.** O pedido guarda a classe e o preço do envio, mas só o preço fica congelado.
- **Animação de curvas no portal** (`app/bathy.tsx`): painel das telas de acesso, barra do topo e fundo claro, suave.

## Decidido pelo Claude (avisado; lista completa em `decisoes-entrega1.md`)
- CNPJ alfanumérico aceito em todo o fluxo: Receita, desde 07/2026, 12 posições `[0-9A-Z]` + 2 DV numéricos, valor = ASCII − 48.
- Recusa genérica no cadastro (enumeração), com "fale com o Comercial", campo-isca `hp_campo` e caracteres invisíveis removidos.
- Fixo ≤ Recorrente ≤ Spot não é obrigatório. Pedidos antigos ficam Spot.
- "Vincular a" só vem pré-marcado por CNPJ igual ou mesma raiz. Vincular a empresa com portal mostra os usuários, o aviso de domínio e a frase de liberação.

## Pendências
- **Depois:**
  - o aviso de pedido abrir o próprio pedido (hoje abre a fila);
  - a guarda de auditoria conferir a empresa no "CNPJ vinculado";
  - `docs/api/portal-v1.yaml` desatualizado;
  - toques pequenos na agenda do "Novo pedido" do portal no celular e botões < 44 px em Cadastros (pedir tarefa própria).
- **Antes da produção:**
  - chave de idempotência do e-mail (`signup:<id>:aprovado|recusado`);
  - resposta de enumeração;
  - aplicar a 0044 junto com o código e passar as 4 tabelas novas para o dono do app (RLS ligado, sem política).
- **Para depois (achados de 10/12):** documento vencido do equipamento no sinal de choque.
