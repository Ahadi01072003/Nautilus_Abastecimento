# Operação › OS: linha do tempo de marcadores (design curto, aprovado em 04/12/2026)

## Por quê
O apontamento na tela da OS não é visual: a régua exige passar o mouse e a etapa é escolhida em
botões pequenos. O usuário quer ver de relance o prazo de cada etapa e saber qual está apontando.

## O que muda
- Uma linha do tempo de marcadores **substitui a régua** no centro da tela da OS. Há um marcador por
  etapa, na ordem do fluxo. A régua atual (planejado × executado) continua disponível no botão
  "Ver régua detalhada", recolhido por padrão e lembrado por navegador.
- Clicar no marcador escolhe a etapa. Logo abaixo abre o quadro **"Apontando: <etapa>"**, só com os botões
  que valem para o estado dela: Iniciar, Pausar, Retomar, Bloquear, Registrar apontamento, Finalizar,
  Dispensar. Esses botões saem do painel lateral, que mantém os horários e cronômetros. Os botões de
  etapa ("stepchips") saem da tela.
- O prazo vem do início e do fim planejados de cada etapa.

## Regras do marcador
A cor diz só o prazo e o ícone diz o estado. A cor nunca aparece sozinha: sempre vem com ícone e texto.

| Situação | Cor | Ícone | Texto |
|---|---|---|---|
| Não iniciada, antes do início planejado | cinza | relógio | "Começa em 2h10" |
| Não iniciada, depois do início planejado | vermelho | relógio | "Deveria ter começado há 40 min" |
| Em execução, dentro do fim planejado | amarelo | play | "Em andamento · faltam 40 min para atrasar" |
| Em execução, depois do fim planejado | vermelho | play | "Em andamento · atrasada há 15 min" |
| Pausada | amarelo ou vermelho, pela mesma regra | pausa | "Pausada há 25 min · faltam 15 min para atrasar" ou "· atrasada há 5 min" |
| Bloqueada | amarelo ou vermelho, pela mesma regra | cadeado | "Bloqueada há 25 min · …" |
| Concluída depois do fim planejado | verde | check | texto **vermelho**: "Concluída com 1h20 de atraso" |
| Concluída até o fim planejado | verde | check | texto verde: "Concluída 35 min adiantada" ou "Concluída no prazo" (diferença abaixo de 1 min) |
| Dispensada ou cancelada | cinza tracejado | traço | "Dispensada" ou "Cancelada" |

- **Durações:** "menos de 1 min", "40 min", "2h10", e acima de 24 h "1d 3h".
- **Preenchimento:** a linha fica preenchida até a última etapa concluída na sequência.
- **Atualização:** os textos se atualizam a cada segundo, com o relógio já sincronizado com o servidor.
- **Celular:** abaixo de 760 px a linha vira vertical.
- **Teclado e leitor de tela:** cada marcador é um botão com `aria-pressed` e um rótulo completo (nome, estado e texto). As setas esquerda e direita (ou cima e baixo) movem a seleção.

## Decisões do construtor
- Ao abrir a OS, a primeira etapa ativa (em execução, pausada ou bloqueada) já vem escolhida. Sem etapa
  ativa, vem a primeira não iniciada. Clicar de novo no marcador escolhido limpa a seleção, e então as abas
  mostram todas as etapas.
- A regra do marcador fica numa função pura em `lib/step-marker.ts`, testada com testes unitários.
- O Painel de OS (réguas compactas) não muda.

## Abordagens consideradas
1. **Substituir a régua (escolhida):** a tela fica com um foco só, e a régua detalhada continua a um clique.
2. **Linha do tempo abaixo da régua:** nada some, mas a tela fica mais longa e o que importa fica dividido em dois lugares.

## Fora do escopo
Os eventos de navio (atracação, desatracação) entram com o módulo marítimo (M4).
