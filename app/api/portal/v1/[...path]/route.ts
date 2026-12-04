// Portal do cliente · API v1. Sessão própria no cookie nautilus_portal, lido e gravado pelos cabeçalhos
// da própria requisição e da resposta. O token só vai no Set-Cookie, nunca no corpo. Todo POST passa por sameOrigin.
import {createHash} from 'node:crypto';
import {after} from 'next/server';
import {AppError} from '@/lib/domain';
import {json,error} from '@/lib/api-error';
import {boundedJSON,sameOrigin,rateLimit,clientKey,ipOf} from '@/lib/security';
import {readAttachmentBody} from '@/lib/finance-files';
import {portalMailer} from '@/lib/portal-mail';
import {normalizeEmail} from '@/lib/portal-rules';
import {PORTAL_COOKIE,PORTAL_MAX_MS,portalLogin,portalSession,portalLogout,sendLoginCode,verifyLoginCode,startTotp,confirmTotp,verifyTotp,inviteInfo,acceptInvite,requestPasswordReset,type PortalSession} from '@/lib/portal-auth';
import {PORTAL_GET,PORTAL_POST,allowAction,confirmPassword,trustedOrigin,uploadVesselDocument,type Ctx} from '@/lib/portal';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

const PUBLIC_POST=new Set(['auth/login','auth/invite/accept','auth/password/forgot','auth/password/reset']);
const MFA_POST=new Set(['auth/mfa/send','auth/mfa/verify','auth/totp/start','auth/totp/confirm','auth/totp/verify','auth/logout']);
const UPLOAD='vessel-documents/upload';

const route=(req:Request)=>new URL(req.url).pathname.replace(/^\/api\/portal\/v1\//,'');
const notFound=()=>json({error:'Página não encontrada.'},404);
function tokenOf(req:Request){
 for(const part of (req.headers.get('Cookie')||'').split(';')){
  const i=part.indexOf('=');
  if(i>0&&part.slice(0,i).trim()===PORTAL_COOKIE)return part.slice(i+1).trim()||undefined;
 }
 return undefined;
}
const isHttps=(req:Request)=>new URL(req.url).protocol==='https:'||(req.headers.get('x-forwarded-proto')||'').split(',')[0].trim().toLowerCase()==='https';
function withCookie(req:Request,res:Response,value:string,maxAge:number){
 res.headers.append('Set-Cookie',`${PORTAL_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req)?'; Secure':''}`);
 return res;
}
const ctxOf=(req:Request,s:PortalSession):Ctx=>({s,ip:ipOf(req),origin:trustedOrigin(req)||''});

async function fullSession(req:Request){
 const s=await portalSession(tokenOf(req),{allowPendingMfa:true});
 if(!s)throw new AppError('Sua sessão expirou. Entre novamente.',401,'AUTH_REQUIRED');
 if(!s.mfaOk)throw new AppError('Confirme o acesso para continuar.',401,'MFA_REQUIRED');
 return s;
}
/** Depois da resposta, para o tempo de resposta não revelar se o e-mail existe. Fora do Next (testes), roda na hora. */
async function afterResponse(task:()=>Promise<unknown>){
 const run=()=>task().catch(()=>console.error('portal: falha na recuperação de senha'));
 try{after(run);}catch{await run();}
}

async function publicPost(req:Request,path:string){
 await rateLimit(clientKey(req),'portal_login');
 const body=await boundedJSON(req),ip=ipOf(req);
 if(path==='auth/login'){
  const {token,next}=await portalLogin(body.email,body.password,ip);
  return withCookie(req,json({next}),token,PORTAL_MAX_MS/1000);
 }
 if(path==='auth/invite/accept'||path==='auth/password/reset')return json(await acceptInvite(body.token,body.password,ip));
 // auth/password/forgot: também limitado por e-mail; a resposta é a mesma, exista o e-mail ou não.
 const mail=normalizeEmail(body.email);
 await rateLimit('reset_'+createHash('sha256').update(mail).digest('hex').slice(0,32),'portal_reset');
 const base=trustedOrigin(req);
 if(!base)throw new AppError('Recuperação de senha indisponível no momento. Fale com o Comercial da Nautilus.',503);
 const reset=()=>requestPasswordReset(mail,base);
 if(!portalMailer().available())return json(await reset());
 await afterResponse(reset);
 return json({ok:true});
}

async function mfaPost(req:Request,path:string){
 const token=tokenOf(req);
 if(path==='auth/logout'){
  // Sem limite: sair sempre apaga a sessão e o cookie.
  await portalLogout(token,ipOf(req));
  return withCookie(req,json({ok:true}),'',0);
 }
 const s=await portalSession(token,{allowPendingMfa:true});
 if(!s)throw new AppError('Sua sessão expirou. Entre novamente.',401,'AUTH_REQUIRED');
 await rateLimit(s.sessionId,'portal_mfa');
 if(path==='auth/mfa/send')return json(await sendLoginCode(s));
 if(path==='auth/totp/start'){
  // Com o acesso já confirmado, cadastrar o app pede a senha atual (cookie roubado não troca o MFA).
  // No primeiro acesso (sessão pendente), segue sem senha.
  // Senha errada conta para o bloqueio; no bloqueio, todas as sessões do usuário são encerradas (423).
  if(s.mfaOk)await confirmPassword(s,(await boundedJSON(req)).password,ipOf(req));
  return json(await startTotp(s,ipOf(req)));
 }
 const body=await boundedJSON(req),ip=ipOf(req);
 // MFA confirmado troca o token da sessão: o novo vai só no cookie, o antigo deixa de valer.
 const done=path==='auth/mfa/verify'?await verifyLoginCode(s,body.code,ip)
  :path==='auth/totp/confirm'?await confirmTotp(s,body.code,ip)
  :await verifyTotp(s,body.code,ip);
 return withCookie(req,json({ok:done.ok}),done.token,PORTAL_MAX_MS/1000);
}

export async function GET(req:Request){try{
 const url=new URL(req.url),path=route(req);
 if(path==='auth/invite'){
  await rateLimit(clientKey(req),'portal_login');
  return json(await inviteInfo(url.searchParams.get('token')));
 }
 if(!Object.hasOwn(PORTAL_GET,path))return notFound();
 const s=await fullSession(req);
 await rateLimit(s.user.id,'portal_read');
 const result=await PORTAL_GET[path](ctxOf(req,s),url);
 return result instanceof Response?result:json(result);
}catch(e){return error(e);}}

export async function POST(req:Request){try{
 sameOrigin(req);
 const path=route(req);
 if(PUBLIC_POST.has(path))return await publicPost(req,path);
 if(MFA_POST.has(path))return await mfaPost(req,path);
 if(path!==UPLOAD&&!Object.hasOwn(PORTAL_POST,path))return notFound();
 const s=await fullSession(req),ctx=ctxOf(req,s);
 allowAction(s,path);
 await rateLimit(s.user.id,'portal_write');
 // Documento da embarcação: corpo binário (até 4 MB), lido no lugar do JSON, como o anexo do Financeiro.
 if(path===UPLOAD)return json(await uploadVesselDocument(ctx,new URL(req.url).searchParams,await readAttachmentBody(req)));
 const body=await boundedJSON(req);
 delete body.orgId;
 return json(await PORTAL_POST[path](ctx,body));
}catch(e){return error(e);}}
