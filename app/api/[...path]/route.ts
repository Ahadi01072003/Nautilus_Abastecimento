import {createHash} from 'node:crypto';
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
import {centralState} from '@/lib/central';
import {pollAlerts,discountMore,listAlerts,markAlertsRead,alertAccess} from '@/lib/alerts';
import {runDailySweep,sweepIfDue,runLateCheck,lateCheckIfDue,dueReminders} from '@/lib/alert-jobs';
import {profileDefaults,saveProfileDefaults} from '@/lib/alert-config';
import {documentsBoard,documentsEquipment,documentsMutate,uploadDocument,downloadDocument} from '@/lib/documents';
import {maintenancePanel,maintenanceCriteria,maintenanceRecord,maintenanceRecords,maintenanceReadings,maintenanceMutate} from '@/lib/maintenance';
import {maintenanceKpis,maintenanceKpisEquipment} from '@/lib/maintenance-kpis';
import {equipmentChecklists,equipmentChecklist,equipmentChecklistMutate,openNcGroups} from '@/lib/equipment-checklist';
import {planningState,planningMutate,planDetail,availability,ordersList,ordersRefs,ordersSteps,ordersResources} from '@/lib/planning';
import {conditionState,conditionMutate} from '@/lib/condition';
import {financeRates,orderUses,financeMutate,financePanel} from '@/lib/finance';
import {toolsGet,toolsMutate} from '@/lib/tools';
import {loansGet,loansMutate,uploadLoanFile,downloadLoanFile} from '@/lib/tools-loans';
import {capacityGet,capacityMutate} from '@/lib/capacity';
import {d1Get,d1Mutate} from '@/lib/d1';
import {indicatorsGet} from '@/lib/day-indicators';
import {orderDetail,operationMutate,startCheck} from '@/lib/operation';
import {opsBoard,opsDashboard} from '@/lib/board';
import {orderWorkbook} from '@/lib/reports';
import {tvData} from '@/lib/tv';
import {commercialGet,commercialMutate,cancelOrderAndNotify} from '@/lib/portal-admin';
import {AppError} from '@/lib/domain';
import {db,env} from '@/lib/db';
import {json,error} from '@/lib/api-error';
import {boundedJSON,sameOrigin,rateLimit,bearerMatches,clientKey} from '@/lib/security';
import {SESSION_COOKIE,SESSION_MAX_MS,sessionMember,login,destroySession,changeOwnPassword} from '@/lib/auth';
import {flushNotifications} from '@/lib/notifications';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=30;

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
  // Independentes: a falha de uma não impede a outra; no fim responde 500 para o cron aparecer como falho.
  const failed:string[]=[];
  await flushNotifications(env().APP_URL||url.origin).catch(e=>{failed.push('fila');console.error('[cron] fila de avisos falhou:',e instanceof Error?e.message:e);});
  await runDailySweep().catch(e=>{failed.push('rotina');console.error('[cron] rotina diária falhou:',e instanceof Error?e.message:e);});
  await runLateCheck().catch(e=>{failed.push('atraso');console.error('[cron] checagem de atraso falhou:',e instanceof Error?e.message:e);});
  return failed.length?json({error:'Falha no cron: '+failed.join(', ')+'.'},500):json({ok:true});
 }
 const {member,token}=await session();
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
 if(path==='alerts/poll'){await rateLimit(member.id,'alerts');after(async()=>{await sweepIfDue();await lateCheckIfDue();});// Primeiro os novos (já marcados como mostrados), depois os lembretes: o mesmo aviso não volta nas duas listas.
  const me=await alertAccess(member);// um só cadastro lido por requisição
  const since=url.searchParams.get('after'),feed=await pollAlerts(member,since,me),remind=await dueReminders(member,new Date(),me);// `session`: marca do login atual (não é o token), para o resumo "avisos não lidos" aparecer uma vez por login e não por aba.
  return json({...discountMore(feed,remind,since),remind,session:createHash('sha256').update('alertas|'+token).digest('hex').slice(0,16)});}
 if(path==='alerts'){await rateLimit(member.id,'read');return json(await listAlerts(member));}
 if(path==='alerts/profile-defaults'){await rateLimit(member.id,'read');return json(await profileDefaults(member));}
 if(path==='central'){await rateLimit(member.id,'read');return json(await centralState(member));}
 if(path==='maint/documents'){await rateLimit(member.id,'read');return json(await documentsBoard(member));}
 if(path==='maint/documents/download'){await rateLimit(member.id,'read');return await downloadDocument(member,url.searchParams.get('id')||'');}
 if(path==='maint/documents/equipment'){await rateLimit(member.id,'read');return json(await documentsEquipment(member,url.searchParams.get('id')||''));}
 if(path==='maint/kpis'){await rateLimit(member.id,'read');return json(await maintenanceKpis(member,url));}
 if(path==='maint/kpis/equipment'){await rateLimit(member.id,'read');return json(await maintenanceKpisEquipment(member,url));}
 if(path==='maint/panel'){await rateLimit(member.id,'read');return json(await maintenancePanel(member,url));}
 if(path==='maint/criteria'){await rateLimit(member.id,'read');return json(await maintenanceCriteria(member));}
 if(path==='maint/record'){await rateLimit(member.id,'read');return json(await maintenanceRecord(member,url.searchParams.get('id')||''));}
 if(path==='maint/records'){await rateLimit(member.id,'read');return json(await maintenanceRecords(member,url));}
 if(path==='maint/readings'){await rateLimit(member.id,'read');return json(await maintenanceReadings(member,url));}
 if(path==='maint/checklists'){await rateLimit(member.id,'read');return json(await equipmentChecklists(member,url));}
 if(path==='maint/ncs'){await rateLimit(member.id,'read');return json(await openNcGroups(member,url));}
 if(path==='maint/checklist'){await rateLimit(member.id,'read');return json(await equipmentChecklist(member,url.searchParams.get('id')||''));}
 if(path==='planning'){await rateLimit(member.id,'read');return json(await planningState(member,url.searchParams.get('mode')==='realizada'?'realizada':'planejada'));}
 if(path==='planning/plan'){await rateLimit(member.id,'read');return json(await planDetail(member,url.searchParams.get('id')||''));}
 if(path==='planning/availability'){await rateLimit(member.id,'read');return json(await availability(member,url));}
 if(path==='planning/validate'){await rateLimit(member.id,'read');return json(await validateRealized(member,url.searchParams.get('id')||''));}
 if(path==='planning/recoverable'){await rateLimit(member.id,'read');return json(await recoverableEquipment(member,url));}
 if(path==='planning/indicators'){await rateLimit(member.id,'read');return json(await indicatorsGet(path,url,member));}
 if(path==='planning/indicators/export'){await rateLimit(member.id,'export');return await indicatorsGet(path,url,member) as Response;}
 if(path==='planning/d1'||path==='planning/d1/preview'||path==='planning/d1/consolidated'||path==='planning/d1/days'){await rateLimit(member.id,'read');return json(await d1Get(path,url,member));}
 if(path==='planning/bars'){await rateLimit(member.id,'read');return json(await capacityGet(path,url,member));}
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
 if(path.startsWith('commercial/')){await rateLimit(member.id,'read');return json(await commercialGet(path,url,member));}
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
 // Documento de equipamento: corpo binário (até 4 MB), como o anexo do Financeiro.
 if(path==='maint/documents/file')return json(await uploadDocument(member,new URL(req.url).searchParams,await readAttachmentBody(req)));
 if(path==='tools/loan-file')return json(await uploadLoanFile(member,new URL(req.url).searchParams,await readAttachmentBody(req)));
 // Fluxos e checklists levam várias etapas/perguntas por envio.
 // Empréstimo, assinatura e devolução levam as duas assinaturas feitas na tela (até 400 KB cada).
 const body=await boundedJSON(req,path==='flows/save'||path==='registry/checklists'||path==='planning/save'||path==='maint/plan'?262144:path==='tools/loans/issue'||path==='tools/loans/sign'||path==='tools/loans/return'?900000:undefined);
 if(path==='alerts/read')return json(await markAlertsRead(member,body));
 if(path==='alerts/profile-defaults')return json(await saveProfileDefaults(member,body));
 // Links do portal só com APP_URL (sem ele, usuários e links são recusados). E-mails ao cliente saem por after().
 if(path.startsWith('commercial/'))return json(await commercialMutate(path,body,member));
 if(path.startsWith('registry/'))return json(await registryMutate(path,body,member));
 if(path.startsWith('flows/'))return json(await flowsMutate(path,body,member));
 // Checklist do equipamento (fora da OS): Operação ou Manutenção preenchem; antes do maint/ genérico.
 if(path.startsWith('maint/checklist/')||path.startsWith('maint/nc/'))return json(await equipmentChecklistMutate(path,body,member));
 // Documentos dos equipamentos (tipos, envio, encerramento): antes do maint/ genérico.
 if(path.startsWith('maint/documents/'))return json(await documentsMutate(path,body,member));
 if(path.startsWith('maint/'))return json(await maintenanceMutate(path,body,member));
 if(path==='planning/realize')return json(await realizeActivity(body,member));
 if(path.startsWith('planning/revision/'))return json(await revisionMutate(path,body,member));
 if(path==='planning/bars/save')return json(await capacityMutate(path,body,member));
 if(path.startsWith('planning/d1/'))return json(await d1Mutate(path,body,member));
 if(path==='planning/cancel')return json(await cancelOrderAndNotify(body,member));
 if(path.startsWith('planning/'))return json(await planningMutate(path,body,member));
 if(path.startsWith('ops/'))return json(await operationMutate(path,body,member));
 if(path.startsWith('condition/'))return json(await conditionMutate(path,body,member));
 if(path.startsWith('finance/config/')||path==='finance/suppliers'||path.startsWith('finance/requests/')||path==='finance/quotes')return json(await financeRequestsMutate(path,body,member));
 if(path.startsWith('finance/'))return json(await financeMutate(path,body,member));
 if(path.startsWith('tools/'))return json(await loansMutate(path,body,member)??await toolsMutate(path,body,member));
 const result=await mutate(path,body,member);
 flushLater(req);
 return json(result);
}catch(e){return error(e);}}
