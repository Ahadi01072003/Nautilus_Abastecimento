# Operação › Apontamento v2 (design, 08/12/2026)

Evolui a tela de apontamento do teste (linha do tempo de 04/12, `docs/superpowers/specs/2026-12-04-linha-do-tempo-os-design.md`).
Fotos de referência aprovadas pelo usuário (demonstração, não é o app): pasta `scratchpad/mock-apontamento` da sessão,
opção 1 do celular.

## Por quê
Na operação, apontar atrasa: no celular o operador desce até a linha do tempo, toca na etapa, sobe e só então aponta.
A régua da produção não mostra de relance se cada etapa está no prazo. O usuário quer ver o prazo de cada etapa num
olhar e registrar um apontamento ou um impacto com o menor número de toques, principalmente no celular.

## Decisões do usuário
1. **Linha do tempo** com um marcador por etapa, na ordem do fluxo. Ela substitui a régua, que continua em
   "Ver régua detalhada".
2. **OS sem fluxo:** 3 pontos, **Início**, **Execução** e **Fim**.
3. **Prazo:** a etapa vence no fim do último dia planejado para ela (`plan_steps.planned_end`).
4. **Cores do marcador:**
   - Em execução, pausada ou bloqueada: **amarelo sempre**, mesmo atrasada. O **texto** fica vermelho quando já
     passou do prazo.
   - Concluída no prazo ou adiantada: **verde**.
   - Concluída com atraso: **vermelho**.
5. **Contador** embutido em cada marcador, mudando ao vivo.
6. **Textos auxiliares:**
   - Em andamento: quanto falta para atrasar, ou há quanto tempo está atrasada.
   - Concluída: se terminou adiantada, no prazo ou com atraso, e quanto.
7. **Clicar no marcador** escolhe a etapa:
   - os apontamentos novos ficam ligados a ela;
   - a lista mostra só os apontamentos dela;
   - clicar de novo tira a seleção e mostra todos.
8. **Celular:** barra fixa embaixo com a etapa escolhida e os botões. "Apontar" abre um formulário rápido que sobe
   de baixo (bottom sheet).
9. **Impacto:** o sistema pergunta "Este impacto pausa a OS?".
   - **Sim:** a **OS inteira** pausa, ou seja, todas as etapas em execução.
   - Quando o impacto é finalizado, a pausa sai sozinha.
   - A pergunta nova **substitui** a atual "bloqueia a OS?" (sem botão Bloquear novo).
   - A pausa começa na hora informada em "Quando ocorreu".
10. **Botão Pausar** (fora do impacto): pausa **só a etapa escolhida**, como hoje.
11. **Construção:** evoluir a tela do teste. Feita **antes** da Parte A do Portal/Comercial.
12. **Processo:**
    - usar implementador e um revisor/testador que percorra todos os usos possíveis;
    - testar todos os tamanhos de tela e deixar a interface agradável e prática em cada um.

## Regras do marcador (substituem a tabela de 04/12)
O ícone diz o estado, a cor diz o prazo, e o texto e o contador dizem o tempo. A cor nunca aparece sozinha.

| Situação | Cor | Ícone | Contador | Texto |
|---|---|---|---|---|
| Não iniciada, antes do início planejado | cinza | relógio | `em 5h` | "Começa em 5h" |
| Não iniciada, depois do início planejado | cinza | relógio | `+40 min` (vermelho) | vermelho: "Deveria ter começado há 40 min" |
| Em execução, no prazo | amarelo | play | `−3h40` | "Em andamento · faltam 3h40 para atrasar" |
| Em execução, atrasada | amarelo | play | `+2h10` (vermelho) | vermelho: "Em andamento · atrasada há 2h10" |
| Pausada ou bloqueada | amarelo | pausa ou cadeado | mesma regra | "Pausada há 25 min · faltam …" ou, em vermelho, "· atrasada há …" |
| Concluída adiantada ou no prazo | verde | check | `35 min ↑` ou `no prazo` | verde: "Concluída 35 min adiantada" ou "Concluída no prazo" (diferença abaixo de 1 min) |
| Concluída com atraso | vermelho | check | `+1h20` | vermelho: "Concluída com 1h20 de atraso" |
| Dispensada ou cancelada | cinza tracejado | traço | `—` | "Dispensada" ou "Cancelada" |
| Sem horário planejado | cinza | relógio | nenhum | "Sem horário planejado" |

- **Durações:** "menos de 1 min", "40 min", "2h10"; acima de 24 h, "1d 3h". Esta é a função `span` de hoje.
- **Contador:** uma pílula presa à base do marcador, em fonte mono. A cor da pílula segue o prazo: vermelha quando
  está atrasada, amarela no prazo, verde quando concluída sem atraso, cinza antes de começar. Ela se atualiza a cada
  segundo, com o relógio sincronizado com o servidor, como hoje.
- **Linha que liga os marcadores:** fica preenchida, na cor da marca (teal), até a última etapa concluída na
  sequência. Não usa verde, para não passar uma linha verde por cima de uma etapa atrasada.
- **Legenda:** fica abaixo da linha do tempo e acrescenta "Concluída com atraso" e "Texto vermelho = atrasada".

### OS sem fluxo (3 pontos)
A OS sem fluxo tem uma etapa única. Os três pontos são derivados dela:
- **Início:**
  - antes de começar, segue a linha "Não iniciada" da tabela;
  - depois de começar, fica verde com check e o texto "Iniciada 08:12", sem cor de prazo.
- **Execução:** segue as regras de em execução, pausada ou bloqueada. Antes do início, fica cinza com o texto
  "Aguardando início". Depois de concluída, fica verde com o texto "Executada em 6h20", que é o tempo efetivo.
- **Fim:**
  - antes de concluir, fica cinza com o texto "Prazo 11/12 00:00";
  - depois de concluir, segue as linhas "Concluída" da tabela, contra o prazo da OS.
- **Clique:** clicar em qualquer um dos três escolhe a etapa única, então os apontamentos se comportam como numa OS
  de 1 etapa.

## Tela por tamanho
Os tamanhos seguem os breakpoints que já existem em `app/sonar.css`. A regra do celular vale abaixo de 760 px.

### Celular (até 759 px)
- **Ordem da tela:**
  1. cabeçalho com o seletor "Trocar OS" (a lista de OS sai do topo e vira um seletor que abre a lista em tela
     cheia);
  2. título e fatos da OS (prazo e tempo efetivo);
  3. linha do tempo **vertical**;
  4. lista de apontamentos;
  5. cronômetros e horários;
  6. régua detalhada (recolhida).
- **Barra fixa embaixo** (`position: sticky/fixed`, respeitando a área segura do iPhone):
  - linha 1: marcador pequeno, "Etapa N · Nome" e o contador;
  - linha 2: botões grandes, com toque de pelo menos 44 px:
    - **Apontar** (botão principal);
    - **Impacto**;
    - um botão que muda com o estado da etapa: **Iniciar** se não iniciada, **Pausar** se em execução, **Retomar**
      se pausada ou bloqueada.
  - **Finalizar etapa** e **Dispensar** ficam no botão "⋯" da linha 1.
  - **Sem etapa escolhida** em OS com várias etapas: a linha 1 diz "Sem etapa · escolha na linha do tempo". Apontar
    e Impacto abrem o formulário com o campo Etapa já preenchido com a etapa ativa, ou com a primeira não iniciada
    se não houver ativa. Todo apontamento continua ligado a uma etapa, porque `occurrences.os_step_id` é obrigatório.
  - **OS concluída ou cancelada:** a barra mostra só "Apontamento tardio" (o comportamento de hoje).
  - **Usuário sem permissão de executar:** a barra não aparece.
- **Formulário rápido** (bottom sheet):
  - já vem preenchido com o tipo, a hora atual ("Quando ocorreu") e a etapa;
  - o campo Descrição fica em foco;
  - categoria e severidade ficam visíveis só quando o tipo pede;
  - tem um botão grande "Salvar";
  - fecha ao arrastar para baixo ou com Esc.
- Os marcadores e as linhas da lista têm toque de pelo menos 44 px. A página nunca rola para o lado, mesmo com 320 px.

### Tablet (760 a 1279 px) e computador (1280 px ou mais)
- A linha do tempo é **horizontal**.
  - Quando não cabe, quebra em fileiras: com 8 etapas no tablet, ficam 2 fileiras de 4, e a linha volta pela borda.
    Não há rolagem lateral, e o nome da etapa quebra em várias linhas sem cortar.
  - Abaixo de 130 px por etapa, a linha do tempo vira vertical, como já faz hoje.
- **Faixa de ações** logo abaixo da linha do tempo: "Apontando · Etapa N · Nome", o texto de prazo e os botões
  Apontar, Impacto, Pausar ou Retomar ou Iniciar, e Finalizar etapa. Ela substitui o quadro "Apontando" atual.
- **Computador:** lista de OS à esquerda, centro com a linha do tempo, ações e apontamentos, e o painel escuro com os
  cronômetros à direita.

## Impacto que pausa a OS
- **A pergunta:** o diálogo de impacto pergunta "Este impacto pausa a OS?" (Sim/Não).
  - **Ela substitui a pergunta atual "Este impacto bloqueia a OS?"** (decisão do usuário, 08/12). O impacto deixa de
    pôr a etapa em "bloqueada". Não entra um botão "Bloquear" novo: uma etapa não iniciada simplesmente não é
    iniciada, e os impedimentos de equipamento continuam travando o Iniciar. Os impactos com bloqueio que já estão
    abertos no teste seguem como hoje até serem resolvidos (solução e depois Retomar).
  - A pergunta aparece quando há pelo menos uma etapa em execução **ou** quando a OS já está pausada por outro impacto
    (aí o novo impacto se junta à pausa). *(Decisão do construtor.)*
  - Nos outros casos, o impacto é registrado sem pausar.
- **Sim:** todas as etapas da OS **em execução** passam para **pausada**.
  - O motivo da pausa é "Impacto: <categoria>". A categoria passa a ser obrigatória quando o impacto pausa.
  - Etapas já pausadas ou bloqueadas não mudam.
  - O sistema guarda **quais etapas este impacto pausou**.
  - Tudo acontece numa única operação no servidor: ou tudo acontece, ou nada.
- **Quando a pausa começa:** na hora informada em "Quando ocorreu" (decisão do usuário, 08/12). Assim, Pausa e
  Impacto batem nos totais.
  - Para cada etapa, a pausa começa na hora informada ou no início do trecho de execução atual dela, o que for mais
    tarde. *(Decisão do construtor: nunca muda um trecho já fechado.)*
  - A hora não pode ser no futuro, como hoje.
- **Aviso na tela:**
  - no topo da OS aparece "OS pausada por impacto · <categoria> · desde 10:42" e o botão **Finalizar impacto**;
  - com dois ou mais impactos que pausam abertos, o aviso lista cada um com o seu botão Finalizar;
  - no celular, a barra fixa mostra **Finalizar impacto** no lugar de Pausar/Retomar.
- **Finalizar impacto:** registra o fim do impacto com a **hora atual** e um texto de solução opcional.
  - Vale só para impactos que pausam. O impacto que não pausa continua com "Registrar solução", texto obrigatório,
    como hoje. *(Decisão do construtor.)*
  - **A pausa é da OS, não de cada impacto:** enquanto houver qualquer impacto que pausa aberto, as etapas seguem
    pausadas. Quando o **último** termina, na mesma operação, o sistema retoma todas as etapas que algum desses
    impactos pausou e que ainda estão pausadas. *(Decisão do construtor.)*
  - Uma etapa que alguém finalizou ou dispensou enquanto isso não é mexida. Finalizar uma etapa pausada por impacto
    continua permitido, como hoje.
  - Se uma regra de hoje impedir a retomada, a etapa fica pausada e a tela diz por quê. Exemplos: impedimento de
    equipamento ou bloqueio antigo aberto.
- **Enquanto um impacto que pausa a OS estiver aberto,** Iniciar e Retomar ficam bloqueados para todos, sem exceção,
  com a mensagem "OS pausada por impacto: finalize o impacto para retomar". *(Decisão do construtor.)*
- **Impacto que não pausa:** funciona como hoje (só registra). O fim pode ficar em aberto.
- **Contagem de tempo:** a pausa por impacto conta como **Pausa** na régua e nos totais. O total "Impacto" continua
  vindo do início e do fim do impacto.
- **Histórico:** mostra "Etapa X pausada por impacto" e "Etapa X retomada ao finalizar o impacto".

## Fora do escopo
- Fotos e anexos em apontamentos.
- O Painel de OS (réguas compactas).
- Produção. Esta entrega vai para o teste. A produção vem depois da validação do usuário, junto com a Parte P.

## Construção
- **Abordagens consideradas:**
  1. **Evoluir a tela do teste (escolhida):** reaproveita `StepTimeline`, `lib/step-marker.ts`, `execution.tsx` e os
     testes. É a de menor risco.
  2. **Tela nova só para celular:** duas telas para manter, e o comportamento pode divergir entre elas.
- **Regra do marcador:** continua numa função pura em `lib/step-marker.ts`, com testes unitários de todas as linhas
  da tabela, incluindo os 3 pontos da OS sem fluxo.
- **Impacto que pausa:**
  - regra no servidor (`lib/operation.ts`, `ops/note` e `ops/resolve`), com testes em `tests/execution.test.ts`;
  - migração nova (0038) só se for preciso guardar o vínculo entre o impacto e as etapas que ele pausou.
- **Verificação visual:** um revisor/testador percorre os cenários no app local, com Playwright, nas larguras 320,
  360, 390, 414, 768, 820, 1024, 1180, 1280, 1440 e 1920 px. Ele confere:
  - que não há rolagem lateral, texto cortado ou elementos sobrepostos;
  - que os toques têm pelo menos 44 px no celular;
  - que a barra fixa não cobre o conteúdo final da página.
- **Cenários de uso que o testador percorre:**
  - OS com 1, 5 e 8 etapas, e OS sem fluxo;
  - todos os estados da tabela;
  - selecionar e desmarcar uma etapa;
  - apontar com e sem etapa escolhida;
  - impacto que pausa e que não pausa, impacto com hora no passado, dois impactos que pausam abertos, e finalizar um
    e depois o outro;
  - pausar e retomar uma etapa;
  - finalizar a etapa;
  - apontamento tardio;
  - usuário sem permissão;
  - OS concluída e OS cancelada.

## Deixado ao construtor
- Nomes de campos e colunas.
- Como guardar o vínculo entre o impacto e as etapas pausadas.
- A animação do bottom sheet.
- O texto exato das mensagens de erro, seguindo o tom das mensagens existentes.
