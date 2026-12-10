# Comercial v2 · Entrega 1: cadastro próprio do cliente, classes e tabelas de preço

Status: para aprovação do usuário (10/12/2026). Passou pela revisão do construtor; os achados estão incorporados e
marcados como "decisão da revisão". Ambiente: teste (ramo `teste`, schema `nautilus_teste`).
Base: desenho geral `2026-12-08-portal-comercial-v2-design.md` (Parte A, já aprovada pelo usuário em 08/12) e o portal
enxuto publicado no teste. Este documento detalha só a Entrega 1 e registra o que mudou desde 08/12.

## 1. Para quem e por quê

- **Pedido do usuário (08/12):** o Comercial ganha liberdade comercial. O sistema não decide nada sozinho, só organiza a
  informação. O cliente se cadastra sozinho e o Comercial aprova e escolhe a classe; o preço depende da classe e pode ser
  ajustado por cliente.
- **Hoje:** só o Comercial abre o portal para uma empresa (convite com link de senha). Cada serviço tem um valor/hora
  único, igual para todos os clientes. O tipo de equipamento tem um valor/hora que a Manutenção usa no lucro cessante.
- **O que muda nesta entrega:** cadastro próprio com aprovação, classes Spot, Recorrente e Fixo, preço por classe para
  serviços e tipos de equipamento, preço especial por cliente, ordem de prioridade por classe e avisos no sino para o
  Comercial.
- **Quem usa:** o cliente (portal) e o Comercial (acesso `comercial`; a Gestão passa).

## 2. Divisão do Comercial v2 (proposta em 10/12)

A Parte P do desenho geral (ajustes do Planejamento) já está no teste (migração 0037) e sai desta frente. O restante vira
quatro entregas, cada uma publicada no teste e validada antes da próxima:

1. **Esta:** cadastro próprio, classes e preços (Parte A).
2. Pedido livre: equipamentos no pedido, documentos com "Estou ciente", valor por linha, conflitos de horário e
   contraproposta com outro período (B1 a B4, B6, B8).
3. Recursos: choques com a Manutenção, TAG e reserva na confirmação, dados de demonstração (B5, B7, B9).
4. Boletim de Medição (Parte C).

## 3. Objetivos

- Cadastro próprio no portal (empresa + pessoa), com aprovação ou recusa pelo Comercial; pedido de acesso quando o CNPJ
  já é de uma empresa cliente.
- Três classes de cliente, escolhidas na aprovação e trocáveis a qualquer momento, com histórico.
- Preço por classe (Spot, Recorrente, Fixo) para cada serviço e cada tipo de equipamento, e preço especial por cliente.
- **Uma tabela só para o preço por tipo de equipamento, no Comercial** (decisão do usuário em 10/12, ver 5.4).
- O pedido enviado congela o preço do serviço pela classe do cliente (ou pelo preço especial).
- Ordem sugerida Fixo > Recorrente > Spot nas listas do Comercial.
- Avisos no sino para o Comercial: cadastro em análise, pedido novo e resposta do cliente.

## 4. Não objetivos (ficam para depois)

- Mostrar preço ao cliente no pedido. Hoje ele só vê valor na proposta, e continua assim até a Entrega 2 (B4).
- Usar o preço de equipamento num pedido: o pedido ainda não tem equipamentos (Entrega 2). Nesta entrega a tabela de
  equipamentos existe, é editável e já alimenta o lucro cessante.
- Saldo de contrato do cliente Fixo, envio de documentos pelo portal, consulta do CNPJ na Receita.
- E-mail no teste (continua desligado). Na produção, com o e-mail ligado, aprovação e recusa geram e-mail.
- Produção: nada vai para o schema `nautilus` sem pedido explícito do usuário.

## 5. Anti-objetivos (seria fracasso mesmo funcionando)

- Quem se cadastra descobrir se um CNPJ já é cliente, quem são os usuários dele ou se um e-mail já tem conta.
- Uma pessoa não aprovada conseguir ver ou pedir qualquer coisa no portal.
- Dois preços para a mesma hora de equipamento (Comercial e Manutenção), ou um preço que o Comercial não consegue editar.
- Uma proposta já enviada mudar de valor porque a classe ou a tabela mudou.
- Spam de cadastros enchendo a lista do Comercial sem limite.

## 6. Abordagens

- **Geral (decidida em 08/12):** estender o portal enxuto em vez de criar um módulo de contratos. Menor risco: o fluxo
  pedido → proposta → aceite → confirmação → OS já está testado.
- **Preço por tipo de equipamento (decidida em 10/12).** Três caminhos:
  1. **Uma tabela só, no Comercial (escolhida).** O valor/hora que a Manutenção já tem vira o preço Spot do tipo; o
     lucro cessante usa esse Spot; a Manutenção e os Cadastros gerais só consultam. Um número só, sem divergência.
  2. Duas tabelas: a Manutenção mantém o valor do lucro cessante e o Comercial tem os seus três. Descartada: dois preços
     para a mesma hora.
  3. Uma tabela editada pelas duas áreas. Descartada: o preço de venda passaria a ser mudado por quem não vende.
- **Senha (decidida pelo usuário em 10/12, depois da revisão).** Dois caminhos:
  1. **Senha só depois da aprovação (escolhida).** O cadastro não pede senha. Aprovado, o sistema gera o link de
     definição de senha (o mesmo convite de hoje, 7 dias, uso único): vai por e-mail quando o e-mail está ligado
     (produção) e, no teste, o Comercial copia e entrega. Quem define a senha prova que o e-mail é dele.
  2. Senha no próprio cadastro (como dizia o desenho geral). Descartada: alguém poderia se cadastrar com o e-mail de
     outra pessoa e, se aprovado, entrar com a própria senha; e o cadastro pendente teria uma senha sem bloqueio por
     tentativas.
  Os dados do cadastro ficam numa tabela própria até a aprovação; só então viram usuário do portal. Quem está em
  análise não tem senha e não entra; o portal não mostra a situação do cadastro.
- **CNPJ (decidido pelo usuário em 10/12, depois da revisão).** Dois caminhos:
  1. **Mesma empresa, vários CNPJs (escolhida).** Uma empresa guarda quantos CNPJs tiver (matriz e filiais), com a
     mesma classe e os mesmos preços. Os 8 primeiros dígitos (raiz) identificam o grupo.
  2. Cada CNPJ é uma empresa. Descartada: duplicaria um cliente como a Equinor em várias empresas com preços diferentes.

## 7. Desenho

### 7.1 Cadastro próprio (portal)

- `/portal/entrar` ganha o link "Primeiro acesso? Cadastre sua empresa", que leva a `/portal/cadastro`.
- Formulário:
  - **Empresa:** CNPJ (validado pelos dígitos verificadores, guardado só com os 14 números), razão social, nome fantasia
    (opcional), telefone, cidade, UF.
  - **Você:** nome, cargo, telefone, e-mail (será o login) e a caixa "Li e aceito os termos de uso" com link para
    `/portal/termos`. Sem senha (ver 6).
- Ao enviar, o servidor procura o CNPJ nos CNPJs das empresas (tabela nova, vários por empresa):
  - **CNPJ exato de empresa com portal ativo:** vira **pedido de acesso** àquela empresa.
  - **CNPJ exato de empresa sem portal:** vira **empresa nova em análise**, com essa empresa já selecionada para
    vincular na aprovação.
  - **CNPJ novo com a mesma raiz de uma empresa cadastrada (filial):** vira **empresa nova em análise**, com a empresa do
    grupo já selecionada para vincular ("Mesmo grupo pela raiz do CNPJ"). Vincular acrescenta o CNPJ a ela.
  - **CNPJ desconhecido:** **empresa nova em análise**.
  - Para quem se cadastra, os dois casos têm a mesma resposta e a mesma tela. Nunca aparece o nome da empresa
    encontrada nem os usuários dela.
- Resposta depois de enviar: "Cadastro enviado. O Comercial da Nautilus vai analisar. Quando for aprovado, você
  receberá um link para criar a sua senha."
- Recusas genéricas, sem revelar o motivo real: e-mail que já tem conta, cadastro em análise ou recusado com o mesmo
  e-mail, CNPJ igual a um cadastro em análise do mesmo e-mail. Mensagem: "Não foi possível concluir o cadastro com estes
  dados." Erros de preenchimento (CNPJ inválido, campo vazio) continuam com mensagem clara.
- Limite: no máximo 3 cadastros por minuto por endereço de rede (mecanismo `rateLimit` existente, ação nova
  `portal_signup`), no máximo 10 cadastros em análise com o mesmo CNPJ e um **teto geral de 100 cadastros em análise**
  (acima dele: "Cadastro temporariamente indisponível. Tente mais tarde."). Decisão da revisão: o limite por endereço
  sozinho não segura quem varia o CNPJ.
- A tela de entrar não muda: quem ainda não definiu senha recebe a mensagem de sempre ("E-mail ou senha inválidos.").
- Recusa: com o e-mail ligado (produção), a pessoa recebe "Cadastro não aprovado" com o motivo. No teste, sem e-mail, o
  motivo fica só no Comercial.
- O convite feito pelo Comercial (fluxo atual) continua. Criar usuário com um e-mail que está num cadastro em análise
  é recusado com "Este e-mail tem um cadastro em análise. Analise-o na aba Cadastros."
- **Termos de uso:** página `/portal/termos` com um texto provisório (uso do portal, responsabilidade pelas informações,
  tratamento de dados pessoais conforme a LGPD), marcado como versão 1. O aceite guarda a versão e a data. O texto
  definitivo é do usuário ou do jurídico.

### 7.2 Aprovação (Comercial › Clientes do portal)

- A tela ganha abas: **Clientes**, **Cadastros em análise** (com contador, também no menu) e **Recusados**.
- Lista de cadastros: data, tipo ("Empresa nova" ou "Acesso a empresa existente"), empresa (razão social, CNPJ),
  pessoa (nome, cargo, e-mail, telefone). Mais antigos primeiro.
- **Analisar empresa nova** (diálogo):
  - dados enviados (empresa e pessoa);
  - "Empresas parecidas já cadastradas": mesmo CNPJ ou mesma raiz (se houver, já selecionada) e nomes parecidos com a razão social ou
    o nome fantasia;
  - escolha **Criar empresa nova** (nome no sistema, pré-preenchido com o nome fantasia ou a razão social, sigla e cor,
    porque o cadastro de solicitantes exige) ou **Vincular a uma existente** (acrescenta o CNPJ a ela; recusado se o
    CNPJ já for de outra empresa);
  - **Classe** obrigatória: Spot, Recorrente ou Fixo;
  - botões Aprovar e Recusar (motivo obrigatório, que vai ao cliente por e-mail quando o e-mail está ligado).
  - Aprovar cria ou vincula a empresa (categoria Cliente), abre o portal dela se ainda não tiver (com a classe
    escolhida; se já tinha portal, a classe dela não muda), cria o usuário sem senha, gera o link de definição de senha
    e grava tudo na auditoria. O link segue o padrão de hoje: aparece na tela para o Comercial copiar e entregar
    ("link para entrega manual") e, com o e-mail ligado, vai também por e-mail.
- **Analisar pedido de acesso:** mostra a pessoa, a empresa (com a classe atual) e os usuários ativos dela com o
  domínio do e-mail. Se o domínio do e-mail novo for diferente do de todos os usuários atuais, aparece o aviso
  "E-mail de domínio diferente dos usuários desta empresa: confirme com o cliente antes de aprovar." Aprovar cria o
  usuário naquela empresa e gera o link de senha, como acima; Recusar pede motivo. Decisão da revisão: quem aprova acesso a uma empresa existente libera os
  pedidos e propostas dela, então o diálogo precisa dar ao Comercial o que conferir.
- **Recusados:** lista com o motivo e o botão "Reabrir análise" (volta para em análise; serve para engano do Comercial).
- Tudo auditado: quem aprovou ou recusou, quando, classe escolhida, empresa criada ou vinculada.

### 7.3 Classes

- `spot`, `recorrente`, `fixo`. Toda empresa com portal tem uma classe.
- As empresas que já têm portal começam como **Spot** (no teste, só a Equinor). O Comercial ajusta.
- Na ficha do cliente: os CNPJs da empresa, selo da classe, botão "Trocar classe" (motivo opcional) e o histórico (quem, quando, de → para).
- A troca vale para pedidos novos e para propostas revisadas. Proposta já enviada mantém o valor enviado.
- O pedido guarda a classe do momento do envio (para ordenar e para o Comercial saber com que tabela foi calculado).
  Os pedidos que já existem recebem a classe atual da empresa (Spot) na migração.

### 7.4 Tabelas de preço

- **Serviços (Comercial › Serviços):** cada serviço tem Spot, Recorrente e Fixo (valor/hora). O valor atual vira o Spot.
  O formulário tem o atalho "Preencher Recorrente e Fixo com −10% e −20%", e os três continuam editáveis.
- **Tipos de equipamento (tela nova Comercial › Equipamentos):** lista dos tipos ativos com tipo macro, unidades ativas,
  Spot, Recorrente e Fixo. Mesmo formulário e atalho. Aviso fixo na tela: "O Spot é também a base do lucro cessante da
  Manutenção." Tipo sem preço aparece como "Sem preço" (na Entrega 2 ele não será oferecido ao cliente).
  Um tipo tem os três valores ou nenhum.
- **Preço especial por cliente (ficha do cliente):** lista de "valor/hora especial" por serviço ou por tipo de
  equipamento, ao lado do valor da tabela da classe. Item com especial usa o especial; os demais usam a classe.
  O especial de equipamento só passa a valer num pedido na Entrega 2.
- **Valores iniciais (migração):** Recorrente = Spot −10% e Fixo = Spot −20%, arredondados para a dezena de reais.
  No teste, os tipos ficam assim:

  | Tipo | Spot (hoje) | Recorrente | Fixo |
  |---|---|---|---|
  | Empilhadeira | R$ 180 | R$ 160 | R$ 140 |
  | Guindaste | R$ 1.500 | R$ 1.350 | R$ 1.200 |
  | Guindaste de apoio | R$ 650 | R$ 590 | R$ 520 |
  | PEMT | R$ 150 | R$ 140 | R$ 120 |
  | Ponte 130t, Ponte 50t, Pórtico | R$ 500 | R$ 450 | R$ 400 |
  | PTA | R$ 250 | R$ 230 | R$ 200 |

  Os 24 serviços (R$ 180 a R$ 1.800/h) seguem a mesma regra. Tipo sem valor continua sem preço.
- **Toda alteração de preço é auditada** (antes e depois), inclusive a do serviço, que hoje não é.
- **Pedido:** ao enviar, o servidor usa o preço especial do serviço para aquele cliente ou, sem especial, o da classe, e
  congela no pedido (como hoje já congela o valor/hora). Ao propor, se a tabela de hoje dá outro valor, o diálogo mostra
  "Pela tabela de hoje: R$ X" ao lado do valor calculado no envio; o Comercial digita o valor da proposta como hoje.

### 7.5 Valor/hora na Manutenção e nos Cadastros gerais

- O diálogo da Manutenção "Valor/hora por tipo" vira **"Tipo macro por tipo"**: a Manutenção continua classificando o tipo
  macro, e o valor aparece só para leitura: "R$ 1.500,00/h · preço Spot, definido pelo Comercial".
- O formulário de tipo em Cadastros gerais › Tipos e equipamentos faz o mesmo: tipo macro editável, valor só para
  leitura. O servidor passa a ignorar ou recusar `hourlyValue` vindo dessas duas telas.
- O lucro cessante continua lendo o mesmo campo (o Spot da tabela), nunca o preço de uma classe ou um preço especial.
  Corretivas concluídas não mudam: horas e valor ficam gravados na conclusão, e o valor/hora usado sai da divisão dos
  dois. Corretivas em andamento passam a estimar pelo Spot vigente, como já faziam com o valor/hora.
- A tela Comercial › Equipamentos avisa, ao salvar um Spot diferente: "Este valor também muda a estimativa de lucro
  cessante das corretivas em andamento." (decisão da revisão).

### 7.6 Prioridade

- Comercial › Pedidos do portal: selo da classe em cada pedido. Pedidos em validação, com proposta enviada ou aceitos
  ficam na ordem Fixo > Recorrente > Spot e, dentro da classe, quem pediu primeiro. Os demais (confirmados, recusados,
  cancelados) seguem por data.
- É só ordem e selo: nada é recusado ou confirmado sozinho.

### 7.7 Avisos no sino (módulo novo "Comercial")

| Tipo | Quando | Para onde leva | Lembrete de hora em hora |
|---|---|---|---|
| Cadastro do portal em análise | cadastro enviado | Clientes do portal › Cadastros em análise | sim, até aprovar ou recusar |
| Novo pedido do portal | pedido enviado | Pedidos do portal (o pedido) | sim, até propor, recusar ou cancelar |
| Proposta respondida | cliente aceitou ou recusou | Pedidos do portal (o pedido) | sim, se aceitou, até confirmar ou cancelar |

- Recebem por padrão: perfil Gestão e qualquer pessoa com o acesso `comercial`, seja qual for o perfil. Como o padrão
  da Entrega 3 é por perfil, a regra do acesso `comercial` fica no código (padrão do perfil mais os três tipos para quem
  tem o acesso), e a semente da 0041 só ganha os três tipos na Gestão. Quem já tem lista personalizada e o acesso
  `comercial` recebe os três tipos na migração. O cadastro de usuários continua permitindo ligar e desligar cada tipo.

### 7.8 Telas (esboço)

Portal, cadastro (no celular vira uma coluna):

```
┌ Portal do cliente · Nautilus ─────────────────────────┐
│ Cadastre sua empresa                                   │
│ EMPRESA                                                │
│  CNPJ [00.000.000/0000-00]                             │
│  Razão social [                    ]                   │
│  Nome fantasia (opcional) [            ]               │
│  Telefone [        ]  Cidade [        ]  UF [▾]        │
│ VOCÊ                                                   │
│  Nome [          ]  Cargo [          ]                 │
│  Telefone [        ]  E-mail (login) [            ]    │
│  [ ] Li e aceito os termos de uso                      │
│  [ Enviar cadastro ]           Já tem acesso? Entrar   │
└────────────────────────────────────────────────────────┘
```

Comercial › Clientes do portal › Cadastros em análise, e o diálogo de empresa nova:

```
[Clientes] [Cadastros em análise ③] [Recusados]
09/12 14:10 · Empresa nova · Navemar Offshore Ltda · 12.345.678/0001-90 · Ana Souza (Compradora) [Analisar]
10/12 08:02 · Acesso a empresa existente · Equinor · Pedro Lima (Fiscal)                          [Analisar]

┌ Analisar cadastro · Empresa nova ─────────────────────┐
│ Navemar Offshore Ltda (Navemar) · 12.345.678/0001-90   │
│ Macaé/RJ · (22) 0000-0000 · Ana Souza, Compradora      │
│ Empresas parecidas: Navemar (sem CNPJ)                 │
│   ou "Mesmo grupo pela raiz do CNPJ: …" quando houver  │
│ (•) Criar nova: Nome [Navemar] Sigla [NVM] Cor [■]     │
│ ( ) Vincular a: [Navemar ▾]                            │
│ Classe *  [ Spot ] [ Recorrente ] [ Fixo ]             │
│ [Recusar…]                              [Aprovar]      │
└────────────────────────────────────────────────────────┘
```

Comercial › Equipamentos:

```
Tipo               Macro               Unid.  Spot      Recorrente  Fixo
Guindaste          Guindaste treliçado  7     1.500,00  1.350,00    1.200,00  [Editar]
Empilhadeira       Empilhadeira        11       180,00    160,00      140,00  [Editar]
ⓘ O Spot é também a base do lucro cessante da Manutenção.
```

Ficha do cliente: cabeçalho com nome, CNPJs e selo da classe ("Fixo" + Trocar classe); seções Usuários e Embarcações
(como hoje), **Preços especiais** (item, tabela da classe, especial, editar, remover, "+ Preço especial") e **Histórico
de classe**.

Todas as telas novas ou alteradas são conferidas em 320, 390, 820 e 1280 px, com toques de 44 px no celular e tabelas
virando cartões no celular, no padrão do Comercial.

### 7.9 Regras de acesso

- Cadastro e termos: rotas públicas do portal (sem sessão), com limite por endereço de rede e corpo limitado.
- Aprovação, classes, preços e preços especiais: só com o acesso `comercial` (a Gestão passa).
- A Manutenção e os Cadastros gerais perdem só a edição do valor/hora; o tipo macro continua com eles.
- Nada do cadastro (empresas parecidas, classe, preços) sai em resposta do portal.

## 8. Dados (migração 0044, só estrutura e valores iniciais)

- CNPJs das empresas (tabela nova): empresa, CNPJ de 14 dígitos (único no sistema), quando e por quem foi gravado.
  Uma empresa pode ter vários; nenhum é obrigatório.
- `portal_clients.client_class`: `spot` | `recorrente` | `fixo`, obrigatório (existentes = `spot`).
- Histórico de classe: empresa, de, para, motivo, quando, quem.
- Cadastros do portal (tabela nova): tipo (empresa nova ou acesso), dados da empresa e da pessoa (sem senha), versão
  e data do aceite dos termos, empresa alvo (acesso), situação (em análise, aprovado, recusado), motivo, quem decidiu e
  quando, empresa e usuário resultantes.
- `portal_services`: valores Recorrente e Fixo (o atual vira o Spot), obrigatórios depois do preenchimento inicial.
- `equipment_types`: valores Recorrente e Fixo ao lado do valor atual (o Spot); os três preenchidos ou os três vazios.
- Preços especiais (tabela nova): empresa, serviço ou tipo de equipamento, valor/hora; um por item e empresa.
- `berth_bookings`: a classe do cliente no envio.
- Auditoria: cláusulas novas para o Comercial (cadastro aprovado, recusado e reaberto; classe trocada; preço alterado;
  preço especial; empresa criada ou CNPJ gravado na aprovação), no mesmo cuidado da 0036: o Comercial só cria ou altera
  a empresa que ele mesmo aprovou naquela transação.
- Notificações: os três tipos novos no catálogo e nos padrões por perfil.

## 9. Testes (node:test + Postgres local, padrão do projeto)

- Cadastro: CNPJ válido e inválido; empresa nova; pedido de acesso; mesma resposta para CNPJ conhecido e desconhecido;
  e-mail repetido com a mensagem genérica; limite por endereço; aceite dos termos gravado.
- Quem está em análise não entra (sem senha); o link de senha só existe depois da aprovação e define a senha uma vez.
- CNPJ: exato com portal vira acesso; exato sem portal e mesma raiz viram empresa nova com sugestão de vínculo;
  vincular acrescenta o CNPJ; CNPJ de outra empresa é recusado.
- Aprovação: criar nova, vincular à existente, pedido de acesso, link de senha gerado, recusa com motivo, reabrir,
  auditoria, sem acesso `comercial` recusado.
- Classes: troca com histórico; proposta enviada não muda; pedido novo usa a classe nova.
- Preços: classe, especial, congelado no envio; valores iniciais da migração (arredondamento); tipo com três ou nenhum.
- Manutenção e Cadastros não alteram mais o valor/hora; lucro cessante usa o Spot.
- Avisos: criados nos três eventos, destino certo, lembrete até a causa fechar, padrão para Gestão e `comercial`.
- Ordem Fixo > Recorrente > Spot na lista de pedidos.
- Telas nas quatro larguras.

## 10. O que fica para o construtor decidir

- Nomes de tabelas, colunas e rotas; índices; como achar "nomes parecidos" (sem extensão nova no banco).
- Texto provisório dos termos de uso.
- Detalhes visuais seguindo o padrão das telas do Comercial e do portal.

## 11. Riscos e limitações

- O CNPJ só é conferido pelos dígitos; uma empresa pode digitar o CNPJ de outra. A aprovação humana é a barreira.
- O limite por minuto não impede um cadastro lento e insistente; o limite por CNPJ e a aba de recusados ajudam.
- Sem e-mail no teste, a pessoa só sabe da aprovação ou da recusa pelo Comercial (que entrega o link de senha).
- Mudar o Spot de um tipo muda a estimativa das corretivas em andamento (como já acontecia com o valor/hora).

## 12. Decisões do construtor para o usuário conferir

1. Aviso de domínio de e-mail diferente no pedido de acesso a empresa existente, e teto geral de 100 cadastros em
   análise (7.1, 7.2; decisões da revisão).
2. Na aprovação de empresa nova, o Comercial define o nome no sistema, a sigla e a cor (7.2).
3. Recusado pode ter a análise reaberta pelo Comercial (7.2).
4. Clientes que já têm portal começam como Spot (7.3).
5. Recorrente e Fixo iniciais pela regra −10% e −20% com arredondamento para a dezena (tabela em 7.4).
6. Manutenção e Cadastros gerais mostram o Spot só para leitura e continuam com o tipo macro (7.5).
7. Três avisos novos no sino para Gestão e Comercial, com lembrete até o Comercial agir (7.7).
8. Termos de uso com texto provisório, versão 1 (7.1).
