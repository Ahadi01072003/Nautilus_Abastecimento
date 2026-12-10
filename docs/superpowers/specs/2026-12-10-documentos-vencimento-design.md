# Manutenção · Entrega 4: documentações dos equipamentos com vencimento

Status: rascunho para aprovação do usuário (10/12/2026). Passou pela revisão do construtor em 10/12; os achados estão incorporados e marcados como "decisão da revisão".

## 1. Para quem e por quê

- **Pedido do usuário:** cada equipamento tem seus documentos, cada um com prazo de vencimento. A partir de alguns dias antes do vencimento, o sistema gera um alerta diário de proximidade. Depois da data, gera um alerta de vencido até alguém atualizar. Atualizar é anexar o certificado novo e definir a nova data. Cada equipamento mostra o compilado dos seus documentos.
- **Hoje:** nada no sistema guarda documentos de equipamento. Laudos, ARTs, seguros e certificados ficam fora, e o vencimento depende da memória de alguém.
- **O que muda:** a Manutenção vê num lugar só o que está vencido, o que vence logo e o que falta, e recebe o aviso no sino com antecedência suficiente para renovar.
- **Quem usa:** Manutenção e Gestão (cadastram, atualizam e recebem os avisos).

## 2. Objetivos

- **Tipos de documento num catálogo**, cada um com: tem ou não vencimento, prazo de aviso em dias (padrão 3) e para quais tipos de equipamento é exigido.
- **Documentos por equipamento**, com o arquivo (PDF, JPG ou PNG) e a validade. Atualizar guarda uma versão nova; as antigas ficam no histórico, com download.
- **Aba nova Manutenção › Documentos:** quadro da frota (vencidos, vencendo, faltando, em dia) e a ficha de cada equipamento com o compilado dos documentos.
- **Dois avisos diários às 08h**, na rotina da Entrega 3: documentos vencendo e documentos vencidos, agrupados, que levam para a aba.

## 3. Não objetivos

- **Impedir o equipamento** por documento vencido. Decisão do usuário: só alerta.
- **Aviso de documento faltando.** O "faltando" aparece na tela, mas não gera aviso (ver 7.6).
- Lembrete de hora em hora para documento vencido (o aviso diário já repete).
- E-mail, WhatsApp ou push com o sistema fechado.
- Documentos de pessoas (por exemplo, o certificado NR-11 do operador). Fica para depois; a estrutura de tipos serve de base.
- Importação em lote de documentos existentes (planilha ou ZIP).
- Mostrar documentos fora da aba (Indicadores, Planejamento, OS).

## 4. Anti-objetivos (seria fracasso mesmo funcionando)

- **Avalanche das 08h:** um pop-up por documento. Os avisos são dois por dia, no máximo.
- **Perder o certificado anterior.** Nada é apagado: versão e documento encerrado ficam no histórico.
- **O documento que nunca foi cadastrado ficar invisível.** Por isso existe a exigência por tipo de equipamento e o "faltando".
- **Não conseguir anexar pelo celular.** A foto de um certificado tirada no celular passa fácil de 4 MB; a tela reduz a imagem antes de enviar (7.5).

## 5. Decisões do usuário (como decididas, 10/12/2026)

1. **Tipos de documento numa lista, exigida por tipo de equipamento:** cadastra uma vez e marca quais tipos de equipamento exigem cada um; a tela aponta o que falta em cada equipamento.
2. **Documento vencido não impede o equipamento:** só alerta. O equipamento continua disponível no Planejamento.
3. **Prazo de aviso por tipo de documento, padrão 3 dias.**
4. Propostas na primeira mensagem, não contestadas pelo usuário: aba Manutenção › Documentos com quadro da frota e ficha do equipamento; aviso diário às 08h, agrupado, que leva para a aba; vencido repete todo dia até atualizar, sem lembrete de hora em hora; Manutenção e Gestão recebem por padrão; atualizar exige o arquivo e a nova data; nada é apagado; documento que deixou de valer é encerrado com motivo; documento sem vencimento é permitido e nunca avisa; quem edita é a Manutenção e a Gestão; a simulação ganha documentos nos equipamentos `SIM-`.

## 6. Abordagens consideradas

- **A · Tabelas próprias, arquivos no banco e a rotina das 08h da Entrega 3 (escolhida).** Segue o que o sistema já faz: anexos em `bytea` de até 4 MB com o tipo lido do conteúdo (`lib/finance-files.ts`, `tool_loan_files`), avisos por `emitAlert` dentro de `runDailySweep`. Nenhuma peça nova de infraestrutura.
- **B · Arquivos no Supabase Storage.** Tira o limite de 4 MB e deixa o banco menor, mas traz chaves, políticas de acesso e URLs assinadas para algumas centenas de PDFs. Rejeitada: o volume não justifica (conta na seção 9).
- **C · Documentos no Cadastro de equipamentos (Cadastros).** Rejeitada: quem cuida dos documentos e recebe os avisos é a Manutenção, e Cadastros é outro acesso.

## 7. Desenho

### 7.1 Tipos de documento (catálogo)

Diálogo **"Tipos de documento"**, aberto por um botão no topo da aba (como o "Valor/hora por tipo" das Corretivas). Para cada tipo:

| Campo | Regra |
|---|---|
| Nome | obrigatório, único sem diferenciar maiúsculas (ex.: "Laudo de carga", "ART", "Seguro", "Inspeção NR-12") |
| Tem vencimento | sim/não; padrão sim. "Não" serve para manual, nota fiscal e afins |
| Avisar com antecedência de | dias, 0 a 365, padrão 3; só para tipo com vencimento |
| Exigido para | tipos de equipamento (`equipment_types`), em lista agrupada por tipo macro; pode ficar vazio |
| Ativo | tipo inativo some do "faltando" e dos avisos, mas os documentos dele continuam na ficha |

- **"Tem vencimento" só muda enquanto o tipo não tem documentos** (decisão da revisão). Depois disso, a opção fica travada com a explicação; se precisar mudar, cria-se outro tipo.

- Mudar o prazo de aviso vale na hora (a situação é calculada, não gravada).
- A exigência é por **tipo de equipamento**, não por tipo macro: "Guindaste" e "Guindaste de apoio" podem exigir coisas diferentes. Tipo de equipamento novo começa sem exigência.
- Equipamento sem tipo cadastrado não tem exigência: só aparece no quadro se tiver algum documento (decisão da revisão).

### 7.2 Situação de um documento

A data de referência é **hoje em Brasília** (`saoPauloDate`). A validade é uma data civil (sem hora): o documento vale até o fim do dia da validade.

| Situação | Regra | Cor |
|---|---|---|
| Vencido | hoje > validade | vermelho |
| Vencendo | validade − prazo de aviso ≤ hoje ≤ validade | âmbar |
| Em dia | hoje < validade − prazo de aviso | verde |
| Sem vencimento | o tipo não tem vencimento | cinza neutro |
| Faltando | o tipo de equipamento exige o tipo de documento e o equipamento nunca teve esse documento (nem ativo, nem encerrado) | contorno vermelho tracejado |
| Encerrado | o último documento daquele tipo no equipamento foi encerrado e não há outro ativo | cinza, com o motivo |

- Exemplo com prazo 3 e validade 12/12: vencendo de 09/12 a 12/12 ("vence hoje" no dia 12), vencido a partir de 13/12.
- **Um documento ativo por tipo e equipamento.** Para trocar, atualiza (versão nova); não se cadastra um segundo.
- Equipamento inativo sai do quadro, do "faltando" e dos avisos.
- Encerrar um documento exigido tira o equipamento do "faltando" para aquele tipo: é a forma de dizer "não se aplica a este equipamento", com motivo. Anexar de novo **cria outro documento ativo**; o encerrado fica no histórico daquele tipo (decisão da revisão).
- A ficha mostra **uma linha por tipo de documento**; o histórico da linha junta as versões do documento atual e os documentos encerrados antes dele.

### 7.3 Aba Manutenção › Documentos (quadro da frota)

Fica entre "Corretivas" e "Leituras" no menu da Manutenção (`maintenanceModules` e `app/navigation.tsx`). Abre para quem tem o acesso `manutencao` (inclui a Gestão).

```
Documentos                                          [Tipos de documento] [+ Novo documento]
Laudos, certificados e outros documentos de cada equipamento, com vencimento.

 ┌ 2 Vencidos ┐ ┌ 5 Vencendo ┐ ┌ 7 Faltando ┐ ┌ 41 Em dia ┐     ← clicar filtra
 [Tipo macro ▾]  [Situação ▾]  [Buscar TAG ou descrição…]

 TAG      Equipamento          Tipo           Situação                Próximo vencimento
 GT-01    Guindaste 90 t       Guindaste      ● 1 vencido · 1 falta    Laudo de carga · venceu 08/12
 EMP-03   Empilhadeira 4 t     Empilhadeira   ● 1 vencendo             ART · vence 12/12 (em 2 dias)
 PTA-002  Plataforma 12 m      PTA            ● em dia                 Seguro · 20/03/2027
```

- Os contadores contam **documentos** (os faltando contam pares equipamento × tipo exigido).
- Uma linha por equipamento ativo que tenha algum documento ou alguma exigência. Ordem: pior situação primeiro (vencido, vencendo, faltando, em dia), depois a validade mais próxima, depois a TAG.
- O filtro por situação mostra os equipamentos que têm pelo menos um documento naquela situação.
- **Celular (320 e 390):** a tabela vira cartões (TAG e situação na primeira linha, próximo vencimento na segunda); contadores em grade 2 × 2; botões do topo viram um botão "+" e um menu. **Tablet (820):** tabela sem a coluna "Tipo". Alvos de toque de 44 px.

### 7.4 Ficha do equipamento

Clicar numa linha abre a ficha dentro da aba (com "← Documentos" para voltar, como a página do equipamento nos Indicadores).

```
← Documentos
GT-01 · Guindaste 90 t · Guindaste (Guindastes treliçados)

 Laudo de carga        ● Vencido em 08/12/2026        [Atualizar] [Baixar] [⋯]
   enviado por Ana em 05/12/2025 · laudo-gt01-2025.pdf
 Seguro                ◌ Faltando · exigido para Guindaste            [Anexar]
 ART                   ● Em dia · vence 20/01/2027    [Atualizar] [Baixar] [⋯]
 Manual do fabricante  ○ Sem vencimento               [Atualizar] [Baixar] [⋯]
 CRLV                  ○ Encerrado em 02/12 · "equipamento não circula em via pública"
                                                                  [+ Outro documento]
 ⋯ = Histórico (versões anteriores, cada uma com download) · Encerrar
```

- Ordem: exigidos primeiro (pela situação), depois os outros, encerrados por último.
- "+ Outro documento" escolhe entre os tipos ativos que o equipamento ainda não tem.
- **Celular:** cada documento vira um cartão com as ações embaixo, em largura cheia.

### 7.5 Anexar, atualizar e encerrar

- **Novo documento / Anexar** (diálogo): equipamento (já preenchido quando vem da ficha), tipo, validade (obrigatória se o tipo tem vencimento), arquivo (obrigatório) e observação (opcional, até 300 caracteres).
- **Atualizar** (diálogo): nova validade e arquivo novo, os dois obrigatórios, e observação. Grava uma **versão nova**; a anterior vai para o histórico.
- **Validade no passado:** aceita, com o aviso "Essa data já passou: o documento continua vencido." (serve para registrar o que existe hoje).
- **Arquivo:** PDF, JPG ou PNG, até 4 MB, tipo lido do conteúdo (`sniff`), como no Financeiro. No celular, o seletor oferece a câmera. **Imagem acima de 4 MB é reduzida na tela antes de enviar** (lado maior até 2400 px, JPEG); PDF acima de 4 MB é recusado com mensagem clara.
- **Encerrar** (diálogo): motivo obrigatório. O documento sai dos avisos; se for exigido, o equipamento sai do "faltando" para aquele tipo.
- **Download:** de qualquer versão, com o nome original do arquivo.
- Tudo registrado na auditoria (`audit`), como os outros cadastros.

### 7.6 Avisos (rotina das 08h)

Dois tipos novos no catálogo da Entrega 3 (`lib/alert-types.ts`):

| Tipo | Rótulo | Gravidade | Repete de hora em hora |
|---|---|---|---|
| `doc_vencendo` | Documento vencendo | atenção | não |
| `doc_vencido` | Documento vencido | crítico | não |

- Na rotina diária (`runDailySweep`), na mesma transação: um aviso `doc_vencendo` se houver documento vencendo hoje e um `doc_vencido` se houver vencido. Chave de duplicidade por dia (`doc_vencendo:AAAA-MM-DD`).
- Assim, o vencendo aparece todo dia da janela e o vencido aparece **todo dia** até ser atualizado ou encerrado. Não há lembrete de hora em hora.
- **Texto:** título "3 documentos vencendo" / "1 documento vencido"; detalhe com até 3 itens e "e mais k": "GT-01 Laudo de carga (hoje), EMP-03 ART (12/12) e mais 2". Vencidos em ordem do mais antigo.
- **Destino:** a aba Documentos, já filtrada pela situação do aviso. Para isso o link do aviso (`AlertLink` em `lib/alert-types.ts`, `openLink` em `app/workspace.tsx`) ganha um campo opcional de filtro; os tipos atuais não mudam (decisão da revisão).
- **Quem recebe:** padrão do perfil Gestão e Manutenção (`DEFAULT_PROFILE_TYPES` e `alert_profile_defaults`). Pode receber quem tem o acesso `manutencao` (`targetFor`), e o gestor ajusta por pessoa no cadastro, como os outros tipos.
- **Pessoas com lista personalizada:** a migração acrescenta os dois tipos à lista de quem tem perfil Gestão ou Manutenção, para ninguém ficar sem o aviso só porque a lista foi personalizada antes de o tipo existir.
- **Faltando não avisa:** na primeira carga quase tudo estaria faltando, e o aviso diário viraria ruído. O contador "Faltando" fica no quadro.

### 7.7 Dados e servidor

Migração `0042_documentos.sql` (o nome é do construtor):

- `document_types`: id, nome (único em minúsculas), `has_expiry`, `alert_days` (0 a 365, padrão 3), `active`, datas de criação e alteração.
- `document_type_requirements`: (tipo de documento, tipo de equipamento), chave dupla.
- `equipment_documents`: id, equipamento, tipo de documento, situação (`ativo` ou `encerrado`), quem criou e quando, quem encerrou, quando e o motivo. Índice único parcial: um `ativo` por (equipamento, tipo).
- `equipment_document_versions`: id, documento, validade (nula quando o tipo não tem vencimento), observação, `file_name`, `content_type` (PDF/JPG/PNG), `size_bytes` (1 a 4.194.304), `content bytea`, quem enviou e quando. Versão atual = a mais recente.
- **Guardas no banco:** versão não muda nem é apagada; documento encerrado não volta a ativo (anexar de novo cria outro documento); nada é apagado.
- Sementes: os dois tipos de aviso nos padrões de Gestão e Manutenção, e nas listas personalizadas (7.6). Como a 0041 já semeou `alert_profile_defaults`, a 0042 acrescenta com `UPDATE` (sem repetir o tipo), e o teste da migração passa a conferir os 12 tipos.
- **Rotas** (no `app/api/[...path]`, como as outras): GET do quadro, GET da ficha, POST de tipos, envio de arquivo em corpo binário com os campos na URL (como o POST `finance/attachments`), POST de encerrar e GET do download (como o GET `finance/attachment`). Todas exigem o acesso `manutencao` e passam pelo `rateLimit`.
- A lista não traz o `content`; só o download lê o arquivo.

### 7.8 Simulação

- O gerador da simulação ganha um arquivo a mais (`apply-05-documentos.sql`, nome do construtor) que cria, se não existirem, 5 tipos de documento (Laudo de carga, ART, Inspeção NR-12, Seguro, Manual do fabricante) com exigências pelos tipos de equipamento da simulação, e documentos para os 27 `SIM-`: cerca de 2 vencidos, 5 vencendo, 4 faltando e o resto em dia, com um PDF pequeno de exemplo ("Documento simulado").
- O `remove.sql` apaga os documentos dos `SIM-` e mantém os tipos (são configuração, como na Entrega 1).
- No teste, os 3 equipamentos reais vão aparecer como "faltando" quando o tipo deles tiver exigência. É esperado.

## 8. O que fica para o construtor

- Nomes de tabelas, colunas, rotas e componentes; o formato da data no banco (seguir o costume do repositório).
- A forma exata dos contadores e cartões, dentro do visual das outras abas da Manutenção.
- Como a ficha é aberta (estado da aba ou parâmetro), desde que "voltar" funcione e o aviso abra a aba filtrada.
- A redução de imagem na tela (canvas), mantendo a orientação da foto.
- Os dados exatos da simulação, dentro das proporções de 7.8.

## 9. Restrições e riscos

- **Espaço no banco:** os arquivos ficam no Postgres. Estimativa: 30 equipamentos × 4 documentos × 1 renovação por ano × 0,5 MB ≈ 60 MB por ano. Cabe, mas vale conferir o plano do Supabase antes da produção.
- **Produção:** os tipos começam vazios e o usuário cadastra. Migração antes do código, como nas outras entregas, e depois da 0041.
- Na Vercel, a rotina das 08h só roda por cron na produção; no teste, roda na primeira consulta do sino depois das 08h (como na Entrega 3).

## 10. Testes e entrega

- **Testes:** situação por data (bordas: dia da validade, prazo 0, virada do dia em Brasília depois das 21h); faltando e encerrado; um ativo por tipo; guardas do banco; rotina das 08h (dois avisos no máximo, uma vez por dia, nenhum quando não há nada, texto com "e mais k"); permissões (sem `manutencao` não lê nem envia); envio (tipo pelo conteúdo, 4 MB, nome limpo); migração (sementes e listas personalizadas).
- **Telas:** conferidas em 320, 390, 820 e 1280 (quadro, ficha e os quatro diálogos), com `scripts/ui/check-telas.cjs`.
- **Execução:** um agente implementador e um agente revisor que testa, revisa o projeto e confere as telas em celular, tablet e computador, contestando um ao outro. Revisão final antes do PR para o `teste`.
- **Publicação:** com o ok do usuário para a migração no `nautilus_teste`, o push e o merge; depois, a thread atualiza `.claude/memoria/` e o contexto geral.
