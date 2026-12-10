// Portal do cliente · API v1. Sessão própria no cookie nautilus_portal, lido e gravado pelos cabeçalhos
// da própria requisição e da resposta. O token só vai no Set-Cookie, nunca no corpo. Todo POST passa por sameOrigin.
import {createHash} from 'node:crypto';
import {AppError} from '@/lib/domain';
import {db} from '@/lib/db';
import {submitSignup} from '@/lib/portal-signup';
import {json,error} from '@/lib/api-error';
import {boundedJSON,sameOrigin,rateLimit,clientKey,ipOf} from '@/lib/security';
import {portalMailer} from '@/lib/portal-mail';
import {normalizeEmail} from '@/lib/portal-rules';
import {PORTAL_COOKIE,PORTAL_MAX_MS,portalLogin,portalSession,portalLogout,inviteInfo,acceptInvite,requestPasswordReset} from '@/lib/portal-auth';
import {PORTAL_GET,PORTAL_POST,PORTAL_ROUTES,afterResponse,trustedOrigin} from '@/lib/portal';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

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
async function session(req:Request){
 const s=await portalSession(tokenOf(req));
 if(!s)throw new AppError('Sua sessão expirou. Entre novamente.',401,'AUTH_REQUIRED');
 return s;
}

async function publicPost(req:Request,path:string){
 if(path==='auth/logout'){
  // Sem limite: sair sempre apaga a sessão e o cookie.
  await portalLogout(tokenOf(req),ipOf(req));
  return withCookie(req,json({ok:true}),'',0);
 }
 await rateLimit(clientKey(req),path==='signup'?'portal_signup':'portal_login');
 const body=await boundedJSON(req),ip=ipOf(req);
 if(path==='signup')return json(await submitSignup(db(),body));
 if(path==='auth/login'){
  const {token}=await portalLogin(body.email,body.password,ip);
  return withCookie(req,json({ok:true}),token,PORTAL_MAX_MS/1000);
 }
 if(path==='auth/invite/accept')return json(await acceptInvite(body.token,body.password,ip));
 // auth/password/forgot: também limitado por e-mail; a resposta é a mesma, exista o e-mail ou não.
 const mail=normalizeEmail(body.email);
 await rateLimit('reset_'+createHash('sha256').update(mail).digest('hex').slice(0,32),'portal_reset');
 const base=trustedOrigin();
 if(!base)throw new AppError('Recuperação de senha indisponível no momento. Fale com o Comercial da Nautilus.',503);
 // Sem e-mail ligado, requestPasswordReset responde 409 com a orientação de pedir link ao Comercial.
 if(!portalMailer().available())return json(await requestPasswordReset(mail,base));
 // Depois da resposta, para o tempo de resposta não revelar se o e-mail existe.
 await afterResponse(()=>requestPasswordReset(mail,base),'portal: falha na recuperação de senha');
 return json({ok:true});
}

export async function GET(req:Request){try{
 const url=new URL(req.url),path=route(req);
 if(!PORTAL_ROUTES.GET.includes(path))return notFound();
 if(path==='invite'){
  await rateLimit(clientKey(req),'portal_login');
  return json(await inviteInfo(url.searchParams.get('token')));
 }
 const s=await session(req);
 await rateLimit(s.user.id,'portal_read');
 return json(await PORTAL_GET[path]({s,ip:ipOf(req)},url));
}catch(e){return error(e);}}

export async function POST(req:Request){try{
 sameOrigin(req);
 const path=route(req);
 if(!PORTAL_ROUTES.POST.includes(path))return notFound();
 if(!Object.hasOwn(PORTAL_POST,path))return await publicPost(req,path);
 const s=await session(req);
 await rateLimit(s.user.id,'portal_write');
 const body=await boundedJSON(req);
 delete body.orgId;delete body.userId;
 return json(await PORTAL_POST[path]({s,ip:ipOf(req)},body));
}catch(e){return error(e);}}
