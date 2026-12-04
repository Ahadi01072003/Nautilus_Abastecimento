# Gestão de Berço, Portal do Cliente e Contratos: design

Data: 04/12/2026 · Status: **rascunho para aprovação** · Fonte: PDF "Gestão de berço, portal do cliente,
contratos e agendamento terrestre" (44 p.). O resumo estruturado do PDF, com as siglas das 4 partes
([A] Análise, [PT] Prompt técnico, [PS] Prompt do site, [PN] Prompt do Nautilus) e as contradições
C1–C22 e lacunas L1–L37, está no anexo `2026-12-04-gestao-de-berco-portal-requisitos.md`.
Marcas usadas aqui: **(usuário)** = decidido com o usuário; **(PDF)** = vem do PDF; **(decisão do construtor)** =
escolha minha, para o usuário conferir.

## 1. Por quê

A expansão da base da OceanPact vai receber embarcações em **3 berços com operação 24 h** para carga,
descarga, comissionamento e descomissionamento (PDF). Hoje não há como o cliente pedir uma janela, ver
o que está livre, receber uma proposta com preço de contrato e assinar o boletim no fim. Cada passo vai
por e-mail e planilha, dois clientes podem disputar a mesma janela e o preço é redigitado.

O módulo liga as pontas que o Nautilus já tem (cadastros, OS, fluxo de etapas, apontamentos,
equipamentos, manutenção) a um **portal comercial para o cliente**. O fluxo é: solicitação → reserva
provisória do berço → orçamento prévio → proposta oficial → aceite → rascunho no Planejamento → OS
lançada → escala → Boletim de Medição (BM) assinado → pré-fatura.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**
- O cliente pede, acompanha e assina tudo pelo portal, sem e-mail paralelo.
- Uma janela nunca é dada a dois clientes. Isso é garantido no banco, não só na tela.
- O preço nunca é digitado do zero: vem do contrato, da tabela padrão ou do Balcão, com a origem gravada. Fica congelado no aceite.
- O Responsável Comercial decide tudo. Nada é aprovado sozinho (PDF; usuário).
- Cliente A nunca vê dado do cliente B, nem na agenda. Isso tem teste automatizado.
- A prova do boletim são os eventos da escala e os apontamentos já feitos na OS.

**Não objetivos (agora)**
- Agendamento terrestre e migração do Smart-Insp: ficam para depois do M4 (usuário).
- App offline (usuário). A execução continua na tela da OS de Operação.
- WhatsApp, AIS, sugestão automática de janela, otimização de berços, emissão de NF, Porto Sem Papel, DUV e ISPS (PDF).
- Integração direta com ERP: a pré-fatura sai em Excel/CSV (usuário).
- Pagamento online (PDF).
- Cálculo de impostos (usuário): os valores são líquidos e a nota fiscal destaca os impostos.
- Escala de equipes e operadores pelo portal (decisão do construtor). A equipe continua sendo escolhida no Planejamento, como hoje.

**Antiobjetivos (seria falha mesmo funcionando)**
- O portal mostrar preço antes da proposta oficial, ou mostrar o nome ou o motivo de outro cliente na agenda.
- Qualquer mudança de estado comercial acontecer sem ação do Responsável Comercial. A única exceção é o vencimento da reserva, que é regra de tempo.
- Mexer no contrato depois do aceite e isso alterar a OS ou o BM.
- Quebrar o que já roda (Planejamento, Operação, Financeiro). Todas as migrações são aditivas.
- Um portal com cara de sistema interno. Ele precisa parecer um produto comercial.

## 3. Decisões já tomadas com o usuário

| Tema | Decisão |
|---|---|
| Onde fica o portal | Dentro do Nautilus, em `/portal`, com visual comercial próprio e login separado do cliente. Lovable e HyperFrames não são usados: o Lovable geraria um app hospedado fora, e o HyperFrames só produz vídeo |
| App de campo | Sem app offline. A linha do tempo e as execuções ficam na OS lançada a partir do aceite |
| Cliente sem contrato | Tabela padrão. O que não estiver nela vai para o Balcão |
| Entrega | Fase por fase (M1 → M4), cada uma validada no site de teste |
| MFA | Código por e-mail por padrão, com app autenticador (TOTP) opcional. O Comercial pode redefinir o MFA |
| Reserva provisória | 48 h. Vence 2 h antes da janela, se isso vier antes. Avisos 24 h e 4 h antes. Uma prorrogação de até 48 h. Máximo de 3 abertas por cliente |
| Agenda | Horizonte de 90 dias, grade de 1 h, folga de 60 min entre atracações |
| Assinatura eletrônica | Interna: login + MFA no ato + carimbo de hora + IP + hash SHA-256 do PDF, atrás de uma interface (dá para trocar por provedor depois) |
| ERP | Pré-fatura exportada em Excel/CSV |
| Contestação do BM | Prazo de 5 dias |
| Notificações | E-mail e aviso no portal. Sem WhatsApp |
| Visual | Azul-marinho com um único acento. Usa o logotipo OceanPact que já está no Nautilus |
| Ordem | A linha do tempo da OS veio primeiro (entregue). Agora o M1 marítimo |
| Base de construção | Em cima do `teste`, que tem o planejamento pausado (reservas de equipamento por dia). Para o módulo ir à produção, o planejamento precisa ser concluído e publicado antes |
| OS no aceite | O aceite confirma o berço e congela os preços na hora, e abre um **rascunho de planejamento** já preenchido. O planejador ajusta as etapas e lança a OS, pelas regras de hoje |
| Metodologia de planejamento | Terceiro modo de planejamento, **por hora**, ao lado de "planejada" (por dia) e "atividade realizada". O rascunho do aceite nasce nesse modo, com data e hora em cada etapa. O resto do planejamento continua por dia |
| Equipamento nos dois modos | Os mesmos equipamentos servem os dois modos. Entre OS por hora, não pode haver sobreposição de horário, e o equipamento pode rodar 24 h. Com OS por dia, as horas da OS por hora entre 08h e 20h somam com as horas/dia do planejamento, até 12 h no dia. O que cai à noite não disputa com o planejamento por dia |
| Impostos | Valores sem impostos. Proposta e BM trazem o aviso "Impostos conforme a legislação, destacados na nota fiscal". Nenhum cálculo fiscal no sistema |

## 4. Abordagens consideradas

1. **Portal dentro do Nautilus, mesmo servidor e banco (escolhida, usuário).** O isolamento é feito no
   servidor, numa base só, e a OS, os equipamentos e a manutenção são lidos direto. O custo é o portal
   dividir a publicação com o sistema interno; isso é mitigado com rotas, sessão e layout separados.
2. **Site separado (Lovable ou outro) consumindo uma API REST do Nautilus**, como o PDF [PS] propõe.
   Dá independência visual, mas obriga a manter dois projetos e um contrato OpenAPI desde o dia 1, além
   de duplicar a autenticação. Seria um app hospedado fora do Nautilus.
3. **Híbrido: portal dentro do Nautilus, mas só falando com uma API `/api/portal/v1`.** É o que
   fazemos dentro da opção 1: as telas do portal só chamam essa API, nunca as internas. Se um dia
   o portal virar site separado, a API já existe (decisão do construtor).

## 5. Arquitetura

- **Portal do cliente:** páginas em `app/portal/**` com layout, CSS e tema próprios (`portal.css`).
  Só chama `app/api/portal/v1/[...path]`. Sessão própria (cookie `nautilus_portal`). Nunca aceita a
  sessão interna e vice-versa.
- **Área interna:** dois módulos novos no menu do Nautilus.
  - **Comercial:** fila de solicitações, orçamentos, propostas, contratos, tabelas, cláusulas, clientes do portal e BM.
  - **Berço:** agenda (Gantt) dos berços, cadastro de berços e bloqueios.
  - O **Planejamento** recebe o rascunho gerado no aceite, em modo **por hora** e marcado com a origem
  (proposta e cliente), e lança a OS.
  - A execução continua em **Operação › Apontamentos**, nessa OS, com a faixa de eventos da escala.
- **Serviços (`lib/`):** `portal-auth.ts` (login, MFA, convite), `portal.ts` (API do portal com filtro
  por cliente), `berths.ts` (berços, bloqueios, disponibilidade), `bookings.ts` (reservas e
  vencimento), `pricing.ts` (motor de cálculo, função pura), `commercial.ts` (solicitação, orçamento,
  proposta, aceite), `contracts.ts`, `port-call.ts` (eventos da escala e extras), `bulletins.ts` (BM,
  contestação, pré-fatura) e `esign.ts` (assinatura interna atrás de uma interface `Signer`).
- **Banco:** migrações aditivas a partir de **0036**, escritas sobre o `teste` (usuário).
  - O `teste` tem 0029, 0030, 0034 e 0035 do planejamento pausado e não tem 0031 a 0033 (Avaliações).
  - O `main` tem 0031 a 0033 e não tem as do planejamento.
  - Por isso, as migrações do módulo não podem depender de 0031 a 0033. Para ir à produção, as do
    planejamento entram antes das do módulo.
  - Horários em `timestamptz`, porque a exclusão por intervalo exige isso.
  - Extensão `btree_gist` para as restrições de exclusão.
- **Documento da API:** `docs/api/portal-v1.yaml` (OpenAPI 3.1), escrito à mão e mantido junto com
  as rotas (decisão do construtor, pedido do PDF [PN]).

## 6. Perfis e permissões

### 6.1 Internos: acessos novos, acumuláveis como os de hoje
| Acesso | Quem | Pode |
|---|---|---|
| `comercial` | Comercial e agendamento | Ver a fila, preparar e ajustar orçamento (sem aprovar), convidar usuários do cliente, redefinir MFA, cadastrar embarcações e projetos para o cliente |
| `comercial_resp` | Responsável Comercial | Tudo do `comercial`, mais: aprovar orçamento e ajuste, emitir e assinar proposta, prorrogar e liberar reserva, reacomodar, resolver contestação, assinar BM, aprovar cadastro de cliente, manter contratos, tabelas e cláusulas |
| `berco` | Planejamento de berço | Ver o Gantt e reacomodar reservas (mover janela ou berço), sem ver nem mudar preço |
| `operacao` (existente) | Supervisor de campo | Registrar eventos da escala, apontamentos e extras na OS |
| `manutencao` (existente) | Manutenção | Criar bloqueio de berço. Equipamento em manutenção já fica indisponível |
| `financeiro` (existente) | Financeiro | Ler BM assinados e exportar pré-faturas |
| Gestor (perfil `manager`) | — | Tudo, como hoje |

O PDF diverge sobre quem edita preço: "Contratos e Comercial" [PT] ou "Administrador" [PN] (C2). Aqui fica
com o `comercial_resp` e o gestor (decisão do construtor).

### 6.2 Do cliente (portal), por convite do Comercial (decisão do construtor, lacuna L1)
| Perfil | Pode |
|---|---|
| Solicitante | Cadastrar embarcação, criar e cancelar solicitação, pedir prorrogação, atualizar ETA/ETD, ver OS ao vivo |
| Aprovador | Tudo do Solicitante, mais: aceitar ou recusar proposta, aprovar ou recusar extra, assinar ou contestar BM, aceitar as condições gerais |
| Financeiro | Ver propostas, BM e documentos (preços visíveis só nesses lugares) |
| Leitor | Ver solicitações, OS e documentos, sem preços e sem ações |

A agência marítima não tem login: o cliente atualiza o ETA (decisão do construtor, L3).

## 7. Modelo de dados (resumo por fase)

Todas as tabelas novas trazem `created_at` e `created_by`/`created_by_name`. Todo dado do cliente
carrega `org_id` (`requester_orgs`, categoria `cliente`).

**Auditoria:** a tabela `audits` existente não serve. Ela só aceita autor que seja membro interno
(trava da 0031 na produção) e guarda só um texto. O módulo usa uma tabela própria, `portal_audits`
(decisão do construtor). Cada linha guarda:
- autor: membro interno, usuário do portal ou `sistema` (vencimento automático);
- entidade, id e ação;
- valor anterior e valor novo, em jsonb, para preço, reserva, evento da escala e boletim;
- IP e hora.

A tabela só recebe linhas novas: nada é alterado nem apagado.

**M1**
- `portal_clients` (1:1 com `requester_orgs`): status do cadastro (`em_analise`, `aprovado`,
  `suspenso`), quem aprovou e quando, tabela padrão vinculada e aceite das condições gerais (versão,
  quem e quando).
- `portal_users`: org, nome, e-mail (login), perfil, hash da senha, MFA (`email` ou `totp`), segredo
  TOTP cifrado (AES-GCM com a chave `PORTAL_TOTP_KEY`), tentativas, bloqueio e ativo.
- `portal_sessions`: sessão com expiração de 30 min por inatividade e 12 h no máximo.
- `portal_invites`: token de uso único, validade de 7 dias.
- `portal_mfa_codes`: código de 6 dígitos com hash, 10 min de validade e 5 tentativas.
- `client_projects`: org, nome (Raia, Bacalhau), centro de custo, referência do cliente e ativo. Lista fechada, criada pelo Comercial.
- `vessels`: org, nome, IMO (validado pelo dígito), MMSI, bandeira, LOA, boca e calado em metros (numeric), tipo e agência (texto).
- `vessel_documents`: tipo, número, validade e arquivo. A validade é conferida contra a janela pedida.
- `portal_notifications`: aviso no portal (lido/não lido). O e-mail usa o `lib/resend.ts` existente.
- `portal_audits`: trilha descrita acima.

**M2**
- `berths`: nome, comprimento útil, calado máximo, boca máxima (opcional, L13), equipamentos fixos, utilidades e status.
  - Cada berço aponta para um local em `locations`, criado junto com ele. A OS e o rascunho exigem um
    local, e é assim que o berço chega ao Planejamento (decisão do construtor).
- `berth_blocks`: berço, período (`tstzrange`), motivo (manutenção, clima, obra, outro) e nota interna. Nunca aparece ao cliente.
- Feriados: reaproveita a tabela `holidays` que já existe (0001), usada no cálculo de prazos
  (`lib/service.ts`). Não se cria outra.
- `services`: código, nome, tipo (carga, descarga, comissionamento, descomissionamento, suprimento, outro), se exige berço, antecedência mínima em horas e fluxo-modelo (`activity_types`) para gerar a OS.
- `contracts`: org, número, vigência, status (`rascunho`, `em_negociacao`, `vigente`, `suspenso`, `encerrado`), contrato-pai (aditivo), índice e data-base de reajuste (texto) e condição de pagamento.
- `price_tables`: nível (`contrato`, `padrao`, `balcao`), contrato quando o nível é contrato, vigência e status.
- `price_items`, versionados (nunca editados; mudar cria nova vigência, como o `finance_client_rates`):
  - tabela e serviço ou equipamento;
  - unidade (`hora`, `dia`, `metro_linear_hora`, `movimento`, `tonelada`, `unidade`);
  - preço em centavos e fração em minutos (60 = hora ou fração);
  - mínimo de quantidade, mínimo de valor e mobilização em centavos;
  - multiplicadores em pontos-base (noturno, domingo, feriado);
  - faixa de permanência (a partir de X horas, multiplicador Y);
  - preço de standby.
- `clauses` e `clause_versions`: texto jurídico versionado e **parâmetros executáveis** (jsonb validado por esquema). Os parâmetros são:
  - cancelamento: faixas de antecedência e percentual;
  - no-show;
  - prazo de contestação, padrão 5 dias;
  - validade da proposta;
  - SLA do comercial;
  - tolerância de chegada;
  - limite de extra.
- `service_requests`: org, projeto, embarcação, serviços, janela pedida (ETA/ETD), referências (PO, OSS, RT em campos próprios), finalidade, status, resultado das validações (jsonb por regra: `ok`, `bloqueio` com motivo ou `alerta`) e número sequencial.
- `request_resources`: equipamento ou tipo, horas estimadas e finalidade.
- `cargo_notices`: Part Number, descrição, quantidade, peso (kg), dimensões (m) e sentido (`embarque` ou `desembarque`).
- `bookings`: cabeçalho da reserva com solicitação, status, `expires_at`, prorrogações, motivo de liberação e marca de reacomodação.
- `booking_slots`, uma linha por recurso (resolve a C17). Campos:
  - reserva;
  - tipo do recurso (`berco` ou `equipamento`) e id;
  - `period tstzrange` e `hold tstzrange`, que no berço é o período mais a folga de 60 min;
  - status copiado do cabeçalho.
  A restrição é `EXCLUDE USING gist (resource_type WITH =, resource_id WITH =, hold WITH &&) WHERE (status IN ('provisoria','confirmada','em_uso'))`.
- `window_interests`: cliente, berço e janela. Avisa quando a janela libera.
- `quotes` e `quote_lines`. A linha guarda:
  - serviço ou equipamento e quantidade ou horas estimadas;
  - o item de preço usado e o nível de origem;
  - a versão da cláusula e o sinal "fora do contrato";
  - o detalhamento do cálculo (jsonb) e o valor em centavos.
  O orçamento guarda as premissas, a versão, o status, o motivo do ajuste e o aprovador.

**M3**
- `proposals`: orçamento aprovado, número (`PROP-AAAA-NNNN`), versão, validade, PDF (bytes ou arquivo), hash, emitida e assinada por, status, e aceite ou recusa (quem, quando, IP e motivo).
- `signatures`: documento (tipo e id), signatário (usuário do portal ou membro), papel, hash SHA-256 do PDF, carimbo de hora, IP, user agent e método do MFA confirmado no ato.
- `plans` ganha `proposal_id` e `booking_id`. É o rascunho aberto no aceite.
- `plans.mode` ganha o valor `por_hora` (a trava passa a aceitar `planejada`, `realizada` e
  `por_hora`). Num plano por hora:
  - o plano, as etapas e as reservas de equipamento guardam data e hora reais, como na atividade
    realizada;
  - `hours_per_day` não se aplica: a reserva vale pelo intervalo exato.
- A trava de reserva (`nautilus_reservation_guard`) é reescrita para os três modos, com a regra da
  seção 9.
- `work_orders` ganha `proposal_id` e `booking_id`, preenchidos no lançamento a partir do rascunho.
- Os preços congelados ficam em `accepted_prices`, uma cópia imutável das linhas aceitas, ligada à
  proposta. A OS lê por `proposal_id`. Assim os preços existem desde o aceite, antes de a OS ser lançada.

**M4**
- `port_call_events`, append-only:
  - OS e tipo (`chegada_fundeio`, `atracacao`, `inicio_operacao`, `fim_operacao`, `desatracacao`, `saida`);
  - quando ocorreu e quando foi registrado;
  - autor, nota, foto opcional e NF-e (chave de 44 dígitos, validada pelo dígito);
  - `corrects_id`: corrigir é registrar um novo evento com motivo (C12).
- `extras`: OS, item (equipamento, serviço ou horas além do previsto), quantidade, motivo, quem registrou, status (`pendente`, `aprovado`, `recusado`), quem decidiu e quando.
- `bulletins`: OS, versão, tipo (`final`, `complementar`; parcial fica para depois), status, PDF, hash e prazo de contestação.
- `bulletin_lines`: previsto, realizado, preço congelado, valor, variação em R$ e %, motivo, evidência, sinal de extra não autorizado e status da linha (`aceita`, `contestada`, `mantida`, `ajustada`, `removida`).
- `contestations`: linha, motivo, anexo, prazo, status e resolução com motivo.
- `pre_invoices`: BM, linhas faturáveis, número (chave de idempotência), status (`gerada`, `exportada`) e arquivo exportado.
- Ocorrências bloqueantes ganham o campo `responsavel` (`cliente`, `oceanpact`, `terceiros`, `forca_maior`), usado para o standby (C4).

## 8. Estados e transições

**Solicitação:**
- Caminho principal: `enviada` → `em_analise` (ao abrir no Comercial) → `proposta_enviada` → `aceita` | `recusada` | `expirada`.
- `cancelada` vale a partir de qualquer estado antes do aceite.
- Quando a reserva vence sem proposta aceita, a solicitação vai para `aguardando_janela`: o cliente escolhe nova janela ou cancela. O PDF cita esse estado sem defini-lo (C14).
- No portal, um estado desconhecido aparece como "Em atualização".

**Reserva (cabeçalho e linhas juntos):**
- `provisoria` nasce no envio, dentro da mesma transação da solicitação.
- `provisoria` → `confirmada` no aceite.
- `provisoria` → `expirada` pela rotina de vencimento.
- `provisoria` → `cancelada` por cancelamento do cliente, recusa da proposta ou liberação pelo Responsável Comercial com motivo (decisão do construtor, L7).
- `confirmada` → `em_uso` no evento de **atracação**.
- `em_uso` → `liberada` no evento de **desatracação**. Nesse momento o período do berço é encurtado para o real, mais a folga.
- `confirmada` → `no_show`, por ação manual do Responsável Comercial com motivo, depois do início da janela, aplicando a cláusula (decisão do construtor, L8).
- `confirmada` → `cancelada` aplica a cláusula de cancelamento.

**Prazo da provisória:** vence em mín(envio + 48 h, início da janela − 2 h). Na emissão da proposta,
o prazo passa a ser a validade da proposta, limitada a 7 dias (parâmetro) e nunca além do início da
janela − 2 h (decisão do construtor, L19). Pode ser prorrogada uma vez, por até 48 h, só pelo
`comercial_resp` com motivo; o cliente apenas pede, e o pedido vira tarefa.

**Orçamento:** `rascunho` (automático no envio) → `em_revisao` → `aprovado` → `substituido`, quando
uma nova versão é criada. Esse é o modelo de [PN], o mais recente (C1).

**Proposta:** `emitida` → `aceita` | `recusada` | `expirada` | `substituida`. Só a versão vigente pode ser aceita.

**Rascunho no Planejamento:** nasce no aceite com status `draft`, igual aos outros rascunhos. Se o
planejador descartar o rascunho, a reserva continua `confirmada` e o Comercial recebe uma tarefa
"aceite sem OS" (decisão do construtor). Nada é cancelado sozinho.

**OS:** usa os estados que já existem: `programada`, `em_andamento`, `encerramento_pendente`,
`concluida` e `cancelada`. A "paralisada" do PDF é a OS com etapa bloqueada, já mostrada como
"Etapa bloqueada".

**BM** (decisão do construtor, L11):
- `rascunho` → `aguardando_assinatura`: o Responsável Comercial assina primeiro, ao enviar.
- Depois, o cliente assina:
  - tudo, e o BM vai para `assinado`;
  - ou só as linhas aceitas, contestando as demais com motivo dentro de 5 dias, e o BM vai para `assinado_com_ressalva`.
- O Responsável Comercial resolve cada linha contestada (mantém, ajusta ou remove, sempre com motivo).
  Quando a última for resolvida, nasce o BM `complementar`, só com essas linhas, e o original vai para `complementar_emitido`.
- O `em_disputa` do PDF vira status por linha, não do documento.
- O BM é imutável depois de assinado.

## 9. Agenda, validações e conflitos

**Validações no envio** (resultado gravado por regra):
- **Bloqueiam o envio:**
  - LOA maior que o comprimento útil + folga (folga configurável, padrão 0 m);
  - calado maior que o calado máximo − folga (folga configurável, padrão 0,5 m);
  - boca maior que a boca máxima, quando cadastrada;
  - janela em bloqueio ou sem disponibilidade;
  - cliente sem cadastro aprovado ou sem contrato vigente nem condições gerais aceitas;
  - limite de 3 provisórias atingido;
  - antecedência mínima do serviço não respeitada.
- **Geram alerta para o Comercial:**
  - documento da embarcação vencido ou vencendo na janela;
  - equipamento pedido indisponível (vai como "sob consulta").

O PDF não diz o que fazer quando uma validação falha (L20). A divisão acima é decisão do construtor.

**Agenda do portal:**
- Grade por berço, 90 dias, 1 h. Só mostra os berços onde a embarcação escolhida cabe (LOA e calado).
- Códigos de cada hora:
  - `disponivel`;
  - `indisponivel`: reservado por outro cliente, bloqueado ou dentro da folga;
  - `sob_consulta`: livre, mas dentro da antecedência mínima ou com equipamento padrão do berço em manutenção;
  - `sua_reserva`: provisória ou confirmada do próprio cliente (L15).
- Cache de 30 s, invalidado em toda mudança de reserva.

**Conflito:**
- A restrição do banco decide: ganha quem gravar primeiro. O segundo recebe 409 com até 3 janelas
  alternativas da mesma duração, nos berços onde a embarcação cabe, a partir da janela pedida, na grade
  de 1 h e dentro do horizonte.
- Quem perde pode registrar interesse e é avisado se a janela liberar, sem reserva automática.

**Equipamentos:**
- O equipamento pedido é reservado na mesma transação.
- A restrição de exclusão só vale dentro de `booking_slots`. O cruzamento com as reservas do
  Planejamento (`reservations`) e com a manutenção (OS de manutenção aberta ou impedimento) fica nas
  travas descritas abaixo.
- No M2, a trava de `booking_slots` já cruza com o planejamento por dia. No M3 entra o modo por hora.
- **Regra de cruzamento (usuário).** Valem três tipos de ocupação de equipamento:
  - **por hora:** reserva de plano `por_hora` e linha de equipamento da reserva do portal, sempre
    pelo intervalo exato;
  - **por dia:** reserva de plano `planejada`, com `hours_per_day` (até 12 h por dia);
  - **atividade realizada:** não disputa, como hoje.
- Regras entre eles:
  - **por hora × por hora:** não pode haver sobreposição de horário. O equipamento pode rodar 24 h.
  - **por hora × por dia,** em cada dia de Brasília: as horas por dia do planejamento, mais as horas
    das ocupações por hora que caem **entre 08h e 20h**, não passam de 12 h. As horas fora desse
    horário não disputam com o planejamento por dia, que não tem turno noturno.
  - Como hoje, rascunho do Planejamento não segura equipamento: só OS lançada disputa, e no mesmo
    plano todas contam. A reserva do portal segura desde o envio.
- **Onde a regra mora:** no banco, não na tela. As travas de `reservations` e de `booking_slots`
  aplicam a mesma regra e travam a linha do equipamento (`FOR UPDATE`), como a trava atual já faz.
  Assim duas gravações ao mesmo tempo, uma no portal e outra no Planejamento, nunca passam juntas
  (decisão do construtor). Uma única função de leitura, `equipmentBusy`, usa a mesma regra para a
  agenda e para as alternativas.
- Equipamento em manutenção não pode ser reservado (PDF, critério 7).

**Bloqueio novo sobre reserva:** a reserva é marcada "reacomodar", o Responsável Comercial é avisado e
nada muda sozinho.

**Reacomodar (`comercial_resp` ou `berco`):** um diálogo escolhe novo berço ou horário, mostra o
impacto nas vizinhas e avisa o cliente afetado. A trilha guarda a versão anterior. Arrastar no Gantt
fica como melhoria, depois do M2 (decisão do construtor).

**ETA/ETD revisado pelo cliente:** se a nova janela couber, a reserva é ajustada. Se não couber,
nada muda: o Comercial recebe o conflito com o efeito nas vizinhas e decide.

## 10. Motor de cálculo (função pura em `lib/pricing.ts`)

**Resolução do preço por linha:** contrato vigente do cliente → tabela padrão → Balcão, usando o valor
vigente na data do serviço. Grava o nível, o item, a cláusula e o sinal "fora do contrato" quando a
linha não sai do contrato. Cliente sem contrato começa na tabela padrão (usuário).

**Faixas horárias:** normal; noturno (22:00–06:00, parâmetro); domingo; feriado (`holidays`). Quando duas
faixas se sobrepõem, vale **o maior multiplicador**, sem multiplicar um pelo outro (decisão do
construtor, ponto aberto do PDF).

**Fórmula do PDF, por faixa b:** `⌈h_b / f⌉ · f · p · m_b`.

**Ordem:**
1. Repartir as horas da janela (ou as horas estimadas do recurso, a partir do início da janela) pelas faixas.
2. Aplicar `⌈h_b/f⌉·f·p·m_b` em cada faixa. O arredondamento para cima da fração é por faixa, como na fórmula.
3. **Faixa de permanência** (ex.: a partir de 48 h): as horas além do limiar recebem o multiplicador
   da faixa, junto com o horário. Vale o maior dos dois. Não é retroativo.
4. **Mínimo de quantidade** (hora mínima): se o total de horas ficar abaixo dele, a diferença entra
   como horas normais.
5. **Mínimo de valor:** piso da linha, `max(valor, mínimo)`. O PDF diz "somam-se" o mínimo, de forma
   ambígua (L16).
6. Somar a mobilização (valor fixo).
7. Arredondar meio para cima a 2 casas, só no total da linha.

**Unidades:**
- `metro_linear_hora`: p × LOA (m) por hora.
- `dia`: fração de 24 h.
- `movimento`, `tonelada`, `unidade`: quantidade × p, com os mínimos e sem faixas.

**Aritmética:** em inteiros (centavos × pontos-base). Nada de ponto flutuante.

**Exemplo (vira teste):** guindaste a R$ 1.000,00/h, fração 60 min, noturno ×1,5, domingo ×2,0, janela
de sábado 20:00 a domingo 03:30 (7,5 h):

| Faixa | Horas | Cálculo | Valor |
|---|---|---|---|
| Normal, sábado 20:00–22:00 | 2 h | ⌈2⌉ × 1.000 × 1,0 | R$ 2.000,00 |
| Noturno, sábado 22:00–24:00 | 2 h | ⌈2⌉ × 1.000 × 1,5 | R$ 3.000,00 |
| Domingo e noturno, 00:00–03:30 | 3,5 h | ⌈3,5⌉ = 4 × 1.000 × 2,0 (o maior) | R$ 8.000,00 |
| **Total da linha** | | | **R$ 13.000,00** |

Com mínimo de 10 h: faltam 2,5 h, que entram como 3 h normais (R$ 3.000,00), e o total vai a R$ 16.000,00.

## 11. Aceite (uma transação, idempotente pela `Idempotency-Key`)

1. Trava a proposta e a reserva.
2. Confere: proposta vigente e `emitida`, reserva `provisoria` e dentro do prazo, e usuário Aprovador
   do mesmo cliente. Se a reserva venceu, responde 409 com alternativas.
3. Pede a confirmação do MFA no ato (código novo) e grava a assinatura (hash do PDF, hora, IP).
4. Proposta vai para `aceita`, reserva para `confirmada`, solicitação para `aceita`.
5. Copia os preços para `accepted_prices`.
6. Abre o **rascunho de planejamento** (usuário), sem lançar:
   - autor: o Responsável Comercial que emitiu a proposta (o rascunho exige um membro interno);
   - cliente, local do berço, descrição com o número da proposta e da solicitação;
   - modo `por_hora`, com início e fim da janela em data e hora;
   - fluxo-modelo do serviço, com as etapas distribuídas na janela;
   - necessidades de equipamento a partir dos recursos reservados;
   - `proposal_id` e `booking_id`.
7. Avisa o cliente, o Responsável Comercial e quem tem Planejamento ("rascunho de escala aguardando
   lançamento"). A mesma chave devolve o mesmo resultado, sem duplicar o rascunho.

**Depois, no Planejamento:** o planejador ajusta os horários das etapas (em data e hora), escolhe
equipamentos e equipe e lança, na mesma tela de hoje. No lançamento:
- a OS herda `proposal_id` e `booking_id`;
- as linhas de equipamento da reserva do portal passam a `transferida`: a reserva do Planejamento
  assume a partir daí, e a restrição de exclusão deixa de contar essas linhas (decisão do construtor);
- o berço continua na reserva do portal, que segue para `em_uso` na atracação.

Enquanto o rascunho não é lançado, quem segura berço e equipamento é a reserva do portal. A
checagem de equipamento do lançamento ignora as linhas da própria reserva.

## 12. Execução, extras, encerramento, BM e pré-fatura (M4)

**Escala:**
- A tela da OS ganha a faixa "Escala", acima da linha do tempo das etapas, com os eventos de chegada, atracação, início e fim da operação, desatracação e saída.
- Os eventos são registrados por quem tem Operação.
- A saída de uma escala com carga de embarque exige a chave da NF-e (C9).
- As paradas continuam como impacto que bloqueia, agora com responsável.

**Extras:**
- O supervisor registra o extra; o Aprovador do cliente decide no portal.
- Extra sem decisão vai ao BM como "não autorizado", em destaque.
- Alertas aos 80% e 100% do orçado (horas e valor), uma vez cada, ao Responsável Comercial e ao cliente.

**Encerramento:** além do que a OS já exige, pede:
- desatracação registrada;
- extras decididos;
- bloqueios resolvidos;
- NF-e na saída quando houver embarque.

O BM em rascunho nasce quando a OS chega a `concluida`.

**Linhas do BM** (previsto × realizado):
- Berço: da atracação à desatracação.
- Equipamentos: dos usos registrados (`equipment_uses`, já usados no Financeiro) ou das etapas.
- Standby: horas bloqueadas com responsável `cliente`.
- Extras e multa de cancelamento ou no-show.

Todas usam os preços congelados.

**Impostos:** nenhum cálculo. O total do BM e da pré-fatura é líquido, com o aviso "Impostos conforme
a legislação, destacados na nota fiscal" (usuário).

**Pré-fatura:** sai das linhas faturáveis (BM assinado e linhas sem disputa) e é exportada em
Excel/CSV, numerada, com reexportação idempotente.

## 13. Portal: telas e visual

- **Visual:**
  - azul-marinho com um único acento e fundo claro;
  - tipografia de produto, cartões com respiro e a linha do tempo vertical já criada;
  - WCAG 2.1 AA, desktop primeiro e responsivo;
  - estados de carregamento, vazio e erro em toda tela;
  - na implementação, usar a skill de design de front-end para o acabamento.
- **Telas:**
  - **Login e convite:** senha e MFA por e-mail ou app. Recuperação de senha por e-mail.
  - **Início:** reservas provisórias com contagem regressiva, propostas aguardando aceite, OS ativas,
    BM aguardando assinatura e documentos perto do vencimento.
  - **Agenda:** grade por berço com seletor de embarcação. Escolher um horário abre o assistente.
  - **Nova solicitação:** assistente de 6 passos (embarcação, serviços, janela, recursos, carga,
    referências e revisão). Não mostra preço. Ao enviar, aparece a reserva com o prazo.
  - **Minhas solicitações:** pedir prorrogação, atualizar ETA e cancelar, mostrando antes a
    consequência da cláusula.
  - **Proposta:** resumo e PDF, com o aviso de impostos. Aceitar com MFA ou recusar com motivo.
    Depois do aceite, a OS aparece como "Em programação" até o Planejamento lançar.
  - **OS ao vivo:** atualização a cada 15 s. Sem SSE, porque as funções da Vercel encerram conexões
    longas (decisão do construtor).
  - **Extras, BM** (assinar ou contestar por linha), **Documentos, Cadastros** (embarcações e
    documentos) e **Notificações**.

## 14. Área interna: telas

- **Comercial › Solicitações:** fila com SLA, validações, reserva e prazo. No detalhe estão o
  orçamento (origem de cada preço em "de onde veio esse valor", ajuste com motivo, aprovar), a emissão
  da proposta (validade, PDF, assinatura) e as tarefas (prorrogação, reacomodação, conflito).
- **Comercial › Contratos, Tabelas, Cláusulas** (com versões) e **Clientes do portal**: aprovação do
  cadastro, usuários, convite, redefinir MFA, projetos e embarcações.
- **Comercial › Boletins:** assinar, resolver contestações e exportar a pré-fatura (o Financeiro também lê).
- **Berço › Agenda:** Gantt de 3 berços por 7 dias, com provisória em cor própria, cliente e prazo
  restante, bloqueios e reacomodar. **Berço › Cadastro:** berços e bloqueios.

## 15. Notificações (e-mail e portal)

| Evento | Quem recebe |
|---|---|
| Solicitação enviada, reserva criada | Responsável Comercial e o cliente (confirmação) |
| Reserva a vencer (24 h e 4 h antes), uma vez cada | Cliente e Responsável Comercial |
| Reserva vencida ou janela de interesse liberada | Cliente e Responsável Comercial, ou quem registrou interesse |
| Pedido de prorrogação, bloqueio sobre reserva, ETA em conflito | Responsável Comercial (tarefa) |
| Reacomodação | Cliente afetado |
| Proposta emitida, aceita ou recusada | Cliente e Responsável Comercial |
| Extra pendente, 80% e 100% do orçado | Aprovadores do cliente e Responsável Comercial |
| BM aguardando assinatura, contestação, complementar | Cliente e Responsável Comercial |
| Contrato a vencer (90, 60, 30 dias) | Responsável Comercial |

## 16. Segurança, assinatura, LGPD e auditoria

- **Senha:** mesma política e hash do login interno.
- **Bloqueio:** 5 tentativas bloqueiam por 15 min.
- **Sessão:** cookie HttpOnly, Secure e SameSite=Lax. 30 min por inatividade, 12 h no máximo.
- **Proteção:** CSRF por cabeçalho de origem; CSP e HSTS já existentes.
- **Isolamento:** toda consulta do portal filtra pelo `org_id` da sessão, no servidor. Acesso cruzado
  devolve 404. Um teste percorre todas as rotas do portal com o usuário de B tentando ler A.
- **Preço:** só nas respostas de proposta e boletim. Um teste confere que nenhuma outra resposta traz
  campos de valor.
- **MFA:** código por e-mail no login e de novo em cada assinatura. TOTP opcional, com segredo
  cifrado. O Comercial pode redefinir.
  - Se o envio de e-mail não estiver configurado no ambiente (`EMAIL_ENABLED` desligado ou o domínio
    do Resend não verificado para destinatários externos), o portal **exige TOTP** no primeiro acesso,
    em vez de travar o login (decisão do construtor).
- **Assinatura:** interface `Signer`, implementada internamente. Grava o hash SHA-256 do PDF, a hora
  do servidor, o IP, o user agent e o MFA do ato. O PDF traz a página de assinaturas com esses dados e
  o hash.
- **Auditoria:** `portal_audits`, só com linhas novas (seção 7).
- **LGPD:** dados pessoais só de usuários e contatos do portal. Há trilha de acesso. Retenção: usuário
  desativado é anonimizado após 5 anos da última assinatura (parâmetro, decisão do construtor).

## 17. Rotina de tempo (vencimento e avisos)

O cron da Vercel neste projeto roda uma vez por dia. A solução tem três partes, sem depender de cron
frequente (decisão do construtor):
1. **Vencimento preguiçoso:** toda leitura ou escrita de agenda e reserva considera vencida a
   provisória com `expires_at` no passado e grava o vencimento na mesma transação, de forma idempotente.
2. **Varredura:** uma função idempotente expira o que venceu e envia os avisos de 24 h e 4 h ainda não
   enviados (marcados por reserva). Roda a cada requisição do portal ou da área comercial, no máximo
   uma vez por minuto, com trava consultiva, e também no cron diário.
3. **Risco:** sem nenhum acesso por horas, um aviso de 4 h pode sair atrasado. O estado da agenda
   nunca fica errado.

## 18. Parâmetros (tela de configuração do Comercial, com padrão)

| Parâmetro | Padrão |
|---|---|
| Prazo da provisória | 48 h |
| Antecedência do vencimento | 2 h |
| Avisos | 24 h e 4 h |
| Prorrogações | 1, de até 48 h |
| Provisórias por cliente | 3 |
| Horizonte e grade | 90 dias e 1 h |
| Folga entre atracações | 60 min |
| Folgas de LOA e calado | 0 m e 0,5 m |
| Validade máxima da proposta | 7 dias |
| Noturno | 22:00–06:00 |
| Contestação | 5 dias |
| Sessão do portal | 30 min |
| Alçada de desconto | desligada |
| Aprovação automática | desligada |

## 19. Fases e "pronto quando"

| Fase | Entrega | Pronto quando (vira teste) |
|---|---|---|
| **M1 Fundação** | Acessos internos novos; clientes do portal com aprovação e condições gerais; usuários por convite; login com MFA (e-mail e TOTP, com TOTP obrigatório sem e-mail); redefinição de MFA; projetos; embarcações e documentos; casca do portal (layout, Início, Cadastros, Notificações); `portal_audits`; teste de vazamento | Dois clientes cadastrados, cada um com usuário e MFA, sem nenhum vazamento entre eles |
| **M2 Berço, contrato e orçamento** | Berços (com local), bloqueios e feriados na tabela existente; reservas com exclusão no banco; agenda do portal; assistente; validações; vencimento, avisos e prorrogação; contratos, tabelas, cláusulas e motor de cálculo; orçamento automático; fila do Comercial; Gantt; reacomodar | Dois envios no mesmo minuto: só um reserva, o outro recebe alternativas. O orçamento bate com o exemplo da seção 10 |
| **M3 Proposta, aceite e OS** | Aprovação do orçamento; proposta em PDF assinada, com aviso de impostos; aceite com MFA (transação única) e recusa; modo de planejamento por hora e trava de cruzamento; rascunho no Planejamento; lançamento ligando a OS à proposta; telas por dia mostrando OS por hora; notificações | O portal aceita uma proposta, o rascunho por hora aparece no Planejamento, o planejador lança e a OS aparece em Operação com os preços congelados. Mudar o contrato depois não muda nada. Um guindaste numa OS por hora das 18h às 06h e numa OS por dia de 10 h no mesmo dia passa; com 11 h no dia, a segunda é recusada |
| **M4 Escala e fechamento** | Eventos da escala; extras com decisão do cliente; alertas 80/100%; encerramento; BM, assinatura e contestação por linha; complementar; pré-fatura em Excel/CSV | Um BM é assinado e outro é contestado e resolvido com complementar; a pré-fatura sai só com as linhas sem disputa |

Cada fase vai ao site de teste (`teste`, esquema `nautilus_teste`) e espera a validação do usuário
antes da próxima. Produção só com aprovação explícita.

## 20. Riscos

- **Dependência do planejamento pausado:** o módulo nasce sobre o `teste` (usuário). Enquanto o
  planejamento não for concluído e publicado, o módulo não vai à produção. Se o planejamento mudar
  de novo o modelo de reserva, só `equipmentBusy` e a abertura do rascunho mudam.
- **Telas por dia com OS por hora:** Gantt, agenda de equipamentos, TV, D+1 e Programação do dia
  foram feitos para dias inteiros. Algumas partes já aceitam período com hora (o previsto do
  Financeiro e a janela de reserva), mas cada tela precisa ser conferida para mostrar uma OS por hora
  sem arredondar para o dia, e para somar as horas certas na demanda do dia. Isso entra no M3, com
  teste por tela.
- **Turno noturno no planejamento por dia:** a regra de cruzamento supõe que o planejamento por dia
  só opera das 08h às 20h, como o código diz hoje. Se um dia ele ganhar turno noturno, a regra muda.
- **Aceite sem OS:** se o rascunho ficar parado, o berço segue confirmado sem OS. A tarefa "aceite sem
  OS" e o aviso ao Planejamento cobrem isso; o Gantt mostra a reserva confirmada sem OS em destaque.
- **Supabase compartilhado:** produção e teste ficam no mesmo projeto. `btree_gist` é extensão do banco
  inteiro; criá-la não muda nada nos esquemas existentes, mas precisa da aprovação do usuário antes de
  ir à produção.
- **Avisos sem cron frequente:** ver seção 17.
- **Validade jurídica da assinatura interna** (Lei 14.063/2020): a interface permite trocar por um
  provedor sem mudar as telas.

## 21. O que fica para o construtor

Nomes de rotas e componentes, layout fino das telas, textos de e-mail, o esquema exato do jsonb das
cláusulas, o algoritmo das alternativas dentro da regra da seção 9, o desenho do PDF da proposta e do
BM, os índices, e como distribuir as etapas do fluxo-modelo dentro da janela no rascunho (o
planejador revisa antes de lançar).
