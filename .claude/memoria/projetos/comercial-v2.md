# Comercial v2 · Portal do cliente (cadastro, classes, preços, pedido livre, recursos, BM)

## Status
- **Desenho geral:** aprovado em 08/12/2026 (`docs/superpowers/specs/2026-12-08-portal-comercial-v2-design.md`). A Parte P (ajustes do Planejamento) já estava no teste (migração 0037).
- **Entrega 1 (cadastro próprio, classes e preços):** no teste em 10/12/2026 (PR #52, migração `0044_comercial_cadastro_precos.sql`; 840 testes). Falta a produção.
- **Entrega 2 (pedido livre):** no teste em 11/12/2026 (PR #56, migração `0045_comercial_pedido_livre.sql` + listas sugeridas de documentos; 917 testes). Falta a produção (produção ainda não tem portal).
- **Próximas entregas (divisão proposta em 10/12, o usuário não corrigiu):**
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

## Entrega 2 · pedido livre (11/12/2026)
- Desenho `docs/superpowers/specs/2026-12-11-comercial-v2-entrega2-design.md`; plano `docs/superpowers/plans/2026-12-11-comercial-v2-entrega2.md`; roteiro, registro SDD e capturas em `/mnt/project-files/comercial-v2/` (`roteiro-entrega2.md`, `entrega2/sdd/`, `entrega2/telas/`).
- Código: linhas do pedido em `berth_booking_lines` (serviço também é linha); regras puras `lib/booking-lines.ts`, `lib/booking-submit.ts`, `lib/booking-proposal.ts`, `lib/booking-conflicts.ts`, `lib/commercial-ui.ts`; telas `app/portal/page.tsx`, `app/portal/pedidos/page.tsx`, `app/commercial-bookings.tsx`, `app/commercial-proposal.tsx`; listas sugeridas `scripts/sim/comercial-documentos.ts`.
- Decidido pelo usuário: conflitos = selo na fila + filtro "Em conflito" + quadro no pedido, sem reagrupar a fila; na proposta o Comercial muda tudo nas linhas (quantidade, horas, valor, tirar e incluir equipamento); a revisão parte da PROPOSTA ANTERIOR (card de 11/12, depois da revisão final), com o pedido original como referência.
- Decidido pelo Claude (avisado): horas sugeridas pela jornada 08h–20h; responsável a bordo obrigatório; revisar também a partir de "aceita"; conflito pelas horas do próprio pedido; até 10 unidades por tipo e uma linha por tipo; o pedido original (`requested_*`, linhas do cliente) nunca é sobrescrito, a proposta fica em `proposed_*`; recobráveis, alertas e registro de uso ignoram todas as OS do portal; na revisão o total acompanha as linhas mantendo o ajuste anterior até o Comercial digitar um total; "Calculado para esta proposta" = Σ quantidade × horas × valor/hora em uso.
- Pendências menores (lista completa no registro SDD): telefone do responsável mais restrito que "máscara livre" (aceita dígitos, espaço, ( ) + . -); responsável trocado depois da confirmação não muda o planejamento (a tela avisa); interruptor global de 32×18 reprova no check de diálogo (falso positivo).

## Link do portal mais fácil (11/12/2026, pedido do usuário na revisão da Entrega 2)
- Escolha do usuário (card): botão na entrada do Nautilus + endereço curto + quadro para copiar no Comercial.
- Entrada do Nautilus (`app/login.tsx`): faixa "É cliente? · Portal do cliente →" acima do login (sem nome de empresa: o portal mistura OceanPact e Nautilus).
- `/cliente` e `/clientes` (`next.config.ts`, 307): com o cookie `nautilus_portal` vão a `/portal`; sem ele, a `/portal/entrar` (que não olha a sessão). Caminhos em `lib/portal-links.ts`.
- Comercial › Clientes do portal (`app/commercial-portal-links.tsx`): faixa com o link curto, Copiar ("Copiado" por 2 s) e "Copiar o link direto do cadastro". A base é a APP_URL (leitura `commercial/portal-link`, a mesma dos convites); sem ela, o endereço da tela.
- Ficou para decidir: 44 px também no tablet (o Comercial usa 44 px só abaixo de 768 px).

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
  - botões < 44 px em Cadastros (pedir tarefa própria). A agenda do "Novo pedido" e o YAML foram resolvidos na Entrega 2.
- **Antes da produção:**
  - chave de idempotência do e-mail (`signup:<id>:aprovado|recusado`);
  - resposta de enumeração;
  - aplicar a 0044 e a 0045 ANTES do código e passar as tabelas novas para o dono do app (RLS ligado, sem política);
  - `NOT_PORTAL` (Financeiro) cita `berth_bookings`, que só existe com o portal: publicar junto.
- **Para depois (achados de 10/12):** documento vencido do equipamento no sinal de choque.
