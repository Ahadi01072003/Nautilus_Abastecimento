// Resposta JSON sem cache e tradução de erros (AppError e Postgres) para as rotas da API interna e do portal.
import {AppError} from './domain';

export function json(value:unknown,status=200){return Response.json(value,{status,headers:{'Cache-Control':'no-store'}});}
const known=['Etapa da OS fora do planejamento da OS','Responsável sem autorização','Agendamento sem autorização','Agendamento indisponível','Acesso sem autorização','Equipamento incompatível ou inativo','Estoque insuficiente','Quantidade excede','Recebimento excede','Quantidade deve ser inteira','Operador inativo','Estoque alterado durante conferência','Mantenha ao menos um gestor ativo','Cancelamento sem autorização','Estoque sem autorização','Combustível indisponível','Registro sem agendamento exige gestor e justificativa','Solicitante sem acesso ativo','Auditoria sem autorização','Hierarquia de local inválida','Nível do local não pode ser alterado','Dependência circular entre etapas','Versão publicada é imutável','Planejamento lançado não pode ser alterado','Liberação técnica sem autorização','Impedimento técnico não pode ser alterado','Equipamento bloqueado por impedimento técnico','Equipamento reservado no período','Checklist concluído não pode ser alterado','Apontamento não pode ser alterado','Evento de execução não pode ser alterado','Intervalo de execução não pode ser alterado'];
export function error(e:unknown){
 if(e instanceof AppError)return json({error:e.message,...(e.code?{code:e.code}:{}),...(e.field?{field:e.field}:{}),...(e.data?{data:e.data}:{})},e.status);
 const pg=e as {code?:string;message?:string;constraint_name?:string};
 const msg=pg?.message||'';
 if(pg?.code==='P0001'){const found=known.find(x=>msg.includes(x));if(found)return json({error:found==='Quantidade excede'?'Quantidade excede a capacidade máxima.':found+'.'},409);}
 if(pg?.code==='23505'){
  if(pg.constraint_name==='idx_appointment_equipment_time')return json({error:'Já existe um agendamento para esse equipamento no mesmo horário. Escolha outro horário.'},409);
  if(pg.constraint_name==='equipment_tag_key')return json({error:'Já existe um equipamento com esta TAG.'},409);
  if(pg.constraint_name==='fuels_name_key')return json({error:'Já existe um combustível com este nome.'},409);
  if(pg.constraint_name==='members_username_key')return json({error:'Este usuário já está em uso. Escolha outro.'},409);
  const unique:Record<string,string>={requester_orgs_name_key:'Já existe uma organização com este nome.',requester_orgs_acronym_key:'Já existe uma organização com esta sigla.',locations_name_key:'Já existe um local com este nome no mesmo nível.',equipment_types_name_key:'Já existe um tipo de equipamento com este nome.',job_functions_name_key:'Já existe uma função com este nome.',occurrence_categories_name_key:'Já existe uma categoria com este nome neste tipo.',activity_types_code_key:'Já existe um tipo de atividade com este código.',activity_types_name_key:'Já existe um tipo de atividade com este nome.',checklist_templates_code_key:'Já existe um checklist com este código.',operators_member_key:'Este usuário já está vinculado a outro colaborador.',materials_name_key:'Já existe um material com este nome.',plans_one_revision_draft:'Esta OS já tem uma revisão em rascunho. Atualize a tela.',berths_name_key:'Já existe um berço com este nome.',portal_services_name_key:'Já existe um serviço com este nome.',vessels_org_name_key:'Já existe uma embarcação com este nome para este cliente.',portal_users_email_key:'Este e-mail já tem acesso ao portal.'};
  if(pg.constraint_name&&unique[pg.constraint_name])return json({error:unique[pg.constraint_name]},409);
  if(pg.constraint_name==='members_email_key')return json({error:'Este e-mail já pertence a outro cadastro.'},409);
  return json({error:'Este cadastro ou lançamento já existe. Atualize a tela.'},409);
 }
 if(pg?.code==='23503')return json({error:'Um item vinculado não existe mais. Atualize a tela e confira a seleção.'},409);
 if(pg?.code==='23514')return json({error:'Os valores informados ultrapassam os limites permitidos. Confira capacidade, mínimo e saldo.'},409);
 console.error('NAUTILUS: falha interna na operação.',pg?.code||'');
 return json({error:'Não foi possível concluir. Atualize a tela e confira o resultado antes de tentar novamente.'},500);
}
