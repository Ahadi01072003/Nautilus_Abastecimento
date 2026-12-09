# Operação · Apontamento v2

## Status
Concluído e no teste desde 08/12/2026. Falta ir para a produção.

## Onde está o código
- **Repositório:** `Ahadi01072003/Nautilus_Abastecimento`, ramo `teste` (incluído até `20cc852`, depois seguiram os commits da Manutenção).
- **Documentos:** desenho `docs/superpowers/specs/2026-12-08-apontamento-v2-design.md`, plano `docs/superpowers/plans/2026-12-08-apontamento-v2.md`.
- **Migração:** `0038_impacto_pausa_os.sql`, já aplicada no `nautilus_teste`.

## O que foi decidido
- **Linha do tempo da OS:** cada ponto ganha um contador (em X / +X / −X / no prazo). Só a etapa concluída com atraso fica vermelha. A OS sem fluxo mostra 3 pontos.
- **Impacto que pausa a OS:**
  - substitui o antigo "bloqueia";
  - pausa todas as etapas em execução a partir de "Quando ocorreu";
  - impede Iniciar e Retomar enquanto estiver aberto;
  - termina em "Finalizar impacto", que retoma as etapas;
  - não existe botão "Bloquear".
- **Faixa de ações e aviso:** a faixa de ações tem Apontar, Impacto, o botão de estado e Finalizar etapa. Quando há impacto aberto, aparece o aviso "OS pausada por impacto".
- **Celular:**
  - barra fixa embaixo;
  - formulário rápido em painel que sobe da base, guardando o rascunho;
  - botão "Trocar OS".

## Pendências
- **Decisões do usuário:**
  - esconder "Apontamento tardio" quando a OS está cancelada;
  - limitar a 2 linhas o nome longo na barra do celular;
  - levar o "Trocar OS" para o tablet.
- **Antes da produção:**
  - ordem do teclado no celular;
  - histórico quando o encerramento ou o cancelamento finaliza o impacto.
