# Digest de requisitos: Gestão de berço, portal do cliente, contratos e agendamento terrestre

Fonte: PDF "Gestão de berço, portal do cliente, contratos e agendamento terrestre" (44 páginas, datado de 4/12/2026), extraído em `prompt.txt`.

## 0. Como ler este digest

O brief tem 4 partes, e elas **não são totalmente consistentes entre si**. Toda afirmação abaixo leva a sigla da parte de onde veio:

| Sigla | Parte do brief | Páginas | Natureza |
|---|---|---|---|
| **[A]** | "Análise e correções" | 1–8 | Diagnóstico de 4 relatórios reais, as 9 peças acrescentadas, checklist v3, benchmarks, respostas do usuário e pendências |
| **[PT §n]** | "Prompt técnico" (os 4 módulos, marítimo + terrestre) | 9–23 | Especificação completa, seções 1–8 |
| **[PS §n]** | "Prompt do site" (portal do cliente, front-end) | 24–31 | Só o fluxo marítimo; terrestre atrás de feature flag. Seções 1–7 |
| **[PN §n]** | "Prompt do Nautilus (marítimo)" (back-end) | 32–44 | Só o marítimo. Seções 1–8. É o documento mais recente e mais detalhado em estados |

- Itens entre `[colchetes]` no brief são **premissas a confirmar**. Aqui aparecem marcados como **[premissa]**.
- Quando PT e PN divergem, as duas versões estão registradas e a divergência está listada na seção 13.
- O brief não traz nenhum exemplo numérico de cálculo de preço (ver seção 7).

---

## 1. Visão geral e objetivos

### 1.1 Contexto
- Empresa: **OceanPact**, que opera uma base logística **[premissa: em São João da Barra (RJ)]** [PT §1, PN §1].
- O sistema hospedeiro é o **Nautilus**, que já cobre planejamento, operação e manutenção. Os módulos novos nascem dentro dele [PT §1].
- O **Smart-Insp** faz hoje inspeções e agendamentos terrestres. Serviu só como referência: suas funções migram para o Nautilus, preservando o histórico e a numeração [A, PT §1, §7].
- Uma expansão da base vai receber embarcações para **carga, descarga, comissionamento e descomissionamento**, em **3 berços com operação 24 h** [PT §1].
- Cliente atual e de referência: **Equinor Operações**, com os projetos **Raia** e **Bacalhau** [PT §1, PN §1].

### 1.2 Objetivo declarado [PT §1]
Entregar **quatro módulos integrados** e o fluxo que os conecta:
1. Portal do Cliente.
2. Gestão de Berço e Agenda Marítima.
3. Contratos, Preços e Orçamento.
4. Agendamento Terrestre, que traz para o Nautilus o agendamento e a inspeção hoje feitos no Smart-Insp.

**Fluxo comum:** solicitação → orçamento prévio → proposta → aceite → OS → Boletim de Medição assinado [PT §1].
**Fluxo marítimo completo** [PN §1]: solicitação → reserva do berço → orçamento prévio → proposta oficial → aceite → OS → linha do tempo → BM assinado.

### 1.3 Princípios inegociáveis [PT §1; PN §1 repete 1, 2 e 4–9 com outra numeração]
1. A agenda de recursos é **única** (berços, equipamentos, equipes, portaria, áreas de pátio) e conversa com o módulo de **Manutenção**, lendo a disponibilidade de lá.
2. **Preço nunca é digitado do zero.** Vem do contrato ou da tabela. O ajuste exige motivo e aprovação do Responsável Comercial. O valor fica **congelado no aceite**.
3. **Nada se decide sozinho por enquanto.** O Responsável Comercial decide todo orçamento, ajuste, proposta e confirmação. Qualquer regra de aprovação automática existe como **parâmetro desligado**.
4. **Isolamento por cliente.** Ninguém vê dado de outro cliente. A agenda mostra só Disponível, Indisponível ou Sob consulta.
5. **Eventos de campo carimbados** (quem, quando, onde, evidência) são a prova do boletim.
6. **Controle bloqueia, não só registra.** Toda exceção exige aprovador e justificativa.
7. **Dado estruturado no lugar de texto livre:** projeto, referência do cliente, seriais e transportadora.
8. **Reaproveitar** o que o Nautilus já tem (ativos, manutenção, planejamento, cadastros) e criar só o que falta. Do Smart-Insp, absorver Filial, Ativo, Categoria, Inspeção e Agendamento.
9. Toda alteração em **preço, reserva, evento e boletim** grava usuário, hora, valor anterior e valor novo.

### 1.4 As nove peças acrescentadas ao fluxo original [A]
| # | Peça | Justificativa |
|---|---|---|
| 1 | Reserva provisória de berço, com prazo | Como o cliente só vê horários "confirmados", dois clientes podem pedir a mesma janela. O pedido precisa segurar o horário até o comercial decidir |
| 2 | Preço congelado no orçamento | Mudar o contrato depois do aceite não pode alterar uma OS em andamento. O BM compara com o preço congelado |
| 3 | Linha do tempo de eventos da escala | Chegada, atracação, início e fim de operação e desatracação provam a permanência a mais. Equivale ao Statement of Facts |
| 4 | Extra autorizado no momento do uso | O BM não pode ser a primeira vez que o cliente vê um recurso fora do planejado |
| 5 | Contestação por linha no BM | Hoje só existe "assina ou não assina". Falta ressalva por linha, prazo e BM complementar |
| 6 | Item de carga rastreável | O mesmo item (Part Number + serial) acompanha recebimento terrestre → pátio → navio, e o caminho inverso |
| 7 | Janela de tolerância e no-show no terrestre | O #334 chegou 2h06 antes. Sem regra, a fila é decidida na portaria |
| 8 | Bloqueios automáticos | O #328 entrou com extintor não conforme. O #27 liberou um item com validade vencida havia 63 dias |
| 9 | Agenda única de recursos, ligada à Manutenção | Um guindaste em manutenção não pode ser oferecido. Terrestre e marítimo disputam os mesmos equipamentos |

- O diagrama "Fluxo marítimo corrigido · 14 etapas, 1 decisão, 1 ramal de contestação" é citado, mas **as etapas não constam do texto extraído**. Ele cobre as peças 1–5. As peças 6–9 "ficam fora deste desenho" [A].

### 1.5 Evidência dos 4 relatórios reais (Smart-Insp) [A]
| Ag. | Tipo | Agendado → chegada | Espera após a portaria | Conferência | Achado |
|---|---|---|---|---|---|
| #169 | Recebimento | 09:00 → 08:46 (14 min antes) | 59 min | 42 min | Dois seriais no mesmo campo (RTE-XT-0002 e 2BR-1473672) |
| #27 | Expedição | 15:00 → 14:44 (16 min antes) | 46 min | 7 min | Cesta CBKA 209 com validade 25/05/2026, inspecionada em 27/07/2026 e marcada Conforme. "Identificador" = 01 em vez da placa LQY-5E75 |
| #334 | Expedição | 11:00 → 08:54 (2h06 antes) | 1h57 | 12 min | 10 itens em um registro, 5 seriais em texto livre. A descrição cita "eslinga", mas os campos de eslinga estão "não se aplica" |
| #328 | Recebimento | 09:00 → 09:51 (51 min depois) | 4h23 | 1 min | Extintor Não conforme com "entrada aprovada: Sim". Projeto, descrição e serial = N/A com quantidade 5 |

- A espera domina o ciclo (de 46 min a 4h23). A conferência leva de 1 a 42 min. **Nada registra a saída do veículo**, então o ciclo real não é medido.
- Conferência de 1 min para 5 itens sugere preenchimento posterior. O app deve **exigir foto por item e registrar a duração**.
- Ruído de texto livre: "Raia", "raia", "bacalhau"; transportadora e pessoa no mesmo campo; fornecedor MD Logistica com observação que cita Denmar; referências do cliente (MSL-OSS-1126-26, RT18030) perdidas em Observações.
- Volume estimado: **cerca de 4 a 5 agendamentos terrestres por dia** (a numeração pode incluir cancelados; **a confirmar**).

---

## 2. Atores e perfis

### 2.1 Perfis do cliente (portal) [PT §2, §3; PS §3; PN §8]
São quatro: **Solicitante, Aprovador, Financeiro e Leitor**. Ficam restritos ao próprio cliente, com login individual, MFA e **convite feito pelo comercial**.
- **O brief não diz o que cada perfil de cliente pode fazer** (quem envia a solicitação, quem aceita a proposta, quem assina o BM, quem contesta, quem aprova extras). Ver lacuna L1.
- Quem assina o BM pelo cliente: "o responsável pela embarcação (ou representante do cliente)" [PT §6, PN §6]. Quem aprova extras: "representante do cliente" [PT §6].
- O cliente vê apenas o próprio contrato [PT §5].

### 2.2 Perfis internos: duas listas diferentes

**Lista de PT §8 (RBAC):** Cliente Solicitante, Cliente Aprovador, Cliente Financeiro, Responsável Comercial (aprova, assina e decide), Comercial e Agendamento (prepara e opera), Contratos, Planejamento de Berço, Supervisor Operacional, Portaria e Inspetor, Manutenção e Administrador.

**Tabela de PN §8 (perfis internos):**
| Perfil | Pode |
|---|---|
| Responsável Comercial | Revisar e aprovar orçamento, emitir proposta, prorrogar reserva, resolver contestações, assinar boletim. Decide tudo; nada é automático |
| Planejador | Operar o Gantt e reacomodar reservas, **sem alterar preço** |
| Supervisor de campo | Registrar eventos, consumos e extras no ato |
| Manutenção | Criar bloqueios de berço e equipamento |
| Financeiro | Ler boletins assinados e pré-faturas |
| Administrador | Cadastros, contratos, tabelas e cláusulas |

**Atribuições espalhadas pelo texto:**
- **Responsável Comercial:** emite e assina a proposta oficial em PDF [PT §5]. Aprova todo ajuste. É o único que prorroga reserva. Libera reserva com motivo. Reacomoda por prioridade ou urgência. Confirma o agendamento terrestre [PT §7]. Assina o BM pela OceanPact. Resolve cada linha contestada. Recebe os avisos de reserva criada, a vencer, vencida e bloqueada.
- **Comercial:** convida usuários do cliente. Recebe o rascunho do orçamento com contagem do SLA [PT §5].
- **Contratos e Comercial:** "Só Contratos e Comercial editam preços e cláusulas" [PT §5]. Isso conflita com PN, que dá a função ao Administrador (L2).
- **Planejamento/Planejador:** usa o Gantt. "Arrastar para reacomodar (só o Responsável Comercial ou o Planejador)" [PN §3]. PT §4 diz "para o comercial e o planejamento".
- **Supervisor (OceanPact):** registra o extra no ato e o envia ao cliente [PT §6, PN §6]. Registra eventos.
- **Portaria e Inspetor:** leem o QR, conferem o pré-cadastro, aplicam o checklist de portaria e conferem item a item. O inspetor assina o fechamento [PT §7].
- **Motorista:** dá ciência no fechamento da jornada terrestre [PT §7]. Não é usuário do portal (LGPD).
- **Agência (marítima):** cadastrada na embarcação. "Cliente ou agência atualiza ETA e ETD no portal" [PT §4]. **Não se diz se a agência tem login** (L3).
- **Manutenção:** cria bloqueios. Equipamento com OS de manutenção aberta fica indisponível.
- **Financeiro (interno):** lê boletins assinados e pré-faturas.

---

## 3. Módulos e fases, em ordem

### 3.1 Módulos [PT §1]
| Módulo | Escopo |
|---|---|
| Portal do Cliente | Login com MFA por convite; início; solicitação marítima (assistente); solicitação terrestre; agenda de disponibilidade; minhas solicitações e OS com linha do tempo ao vivo; BM (conferir, assinar, contestar por linha); cadastros; documentos. É **projeto separado (o site)** que consome a API do Nautilus e não guarda regra de negócio [PS §1] |
| Gestão de Berço e Agenda Marítima | Gantt por berço; estados da reserva; reserva provisória; validações; conflitos; ETA revisado; bloqueios; agenda única de recursos; linha do tempo da escala; app de campo offline; indicadores [PT §4, PN §3] |
| Contratos, Preços e Orçamento | Hierarquia de 3 níveis de preço; item de preço; cláusulas executáveis; estados do contrato; orçamento prévio; motor de cálculo; fluxo comercial; proposta oficial [PT §5, PN §4–5] |
| OS, linha do tempo e BM | OS com plano de atividades; extras autorizados; encerramento; BM; assinatura; contestação; pré-fatura ao ERP [PT §6, PN §5–6] |
| Agendamento Terrestre e inspeção | Solicitação; slots com capacidade; tolerância e no-show; jornada da carreta; checklist v3; eventos de tempo; cobrança; custódia ligada à OS marítima [PT §7] |

### 3.2 Fases: três planos diferentes

**PT §8 (sistema inteiro).** Marítimo primeiro, terrestre só depois:
| Fase | Entregas | Pronto quando |
|---|---|---|
| 1. Fundação | Cadastros, perfis, contratos, tabelas de preço, cláusulas com parâmetros, agenda única de recursos ligada à Manutenção | Um contrato calcula preço de ponta a ponta com dados de teste |
| 2. Marítimo | Portal, agenda de berço com reserva provisória, orçamento prévio, proposta e aceite, OS | Um pedido vira OS com preço congelado |
| 3. Fechamento | Linha do tempo, extras autorizados, BM com assinatura, contestação e pré-fatura ao ERP | Uma OS gera BM assinado e pré-fatura |
| 4. Terrestre | Migração do agendamento e da inspeção do Smart-Insp, solicitação pelo portal, slots com capacidade, tolerância, portaria com bloqueios, checklist v3, saída do veículo, custódia | Um caminhão percorre a jornada completa e o ciclo é medido |
| 5. Integrações e otimização | AIS, painéis, sugestão automática de janela | Indicadores publicados |

**PN §8 (back-end marítimo):**
| Fase | Entregas | Pronto quando |
|---|---|---|
| M1 Fundação | Cadastros, clientes, usuários, perfis, auditoria, projetos, embarcações, isolamento por cliente | Dois clientes cadastrados sem vazamento entre eles |
| M2 Berço, contrato e orçamento | Berços, agenda única, validações, reserva provisória, contratos, tabelas, motor de cálculo e orçamento prévio | Uma solicitação cria reserva e orçamento correto |
| M3 Proposta, aceite e OS | Proposta oficial, assinatura, aceite, congelamento e OS, mais a API do portal | O site aceita uma proposta e a OS é criada |
| M4 Operação e fechamento | Linha do tempo, extras, encerramento, boletim, contestação e pré-fatura | Um boletim é assinado e outro é contestado e resolvido |

O terrestre (com migração do Smart-Insp) e as integrações de otimização (AIS, painéis, sugestão de janela) ficam para fases posteriores.

**PS §7 (site):**
| Etapa | Entregas | Pronto quando |
|---|---|---|
| S1 Fundação | Login com MFA, layout, mock da API e agenda | Um usuário entra e vê a agenda do mock |
| S2 Solicitação | Assistente, minhas solicitações e reserva provisória | Um pedido cria a reserva e mostra o prazo |
| S3 Proposta | Proposta oficial, aceite e recusa | O aceite confirma a reserva |
| S4 Operação | OS ao vivo e extras | A linha do tempo atualiza sozinha |
| S5 Fechamento | Boletim, contestação por linha e documentos | Um boletim é assinado e outro é contestado |
| S6 Implantação | Endurecimento, testes de ponta a ponta e publicação | Homologação aprovada e produção no ar |

### 3.3 Fora do escopo
- PT §8: emitir nota fiscal, Porto Sem Papel, credenciamento ISPS, otimização matemática de berços (fase 5) e tratamento fiscal complexo.
- PN §8: agendamento terrestre, emissão de NF, Porto Sem Papel, DUV, ISPS, **pagamento online**, otimização automática de janelas e integração AIS.
- PS §1: terrestre (rota e menu atrás de feature flag desligada).

### 3.4 Ordens de trabalho pedidas ao implementador
- PT: (1) listar as premissas abertas e implementar cada uma atrás de configuração; (2) modelo de dados e migrações sem quebrar o Nautilus; (3) regras com testes dos critérios de aceite; (4) telas na ordem das fases; (5) dados fictícios: 3 berços, 3 tabelas (recorrente, padrão, balcão), 1 cliente recorrente e 1 novo; (6) documentar decisões e pendências.
- PN: (1) mapear o que o Nautilus já tem e o que reaproveitar; (2) premissas como parâmetros; (3) **publicar o OpenAPI 3.1 antes de codificar os endpoints**; (4) M1–M4 com testes; (5) documentar.
- PS: (1) premissas em configuração; (2) gerar o OpenAPI 3.1 e um mock com 2 clientes, 3 berços, 4 embarcações e uma solicitação em cada estado; (3) telas por etapa; (4) testes; (5) documentar.

---

## 4. Entidades e campos

Regras gerais [PT §2, PN §2]:
- Toda entidade tem `id`, `criado_em`, `criado_por`, `atualizado_em` e **histórico de alteração**.
- Todo dado do cliente carrega `cliente_id`.
- O brief **não indica obrigatoriedade campo a campo**. Onde aparece "obrigatório" ou um condicional, está registrado. O resto deve ser tratado como não especificado.
- O brief também quase não dá unidades. As que existem estão anotadas.

| Entidade | Campos (do brief) | Obrigatoriedade, unidades e regras | Fonte |
|---|---|---|---|
| **Cliente** | razão social, CNPJ, status de cadastro, contatos, tabela de preço padrão | Cliente novo só opera após o cadastro aprovado. Os valores do status de cadastro não são definidos | PT §2, PN §2 |
| **Usuário do cliente** | perfil (Solicitante, Aprovador, Financeiro, Leitor), MFA | MFA obrigatório. Convite pelo comercial | PT §2 |
| **Projeto** | cliente, nome (ex.: Raia, Bacalhau), centro de custo, referência do cliente | Lista fechada, nunca texto livre | PT §2 |
| **Contrato** | cliente, número, vigência, moeda (reais), índice e data-base de reajuste, condição de pagamento, status, contrato-pai | Aditivos são versões ligadas ao contrato-pai. Índice e data-base: **[PREENCHER]** | PT §2, §5; PN §1 |
| **Condições gerais** (aceite) | — | Citadas como alternativa ao contrato para cliente novo ("contrato vigente ou condições gerais aceitas"). **Não modeladas** | PT §4, §5 |
| **Tabela de preço / Item de preço** | serviço, unidade, valor, mínimo, fração, multiplicadores por faixa horária, faixas por permanência, vigência; também mobilização, standby, reajuste [PT §5] | Níveis: contrato do cliente, padrão e Preço de Balcão (tabela OceanPact). Unidades: hora, dia, metro linear por hora, movimento, tonelada, equipamento por hora. Fração: "hora ou fração". Moeda: R$ | PT §2, §5 |
| **Cláusula** | texto jurídico versionado; parâmetros executáveis | O motor lê só os parâmetros e nunca interpreta o texto. Mudar um parâmetro cria nova versão e não altera orçamentos já aceitos | PT §5, PN §4 |
| **Serviço (catálogo)** | código, nome, tipo (marítimo, terrestre, recurso), exige berço, exige recurso, atividades-padrão | Cada cliente só vê serviços com preço. Tipos marítimos: carga, descarga, comissionamento, descomissionamento, suprimento, outros | PT §2, §3 |
| **Berço** | nome, comprimento útil, calado máximo, equipamentos fixos, utilidades, status | 3 berços, 24 h. Unidades não indicadas (presumivelmente metros) | PT §2 |
| **Bloqueio de berço** | motivo, período | Motivos citados: manutenção do berço, clima, obras da expansão, equipamento com OS de manutenção aberta | PT §2, §4 |
| **Embarcação** | nome, IMO, MMSI, bandeira, LOA, boca, calado, tipo, agência, documentos com validade | Reutilizada entre solicitações. O cadastro no assistente pede nome, IMO, LOA, boca, calado, tipo e agência | PT §2, §3 |
| **Documento da embarcação** | validade | Precisa estar válido "na janela pedida". Tipos de documento não definidos | PN §3 |
| **Solicitação de serviço** | cliente, projeto, embarcação **ou** transportadora, serviços, ETA e ETD, recursos pedidos, finalidade, pré-aviso de carga, referência do cliente (PO, OSS, RT), status, resultado das validações | Marítima e terrestre. Referências em campos próprios. Cada validação gravada como aprovada, reprovada com motivo ou alerta | PT §2, PN §2, §3 |
| **Recurso pedido** (na solicitação) | equipamento, horas estimadas, finalidade | Do assistente, etapa 4 | PT §3 |
| **Pré-aviso de carga (linha)** | Part Number, descrição, quantidade, peso, dimensões; no terrestre também necessidade de içamento | Unidades de peso e dimensão não definidas | PT §3, §7 |
| **Reserva** | recurso, início, fim, estado, expira_em, prorrogações, motivo de liberação | Restrição de exclusão por intervalo no banco. "Uma reserva por berço e janela; os recursos pedidos entram na mesma reserva" (PT §4), o que conflita com o campo "recurso" (L6) | PT §2, §4, PN §3 |
| **Registro de interesse** | — | Quem perde uma janela "pode registrar interesse" e é avisado se ela liberar. **Sem entidade nem endpoint** | PT §4, PN §3 |
| **Orçamento (prévio)** | solicitação, versão, linhas com preço congelado, origem do preço, cláusula aplicada, total, validade, status, motivo de ajuste, aprovador, premissas (permanência estimada, horas de guindaste) | Uso interno. Cada linha explica a origem do preço | PT §2, §5, PN §2, §4 |
| **Linha de orçamento** | serviço/recurso, quantidade ou horas estimadas, preço, origem (contrato/tabela), cláusula aplicada, sinal "fora do contrato" | Uma linha por serviço e recurso | PT §5, PN §4 |
| **Proposta oficial** | orçamento aprovado, número, PDF, validade, emitida por, aceite (quem, quando, assinatura); linhas, preços, cláusulas aplicáveis (cancelamento, no-show, extras, contestação), janela reservada, condições | Só existe como entidade em PN. Numerada. Cada revisão é uma versão nova | PN §2, §5; PT §5 |
| **OS** | orçamento aceito (PT) / proposta aceita (PN), plano de atividades, estado, recursos reservados, preços congelados | Criada no aceite | PT §2, PN §2, §5 |
| **Atividade da OS** | início e fim planejados, responsável, recursos, status, evidências | Status: não iniciada, em andamento, concluída, parada. Plano gerado de um modelo por tipo de serviço | PT §6 |
| **Evento da OS** | tipo, data e hora, origem, usuário, GPS, evidência (foto), causa e responsável em caso de parada | Não pode ser apagado; corrige-se com novo evento com motivo. Carimbo de hora do dispositivo e do servidor; X-Request-Id | PT §2, §4; PN §6 |
| **Consumo de recurso** | recurso, início e fim **ou** quantidade, autorização de extra | Alimenta o BM | PT §2 |
| **Autorização de extra** | item (recurso, horas ou quantidade), motivo, quem solicitou, quem autorizou, momento | Feita no ato | PT §2, PN §6 |
| **Boletim de Medição** | OS, versão, tipo (parcial, final, complementar), linhas previsto × realizado, assinaturas, hash | Imutável após assinado. Hash do PDF (PT) ou "do conteúdo" (PN) | PT §2, §6; PN §6 |
| **Linha de BM** | quantidade ou horas previstas e realizadas, preço congelado, valor, variação em R$ e em %, motivo e responsável pela variação, evidências, cálculo, sinal de extra não autorizado | — | PT §6, PN §6 |
| **Cabeçalho do BM** | OS, cliente, contrato, projeto, embarcação, berço, referências do cliente | Inclui também a linha do tempo com a duração de cada intervalo, consumos e evidências, totais versus orçamento aceito, prazo e forma de contestação | PT §6 |
| **Contestação** | boletim, linha, motivo, anexo, prazo, status, resolução | Resolução por linha: mantém, ajusta ou remove, sempre com motivo. Gera BM complementar | PT §2, PN §6 |
| **Pré-fatura** | — (campos não definidos) | Gerada do BM assinado (ou das linhas sem disputa) e enviada ao ERP com chave de idempotência | PT §6, PN §6 |
| **Agendamento terrestre** | cliente, projeto, tipo (Recebimento, Expedição, Coleta, Devolução, Outro), transportadora, motorista, veículo, janela de início e fim, pré-aviso de carga, documento fiscal, referência do cliente (OSS, RT, PO), recursos opcionais, status | Substitui o do Smart-Insp, mantendo numeração e histórico. Do Smart-Insp vêm: tipo de serviço, empresa, fornecedor, motorista, identificador, data e horário | PT §2, §7 |
| **Documento fiscal (terrestre)** | chave NF-e (44 dígitos) ou documento alternativo (romaneio ou RT) | No recebimento: chave da NF-e ou alternativo (em coleta e devolução sem NF). Na expedição: NF-e só na saída. Validada, com leitura de QR ou código de barras | A, PT §7 |
| **Item de carga** | Part Number, descrição, serial ou lote, validade, peso, dimensões, projeto, estado de custódia, endereço no pátio | Viaja entre terrestre, pátio e navio. Serial por unidade. Estados de custódia não definidos | PT §2, A |
| **Evento de custódia** | item, de, para, momento, responsável | Cadeia de custódia ligando à OS marítima | PT §2, §7 |
| **Motorista** | nome, CNH e validade, treinamentos | LGPD: base legal, retenção, mascaramento | PT §2, §8 |
| **Veículo** | placa, tipo, validade do extintor | Pré-cadastro reduz a portaria a uma confirmação. A placa substitui o "identificador" livre (caso #27) | PT §2, A |
| **Transportadora** | — | Estruturada, separada de pessoa (caso "EXPRESSO PREDILETO - Rafaela Nunes") | A, PT §1 |
| **Checklist de portaria** (etapa 0) | itens críticos: extintor, CNH, EPI, documento | Item crítico não conforme bloqueia; exceção só com aprovador e justificativa | A, PT §7 |
| **Inspeção / conferência por item** (checklist v3) | ver §6.6 | 3 níveis, bloco repetido por item | A, PT §7 |
| **RNC, quarentena, recusa** | — | Desfechos citados no resultado da inspeção, sem campos | PT §7 |
| **Slot terrestre** | duração [60 min], capacidade | Capacidade = mínimo entre portaria, docas/áreas, equipamentos e inspetores do turno | PT §7 |
| **Recursos da agenda única** | berços, equipamentos (guindastes, empilhadeiras, outros), equipes, portaria, áreas de pátio | Leem a disponibilidade da Manutenção | PT §1, §4 |
| **Tarefa do Responsável Comercial** | — | Pedido de prorrogação vira tarefa | PT §4 |
| **Calendário local** | feriados | Para os multiplicadores de horário | PT §5 |
| **Do Smart-Insp (absorver)** | Filial, Ativo, Categoria, Inspeção, Agendamento | Preservar histórico e numeração | PT §1 |

---

## 5. Máquinas de estado

### 5.1 Reserva [PT §4, PN §3, PS §4]
Estados (códigos PN): `provisoria`, `confirmada`, `em_uso`, `liberada`, `cancelada`, `expirada`, `no_show`.

| De | Para | Gatilho | Quem |
|---|---|---|---|
| (nenhum) | provisoria | Envio da solicitação marítima (só para cliente com cadastro aprovado e contrato vigente ou condições gerais aceitas) | Sistema |
| provisoria | confirmada | Aceite da proposta oficial, na **mesma transação** que congela o preço e cria a OS | Cliente (aceite) |
| provisoria | expirada | Fim do prazo (regra de tempo, não decisão) | Sistema (rotina idempotente) |
| provisoria | cancelada | Cancelamento pelo portal, ou liberação com motivo pelo Responsável Comercial. Sem penalidade | Cliente ou Resp. Comercial |
| provisoria | ? ("liberada") | Recusa da proposta: "a reserva é liberada e a janela volta" [PN §5]. O estado-alvo não é definido (L7) | Cliente |
| confirmada | em_uso | Não definido explicitamente; presumivelmente a atracação ou o início da OS (L7) | ? |
| em_uso | liberada | Não definido; presumivelmente a desatracação ou o encerramento (L7) | ? |
| confirmada | no_show | Não definido o critério marítimo (L8) | ? |
| confirmada | cancelada | Cancelamento após o aceite: vale a cláusula do contrato (multa vira linha do BM) | Cliente ou Resp. Comercial |

- **Prazo da provisória:** 48 h corridas a partir do envio. Se a janela começar antes disso, vence **[2 h]** antes do início da janela. Ao emitir a proposta, **o prazo passa a ser a validade da proposta**, definida pelo Resp. Comercial.
- **Prorrogação:** só o Resp. Comercial, com motivo, **[uma vez, por até 48 h]**. O cliente apenas pede (vira tarefa). A trilha guarda quem, quando e por quê.
- **Avisos:** 24 h e 4 h antes do vencimento, ao cliente e ao Resp. Comercial, por e-mail e portal, **enviados uma só vez**.
- **Ao vencer:** libera a janela e os recursos, avisa o cliente e o Resp. Comercial, e a solicitação volta para "Aguardando nova janela" [PT §4] (estado ausente da lista de PN, L9).
- **Marcação de reacomodação:** um bloqueio posterior (manutenção, clima, obra) sobre a reserva a marca e avisa o Resp. Comercial. **Nada muda sozinho.** É um sinal, não um estado.
- **Visibilidade:** o dono vê "Reservado, aguardando proposta" e o prazo. Os demais clientes veem "Indisponível". O comercial e o planejamento veem o cliente, o prazo restante e uma cor própria no Gantt.
- **Textos no portal [PS §4]:** provisoria → "Reservado, aguardando proposta"; confirmada → "Confirmado"; em_uso → "Em operação"; liberada → "Concluído"; expirada → "Prazo vencido"; no_show → "Não compareceu". **`cancelada` não tem texto na tabela do site** (L10).

### 5.2 Solicitação [PN §5, PS §4]
| Código | Texto no portal |
|---|---|
| enviada | Enviada, em análise |
| em_analise | Em análise pelo comercial |
| proposta_enviada | Proposta disponível |
| aceita | Aceita |
| recusada | Recusada |
| expirada | Expirada |
| cancelada | Cancelada |

- Transições **não especificadas**. Inferíveis: enviada → em_analise → proposta_enviada → aceita | recusada | expirada; cancelada a partir de qualquer estado antes do aceite.
- PT §4 cita o estado **"Aguardando nova janela"** após o vencimento da reserva, que não consta da lista (L9).
- Estado desconhecido no site: mostra "Em atualização" e gera log, sem quebrar a tela [PS §4].

### 5.3 Orçamento: duas versões incompatíveis
- **PT §5:** Rascunho → Em análise → Aprovado internamente → Enviado → Aceito | Recusado | Expirado. Aqui orçamento e proposta são o mesmo objeto.
- **PN §4:** `rascunho`, `em_revisao`, `aprovado`, `substituido`. Cada revisão cria uma versão nova. Aceite, recusa e expiração ficam na **Proposta**.
- Gatilhos: o rascunho é automático ao enviar a solicitação (sistema). Revisão e ajuste com motivo, e aprovação, pelo Resp. Comercial. Antes de aprovar, validação comercial de margem, conflito com a reserva e vigência do contrato.

### 5.4 Proposta oficial [PN §5]
Estados: `emitida`, `aceita`, `recusada`, `expirada`, `substituida`.
| De | Para | Gatilho | Quem |
|---|---|---|---|
| — | emitida | Emissão a partir de orçamento `aprovado` | Resp. Comercial |
| emitida | aceita | Aceite com assinatura eletrônica, se a reserva ainda estiver `provisoria` e no prazo | Cliente |
| emitida | (aceite recusado) | Reserva vencida: 409 com janelas alternativas | Sistema |
| emitida | recusada | Recusa com motivo. A reserva é liberada | Cliente |
| emitida | expirada | Fim da validade (implícito) | Sistema |
| emitida | substituida | Revisão gera nova versão. A anterior não pode ser aceita | Resp. Comercial |

- Aceite idempotente: a mesma Idempotency-Key devolve o mesmo resultado sem duplicar a OS.
- O site **não tem tabela de textos** para os estados da proposta (L10).

### 5.5 Contrato [PT §5]
Estados: Rascunho, Em negociação, Vigente, Suspenso, Encerrado. Aditivos versionados. Alertas de vencimento aos 90, 60 e 30 dias. As transições não são detalhadas. Sem contrato vigente (ou aceite das condições gerais) não se abre OS.

### 5.6 OS [PN §5]
Estados: `programada`, `em_execucao`, `paralisada`, `encerrada`, `cancelada`. As transições não são detalhadas; o mapeamento óbvio é parada → paralisada. Cancelamento ou no-show aplicam a cláusula e geram linha de multa no BM. Encerrar exige o checklist da R44. O site não traduz esses estados (L10).

### 5.7 Atividade da OS [PT §6]
Estados: não iniciada, em andamento, concluída, parada.

### 5.8 Boletim de Medição [PN §6, PS §4]
| Código | Texto no portal |
|---|---|
| rascunho | (não exibido no site) |
| aguardando_assinatura | Aguardando sua assinatura |
| assinado | Assinado |
| assinado_com_ressalva | Assinado com ressalva |
| em_disputa | Linhas em disputa |
| complementar_emitido | Boletim complementar emitido |

- Fluxo inferido: rascunho (gerado no encerramento) → aguardando_assinatura → assinado, ou → assinado_com_ressalva / em_disputa (contestação) → complementar_emitido quando a resolução gera o complementar. O original recebe **também** o estado `complementar_emitido` [PN §6].
- A diferença entre `assinado_com_ressalva` e `em_disputa` não está definida (L11).
- Imutável depois de assinado. Correção só por BM complementar.
- O prazo de contestação vem da cláusula **[PREENCHER]**.

### 5.9 Contestação
O status existe como campo, mas os valores não são listados. A resolução por linha é mantém, ajusta ou remove, sempre com motivo.

### 5.10 Agendamento terrestre [PT §7]
- **O brief não define a lista de status.** Há:
  - eventos de tempo: Agendado, chegada, entrada na portaria, início da conferência, fim da conferência, liberado e saída;
  - jornada: confirmado pelo Resp. Comercial (confirmação automática desligada) → lembrete na véspera → chegada/portaria → pátio/fila → conferência → resultado → movimentação/endereço → liberação e saída → fechamento;
  - estados da reserva reutilizados ("o agendamento terrestre reutiliza o mecanismo, com prazo próprio definido na fase 4").
- No-show é registrado ao fim da tolerância.

### 5.11 Resultado da inspeção terrestre [PT §7, A]
- Por item, quantidade: Conforme, Falta ou Excesso (calculados); Item trocado (manual).
- Resultado: aprovado, aprovado com ressalva ou reprovado, com RNC, quarentena ou recusa quando couber.
- Validade vencida força Reprovado ou Quarentena. Liberar exige exceção justificada com aprovador.
- O resultado geral é sugerido pelo pior item. Mudá-lo exige justificativa.

### 5.12 Item de carga e custódia
"Estado de custódia" existe, mas os valores não são definidos.

---

## 6. Regras de negócio

### 6.1 Agenda, berço e reserva
- **R1.** Agenda única para berços, equipamentos, equipes, portaria e áreas de pátio, compartilhada entre o terrestre e o marítimo. Impede reserva simultânea do mesmo recurso e lê a disponibilidade da Manutenção [PT §4, PN §3].
- **R2.** **Restrição de exclusão por intervalo no banco** (intervalo de tempo × recurso) **além** da checagem na aplicação. Dois pedidos no mesmo segundo nunca seguram o mesmo horário [PT §4, PN §3, §8].
- **R3.** Conflito de recurso **bloqueia o salvamento**. Exceção exige aprovador e justificativa [PN §3]. (Não diz se a exceção permite sobreposição, o que a R2 impediria; L12.)
- **R4.** Conflito de janela: vale a **ordem de envio**. O segundo recebe aviso, janelas alternativas (409 na API) e pode registrar interesse. Se a janela liberar, é avisado, sem reserva automática [PT §4, PN §3].
- **R5.** Prioridade contratual ou urgência (que pode ter adicional no contrato) só muda a ordem por decisão do Resp. Comercial, que reacomoda e avisa o cliente afetado [PT §4].
- **R6.** Validações antes de oferecer ou confirmar um berço [PT §4] e ao receber a solicitação [PN §3]:
  - a) LOA da embarcação ≤ comprimento útil do berço, **com folga configurável**;
  - b) calado ≤ profundidade ou calado máximo, com folga configurável **[considerar maré se aplicável]**;
  - c) boca contra o berço [só PN; o berço não tem campo de largura, L13];
  - d) tipo de embarcação, serviço e operação compatíveis com os equipamentos e utilidades do berço;
  - e) equipamentos e equipes pedidos disponíveis na janela;
  - f) documentos da embarcação válidos **na janela pedida**;
  - g) antecedência mínima do serviço contra a hora do pedido;
  - h) janela fora de qualquer bloqueio;
  - i) cliente com cadastro aprovado, contrato vigente e projeto válido;
  - j) limite de **[3]** reservas provisórias abertas por cliente.
  - O resultado de cada uma é gravado na solicitação: **aprovada, reprovada com motivo ou alerta para o comercial decidir** [PN §3].
- **R7.** Embarcação com LOA maior que o berço **não aparece como opção**. A agenda do portal filtra os berços que cabem (LOA e calado) [PT §3, §8].
- **R8.** Reserva provisória: criada automaticamente no envio. Uma por berço e janela, com os recursos pedidos na mesma reserva. **Não congela preço** [PT §4].
- **R9.** Prazo da provisória = mín(envio + 48 h, início da janela − [2 h]). Depois da emissão da proposta, o prazo passa a ser a validade da proposta [PT §4, PN §3].
- **R10.** Prorrogação: só o Resp. Comercial, com motivo, [1 vez, até 48 h]. O cliente pede pelo portal e o pedido vira tarefa [PT §4].
- **R11.** Vencimento automático. Rotina idempotente expira as reservas e envia os avisos de 24 h e 4 h uma só vez [PN §8]. É premissa assumida ("senão a agenda trava") e sinalizada [A].
- **R12.** Cancelamento antes do aceite: a janela volta na hora, sem taxa. Depois do aceite, vale a cláusula [PT §4, PN §3].
- **R13.** Limite de [3] reservas provisórias abertas por cliente [PT §4].
- **R14.** Bloqueio novo (manutenção, clima, obra, equipamento com OS de manutenção aberta) sobre reservas existentes as marca para reacomodação e avisa o Resp. Comercial. Nada muda sozinho [PT §4].
- **R15.** Equipamento com OS de manutenção aberta não pode ser reservado [PT §8].
- **R16.** Mover uma reserva no Gantt mostra o impacto nas vizinhas e avisa o cliente afetado. O Gantt tem versões e histórico [PT §4].
- **R17.** ETA/ETD revisado pelo cliente ou agência: o sistema recalcula o impacto nas reservas seguintes, mostra o efeito cascata e respeita uma **folga mínima entre atracações [definir em minutos]** [PT §4].
- **R18.** A agenda do cliente mostra só Disponível, Indisponível ou Sob consulta. Nunca o nome de outro cliente nem o motivo do bloqueio [PT §3].
- **R19.** O assistente respeita a antecedência mínima de cada serviço [PT §3, PS §7].
- **R20.** O aceite com reserva vencida é recusado (409) e devolve janelas alternativas [PT §4, PN §5].

### 6.2 Contrato e preço
- **R21.** Hierarquia de preço por linha: (1) contrato vigente do cliente (recorrente, menor); (2) tabela padrão (cliente novo, moderado) **[confirmar se o cliente novo tem tabela própria ou paga o balcão]**; (3) Preço de Balcão, a tabela OceanPact (maior, vale para qualquer cliente). A origem é gravada [PT §5, PN §4].
- **R22.** Serviço sem preço no contrato cai na tabela seguinte e é sinalizado como **"fora do contrato"** [PT §5].
- **R23.** O preço usado é o **vigente na data do serviço** [PT §5].
- **R24.** Preço nunca é digitado do zero. O ajuste manual exige motivo e aprovação do Resp. Comercial e fica no histórico [PT §1, PN §4].
- **R25.** Limite de alçada por percentual de desconto: existe como **parâmetro desligado** [PT §5, PN §4].
- **R26.** Congelamento: no aceite, os preços de todas as linhas são copiados para a OS e ficam imutáveis. Reajuste ou mudança posterior do contrato não altera a OS nem o BM [PN §4, PT §8].
- **R27.** Mudar um parâmetro de cláusula cria nova versão e não altera orçamentos aceitos [PN §4].
- **R28.** Sem contrato vigente (ou aceite das condições gerais, para cliente novo) não se abre OS [PT §5].
- **R29.** Alertas de vencimento de contrato aos 90, 60 e 30 dias [PT §5].
- **R30.** Valores em reais (BRL), formato brasileiro [PS §1].
- **R31.** Só Contratos e Comercial editam preços e cláusulas [PT §5]. Em PN, o Administrador mantém contratos, tabelas e cláusulas (L2).
- **R32.** Nenhuma tela nem resposta da API mostra preço ao cliente fora de `/propostas` e `/boletins`. O orçamento prévio nunca é exposto [PS §5, PN §7].

### 6.3 Orçamento e proposta
- **R33.** O orçamento prévio é gerado automaticamente ao enviar a solicitação, com uma linha por serviço e recurso. Linha = serviço × quantidade ou horas estimadas × preço vigente, mais adicionais de horário, recursos pedidos, mobilização e mínimo. Lista as premissas (permanência estimada, horas de guindaste) [PT §5, PN §4].
- **R34.** O rascunho notifica o comercial e inicia a contagem do SLA de resposta (valor do SLA vem da cláusula e não é dado) [PT §5].
- **R35.** Nenhum orçamento, ajuste ou proposta sai sem aprovação do Resp. Comercial [PT §8, PN §8].
- **R36.** A proposta oficial é emitida a partir de orçamento `aprovado`, em PDF numerado, assinada ou emitida pelo Resp. Comercial. Traz linhas, preços, cláusulas aplicáveis (cancelamento, no-show, extras, contestação), validade, condições e janela reservada. Revisão gera nova versão; a anterior fica `substituida` e não pode ser aceita [PT §5, PN §5].
- **R37.** Aceite em **uma única transação**: reserva → confirmada, preços congelados, OS criada, partes notificadas. Idempotente [PN §5].
- **R38.** Recusa exige motivo e libera a reserva [PN §5].
- **R39.** Antes de confirmar uma alteração ou cancelamento, o portal mostra a consequência prevista na cláusula (antecedência, taxa), via `GET .../cancelamento` (simulação) [PT §3, PS §3].

### 6.4 OS, extras e eventos
- **R40.** A OS nasce no aceite, com plano de atividades a partir de um modelo por tipo de serviço, os recursos reservados e os preços congelados. Aparece na agenda e na Manutenção como ocupação [PT §6, PN §5].
- **R41.** Extra autorizado no ato: qualquer recurso ou serviço fora do orçamento, ou tempo além do planejado, abre uma autorização quando acontece. O supervisor registra e o representante do cliente aprova pelo portal ou por assinatura a bordo [PT §6] (PN cita só o portal).
- **R42.** Extra sem autorização entra no BM como "não autorizado", em destaque, sujeito a contestação ou decisão [PT §6, PN §6].
- **R43.** Alertas quando horas ou valores chegam a **80% e 100% do orçado**, ao Resp. Comercial e ao cliente [PT §6, PN §6].
- **R44.** Encerramento da OS exige (união de PT e PN): atividades concluídas, carga conferida, desatracação registrada, recursos liberados, paradas com causa, consumos conferidos, extras decididos e NF-e de saída quando houver carga. O encerramento congela os dados e gera o BM [PT §6, PN §6].
- **R45.** Evento não pode ser apagado, só corrigido por novo evento com motivo [PN §6]. Editar um evento exige justificativa e fica na trilha [PT §4].
- **R46.** Parada exige causa e responsável (ver L14 sobre as listas).
- **R47.** **Saída** (evento marítimo em PN): exige NF-e de expedição quando há carga. Sem ela o sistema trava. Antes da saída a NF-e não é exigida [PN §6, critério 7].
- **R48.** Cancelamento ou no-show da OS aplicam a cláusula e geram a linha de multa no BM [PN §5].

### 6.5 Boletim, contestação e faturamento
- **R49.** Tipos de BM: parcial (em estadias longas, por período; o período não é definido), final e complementar [PT §6].
- **R50.** Assinam o responsável pela embarcação (ou representante do cliente) e o Resp. Comercial. Assinatura eletrônica com carimbo de tempo e hash [tipo exigido pelo cliente: validar com o jurídico, Lei 14.063/2020] [PT §6].
- **R51.** BM assinado é imutável. Correção só por complementar [PT §6, PN §6].
- **R52.** Contestação por linha: motivo e anexo dentro do prazo da cláusula. O BM fica "Assinado com ressalva". Só as linhas contestadas ficam em disputa, com prazo e responsável. As demais continuam assináveis e seguem para faturamento [PT §6, PN §6].
- **R53.** O Resp. Comercial resolve cada linha (mantém, ajusta ou remove, com motivo). A resolução gera BM complementar, e o original recebe `complementar_emitido` [PN §6].
- **R54.** Pré-fatura: o BM assinado, ou as linhas sem disputa, gera pré-fatura enviada ao ERP por interface, com chave de idempotência. Emissão de NF fora do escopo [PT §6, PN §6].

### 6.6 Terrestre
- **R55.** Mesma estrutura do marítimo (solicitação, orçamento, OS, BM), com catálogo reduzido [PT §7].
- **R56.** Slot de **[60 min]**. Capacidade do slot = **mín(portaria, docas ou áreas, equipamentos, inspetores do turno)**. Overbooking configurável, **padrão zero**. O cliente só vê slots com capacidade. A duração sugerida cresce com o número de itens do pré-aviso (fórmula não dada) [PT §7].
- **R57.** Tolerância **[60 min antes e 120 min depois]**, como parâmetro de cláusula [PT §7].
- **R58.** Chegada antecipada: aguarda no local indicado e é atendida se houver capacidade. Gera alerta "chegada antecipada" e não consome o slot de outro [PT §7]. Critério de aceite: "chegada 2 h antes do slot gera alerta e não consome o slot de outro caminhão" [PT §8].
- **R59.** Chegada atrasada: reagendar ou entrar na fila de menor prioridade [PT §7].
- **R60.** No-show registrado ao fim da tolerância, com taxa conforme a cláusula. Cancelar ou remarcar antes do prazo não tem penalidade [PT §7].
- **R61.** Confirmação do agendamento pelo Resp. Comercial. A confirmação automática fica desligada [PT §7].
- **R62.** Portaria: itens críticos não conformes (extintor, CNH, EPI, documento) bloqueiam a entrada. Exceção só com aprovador e justificativa [A, PT §7].
- **R63.** NF-e: chave de acesso de **44 dígitos**, validada, com leitura de QR ou código de barras. Em coleta e devolução sem NF, aceitar romaneio ou RT. Em **expedição**, o previsto vem da ordem de expedição e a NF-e só é exigida na saída, onde fica a trava (decidido) [A, PT §7].
- **R64.** Status de quantidade calculado da prevista e da conferida (Conforme, Falta, Excesso). Item trocado é manual [A].
- **R65.** Serial por unidade (lista ou leitura de código) [A].
- **R66.** Validade vencida força Reprovado ou Quarentena. Liberar exige exceção justificada com aprovador [A]. Item vencido nunca fecha como Conforme [PT §8].
- **R67.** Se a descrição ou o Part Number indicar eslinga ou cesta, os campos de eslinga (2.13–2.16) viram obrigatórios [A].
- **R68.** O resultado geral é sugerido pelo pior item. Mudá-lo exige justificativa [A].
- **R69.** Foto obrigatória por item com qualquer status diferente de Conforme, além de ressalva ou reprovação [A]. Foto por item e duração da conferência registradas [A].
- **R70.** Peso e dimensões por item definem o equipamento de içamento e alimentam a cobrança por tonelada, se o contrato previr [A].
- **R71.** Endereço no pátio registrado após a aprovação, para rastrear a custódia [A].
- **R72.** Projeto vem de lista do cadastro do cliente, nunca texto livre [A].
- **R73.** Saída do veículo registrada com conferência do documento (NF-e ou romaneio). Fecha o ciclo [A, PT §7].
- **R74.** Tempos: calcular espera, conferência e ciclo total (chegada até saída) e mostrar a pontualidade [PT §7, §8].
- **R75.** Fechamento com assinatura do inspetor e ciência do motorista [PT §7].
- **R76.** Cobrança terrestre: recebimento e expedição por tonelada, por item ou por hora de equipamento, e armazenagem após o tempo livre. Entram na OS terrestre e em um BM enxuto, com opção de consolidação mensal [PT §7].
- **R77.** Itens expedidos para um navio ou recebidos dele ficam vinculados à OS marítima pela cadeia de custódia [PT §7].
- **R78.** Recursos opcionais (empilhadeira, guindaste) usam a agenda única [PT §7].
- **R79.** A reserva terrestre reutiliza o mecanismo da provisória, com prazo próprio definido na fase 4 [PT §4].

### 6.7 Temas pedidos sem regra no brief
- **Impostos:** nenhuma regra. "Tratamento fiscal complexo" e emissão de NF estão fora do escopo.
- **Descontos:** só ajuste manual com motivo e aprovação, mais a alçada percentual desligada.
- **Mínimos:** "mínimo" por item de preço, "hora mínima" (cláusula) e "mínimo" somado na linha. A semântica (piso ou soma) não é clara (L16).
- **Franquia / tempo livre:** "tempo livre de armazenagem" (cláusula). Armazenagem cobrada após o tempo livre. Sem valores.
- **Demurrage / sobre-estadia:** o termo não aparece. Há "faixas por permanência (ex.: após 48 h)", standby, responsabilidade por paradas e a referência ANTAQ (tarifa dobra se atracada sem operar por motivo alheio ao porto), esta **só como referência de estrutura** [A].
- **Penalidades:** cancelamento (janelas de antecedência e percentual), no-show, taxa por atraso (referência MICT) e linha de multa no BM. Sem valores.

---

## 7. Motor de cálculo de preço

### 7.1 Entradas
- Solicitação: serviços, quantidade ou horas estimadas, janela (ETA/ETD → horas por faixa), recursos pedidos (equipamento × horas), embarcação (LOA, para unidade "metro linear por hora"), carga (peso, para "tonelada").
- Item de preço (pelo nível da hierarquia R21): unidade, valor `p`, mínimo, fração `f`, multiplicadores por faixa horária `m_b` (noturno, domingo, feriado, com calendário local), faixas por permanência, mobilização, standby, vigência, reajuste.
- Parâmetros de cláusula: antecedência mínima por serviço; tolerância de chegada antecipada e atrasada; cancelamento (janelas e percentual) e no-show; standby e responsabilidade por paradas (clima, cliente, base); tempo livre de armazenagem e hora mínima; prazo de contestação do BM; validade do orçamento e SLA de resposta do comercial; limites de extra [PT §5, PN §4].

### 7.2 Fórmula (copiada do brief)
PT §5:
```
\text{valor da linha} = \sum_{b \in \text{faixas}} \left\lceil \frac{h_b}{f} \right\rceil \cdot f \cdot p \cdot m_b
```
"Onde h_b são as horas na faixa b, f a fração de cobrança, p o preço unitário congelado e m_b o multiplicador da faixa. [Definir se o arredondamento é por faixa ou no total.]"

PN §4:
```
\text{valor da linha} = \sum_{b} \left\lceil \frac{h_b}{f} \right\rceil \cdot f \cdot p \cdot m_b
```
"Para cada faixa horária b, com h_b horas utilizadas, fração mínima f, preço unitário p e multiplicador m_b."

### 7.3 Ordem de aplicação (o pouco que o brief diz)
1. Resolver o preço `p` pela hierarquia contrato → padrão → balcão, com o valor vigente na data do serviço, e gravar a origem e a cláusula.
2. Repartir as horas em faixas horárias `b` (normal, noturno, domingo, feriado) e calcular `Σ ⌈h_b/f⌉·f·p·m_b`. Pela fórmula, o arredondamento para cima da fração ocorre **por faixa**. PT deixa essa decisão em aberto.
3. "Somam-se depois o mínimo do item, as faixas por permanência e as taxas previstas em cláusula" [PN §4]. PT §5 cita ainda adicionais de horário, recursos pedidos e mobilização.
4. Arredondar em reais **a dois decimais só no total da linha** [PN §4].
5. Total do orçamento = soma das linhas (implícito).

### 7.4 Exemplos
- **O brief não traz nenhum exemplo numérico** de cálculo de linha nem de orçamento. Os únicos números de referência são de mercado:
  - ANTAQ (Porto Velho, Rio): "Acostagem cobrada por metro linear por hora ou fração, com faixa após 48 h. Em Porto Velho a tarifa dobra se a embarcação fica atracada sem operar por motivo alheio ao porto." Uso: "referência de estrutura e confirme se vale para o seu terminal" [A].
  - MICT: "Permite chegar 1 h antes e até 2 h depois do slot. Cobra taxa por atraso e por no-show" [A].
  - HHLA: "Exige pré-aviso e slot de 1 h. Quem chega a mais de 90 min da janela perde a prioridade e não é atendido" [A].
- O critério de aceite PN #4 pede que "o cálculo bata com a fórmula da seção 4". Os casos de teste precisarão ser criados (dados fictícios, ordem de trabalho PT 5).

### 7.5 Pontos não resolvidos do motor
- O mínimo é piso (`max(valor, mínimo)`) ou parcela somada? O texto diz "somam-se" (L16).
- Como as faixas por permanência (ex.: após 48 h) interagem com os multiplicadores horários: multiplicam, substituem `p` ou somam?
- Unidade "metro linear por hora": onde entra o LOA na fórmula (seria `p` × LOA?). Não dito.
- Unidades não horárias (movimento, tonelada, dia): a fórmula só cobre horas.
- Standby e mobilização: como valoram (parcela fixa? horas?).
- Feriados: calendário local, sem fonte definida.
- Precedência entre multiplicadores sobrepostos (domingo noturno feriado).

---

## 8. Telas e jornadas por ator

### 8.1 Portal do cliente (site) [PT §3, PS §2–3]
Requisitos gerais: visual corporativo e sóbrio (identidade OceanPact **[PREENCHER]**; padrão azul-marinho, um único acento, fundo claro). Responsivo, desktop primeiro. **WCAG 2.1 AA** (contraste, teclado completo, leitor de tela). Estados de carregamento, vazio e erro em toda tela. pt-BR e America/Sao_Paulo. Componentes: tabela com filtro e ordenação, grade de agenda, assistente em etapas, linha do tempo vertical, cartões de resumo, avisos de prazo. Idioma pt-BR [inglês opcional].

| Tela | Mostra / ações |
|---|---|
| Login e convite | Login individual com MFA, por convite. Recuperação de senha. Sessão expira por inatividade **[30 min]** |
| Início | Solicitações em aberto, **reservas provisórias com contagem regressiva**, propostas aguardando aceite, OS ativas, boletins aguardando assinatura, documentos de embarcação (e de motorista, em PT) perto do vencimento |
| Agenda de disponibilidade | Grade por berço (3), 24 h, horizonte **[90 dias]**, granularidade **[1 h]**. Estados Disponível/Indisponível/Sob consulta. Filtra os berços em que a embarcação cabe (LOA e calado). "Sugere a melhor janela" [PT §3]. Escolher uma janela abre o assistente |
| Nova solicitação marítima | PS: 6 etapas. 1) embarcação (escolher ou cadastrar: nome, IMO, LOA, boca, calado, tipo, agência); 2) serviços do catálogo do contrato; 3) janela de chegada e saída escolhida na agenda, respeitando a antecedência mínima; 4) recursos da base com horas estimadas e finalidade; 5) pré-aviso de carga (PN, descrição, quantidade, peso, dimensões); 6) referências (projeto, PO, OSS ou RT) + revisão. **A revisão não mostra preço.** Ao enviar, mostra a reserva provisória e o prazo. PT tem 7 etapas (referências e revisão separadas) |
| Minhas solicitações (e OS) | Lista e detalhe com estado, prazo da reserva e histórico. Ações: pedir prorrogação, cancelar (mostrando antes a consequência da cláusula), atualizar ETA/ETD |
| Proposta oficial | PDF e resumo. Aceitar com assinatura eletrônica ou recusar com motivo. Reserva vencida: aceite recusado e janelas alternativas exibidas. "Confirmado" só depois da resposta do Nautilus |
| OS ao vivo | Linha do tempo em modo leitura (chegada, atracação, início e fim de atividades, paradas com causa, desatracação). Tempo real (SSE) |
| Extras | Aprovar ou recusar os extras pedidos pelo supervisor. Alerta em 80% e 100% do orçado |
| Boletim de Medição | Previsto × realizado por linha. Assinar, ou contestar linhas com motivo e anexo dentro do prazo. Extras sem autorização em destaque |
| Cadastros | PS: embarcações (com validade dos documentos) e projetos. PT: também motoristas e veículos |
| Documentos | Propostas, contratos vigentes e boletins assinados, com download |
| Notificações | Aviso no portal e por e-mail a cada mudança de estado [WhatsApp opcional] |
| Nova solicitação terrestre | PT §7. No site, **não construir nesta fase**: rota e menu atrás de feature flag desligada |

### 8.2 Comercial / Responsável Comercial (Nautilus)
- Fila de solicitações com o resultado das validações (aprovada, reprovada, alerta).
- Orçamento prévio (rascunho automático): análise, ajuste com motivo, aprovação, contagem do SLA. Ver a origem de cada preço ("de onde veio esse valor") e as premissas.
- Validação comercial antes de aprovar: margem, conflito com a reserva, vigência do contrato.
- Emissão da proposta em PDF (validade = novo prazo da reserva). Revisões versionadas.
- Tarefas: pedidos de prorrogação, reacomodações marcadas por bloqueio, conflitos.
- Prorrogar ou liberar reserva com motivo. Reacomodar por prioridade ou urgência.
- Resolver contestações por linha. Assinar o BM.
- Confirmar agendamentos terrestres.

### 8.3 Planejamento de berço
- **Gantt por berço** (3 berços, 24 h, **7 dias** de visão) com arrastar e soltar, cores por estado (provisória com cor própria, mostrando o cliente e o prazo restante), versões e histórico. Ao mover: impacto nas vizinhas e aviso ao cliente afetado. Sem alterar preço [PT §4, PN §8].
- Visão do efeito cascata de ETA revisado e da folga mínima.

### 8.4 Operação / Supervisor de campo
- **App de campo offline**, sincroniza depois. Carimbo de hora do dispositivo e do servidor. Registra eventos da escala com hora, usuário, GPS e foto [PT §4, §8].
- Painel da OS em tempo real: atividades com status, recursos, evidências.
- Registro de consumos e de extras no ato (envio ao cliente).
- Checklist de encerramento da OS.

### 8.5 Portaria / Inspetor (terrestre) [PT §7]
Jornada da carreta: (1) agendamento confirmado; (2) véspera: lembrete com QR code; (3) chegada: leitura do QR, conferência do pré-cadastro (motorista, CNH, veículo, EPI), checklist de portaria com bloqueio; (4) pátio/fila com espera medida; (5) conferência por item contra o pré-aviso; (6) resultado com RNC, quarentena ou recusa; (7) movimentação e endereço no pátio; (8) liberação e saída com conferência do documento; (9) fechamento com assinatura do inspetor e ciência do motorista.

### 8.6 Manutenção
Criar bloqueios de berço e equipamento. A OS de manutenção aberta torna o equipamento indisponível na agenda única.

### 8.7 Financeiro
Ler boletins assinados e pré-faturas. Exportação ao ERP. No portal, perfil cliente "Financeiro" (sem telas descritas).

### 8.8 Administrador / Contratos
Cadastros, contratos (estados, aditivos), tabelas de preço (3 níveis) e cláusulas (texto versionado + parâmetros).

### 8.9 Indicadores
- Berço [PT §4]: ocupação por berço, espera para atracar, pontualidade, permanência média, utilização de equipamentos, receita por hora de berço.
- BM [PT §6]: % de BM com ressalva, tempo entre gerar e assinar, variação orçado × realizado.
- Terrestre [PT §7]: espera, conferência, ciclo total, pontualidade.
- Os painéis são **fase 5** em PT.

---

## 9. Notificações

Canais: **e-mail e aviso no portal** em cada mudança de estado, gerados pelo Nautilus. WhatsApp opcional [PT §3, PS §3, PN §7]. Envio por eventos de domínio e fila, com reenvio seguro [PN §8].

| Evento | Destinatários | Canal | Fonte |
|---|---|---|---|
| Solicitação enviada / reserva provisória criada | Resp. Comercial | (não especificado; presumivelmente e-mail e portal) | PT §3 |
| Orçamento rascunho gerado | Comercial (com contagem do SLA) | não especificado | PT §5 |
| Reserva a vencer (24 h e 4 h antes) | Cliente e Resp. Comercial | E-mail e portal. Uma só vez | PT §4, PN §8 |
| Reserva vencida | Cliente e Resp. Comercial | E-mail e portal | PT §3, §4 |
| Janela de interesse liberada | Cliente que registrou interesse | não especificado | PT §4 |
| Conflito: janela tomada | Cliente que chegou depois (aviso + alternativas) | Resposta 409 / aviso | PT §4 |
| Pedido de prorrogação | Resp. Comercial (tarefa) | Tarefa interna | PT §4 |
| Bloqueio sobre reserva | Resp. Comercial | não especificado | PT §4, PN §3 |
| Reserva movida no Gantt / reacomodação | Cliente afetado | não especificado | PT §4 |
| ETA revisado com efeito cascata | (implícito: afetados) | não especificado | PT §4 |
| Proposta emitida | Cliente | E-mail e portal (mudança de estado) | PN §7 |
| Aceite (reserva confirmada, OS criada) | "as partes" | E-mail e portal | PN §5 |
| Extra registrado | Cliente (para aprovar) | Portal | PN §6 |
| Horas ou valor em 80% / 100% do orçado | Resp. Comercial e cliente | não especificado | PN §6 |
| BM aguardando assinatura | Cliente | E-mail e portal | PS §4 |
| Contrato a vencer (90/60/30 dias) | **não especificado** | não especificado | PT §5 |
| Documentos de embarcação ou motorista perto do vencimento | Cliente (cartão no Início) | Portal | PT §3 |
| Véspera do agendamento terrestre | Cliente / motorista (não especificado) | Lembrete com QR code | PT §7 |
| Chegada antecipada (terrestre) | (alerta, destinatário não especificado) | — | PT §7 |

---

## 10. Integrações e exportações

| Integração | Situação no brief |
|---|---|
| **ERP** | **[PREENCHER]**. Pré-fatura exportada por interface, com chave de idempotência; formato a definir |
| **Assinatura eletrônica** | **[PREENCHER: provedor]**. Proposta (aceite do cliente), BM (as duas partes). Carimbo de tempo e hash. Lei 14.063/2020; nível validado com o jurídico |
| **Autenticação** | **[PREENCHER: SSO ou AD]** no Nautilus; no site, login próprio com MFA ou SSO do Nautilus |
| **E-mail e WhatsApp** | E-mail obrigatório; WhatsApp opcional; atrás de interface |
| **Manutenção do Nautilus** | Leitura de bloqueios e de OS de manutenção abertas; a OS marítima aparece na Manutenção como ocupação |
| **AIS** | Fase posterior (5), para ETA |
| **Smart-Insp** | Só migração de dados (Filial, Ativo, Categoria, Inspeção, Agendamento), preservando numeração e histórico |
| **Porto Sem Papel / DUV / ISPS** | **Não se aplicam**. Sem campos nem integração |
| **API do portal** | REST `/v1`, **OpenAPI 3.1** como fonte única, servidor mock. O Nautilus é o dono e publica antes de codificar |
| **PDF** | Proposta oficial (numerada) e BM (hash) |
| **Leitura de código** | QR do agendamento, QR/código de barras da NF-e, leitura de serial |

**Endpoints da API do portal** [PS §5 = PN §7]:
`GET /v1/me` · `GET /v1/catalogo/servicos` (serviços com preço no contrato, sem valores) · `GET|POST /v1/embarcacoes` · `GET /v1/projetos` · `GET /v1/agenda/disponibilidade?de=&ate=&embarcacao_id=` (disponivel, indisponivel, sob_consulta) · `POST /v1/solicitacoes` (cria solicitação e reserva; Idempotency-Key obrigatória; 409 com alternativas) · `GET /v1/solicitacoes`, `GET /v1/solicitacoes/{id}` · `PATCH /v1/solicitacoes/{id}/eta` · `POST /v1/solicitacoes/{id}/pedido-prorrogacao` · `GET /v1/solicitacoes/{id}/cancelamento` (simulação) · `POST /v1/solicitacoes/{id}/cancelamento` · `GET /v1/propostas/{id}` · `POST /v1/propostas/{id}/aceite` (409 se a reserva venceu) · `POST /v1/propostas/{id}/recusa` · `GET /v1/os/{id}`, `GET /v1/os/{id}/eventos` · `GET /v1/os/{id}/stream` (SSE) · `POST /v1/extras/{id}/decisao` · `GET /v1/boletins/{id}` · `POST /v1/boletins/{id}/assinatura` · `POST /v1/boletins/{id}/contestacoes` · `GET /v1/documentos` · `GET /v1/notificacoes`.

**Regras da API:** token do usuário em todo pedido; filtro por cliente no servidor (nunca no navegador); acesso cruzado devolve **404**. Preço só em `/propostas` e `/boletins`. Datas em ISO 8601 UTC. Erros `{codigo, mensagem, detalhes}`; 409 para janela tomada e reserva vencida. Paginação por cursor. Mudança que quebra vira `/v2`. Todo POST aceita Idempotency-Key, com resultado repetido para a mesma chave. Códigos de estado sem acentos nem espaços. "Não invente endpoints: se faltar um, registre a lacuna e siga com o mock" [PS §5].

---

## 11. Segurança, auditoria, LGPD, MFA e isolamento

- **MFA obrigatório** para usuários do portal [PT §3, PS §6].
- Sessão com cookie HttpOnly e Secure, proteção contra CSRF, limite de tentativas de login, cabeçalhos CSP e HSTS. Sessão expira por inatividade [30 min] [PS §3, §6].
- Nenhum segredo no navegador. Logs sem dados pessoais nem tokens [PS §6].
- **Isolamento por cliente** em todas as consultas, garantido pelo Nautilus, com **teste automatizado de vazamento** (token de B lendo dado de A → 404) [PT §3, PN §7]. Agenda sem nome de outro cliente nem motivo de bloqueio.
- **Auditoria:** trilha de acesso e ações [PT §3]. Toda alteração em preço, reserva, evento e boletim grava usuário, hora, valor anterior e valor novo [PT §1, §8; PN §8]. Histórico em todas as entidades.
- Exceções (bloqueios de controle) sempre com aprovador e justificativa registrados.
- Eventos: não apagáveis; correção por novo evento com motivo; carimbo de dispositivo e servidor; GPS; foto.
- BM: hash na assinatura, imutável.
- **LGPD:**
  - PT §3, §8: dados de motoristas (CNH, nome) com base legal, retenção e mascaramento de documentos;
  - PS §6: base legal, política de privacidade, retenção, trilha de acesso; "dados pessoais só de usuários do portal";
  - PN §8: "dados pessoais só de usuários e contatos", com retenção definida e trilha de acesso.
  - Os prazos de retenção não são dados.
- CORS liberado só para o domínio do portal. TLS [PS §6].

---

## 12. Requisitos não funcionais e critérios de aceite

### 12.1 Não funcionais
- Agenda de 90 dias carrega em **< [2 s]**, com cache curto **[30 s]** invalidado ao enviar uma solicitação [PT §8, PS §6].
- Linha do tempo por **SSE**, com consulta a cada **[15 s]** como reserva. Atualiza em até **[5 s]** após o evento [PS §6, §7].
- Datas em UTC, exibidas em America/Sao_Paulo. **Testar viradas de dia** (operação 24 h) [PT §8].
- App de campo offline com sincronização posterior [PT §4, §8].
- Eventos de domínio e fila para notificações e ERP, com reenvio seguro. Rotina idempotente de expiração [PN §8].
- Migrações reversíveis; dados de exemplo para homologação [PN §8].
- Valores entre colchetes configuráveis por parâmetro [PN §8].
- Três ambientes (desenvolvimento, homologação, produção) com variáveis por ambiente e URL da API configurável. CI/CD: testes, build e publicação. A produção só recebe versão aprovada em homologação, com rollback. Feature flags (terrestre desligado). Monitoramento: logs estruturados, X-Request-Id repassado ao Nautilus, alertas de erro e latência, página de saúde [PS §6].
- Qualidade: testes unitários, de ponta a ponta do fluxo completo, verificação automática de acessibilidade, testes de contrato contra o mock OpenAPI [PS §6].
- Disponibilidade (SLA de uptime): **não especificada**.

### 12.2 Critérios de aceite (cada um vira teste automatizado)
**PT §8 (14):**
1. Dois clientes pedem a mesma janela no mesmo minuto: só um mantém a reserva provisória; o outro recebe alternativas.
2. A reserva provisória vence 48 h após o envio, libera a janela e avisa o cliente e o Resp. Comercial. Prorrogar exige o Resp. Comercial, com motivo, e fica na trilha.
3. Aceitar uma proposta cuja reserva já venceu é recusado, e o cliente recebe alternativas. Aceitar dentro do prazo confirma a reserva e congela o preço na mesma operação.
4. Orçamento gerado com o preço X do contrato usa X. Mudar o contrato depois do aceite não altera a OS.
5. Nenhum orçamento, ajuste ou proposta sai sem aprovação do Resp. Comercial.
6. Embarcação com LOA maior que o berço não aparece como opção.
7. Equipamento com OS de manutenção aberta não pode ser reservado.
8. A portaria não libera veículo com item crítico não conforme sem aprovador e justificativa.
9. Item com validade vencida não fecha como Conforme.
10. O BM mostra, por linha, previsto, realizado, variação e motivo. Extra sem autorização em destaque.
11. BM assinado não pode ser editado. A correção gera complementar.
12. O cliente A nunca enxerga dado do cliente B, nem na agenda.
13. Chegada 2 h antes do slot gera alerta e não consome o slot de outro caminhão.
14. A saída do veículo é registrada e o ciclo total (chegada até saída) aparece no relatório.

**PS §7 (10):**
1. Isolamento A/B, inclusive na agenda.
2. Nenhuma tela nem resposta mostra preço antes da proposta oficial.
3. Mesma janela no mesmo minuto: um fica com a provisória, o outro recebe alternativas.
4. A provisória mostra contagem regressiva; vencida, o aceite é recusado e alternativas aparecem.
5. Aceite no prazo mostra "Confirmado" só depois da resposta do Nautilus.
6. O assistente respeita a antecedência mínima e esconde os berços em que a embarcação não cabe.
7. A linha do tempo atualiza em até [5 s].
8. Contestar uma linha mantém as outras assináveis; BM assinado não pode ser editado.
9. O assistente funciona só com teclado e leitor de tela, com contraste AA.
10. Com a flag desligada, o terrestre não aparece no menu nem responde na rota.

**PN §8 (10):**
1. Duas solicitações para a mesma janela e berço: só uma cria reserva; a outra recebe 409 com alternativas.
2. A provisória expira sozinha no prazo e libera a janela, com os avisos de 24 h e 4 h enviados uma só vez.
3. Aceite com reserva vencida é recusado; no prazo, confirma a reserva e cria a OS em uma única transação.
4. O preço segue contrato → padrão → balcão e o cálculo bate com a fórmula.
5. Depois do aceite, mudar o contrato não altera a OS nem o boletim.
6. Nenhum endpoint de cliente retorna preço fora de proposta e boletim, nem dados de outro cliente.
7. Sem NF-e de expedição, a saída com carga é bloqueada; antes da saída, não.
8. BM assinado não aceita edição; contestar uma linha mantém as demais assináveis.
9. Bloqueio da Manutenção sobre uma reserva a marca para reacomodação e avisa o Resp. Comercial.
10. Nenhuma aprovação acontece sem a ação do Resp. Comercial, com o limite de alçada desligado.

---

## 13. Lacunas e contradições

### 13.1 Contradições entre as partes do brief
- **C1. Orçamento × Proposta.** PT §5 tem um só objeto "orçamento", com estados Rascunho, Em análise, Aprovado internamente, Enviado, Aceito, Recusado e Expirado, e não modela a Proposta como entidade. PN separa Orçamento (`rascunho`, `em_revisao`, `aprovado`, `substituido`) de Proposta (`emitida`, `aceita`, `recusada`, `expirada`, `substituida`). A OS nasce de "orçamento aceito" (PT) ou de "proposta aceita" (PN). O modelo de PN é mais recente e mais completo.
- **C2. Quem edita preços e cláusulas.** PT §5: "Só Contratos e Comercial". PN §8: Administrador ("cadastros, contratos, tabelas e cláusulas"). PN não tem o perfil "Contratos".
- **C3. Listas RBAC divergentes.** PT §8 tem Comercial e Agendamento, Contratos, Portaria e Inspetor, Supervisor Operacional e Planejamento de Berço, e omite o Leitor do cliente. PN tem Planejador, Supervisor de campo e Financeiro interno.
- **C4. Responsável pela parada.** PT §4: causa ∈ {clima, aguardando cliente, falha de equipamento, outra}; responsável ∈ {Cliente, OceanPact, Terceiros, Força maior}. PN §6: responsável "(cliente, OceanPact, clima, terceiros)", que mistura causa e responsável e troca Força maior por clima.
- **C5. Assistente marítimo:** 7 etapas (PT §3) contra 6 (PS §3), por fusão de referências com revisão. Diferença cosmética.
- **C6. Gantt:** "7 dias" (PT §4) contra horizonte de 90 dias na agenda do cliente. Não é contradição direta, mas o horizonte do planejador não está claro.
- **C7. Quem arrasta no Gantt:** "comercial e planejamento" (PT §4) contra "só o Responsável Comercial ou o Planejador" (PN §3).
- **C8. Aprovação de extra:** portal **ou assinatura a bordo** (PT §6) contra só portal (PN §6). Destino do não autorizado: "sujeito a contestação" (PT) contra "em destaque, para decisão" (PN).
- **C9. NF-e na saída marítima.** A decisão "NF-e só na saída" foi tomada para a **expedição terrestre** [A, PT §7]. PN §6 a aplica a um evento **"Saída"** da escala marítima ("Exige NF-e de expedição nas cargas") e a coloca no critério de aceite 7, embora o terrestre esteja fora do escopo de PN. Falta esclarecer se a trava é do navio, do caminhão ou de ambos.
- **C10. Pré-fatura:** "BM assinado, **ou as linhas sem disputa**" (PT §6) contra "cada boletim assinado" (PN §6).
- **C11. Hash do BM:** "hash do PDF" (PT §6) contra "hash do conteúdo" (PN §6).
- **C12. Edição de evento:** "editar um evento depois exige justificativa" (PT §4) contra "não pode ser apagado, só corrigido por novo evento" (PN §6). Conciliáveis por correção append-only, mas o modelo deve ser escolhido.
- **C13. Encerramento da OS:** checklists diferentes em PT §6 e PN §6. Este digest adota a união (R44).
- **C14. Solicitação após vencimento da reserva:** PT §4 manda para "Aguardando nova janela", estado ausente da lista de PN §5. Também não se sabe se a solicitação fica `expirada`.
- **C15. Catálogo × hierarquia.** "Cada cliente só vê serviços com preço" e `GET /catalogo/servicos` = "serviços com preço **no contrato** do cliente". Ao mesmo tempo, "serviço sem preço no contrato cai na tabela seguinte… 'fora do contrato'", e o balcão "vale para qualquer cliente". Não fica claro se o cliente pode pedir serviço fora do contrato pelo portal.
- **C16. Sugestão de janela:** a agenda "sugere a melhor janela" (PT §3), mas a "sugestão automática de janela" é fase 5 (PT §8, PN §8).
- **C17. Reserva com um ou vários recursos.** PT §4 diz "uma reserva por berço e janela; os recursos pedidos (guindaste, equipe) entram na mesma reserva". A entidade Reserva tem um campo "recurso" e a restrição de exclusão é "por intervalo de tempo e recurso" (PN §3). A exclusão no banco exige uma linha por recurso.
- **C18. LGPD:** PS diz "dados pessoais só de usuários do portal"; PN, "só de usuários e contatos"; PT inclui motoristas (CNH, nome) com mascaramento. Presumivelmente varia por fase, mas não está dito.
- **C19. Fases:** em PT, contratos e tabelas estão na Fase 1; em PN, na M2. PT tem 5 fases, PN 4 (M1–M4), PS 6 etapas.
- **C20. Fração `f`:** "fração de cobrança" (PT) contra "fração mínima" (PN). Arredondamento: PT "[Definir se é por faixa ou no total]"; PN "arredondados a dois decimais só no total da linha". Isso é arredondamento monetário; a fórmula já faz ⌈ ⌉ por faixa. Falta decidir explicitamente.
- **C21. Chegada antecipada terrestre:** a tolerância é [60 min antes], mas o critério 13 trata chegada **2 h antes** (fora da tolerância) apenas com "alerta e não consome o slot". O tratamento fora da tolerância antecipada (recusa? aguarda?) não é definido. A política de atraso diz "reagendar **ou** fila de menor prioridade", sem dizer quem escolhe.
- **C22. Cadastro de projetos no portal:** a tela Cadastros inclui "projetos", mas a API só tem `GET /v1/projetos`, e o projeto é "lista fechada" vinda do cadastro do cliente. Não se sabe quem cria projetos.

### 13.2 Lacunas (não definidas no brief)
- **L1.** Permissões dos perfis do cliente (Solicitante, Aprovador, Financeiro, Leitor): quem envia, aceita, assina, contesta, aprova extra, gerencia usuários.
- **L2.** Ver C2.
- **L3.** Se a agência marítima tem login e com qual perfil.
- **L4.** Status de cadastro do Cliente (valores, fluxo de aprovação, quem aprova).
- **L5.** Modelo de "condições gerais" aceitas por cliente novo.
- **L6.** Ver C17.
- **L7.** Gatilhos de `confirmada → em_uso → liberada`, e o estado-alvo da reserva na recusa da proposta (liberada ou cancelada).
- **L8.** Critério de no-show marítimo (tolerância de chegada do navio, prazo).
- **L9.** Ver C14.
- **L10.** Tabela de textos do site incompleta: falta `cancelada` da reserva, faltam os estados de Proposta e de OS.
- **L11.** Diferença entre `assinado_com_ressalva` e `em_disputa`. Como "contestar uma linha mantém as outras assináveis" convive com assinatura e hash do documento inteiro (assinatura por linha?). Ordem das assinaturas (cliente e OceanPact).
- **L12.** Se a "exceção com aprovador" em conflito de recurso permite sobreposição, o que a restrição do banco impediria.
- **L13.** O berço não tem campo de largura ou profundidade separado do calado máximo, mas PN valida a boca. Folgas (LOA e calado) "configuráveis", sem valor. Maré "se aplicável".
- **L14.** Ver C4.
- **L15.** O que significa "Sob consulta" na agenda (quando aparece e qual ação dispara). Como o dono vê a própria reserva na grade, já que a API só tem 3 códigos.
- **L16.** Semântica do mínimo (piso ou parcela), faixas por permanência, standby, mobilização, unidades não horárias, metro linear (LOA) e sobreposição de multiplicadores. Ver §7.5.
- **L17.** Valores dos parâmetros de cláusula: SLA do comercial, validade do orçamento, prazo de contestação [PREENCHER], percentuais de cancelamento, taxa de no-show, tempo livre de armazenagem, hora mínima, limites de extra.
- **L18.** Folga mínima entre atracações [definir em minutos].
- **L19.** Validade máxima da proposta. Como ela substitui o prazo da reserva, pode estender a provisória indefinidamente. Interação com a regra de "2 h antes da janela".
- **L20.** O que acontece se as validações falham no envio: a reserva provisória é criada mesmo com "reprovada"? Com limite de 3 excedido, recusa ou alerta?
- **L21.** Alteração de solicitação pelo cliente além do ETA/ETD (serviços, recursos, janela): citada ("alterar ou cancelar pelo portal"), mas sem endpoint.
- **L22.** Endpoints faltantes no contrato de API: registrar interesse em janela; listar extras pendentes (só existe `decisao`); upload de documentos da embarcação; marcar notificação como lida; anexos de contestação (formato); listar propostas; cadastro de projetos; formato das "janelas alternativas" no 409.
- **L23.** Período do BM parcial ("em estadias longas, por período").
- **L24.** Destinatário dos alertas de vencimento de contrato. Destinatários de "chegada antecipada" e do lembrete com QR (cliente ou motorista; o motorista não é usuário).
- **L25.** Status do agendamento terrestre; estados de custódia do item; status da contestação; prazo da reserva terrestre ("definido na fase 4"); fórmula da duração sugerida por número de itens.
- **L26.** Reajuste: índice e data-base [PREENCHER]; como aplicar o reajuste a tabelas e contratos vigentes.
- **L27.** Cliente novo: tabela própria (moderada) ou balcão? Premissa do autor: tabela própria [A].
- **L28.** Stack, autenticação (SSO/AD), ERP, assinatura eletrônica, domínio, identidade visual: todos [PREENCHER].
- **L29.** Data da primeira embarcação (para dimensionar prazos e fases): em aberto [A].
- **L30.** Etapas do diagrama "Fluxo marítimo corrigido · 14 etapas" ausentes do texto.
- **L31.** Volume terrestre de 4–5/dia a confirmar. Volume marítimo não informado.
- **L32.** Disponibilidade (SLA de uptime), RPO/RTO e backup não mencionados.
- **L33.** Impostos e demurrage não tratados (ver §6.7).
- **L34.** Política de feriados e calendário local (fonte).
- **L35.** Localização da base "[em São João da Barra (RJ)]" a confirmar.
- **L36.** Prioridade contratual ou urgência "pode ter adicional no contrato": o adicional não está modelado.
- **L37.** Margem na validação comercial: nenhum campo de custo nem de margem existe no modelo.

### 13.3 Premissas assumidas pelo autor do brief e sinalizadas como abertas [A]
- Cliente novo com tabela própria entre o contrato e o balcão.
- Avisos 24 h e 4 h antes; vencimento 2 h antes do início da janela; uma prorrogação de até 48 h; no máximo 3 reservas abertas por cliente.
- Vencimento automático da reserva ("senão a agenda trava").

### 13.4 Decisões fechadas pelo usuário em 4/12 (não reabrir) [A]
O Preço de Balcão é a tabela OceanPact, válida para qualquer cliente. O Responsável Comercial emite, assina e decide tudo, sem nada automático. Reserva de 48 h aceita. Moeda em reais. Porto Sem Papel e ISPS não se aplicam. NF-e na expedição só na saída. O cliente só vê a proposta oficial. Marítimo primeiro, terrestre depois. A plataforma é o Nautilus e o Smart-Insp migra para ele.

---

## 14. Números e parâmetros configuráveis

| Parâmetro | Valor no brief | Onde aparece | Premissa? |
|---|---|---|---|
| Número de berços | 3 | PT §1, §2, §4; PS §3; PN §1 | Fixo |
| Operação do berço | 24 h, 7 dias | PT §1, §4 | Fixo |
| Prazo da reserva provisória | 48 h corridas a partir do envio | PT §3, §4; PS §1; PN §3 | Aceito pelo usuário |
| Vencimento antecipado da reserva | 2 h antes do início da janela | PT §4, PN §3 | [premissa] |
| Prazo da reserva após a proposta | = validade da proposta (definida pelo Resp. Comercial) | PT §4, PN §3, §5 | — |
| Prorrogações da reserva | 1 vez, até 48 h | PT §4, PN §3 | [premissa] |
| Avisos antes do vencimento | 24 h e 4 h | PT §4, PN §3, §8 | [premissa] |
| Máximo de reservas provisórias abertas por cliente | 3 | PT §4, PN §3 | [premissa] |
| Folga mínima entre atracações | "definir em minutos" (sem valor) | PT §4 | [premissa, sem valor] |
| Folga de LOA / calado | configurável (sem valor) | PT §4 | sem valor |
| Horizonte da agenda do cliente | 90 dias | PT §3, PS §3 | [premissa] |
| Granularidade da agenda | 1 h | PT §3, PS §3 | [premissa] |
| Janela visível do Gantt | 7 dias | PT §4 | — |
| Carga da agenda de 90 dias | < 2 s | PT §8, PS §6 | [premissa] |
| Cache da agenda | 30 s (invalidado ao enviar solicitação) | PS §6 | [premissa] |
| Fallback de polling da linha do tempo | 15 s | PS §6 | [premissa] |
| Latência máxima da linha do tempo | 5 s após o evento | PS §7 | [premissa] |
| Expiração de sessão por inatividade | 30 min | PS §3 | [premissa] |
| Alertas de consumo do orçado | 80% e 100% | PT §6, PS §3, PN §6 | — |
| Alertas de vencimento de contrato | 90, 60 e 30 dias | PT §5 | — |
| Arredondamento monetário | 2 casas decimais, só no total da linha | PN §4 | — |
| Fração de cobrança `f` | "hora ou fração" (por item de preço) | PT §5 | por item |
| Faixa por permanência (exemplo) | após 48 h | PT §5 | exemplo |
| Multiplicadores horários | noturno, domingo, feriado (sem valores) | PT §5 | sem valor |
| Limite de alçada por % de desconto | existe, **desligado** | PT §5, PN §4, §8 | — |
| Aprovação/confirmação automática | existe, **desligada** | PT §1, §7 | — |
| Moeda | BRL (reais) | PT §5, PS §1, PN §1 | Decidido |
| Fuso de exibição | America/Sao_Paulo; armazenamento UTC | PT §8, PS §2, PN §7 | — |
| Slot terrestre | 60 min | PT §7 | [premissa] |
| Tolerância de chegada terrestre | 60 min antes, 120 min depois | PT §7 | [premissa] |
| Overbooking terrestre | configurável, padrão 0 | PT §7 | — |
| Chave NF-e | 44 dígitos | A, PT §7 | — |
| Volume terrestre | cerca de 4–5 agendamentos/dia | A | a confirmar |
| Prazo de contestação do BM | [PREENCHER] (cláusula) | PT §5, PN §6 | sem valor |
| SLA de resposta do comercial | cláusula, sem valor | PT §5 | sem valor |
| Validade do orçamento/proposta | cláusula / definida na emissão, sem valor | PT §5 | sem valor |
| Antecedência mínima por serviço | cláusula, sem valor | PT §5 | sem valor |
| Cancelamento (janelas e %) | cláusula, sem valor | PT §5 | sem valor |
| Taxa de no-show | cláusula, sem valor | PT §5, §7 | sem valor |
| Tempo livre de armazenagem / hora mínima | cláusula, sem valor | PT §5, §7 | sem valor |
| Prazo da reserva terrestre | "definido na fase 4" | PT §4 | sem valor |
| Índice e data-base de reajuste | [PREENCHER] | PT §2, PN §1 | sem valor |
| Idiomas | pt-BR; inglês opcional | PT §3, PS §1 | [premissa] |
| Acessibilidade | WCAG 2.1 AA | PT §3, PS §2 | — |
| Ambientes | 3 (desenvolvimento, homologação, produção) | PS §6 | — |
| Dados de exemplo (Nautilus) | 3 berços, 3 tabelas, 1 cliente recorrente + 1 novo | PT §8 | — |
| Dados do mock (site) | 2 clientes, 3 berços, 4 embarcações, 1 solicitação por estado | PS §7 | — |
| Referência HHLA | slot 1 h; > 90 min da janela perde a prioridade | A | referência |
| Referência MICT | 1 h antes, 2 h depois; taxa de atraso e no-show | A | referência |
| Referência ANTAQ | metro linear/hora ou fração; faixa após 48 h; dobra se atracada sem operar | A | referência |
| Espera observada após a portaria | 46 min a 4h23 | A, PT §7 | dado histórico |
| Conferência observada | 1 a 42 min | A, PT §7 | dado histórico |
