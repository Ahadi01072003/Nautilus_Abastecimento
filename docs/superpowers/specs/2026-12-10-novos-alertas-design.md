# Notificações · ajuste: equipamento bloqueado, etapa/OS em atraso e impacto apontado

Desenho de 10/12/2026, aprovado pelo usuário em 10/12 (09h50 BRT), com as quatro respostas dos cartões. Carga inicial (7.5): "sim, sem os `SIM-`", feita no teste em 10/12.

## 1. Para quem e por quê

Pedido do usuário (10/12/2026, 09h24 BRT), depois da Entrega 4:

- Manutenção: "Equipamento bloqueado".
- OS: "Etapa X da OS 24321 entrou em atraso" (a OS, quando não tem etapas; a etapa, quando tem).
- OS: "Impacto apontado na OS 13422".

Hoje o Planejamento e a Operação só descobrem um bloqueio de equipamento quando tentam reservar o equipamento, e só veem uma etapa atrasada se abrirem a OS. O impacto que não pausa a OS não avisa ninguém.

## 2. Objetivos

- Três tipos novos no catálogo da Entrega 3, com pop-up, sino, padrão por perfil e ajuste por pessoa, como os outros.
- O atraso usa a mesma regra que a linha do tempo da OS já mostra em vermelho ("atrasada há…").
- Nenhum aviso repetido do mesmo fato para a mesma pessoa.

## 3. Não objetivos

- Aviso de ocorrência e de bloqueio de etapa (o `bloqueio` do apontamento).
- Mudar os avisos que já existem: `nc_critica`, `corretiva_aberta`, `os_impacto` (impacto que pausa a OS) e os de documento continuam como estão.
- E-mail ou outro canal fora do sistema.

## 4. Anti-objetivos (seria fracasso mesmo funcionando)

- Rajada de avisos à meia-noite ou na estreia (todas as etapas antigas do teste "entrando em atraso" de uma vez).
- Dois pop-ups do mesmo fato (por exemplo, NC crítica e equipamento bloqueado para a mesma pessoa).
- O aviso atrasar ou derrubar a ação de quem bloqueia ou aponta (o ponto de salvamento da Entrega 3 continua valendo).
- A checagem de atraso deixar o sino lento.

## 5. Decisões do usuário

Cartões de 10/12/2026, entre 09h46 e 09h48 (BRT):

1. **Equipamento bloqueado (decidido):** bloqueio manual (Condição técnica) e bloqueio da Manutenção com parada. A NC crítica continua com o aviso dela. Incluída a preventiva com parada, que gera o mesmo impedimento da corretiva (avisado ao usuário).
2. **Atraso (decidido):** passou do fim planejado sem concluir. Um aviso por etapa; na OS sem etapas (atividade livre, etapa única), o aviso é da OS.
3. **Impacto apontado (decidido, por escrito: "todo o impacto apontado"):** todo impacto apontado gera o aviso, inclusive o que pausa a OS. O "OS pausada por impacto" continua como está (crítico, repete para Planejamento e Gestão); quem recebe os dois tipos ganha só o crítico no impacto que pausa (um pop-up por fato). Leitura avisada ao usuário.
4. **Repetição (decidido):** nenhum dos três repete de hora em hora.

## 6. Abordagens consideradas (para a checagem do atraso)

O atraso não nasce de uma ação de alguém: é a passagem do tempo. É preciso alguém olhar.

- **A. Checagem curta pegando carona na consulta do sino (recomendada).** A cada consulta do sino, no `after()`, uma checagem leve roda no máximo uma vez a cada 5 minutos por instância, com trava consultiva (quem não pega sai na hora), como a rotina das 08h. O cron diário também chama. Precisão de 5 minutos enquanto alguém usa o sistema; sem ninguém, o aviso sai na próxima abertura. Funciona igual no teste e na produção.
- **B. Só na rotina das 08h.** Simples, mas o atraso de uma OS com hora (agendada pelo Comercial) só apareceria no dia seguinte.
- **C. Cron de minuto na Vercel.** Depende do plano da Vercel e não roda no teste.

## 7. Desenho

### 7.1 Catálogo

| Tipo | Rótulo | Módulo | Gravidade | Repete | Padrão por perfil |
|---|---|---|---|---|---|
| `equipamento_bloqueado` | Equipamento bloqueado | Manutenção | atenção | não | Gestão, Planejamento, Operação |
| `os_atraso` | Etapa ou OS em atraso | OS | atenção | não | Gestão, Planejamento, Operação |
| `os_impacto_apontado` | Impacto apontado na OS | OS | atenção | não | Gestão, Planejamento |

- Ordem no cadastro: o bloqueado logo antes de "Equipamento liberado" (fica "bloqueado, liberado"); o atraso e o impacto apontado logo depois de "Impacto que pausa a OS".
- A Manutenção não recebe o bloqueado por padrão: ela é quem bloqueia (o autor nunca recebe o pop-up) e já recebe "Corretiva aberta". O gestor liga para quem quiser no cadastro.

### 7.2 Equipamento bloqueado

- **Quando:** ao abrir um impedimento manual (`condition/open`) e ao parar o equipamento por manutenção (`stopEquipment` em `lib/maintenance.ts`: corretiva com parada pela tela, corretiva aberta pelo checklist ou pela NC comum com parada, e preventiva com parada). A NC crítica (`kind='nc_critica'`) não emite este aviso.
- **Texto:** título "EMP-03 bloqueado"; detalhe com as OS lançadas afetadas primeiro (para não serem cortadas), depois o motivo e quem bloqueou: "Afeta OS 024321 (Içamento) e mais 1 · Em manutenção corretiva: vazamento · por Ana". As etapas afetadas vêm da mesma consulta da tela de Condição técnica (reservas ainda não liberadas que terminam no futuro).
- **Destino:** igual ao da NC crítica (Corretivas, Painel da operação ou Painel, o primeiro que a pessoa abre).
- **Duplicidade:** chave `equipamento_bloqueado:<impedimento>`. O "Equipamento liberado" que já existe fecha o ciclo.
- **Um pop-up por fato:** na corretiva com parada, quem também recebe "Corretiva aberta" (que já diz "equipamento parado", caso da Gestão) fica só com ela. Na preventiva com parada e no bloqueio manual, a Gestão recebe o bloqueado.

### 7.3 Etapa ou OS em atraso

- **Regra:** etapa com fim planejado (`plan_steps.planned_end`) no passado e situação `nao_iniciada`, `em_execucao`, `pausada` ou `bloqueada`, de OS `programada` ou `em_andamento`, origem `planejada`. Concluída, dispensada e cancelada nunca atrasam. Com o planejamento por dia, o fim é a 00h do dia seguinte ao último dia previsto.
- **OS sem etapas** (atividade livre: uma etapa só, que mede contra o prazo da OS): "OS 024321 em atraso".
- **Texto:** título "Etapa “Içamento” da OS 024321 em atraso"; detalhe "Título · SIGLA · previsto até 12/12 · não iniciada" (ou "em execução", "pausada", "bloqueada").
- **Destino:** a OS (`op-os` ou `plan-os`, o primeiro que a pessoa abre), com o id da OS.
- **Duplicidade:** chave `os_atraso:<etapa>:<fim planejado>`. Se a OS for revista e o novo fim também vencer, sai um aviso novo; se nada mudar, nunca repete.
- **Estreia e rajada:** atraso com mais de 24 h quando a checagem o encontra pela primeira vez não avisa (fica marcado como visto). Assim a primeira checagem depois do deploy não despeja as etapas antigas do teste (em 10/12 eram 23 etapas atrasadas em 20 OS, a mais antiga desde 27/10; o Painel central continua mostrando).
- **Leveza:** a consulta usa índice e corta em 50 etapas por rodada; as que sobrarem saem na próxima.

### 7.4 Impacto apontado na OS

- **Quando:** todo apontamento de `impacto` pela Operação (`ops/note`), pause ou não a OS. O registro de atividade realizada (passado, `lib/realized.ts`) não avisa. Ocorrência e bloqueio de etapa não avisam.
- **Um pop-up por fato:** no impacto que pausa a OS saem os dois avisos (`os_impacto` e este), mas quem receberia os dois fica só com o `os_impacto`. Como fazer (lista de excluídos no `emitAlert` ou outra forma) é do construtor.
- **Texto:** título "Impacto apontado na OS 013422"; detalhe "Título · SIGLA · Categoria: descrição" (sem categoria, só a descrição), com "em aberto" quando não tem fim e "pausou a OS" quando pausa.
- **Destino:** a OS.
- **Duplicidade:** chave `os_impacto_apontado:<ocorrência>`.

### 7.5 Carga inicial das pendências abertas (decidido: sem os `SIM-`; feita no teste em 10/12)

O usuário esperava pop-up para o que o Painel central mostra. O sino só registra fatos novos; a simulação e as pendências anteriores à 0041 nunca geraram aviso. Contagem no teste em 10/12: 7 equipamentos impedidos por NC crítica (4 reais, 3 `SIM-`), 3 corretivas `SIM-` em andamento, 1 solicitação de abastecimento pendente e 1 reposição aberta (estoque mínimo). Opções no cartão: nada (só daqui para frente), carga inicial sem os `SIM-` (6 avisos, recomendada) ou carga com tudo (12 avisos; os `SIM-` repetiriam de hora em hora sem fim). Se aprovada, é um passo único no teste depois da publicação, com os mesmos textos dos avisos normais.

### 7.6 Dados

- Migração `0043` (nome do construtor): acrescenta os três tipos aos padrões de perfil (`alert_profile_defaults`) e às listas personalizadas de quem tem esses perfis, como a 0042 fez. Se a marca de etapas atrasadas já vistas precisar de tabela própria (como `alert_preventive_seen`), entra aqui também.
- Nenhuma mudança nas tabelas da OS ou da Manutenção.

## 8. O que fica para o construtor

- Nomes de tipos, funções e da tabela de vistos; a ordem exata no catálogo.
- O intervalo da checagem (5 minutos é o alvo) e o corte por rodada.
- O formato do detalhe, dentro dos 240 caracteres do aviso.

## 9. Restrições e riscos

- A checagem de atraso roda no `after()` do sino: nunca segura a resposta. Falha vai para o log com freio, como a rotina das 08h.
- Produção: migração antes do código, depois da 0042.

## 10. Testes e entrega

- **Testes:** cada gatilho emite uma vez e com o texto certo; NC crítica não emite bloqueado; impacto que pausa emite os dois tipos, mas quem tem os dois recebe só o crítico; atividade realizada não emite; atraso nas bordas (fim exatamente agora, dia em Brasília, etapa concluída um minuto depois do fim, OS revista, estreia com atraso antigo); padrão por perfil e listas personalizadas na migração; checagem concorrente (duas instâncias) emite uma vez.
- **Telas:** o cadastro "Notificações por perfil" com os três tipos novos e um pop-up de cada, em 320, 390, 820 e 1280.
- **Execução:** um agente implementador e um agente revisor que testa, revisa e confere as telas, contestando um ao outro e o pedido. Publicação no teste com o ok do usuário (migração, push e merge); depois a thread atualiza `.claude/memoria/` e o contexto geral.
