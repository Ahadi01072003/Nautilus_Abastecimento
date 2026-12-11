import {cookies} from 'next/headers';
import {after} from 'next/server';
import {state,mutate} from '@/lib/service';
import {exportData,exportPreview,exportRefs} from '@/lib/exports';
import {requireRoute} from '@/lib/screen-routes';
import {registryState,registryMutate,checklistVersions} from '@/lib/registry';
import {flowsState,flowsMutate,flowVersion} from '@/lib/flows';
import {revisionMutate} from '@/lib/revision';
import {realizeActivity,validateRealized,recoverableEquipment} from '@/lib/realized';
import {financeConfig,financeRequestsMutate,requestDetail,requestList} from '@/lib/finance-requests';
import {uploadAttachment,downloadAttachment,readAttachmentBody} from '@/lib/finance-files';
import {cancelOrder} from '@/lib/cancel';
import {centralState} from '@/lib/central';
import {maintenancePanel,maintenanceCriteria,maintenanceRecord,maintenanceRecords,maintenanceReadings,maintenanceMutate} from '@/lib/maintenance';
import {planningState,planningMutate,planDetail,availability,ordersList,ordersRefs,ordersSteps,ordersResources} from '@/lib/planning';
import {conditionState,conditionMutate} from '@/lib/condition';
import {financeRates,orderUses,financeMutate,financePanel} from '@/lib/finance';
import {toolsGet,toolsMutate} from '@/lib/tools';
import {loansGet,loansMutate,uploadLoanFile,downloadLoanFile} from '@/lib/tools-loans';
import {orderDetail,operationMutate,startCheck} from '@/lib/operation';
import {opsBoard,opsDashboard} from '@/lib/board';
import {orderWorkbook} from '@/lib/reports';
import {tvData} from '@/lib/tv';
import {quizGet,quizMutate,publicQuiz,publicCheck,publicSubmit,anonymizeExpired,quizExport,quizPdf,quizPdfSample,quizPdfZip,quizPdfZipIds,quizLogo,uploadQuizLogo,MAX_LOGO} from '@/lib/quiz';
import {AppError} from '@/lib/domain';
import {db,env} from '@/lib/db';
import {boundedJSON,sameOrigin,rateLimit,bearerMatches,clientKey} from '@/lib/security';
import {SESSION_COOKIE,SESSION_MAX_MS,sessionMember,login,destroySession,changeOwnPassword} from '@/lib/auth';
import {flushNotifications} from '@/lib/notifications';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=30;

function json(value:unknown,status=200){return Response.json(value,{status,headers:{'Cache-Control':'no-store'}});}
const known=['Etapa da OS fora do planejamento da OS','Responsável sem autorização','Agendamento sem autorização','Agendamento indisponível','Acesso sem autorização','Equipamento incompatível ou inativo','Estoque insuficiente','Quantidade excede','Recebimento excede','Quantidade deve ser inteira','Operador inativo','Estoque alterado durante conferência','Mantenha ao menos um gestor ativo','Cancelamento sem autorização','Estoque sem autorização','Combustível indisponível','Registro sem agendamento exige gestor e justificativa','Solicitante sem acesso ativo','Auditoria sem autorização','Hierarquia de local inválida','Nível do local não pode ser alterado','Dependência circular entre etapas','Versão publicada é imutável','Planejamento lançado não pode ser alterado','Liberação técnica sem autorização','Impedimento técnico não pode ser alterado','Equipamento bloqueado por impedimento técnico','Equipamento reservado no período','Checklist concluído não pode ser alterado','Apontamento não pode ser alterado','Evento de execução não pode ser alterado','Intervalo de execução não pode ser alterado'];
function error(e:unknown){
 if(e instanceof AppError)return json({error:e.message,...(e.code?{code:e.code}:{}),...(e.field?{field:e.field}:{}),...(e.data?{data:e.data}:{})},e.status);
 const pg=e as {code?:string;message?:string;constraint_name?:string};
 const msg=pg?.message||'';
 if(pg?.code==='P0001'){const found=known.find(x=>msg.includes(x));if(found)return json({error:found==='Quantidade excede'?'Quantidade excede a capacidade máxima.':found+'.'},409);}
 if(pg?.code==='23505'){
  if(pg.constraint_name==='idx_appointment_equipment_time')return json({error:'Já existe um agendamento para esse equipamento no mesmo horário. Escolha outro horário.'},409);
  if(pg.constraint_name==='equipment_tag_key')return json({error:'Já existe um equipamento com esta TAG.'},409);
  if(pg.constraint_name==='fuels_name_key')return json({error:'Já existe um combustível com este nome.'},409);
  if(pg.constraint_name==='members_username_key')return json({error:'Este usuário já está em uso. Escolha outro.'},409);
  const unique:Record<string,string>={requester_orgs_name_key:'Já existe uma organização com este nome.',requester_orgs_acronym_key:'Já existe uma organização com esta sigla.',locations_name_key:'Já existe um local com este nome no mesmo nível.',equipment_types_name_key:'Já existe um tipo de equipamento com este nome.',job_functions_name_key:'Já existe uma função com este nome.',occurrence_categories_name_key:'Já existe uma categoria com este nome neste tipo.',activity_types_code_key:'Já existe um tipo de atividade com este código.',activity_types_name_key:'Já existe um tipo de atividade com este nome.',checklist_templates_code_key:'Já existe um checklist com este código.',operators_member_key:'Este usuário já está vinculado a outro colaborador.',materials_name_key:'Já existe um material com este nome.',plans_one_revision_draft:'Esta OS já tem uma revisão em rascunho. Atualize a tela.'};
  if(pg.constraint_name&&unique[pg.constraint_name])return json({error:unique[pg.constraint_name]},409);
  if(pg.constraint_name==='members_email_key')return json({error:'Este e-mail já pertence a outro cadastro.'},409);
  return json({error:'Este cadastro ou lançamento já existe. Atualize a tela.'},409);
 }
 if(pg?.code==='23503')return json({error:'Um item vinculado não existe mais. Atualize a tela e confira a seleção.'},409);
 if(pg?.code==='23514')return json({error:'Os valores informados ultrapassam os limites permitidos. Confira capacidade, mínimo e saldo.'},409);
 console.error('NAUTILUS: falha interna na operação.',pg?.code||'');
 return json({error:'Não foi possível concluir. Atualize a tela e confira o resultado antes de tentar novamente.'},500);
}
async function session(allowPendingPassword=false){
 const token=(await cookies()).get(SESSION_COOKIE)?.value;
 const member=await sessionMember(token);
 if(!member||!token)throw new AppError('Sua sessão expirou. Entre novamente.',401,'AUTH_REQUIRED');
 if(member.must_change_password&&!allowPendingPassword)throw new AppError('Defina sua senha definitiva para continuar.',403);
 return {member,token};
}
function flushLater(req:Request){
 const origin=env().APP_URL||new URL(req.url).origin;
 after(()=>flushNotifications(origin).catch(()=>console.error('NAUTILUS: fila de avisos pendente.')));
}
const route=(req:Request)=>new URL(req.url).pathname.replace(/^\/api\//,'');

export async function GET(req:Request){try{
 const url=new URL(req.url),path=route(req);
 if(path==='health'){
  // Diagnóstico público mínimo: só a categoria da falha, nunca a mensagem ou credenciais.
  try{await db().first('SELECT 1 ok');return json({ok:true});}
  catch(e){const x=e as {code?:string;message?:string};const reason=/tenant or user not found/i.test(x.message||'')?'pooler_tenant':/password authentication/i.test(x.message||'')?'auth':String(x.code||'unknown').slice(0,40);return json({ok:false,reason},503);}
 }
 if(path==='cron/notifications'){
  if(!await bearerMatches(req.headers.get('Authorization'),env().CRON_SECRET))return json({error:'Acesso negado.'},401);
  await rateLimit('cron','cron');
  await db().run('DELETE FROM sessions WHERE expires_at<?',new Date().toISOString());
  await db().run('DELETE FROM rate_limits WHERE window_start<?',Math.floor(Date.now()/60000)-10);
  await db().run('DELETE FROM quiz_tickets WHERE issued_at<?',new Date(Date.now()-24*3600_000).toISOString());
  await anonymizeExpired();
  await flushNotifications(env().APP_URL||url.origin);
  return json({ok:true});
 }
 // Avaliações: questionário público (sem login), limitado por endereço de rede.
 if(path==='public/quiz'){await rateLimit(clientKey(req),'quiz_read');return json(await publicQuiz(url.searchParams.get('token')||''));}
 const {member}=await session();
 // Trava por tela (lib/screen-routes.ts): a rota exige uma das telas que a usam.
 await requireRoute(member,'GET',path,url.searchParams);
 if(path==='state'){await rateLimit(member.id,'read');const result=await state(member,Number(url.searchParams.get('page')||0));flushLater(req);return json(result);}
 if(path==='export'){await rateLimit(member.id,'export');return await exportData(member,url);}
 if(path==='export/preview'){await rateLimit(member.id,'read');return json(await exportPreview(member,url));}
 if(path==='export/refs'){await rateLimit(member.id,'read');return json(await exportRefs(member));}
 if(path==='registry'){await rateLimit(member.id,'read');return json(await registryState(member));}
 if(path==='registry/checklist-versions'){await rateLimit(member.id,'read');return json(await checklistVersions(member,url.searchParams.get('id')||''));}
 if(path==='flows'){await rateLimit(member.id,'read');return json(await flowsState(member));}
 if(path==='flows/version'){await rateLimit(member.id,'read');return json(await flowVersion(member,url.searchParams.get('id')||''));}
 if(path==='central'){await rateLimit(member.id,'read');return json(await centralState(member));}
 if(path==='maint/panel'){await rateLimit(member.id,'read');return json(await maintenancePanel(member,url));}
 if(path==='maint/criteria'){await rateLimit(member.id,'read');return json(await maintenanceCriteria(member));}
 if(path==='maint/record'){await rateLimit(member.id,'read');return json(await maintenanceRecord(member,url.searchParams.get('id')||''));}
 if(path==='maint/records'){await rateLimit(member.id,'read');return json(await maintenanceRecords(member,url));}
 if(path==='maint/readings'){await rateLimit(member.id,'read');return json(await maintenanceReadings(member,url));}
 if(path==='planning'){await rateLimit(member.id,'read');return json(await planningState(member,url.searchParams.get('mode')==='realizada'?'realizada':'planejada'));}
 if(path==='planning/plan'){await rateLimit(member.id,'read');return json(await planDetail(member,url.searchParams.get('id')||''));}
 if(path==='planning/availability'){await rateLimit(member.id,'read');return json(await availability(member,url));}
 if(path==='planning/validate'){await rateLimit(member.id,'read');return json(await validateRealized(member,url.searchParams.get('id')||''));}
 if(path==='planning/recoverable'){await rateLimit(member.id,'read');return json(await recoverableEquipment(member,url));}
 if(path==='orders'){await rateLimit(member.id,'read');return json(await ordersList(member,url));}
 if(path==='orders/steps'){await rateLimit(member.id,'read');return json(await ordersSteps(member,url));}
 if(path==='orders/refs'){await rateLimit(member.id,'read');return json(await ordersRefs(member));}
 if(path==='orders/resources'){await rateLimit(member.id,'read');return json(await ordersResources(member,url));}
 if(path==='ops/board'){await rateLimit(member.id,'read');return json(await opsBoard(member,url));}
 if(path==='ops/dashboard'){await rateLimit(member.id,'read');return json(await opsDashboard(member,url));}
 if(path==='ops/order.xlsx'){await rateLimit(member.id,'export');return await orderWorkbook(member,url.searchParams.get('id')||'');}
 if(path==='ops/order'){await rateLimit(member.id,'read');return json(await orderDetail(member,url.searchParams.get('id')||''));}
 if(path==='ops/start-check'){await rateLimit(member.id,'read');return json(await startCheck(member,url.searchParams.get('stepId')||''));}
 if(path==='tv'){await rateLimit(member.id,'read');return json(await tvData(member,url));}
 if(path==='condition'){await rateLimit(member.id,'read');return json(await conditionState(member));}
 if(path==='finance/rates'){await rateLimit(member.id,'read');return json(await financeRates(member));}
 if(path==='finance/panel'){await rateLimit(member.id,'read');return json(await financePanel(member,url));}
 if(path==='finance/config'){await rateLimit(member.id,'read');return json(await financeConfig(member));}
 if(path==='finance/requests'){await rateLimit(member.id,'read');return json(await requestList(member,url));}
 if(path==='finance/request'){await rateLimit(member.id,'read');return json(await requestDetail(member,url.searchParams.get('id')||''));}
 if(path==='finance/attachment'){await rateLimit(member.id,'read');return await downloadAttachment(member,url.searchParams.get('id')||'');}
 if(path==='tools/loan-file'){await rateLimit(member.id,'read');return await downloadLoanFile(member,url.searchParams.get('id')||'');}
 if(path.startsWith('tools/')){await rateLimit(member.id,'read');return json(await loansGet(path,url,member)??await toolsGet(path,url,member));}
 if(path==='quiz/export'){await rateLimit(member.id,'export');return await quizExport(member,url);}
 if(path==='quiz/pdf-zip'){await rateLimit(member.id,'export');return await quizPdfZip(member,url);}
 if(path==='quiz/pdf'){await rateLimit(member.id,'read');return await quizPdf(member,url.searchParams.get('id')||'',url.searchParams.get('answers')==='1');}
 if(path==='quiz/pdf-sample'){await rateLimit(member.id,'read');return await quizPdfSample(member,url.searchParams.get('id')||'');}
 if(path==='quiz/logo'){await rateLimit(member.id,'read');return await quizLogo(member,url.searchParams.get('id')||'');}
 if(path.startsWith('quiz/')){await rateLimit(member.id,'read');return json(await quizGet(path,url,member));}
 if(path==='finance/order-uses'){await rateLimit(member.id,'read');return json(await orderUses(member,url.searchParams.get('os')||''));}
 return json({error:'Página não encontrada.'},404);
}catch(e){return error(e);}}

export async function POST(req:Request){try{
 const path=route(req);
 sameOrigin(req);
 if(path==='auth/login'){
  await rateLimit(clientKey(req),'login');
  const body=await boundedJSON(req);
  const result=await login(body.username,body.password);
  (await cookies()).set(SESSION_COOKIE,result.token,{httpOnly:true,secure:new URL(req.url).protocol==='https:',sameSite:'lax',path:'/',maxAge:SESSION_MAX_MS/1000});
  return json({ok:true,mustChangePassword:result.mustChangePassword});
 }
 // Avaliações: etapa do CPF e envio das respostas, sem login (o visitante não tem cadastro).
 if(path==='public/quiz/check'){await rateLimit(clientKey(req),'quiz_check');const body=await boundedJSON(req);return json(await publicCheck(String(body.token||''),body));}
 if(path==='public/quiz/submit'){
  const ip=clientKey(req);await rateLimit(ip,'quiz_submit');
  const body=await boundedJSON(req,65536);
  return json(await publicSubmit(String(body.token||''),body,{ipHash:ip,userAgent:req.headers.get('user-agent')||''}));
 }
 if(path==='auth/logout'){
  const jar=await cookies();await destroySession(jar.get(SESSION_COOKIE)?.value);jar.delete(SESSION_COOKIE);
  return json({ok:true});
 }
 if(path==='auth/password'){
  const {member,token}=await session(true);await rateLimit(member.id,'password');
  const body=await boundedJSON(req);
  return json(await changeOwnPassword(member,body.currentPassword,body.newPassword,token));
 }
 const {member}=await session();
 await requireRoute(member,'POST',path);
 await rateLimit(member.id,'write');if(path==='emails/test')await rateLimit(member.id,'email_test');
 // Anexo do Financeiro: corpo binário (até 4 MB), lido antes e no lugar do JSON.
 if(path==='finance/attachments')return json(await uploadAttachment(member,new URL(req.url).searchParams,await readAttachmentBody(req)));
 if(path==='quiz/logo'){const body=await readAttachmentBody(req);if(body.byteLength>MAX_LOGO)throw new AppError('Logotipo acima de 512 KB. Use uma imagem menor.',413);return json(await uploadQuizLogo(member,new URL(req.url).searchParams,body));}
 if(path==='tools/loan-file')return json(await uploadLoanFile(member,new URL(req.url).searchParams,await readAttachmentBody(req)));
 // Fluxos e checklists levam várias etapas/perguntas por envio.
 // Empréstimo, assinatura e devolução levam as duas assinaturas feitas na tela (até 400 KB cada).
 const body=await boundedJSON(req,path==='flows/save'||path==='quiz/save'||path==='quiz/pdf-zip'||path==='registry/checklists'||path==='planning/save'||path==='maint/plan'?262144:path==='tools/loans/issue'||path==='tools/loans/sign'||path==='tools/loans/return'?900000:undefined);
 if(path.startsWith('registry/'))return json(await registryMutate(path,body,member));
 if(path.startsWith('flows/'))return json(await flowsMutate(path,body,member));
 if(path.startsWith('maint/'))return json(await maintenanceMutate(path,body,member));
 if(path==='planning/realize')return json(await realizeActivity(body,member));
 if(path.startsWith('planning/revision/'))return json(await revisionMutate(path,body,member));
 if(path==='planning/cancel')return json(await cancelOrder(body,member));
 if(path.startsWith('planning/'))return json(await planningMutate(path,body,member));
 if(path.startsWith('ops/'))return json(await operationMutate(path,body,member));
 if(path.startsWith('condition/'))return json(await conditionMutate(path,body,member));
 if(path.startsWith('finance/config/')||path==='finance/suppliers'||path.startsWith('finance/requests/')||path==='finance/quotes')return json(await financeRequestsMutate(path,body,member));
 if(path.startsWith('finance/'))return json(await financeMutate(path,body,member));
 // Comprovantes das respostas selecionadas: a lista vai no corpo (até 500 identificadores).
 if(path==='quiz/pdf-zip'){await rateLimit(member.id,'export');return await quizPdfZipIds(member,body.ids,body.answers===true);}
 if(path.startsWith('quiz/'))return json(await quizMutate(path,body,member));
 if(path.startsWith('tools/'))return json(await loansMutate(path,body,member)??await toolsMutate(path,body,member));
 const result=await mutate(path,body,member);
 flushLater(req);
 return json(result);
}catch(e){return error(e);}}
