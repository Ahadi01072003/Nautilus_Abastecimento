// Listas sugeridas de documentos exigidos do cliente, uma por serviço ativo do nautilus_teste (24 serviços).
// Premissa: são sugestões plausíveis só para demonstração, escritas a partir do nome e da descrição de cada serviço;
// o Comercial precisa revisá-las (a tela mostra "Sugestão do sistema · revise" até alguém salvar o serviço).
// Aplicar somente no nautilus_teste, nunca na produção, uma única vez: grave o texto de suggestedDocumentsScript()
// (BEGIN; + 24 UPDATEs terminados em ponto e vírgula + COMMIT;) num .sql e rode psql <url> -v ON_ERROR_STOP=1 -f arquivo.sql.
// Idempotente por segurança: cada UPDATE só toca o serviço de lista vazia, então rodar de novo (ou depois de o Comercial
// editar a lista) não sobrescreve nada. Sem conexão ao importar.
import {MAX_DOCS} from '../../lib/booking-lines';
import type {ServiceDocument} from '../../lib/booking-lines';

const d=(name:string,description:string):ServiceDocument=>({name,description});

export const SUGGESTED_DOCUMENTS:Record<string,ServiceDocument[]>={
 'Abastecimento de combustível':[d('Autorização de abastecimento do armador','Assinada pelo comandante ou pelo armador, com o volume previsto.'),d('Ficha de segurança (FISPQ) do combustível','Do produto a ser recebido, quando fornecido pelo cliente.'),d('Plano de abastecimento (bunkering)','Sequência de tanques, vazões e contatos de emergência.')],
 'Automação e instrumentação':[d('Lista de sensores e alarmes a verificar','Tags, localização a bordo e sintoma observado.'),d('Diagramas e manuais do sistema','Esquemas elétricos e de controle disponíveis.'),d('APR do cliente','Análise preliminar de risco para trabalho a bordo.')],
 'Calibração de instrumentos':[d('Lista de instrumentos com TAG e faixa','Fabricante, modelo, faixa de medição e número de série.'),d('Último certificado de calibração','Quando existir, para comparação.'),d('Procedimento ou norma de referência','Exigência do armador ou da sociedade classificadora.')],
 'Cargas e sobressalentes':[d('Nota fiscal ou packing list','Relação dos volumes, pesos e destinatário a bordo.'),d('Autorização de recebimento do armador','Indica quem recebe a carga na embarcação.'),d('Ficha de segurança de produtos perigosos','Obrigatória quando houver carga classificada.')],
 'Energia elétrica de terra':[d('Dados elétricos da embarcação','Tensão, frequência, fases e potência máxima do shore power.'),d('Foto ou especificação da tomada de bordo','Tipo de plugue e padrão de conexão.'),d('Autorização do armador para a ligação','Confirma que o cliente aceita a conexão e a medição do consumo.')],
 'Ensaios não destrutivos':[d('Lista de componentes a ensaiar','Local, material e espessura de cada ponto.'),d('Procedimento de ensaio aprovado','Norma e critério de aceitação exigidos pelo cliente.'),d('APR do cliente','Análise preliminar de risco do trabalho a bordo.'),d('Certificados do inspetor','Qualificação do inspetor, se o cliente indicar um próprio.')],
 'Fornecimento de água potável':[d('Autorização de recebimento do armador','Com o volume previsto e os tanques de destino.'),d('Laudo ou certificado dos tanques','Data da última limpeza e análise da água, quando houver.'),d('Padrão da conexão de bordo','Diâmetro e tipo de engate do mangote.')],
 'Içamento de equipamentos':[d('Plano de içamento','Peso, centro de gravidade, pontos de içamento e raio da operação.'),d('Certificado dos acessórios de içamento','Cintas, grilhões e balanças dentro da validade.'),d('APR do cliente','Análise preliminar de risco da movimentação.'),d('Desenho ou ficha técnica da carga','Dimensões e peso informados pelo fabricante.')],
 'Inspeção de equipamentos de salvatagem':[d('Lista dos equipamentos de salvatagem','Baleeiras, botes, turcos e dispositivos, com número de série.'),d('Último relatório de inspeção','Para conferir pendências e prazos.'),d('Certificado do prestador habilitado','Habilitação do fabricante ou da empresa autorizada.')],
 'Inspeção subaquática':[d('APR do cliente','Análise preliminar de risco para o trabalho subaquático.'),d('Autorização de mergulho do armador','Assinada pelo comandante ou pelo armador.'),d('Plano de mergulho','Áreas a inspecionar, profundidade, equipe e plano de emergência.')],
 'Instalação de máquinas e acessórios':[d('Projeto ou croqui de instalação','Posição, fixação e interfaces com a estrutura.'),d('Manual e ficha técnica do equipamento','Peso, dimensões, ligações elétricas e hidráulicas.'),d('APR do cliente','Análise preliminar de risco da instalação.')],
 'Limpeza de tanques e compartimentos':[d('Permissão de entrada em espaço confinado','Emitida pelo responsável do cliente.'),d('Plano de gases do tanque','Último produto armazenado e laudo de atmosfera.'),d('Ficha de segurança (FISPQ) do produto','Do resíduo ou da carga anterior, para o descarte correto.'),d('APR do cliente','Análise preliminar de risco do trabalho a bordo.')],
 'Manutenção elétrica':[d('Descrição do defeito ou da demanda','Sintomas, painéis e circuitos envolvidos.'),d('Diagramas elétricos disponíveis','Unifilares e esquemas dos painéis.'),d('APR do cliente','Análise preliminar de risco, com bloqueio e etiquetagem.')],
 'Motores, bombas e geradores':[d('Lista dos equipamentos e horímetros','Fabricante, modelo, número de série e horas de operação.'),d('Histórico de manutenção','Relatórios e trocas de peças mais recentes.'),d('Manuais do fabricante','Para consulta de torques, folgas e peças.')],
 'Movimentação de módulos':[d('Plano de movimentação','Peso, dimensões, trajeto entre cais e convés e responsável pela operação.'),d('Certificado de acessórios de içamento','Dentro da validade, quando fornecidos pelo cliente.'),d('Desenho ou ficha técnica do módulo','Pontos de fixação e centro de gravidade.')],
 'Pintura do costado e superestrutura':[d('Especificação do esquema de pintura','Tintas, espessuras e número de demãos exigidos.'),d('Ficha técnica e FISPQ das tintas','Quando o material for fornecido pelo cliente.'),d('Mapa das áreas a pintar','Croqui ou fotos das superfícies acima da linha d\'água.')],
 'Recebimento de resíduos':[d('Inventário de resíduos','Tipo, classe e volume de cada resíduo a descarregar.'),d('Livro de registro de lixo ou de óleo','Cópia do registro da embarcação.'),d('Autorização de descarga do armador','Assinada pelo comandante ou pelo armador.')],
 'Reparos no convés':[d('Fotos ou croqui da área a reparar','Localização e extensão do dano.'),d('Especificação do material','Chapas, perfis ou acessórios exigidos.'),d('APR do cliente','Análise preliminar de risco do trabalho no convés.')],
 'Sistema de combate a incêndio':[d('Plano de combate a incêndio da embarcação','Com a localização de bombas, hidrantes e detectores.'),d('Último relatório de inspeção do sistema','Pendências e prazos de recarga ou teste.'),d('Certificado da empresa habilitada','Quando o cliente indicar prestador próprio.')],
 'Sistemas hidráulicos e tubulações':[d('Diagrama hidráulico ou de tubulações','Linhas, válvulas e pressões de trabalho.'),d('Descrição do defeito ou da demanda','Vazamento, perda de pressão ou item a substituir.'),d('Lista de peças e mangueiras','Medidas, pressão e fabricante, quando já conhecidos.')],
 'Soldagem e reparos estruturais':[d('Permissão de trabalho a quente','Emitida pelo responsável do cliente.'),d('Desenho ou croqui do reparo','Chapas, espessuras e extensão da soldagem.'),d('Procedimento de soldagem e qualificação','Exigido pela sociedade classificadora, quando aplicável.'),d('APR do cliente','Análise preliminar de risco do trabalho a quente.')],
 'Teste de carga e certificação':[d('Lista de acessórios a testar','Identificação, capacidade e número de série.'),d('Procedimento de teste aprovado','Carga de prova e critério de aceitação.'),d('Certificados anteriores','Último teste e laudo de cada acessório.')],
 'Tratamento anticorrosivo':[d('Mapa das áreas com corrosão','Fotos ou croqui com a extensão de cada trecho.'),d('Especificação do sistema de proteção','Grau de preparação e esquema de tintas exigido.'),d('APR do cliente','Análise preliminar de risco do trabalho a bordo.')],
 'Ventilação e climatização':[d('Lista dos equipamentos','Ventiladores, exaustores e unidades de ar-condicionado, com modelo e capacidade.'),d('Descrição do defeito ou da demanda','Ruído, vazão baixa, falha de refrigeração.'),d('Manuais e esquemas do fabricante','Para consulta de peças e ligações.')],
};

/** Aspas simples dobradas, para literal SQL. */
const lit=(s:string)=>`'${s.replaceAll("'","''")}'`;

/** Um UPDATE por serviço, uma instrução por linha, sem ponto e vírgula final: só toca serviço de lista vazia (idempotente). */
export function suggestedDocumentsSql():string{
 return Object.entries(SUGGESTED_DOCUMENTS).map(([name,list])=>{
  if(list.length>MAX_DOCS)throw new Error(`Lista longa demais: ${name}`);
  return `UPDATE portal_services SET documents=${lit(JSON.stringify(list))}::jsonb,documents_suggested=1 WHERE lower(name)=lower(${lit(name)}) AND documents='[]'::jsonb`;
 }).join('\n');
}

/** Roteiro pronto para o psql -f: BEGIN; + cada UPDATE terminado em `;` + COMMIT; (tudo ou nada). */
export function suggestedDocumentsScript():string{
 return ['BEGIN;',...suggestedDocumentsSql().split('\n').map(stmt=>`${stmt};`),'COMMIT;'].join('\n')+'\n';
}
