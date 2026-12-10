// Cadastro próprio no portal (sem senha) e a análise pelo Comercial: aprovar, recusar e reabrir.
// O usuário do portal só nasce na aprovação, sem senha, com o convite de 7 dias. A tela pública nunca revela por que um cadastro
// foi recusado (e-mail com conta, em análise ou recusado devolvem a mesma resposta genérica).
import {randomUUID} from 'node:crypto';
import type {Database,Executor,Row} from './db';
import {AppError,required,text} from './domain';
import {cnpjDigits,cnpjRoot} from './cnpj';
import {isClientClass,type ClientClass} from './commercial-pricing';
import {createInvite} from './portal-auth';
import {portalMailer} from './portal-mail';
import {normalizeEmail} from './portal-rules';
import {linkBase,linkOf,newOrgFields,insertClientOrg} from './portal';
import {TERMS_VERSION} from './portal-terms';
import {audit} from './registry';
import {emitAlert} from './alerts';
import type {Member} from './permissions';

const SUCCESS='Cadastro enviado. O Comercial da Nautilus vai analisar. Quando for aprovado, você receberá um link para criar a sua senha.';
const GENERIC='Não foi possível concluir o cadastro com estes dados.';
const CEILING='Cadastro temporariamente indisponível. Tente mais tarde.';
const STALE='Outra pessoa já analisou este cadastro. Atualize a tela.';
const CNPJ_TAKEN='Este CNPJ já é de outra empresa.';
const MAX_PER_CNPJ=10,MAX_OPEN=100;
const UFS=['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
const PHONE_RE=/^[\d ()+-]{8,20}$/;
const nowIso=()=>new Date().toISOString();
const isUnique=(e:unknown)=>(e as {code?:string}|null)?.code==='23505';

/** Remove caracteres de controle (o `\u0000` derruba o INSERT do Postgres) e os de formato invisíveis (U+202A/U+202C do iPhone, U+202E, U+200B…),
 *  e troca os espaços Unicode (U+00A0 e afins) por espaço comum. Mantém tab e quebras de linha para as regras de cada campo. */
const clean=(v:unknown)=>typeof v==='string'?v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|\p{Cf}/gu,'').replace(/\p{Zs}/gu,' '):v;
const TEXT_FIELDS=['cnpj','legalName','tradeName','companyPhone','city','uf','personName','jobTitle','personPhone','email'];

function phone(v:unknown,label:string){
 const s=text(v,20);
 if(!PHONE_RE.test(s))throw new AppError(`${label} inválido. Use de 8 a 20 caracteres: números, espaço, ( ) + e -.`);
 return s;
}

/** Serializa os envios e as reaberturas: os tetos contam linhas e precisam de uma fila para valer. */
const lockQueue=(tx:Executor)=>tx.first("SELECT pg_advisory_xact_lock(hashtext('portal_signups'))");

/** Cadastro vindo do portal, sem sessão. Validação clara → teto (503) → e-mail existente (recusa genérica) → classificação e INSERT, numa transação. */
export async function submitSignup(ex:Database,raw:Row):Promise<{ok:true;message:string}>{
 // Campo-isca `hp_campo` (escondido na tela; `website` é o nome antigo, aceito na transição): preenchido só por robô. Mesma resposta de sucesso, sem gravar nem avisar.
 if((typeof raw.hp_campo==='string'&&raw.hp_campo.trim())||(typeof raw.website==='string'&&raw.website.trim())){console.warn('portal signup: isca preenchida');return {ok:true,message:SUCCESS};}
 const input:Row=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,clean(v)]));
 if(input.acceptTerms!==true)throw new AppError('Aceite os termos de uso para continuar.');
 // Só texto: lista, objeto ou número viraria "a,b" ou "[object Object]" na fila do Comercial. Ausente só vale no campo opcional.
 for(const k of TEXT_FIELDS)if(!(typeof input[k]==='string'||(k==='tradeName'&&(input[k]===undefined||input[k]===null))))throw new AppError(GENERIC);
 const cnpj=cnpjDigits(input.cnpj);
 const uf=String(input.uf??'').trim().toUpperCase();
 if(!UFS.includes(uf))throw new AppError('UF inválida. Use a sigla do estado (por exemplo, RJ).');
 const f={
  legalName:required(input.legalName,'Razão social',120),tradeName:text(input.tradeName,120),companyPhone:phone(input.companyPhone,'Telefone da empresa'),
  city:required(input.city,'Cidade',120),personName:required(input.personName,'Nome',120),jobTitle:required(input.jobTitle,'Cargo',120),
  personPhone:phone(input.personPhone,'Telefone'),email:normalizeEmail(input.email),
 };
 try{
  await ex.tx(async tx=>{
   await lockQueue(tx);
   const n=await tx.first<{c:number;total:number}>("SELECT count(*) FILTER (WHERE cnpj=?)::int c,count(*)::int total FROM portal_signups WHERE status='em_analise'",cnpj);
   if((n?.c??0)>=MAX_PER_CNPJ||(n?.total??0)>=MAX_OPEN)throw new AppError(CEILING,503);
   if(await tx.first('SELECT 1 FROM portal_users WHERE lower(email)=?',f.email))throw new AppError(GENERIC);
   if(await tx.first("SELECT 1 FROM portal_signups WHERE email=? AND status IN ('em_analise','recusado')",f.email))throw new AppError(GENERIC);
   // Classificação: o CNPJ exato de empresa com portal ativo é pedido de acesso; sem portal, ou só a mesma raiz, é empresa nova com sugestão.
   let kind:'acesso'|'empresa_nova'='empresa_nova',target:string|null=null;
   const exact=await tx.first<{org_id:string;active:number|null}>('SELECT k.org_id,c.active FROM org_cnpjs k LEFT JOIN portal_clients c ON c.org_id=k.org_id WHERE k.cnpj=?',cnpj);
   if(exact){
    target=exact.org_id;
    if(exact.active===1)kind='acesso';
   }else{
    const root=await tx.first<{id:string}>('SELECT o.id FROM org_cnpjs k JOIN requester_orgs o ON o.id=k.org_id WHERE substr(k.cnpj,1,8)=? ORDER BY o.created_at,o.id LIMIT 1',cnpjRoot(cnpj));
    target=root?.id??null;
   }
   const t=nowIso(),id=randomUUID();
   await tx.run(`INSERT INTO portal_signups(id,kind,cnpj,legal_name,trade_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,target_org_id,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,kind,cnpj,f.legalName,f.tradeName,f.companyPhone,f.city,uf,f.personName,f.email,f.personPhone,f.jobTitle,TERMS_VERSION,t,target,t);
   // Aviso do sino na mesma transação; falha do aviso não derruba o cadastro (ponto de salvamento do `emitAlert`).
   await emitAlert(tx,{type:'portal_cadastro',dedupeKey:'portal_cadastro:'+id,title:'Cadastro do portal em análise',detail:`${f.legalName} · ${f.personName}`,refs:{signup:id},at:t});
  });
 }catch(e){
  if(isUnique(e))throw new AppError(GENERIC);
  throw e;
 }
 return {ok:true,message:SUCCESS};
}

// ---------------------------------------------------------------- Sugestão por nome

const STOP=new Set(['ltda','sa','eireli','me','do','da','de','brasil']);
/** Minúsculas, sem acento nem pontuação, sem as palavras que não identificam a empresa (ltda, s.a., eireli, me, do, da, de, brasil). */
function nameTokens(name:string):string[]{
 return name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\bs\.\s?a\b\.?/g,' sa ').split(/[^a-z0-9]+/).filter(w=>w&&!STOP.has(w));
}
/** Ids das empresas cujo nome normalizado divide uma palavra de 4 ou mais letras com `name`, ou contém o outro (ou está contido). */
export function similarOrgs(name:string,orgs:{id:string;name:string}[]):string[]{
 const a=nameTokens(name),an=a.join(' ');
 if(!an)return [];
 const long=new Set(a.filter(w=>w.length>=4));
 return orgs.filter(o=>{
  const b=nameTokens(o.name),bn=b.join(' ');
  if(!bn)return false;
  return b.some(w=>w.length>=4&&long.has(w))||(Math.min(an.length,bn.length)>=3&&(an.includes(bn)||bn.includes(an)));
 }).map(o=>o.id);
}

// ---------------------------------------------------------------- Leitura (Comercial)

export async function pendingSignups(ex:Executor):Promise<number>{
 const r=await ex.first<{n:number}>("SELECT count(*)::int n FROM portal_signups WHERE status='em_analise'");
 return r?.n??0;
}

const SELECT_SIGNUP='SELECT s.*,o.name target_org_name FROM portal_signups s LEFT JOIN requester_orgs o ON o.id=s.target_org_id';

/** Em análise: os mais antigos primeiro. Recusados: os decididos mais recentemente primeiro. */
export function listSignups(ex:Executor,status:'em_analise'|'recusado'):Promise<Row[]>{
 return ex.all(status==='em_analise'?`${SELECT_SIGNUP} WHERE s.status='em_analise' ORDER BY s.created_at,s.id`:`${SELECT_SIGNUP} WHERE s.status='recusado' ORDER BY s.decided_at DESC,s.id LIMIT 500`);
}

export type Suggestion={orgId:string;name:string;acronym:string;reason:'cnpj'|'raiz'|'nome';hasPortal:boolean;clientClass:ClientClass|null;
 /** Só com portal: usuários ativos e se o domínio do e-mail do cadastro difere de todos eles (a conferência de quem aprova um vínculo). */
 users?:{name:string;email:string}[];domainWarning?:boolean};
const domainOf=(e:string)=>e.slice(e.lastIndexOf('@')+1).toLowerCase();
const differs=(users:{email:string}[],email:string)=>users.length>0&&!users.some(u=>domainOf(u.email)===domainOf(email));

export async function signupDetail(ex:Executor,id:string):Promise<{signup:Row;suggestions:Suggestion[];users?:{name:string;email:string}[];domainWarning?:boolean}>{
 const signup=await ex.first(`${SELECT_SIGNUP} WHERE s.id=?`,id);
 if(!signup)throw new AppError('Cadastro não encontrado.',404);
 const org=`SELECT o.id,o.name,o.acronym,(c.org_id IS NOT NULL) has_portal,c.client_class FROM requester_orgs o LEFT JOIN portal_clients c ON c.org_id=o.id`;
 const [exact,root,clients]=await Promise.all([
  ex.all(`${org} WHERE o.id IN (SELECT org_id FROM org_cnpjs WHERE cnpj=?) ORDER BY o.created_at,o.id`,signup.cnpj),
  ex.all(`${org} WHERE o.id IN (SELECT org_id FROM org_cnpjs WHERE substr(cnpj,1,8)=? AND cnpj<>?) ORDER BY o.created_at,o.id`,cnpjRoot(signup.cnpj),signup.cnpj),
  ex.all<{id:string;name:string}>("SELECT o.id,o.name FROM requester_orgs o LEFT JOIN portal_clients c ON c.org_id=o.id WHERE o.category='cliente' AND (o.active=1 OR c.org_id IS NOT NULL)"),
 ]);
 const byId=new Map<string,Suggestion>();
 const add=(rows:Row[],reason:Suggestion['reason'])=>{for(const r of rows)if(!byId.has(r.id))byId.set(r.id,{orgId:r.id,name:r.name,acronym:r.acronym,reason,hasPortal:!!r.has_portal,clientClass:r.client_class??null});};
 add(exact,'cnpj');add(root,'raiz');
 const similar=new Set([...similarOrgs(signup.legal_name,clients),...(signup.trade_name?similarOrgs(signup.trade_name,clients):[])]);
 const names=similar.size?await ex.all(`${org} WHERE o.id = ANY(?::text[]) ORDER BY lower(o.name),o.id LIMIT 10`,[...similar]):[];
 add(names,'nome');
 const suggestions=[...byId.values()];
 // Uma consulta para os usuários de todas as sugestões com portal (vincular a elas libera os pedidos e as propostas da empresa).
 const withPortal=suggestions.filter(x=>x.hasPortal).map(x=>x.orgId);
 if(withPortal.length){
  const rows=await ex.all<{org_id:string;name:string;email:string}>('SELECT org_id,name,email FROM portal_users WHERE org_id = ANY(?::text[]) AND active=1 ORDER BY lower(name),id',withPortal);
  for(const x of suggestions)if(x.hasPortal){
   x.users=rows.filter(u=>u.org_id===x.orgId).map(u=>({name:u.name,email:u.email}));
   x.domainWarning=differs(x.users,signup.email);
  }
 }
 const out={signup,suggestions};
 if(signup.kind!=='acesso')return out;
 const users=await ex.all<{name:string;email:string}>('SELECT name,email FROM portal_users WHERE org_id=? AND active=1 ORDER BY lower(name),id',signup.target_org_id);
 return {...out,users,domainWarning:differs(users,signup.email)};
}

// ---------------------------------------------------------------- Decisão (Comercial)

function versionOf(v:unknown){
 if(typeof v!=='number'||!Number.isInteger(v)||v<0)throw new AppError('Versão inválida. Atualize a tela.');
 return v;
}
/** Trava o cadastro e confere a versão enviada e a situação: quem chegou depois recebe 409 e nada é feito. */
async function lockedSignup(tx:Executor,id:string,version:number,status:'em_analise'|'recusado'):Promise<Row>{
 const s=await tx.first('SELECT * FROM portal_signups WHERE id=? FOR UPDATE',id);
 if(!s)throw new AppError('Cadastro não encontrado.',404);
 if(s.version!==version||s.status!==status)throw new AppError(STALE,409);
 return s;
}
async function decide(tx:Executor,s:Row,actor:Member,set:string,...values:unknown[]){
 if(await tx.run(`UPDATE portal_signups SET ${set},version=version+1 WHERE id=? AND version=?`,...values,s.id,s.version)!==1)throw new AppError(STALE,409);
}

/** Grava o CNPJ na empresa: já dela = nada; de outra = 409. Devolve se gravou. */
async function linkCnpj(tx:Executor,orgId:string,cnpj:string,actor:Member):Promise<boolean>{
 const n=await tx.run('INSERT INTO org_cnpjs(cnpj,org_id,created_at,created_by,created_by_name) VALUES(?,?,?,?,?) ON CONFLICT (cnpj) DO NOTHING',cnpj,orgId,nowIso(),actor.id,actor.name);
 if(n===1)return true;
 const owner=await tx.first<{org_id:string}>('SELECT org_id FROM org_cnpjs WHERE cnpj=?',cnpj);
 if(owner?.org_id!==orgId)throw new AppError(CNPJ_TAKEN,409);
 return false;
}
function classOf(v:unknown):ClientClass{
 if(!isClientClass(v))throw new AppError('Escolha a classe do cliente.');
 return v;
}
async function openPortal(tx:Executor,orgId:string,cls:ClientClass,actor:Member,t:string){
 await tx.run('INSERT INTO portal_clients(org_id,active,created_at,created_by,created_by_name,client_class) VALUES(?,1,?,?,?,?)',orgId,t,actor.id,actor.name,cls);
 // Sem classe anterior: a linha do histórico é a classe dada na abertura.
 await tx.run('INSERT INTO portal_client_class_history(id,org_id,from_class,to_class,reason,changed_at,changed_by,changed_by_name) VALUES(?,?,NULL,?,?,?,?,?)',randomUUID(),orgId,cls,'',t,actor.id,actor.name);
}

export type ApproveInput={id:unknown;version:unknown;mode?:'nova'|'vincular';orgId?:unknown;newOrg?:unknown;clientClass?:unknown};
export type SignupApprovalMail={to:string;name:string;link:string};

/** Aprova: cria o usuário (sem senha) com o convite de 7 dias. Pedido de acesso entra na empresa alvo; empresa nova cria a empresa ou liga o CNPJ
 *  a uma já cadastrada, abrindo o portal com a classe escolhida quando ainda não há. Devolve o link para o Comercial e os dados do e-mail. */
export async function approveSignup(ex:Database,actor:Member,input:ApproveInput):Promise<{orgId:string;userId:string;link:string;mail:SignupApprovalMail}>{
 const base=linkBase();
 const id=required(input.id,'Cadastro',100),version=versionOf(input.version);
 return ex.tx(async tx=>{
  const s=await lockedSignup(tx,id,version,'em_analise');
  const t=nowIso();
  let orgId:string;
  const linked:{cnpj:boolean}={cnpj:false};
  let mode:string='acesso',cls:ClientClass|null=null;
  if(s.kind==='acesso'){
   orgId=s.target_org_id;
   const c=await tx.first<{active:number}>('SELECT active FROM portal_clients WHERE org_id=? FOR SHARE',orgId);
   if(!c?.active)throw new AppError('Esta empresa não tem portal ativo. Reative o cliente antes de aprovar o acesso.',409);
  }else if(input.mode==='nova'){
   mode='nova';
   const org=newOrgFields(input.newOrg);
   cls=classOf(input.clientClass);
   orgId=randomUUID();
   await insertClientOrg(tx,org,orgId,t);
   linked.cnpj=await linkCnpj(tx,orgId,s.cnpj,actor);
   await openPortal(tx,orgId,cls,actor,t);
   // Depois do portal: a auditoria só aceita esta ação do Comercial para a empresa cujo portal o próprio autor abriu.
   await audit(tx,actor,'Comercial: empresa cliente cadastrada',orgId,{after:{name:org.name,acronym:org.acronym,category:'cliente',color:org.color,active:1}});
  }else if(input.mode==='vincular'){
   mode='vincular';
   orgId=required(input.orgId,'Empresa',100);
   // Trava a empresa: dois cadastros do mesmo grupo aprovados juntos não abrem o portal duas vezes.
   if(!await tx.first("SELECT 1 FROM requester_orgs WHERE id=? AND category='cliente' AND active=1 FOR UPDATE",orgId))throw new AppError('Escolha uma empresa cliente ativa.');
   linked.cnpj=await linkCnpj(tx,orgId,s.cnpj,actor);
   const c=await tx.first<{active:number;client_class:ClientClass}>('SELECT active,client_class FROM portal_clients WHERE org_id=? FOR UPDATE',orgId);
   if(!c){cls=classOf(input.clientClass);await openPortal(tx,orgId,cls,actor,t);}
   else if(!c.active)throw new AppError('Esta empresa está com o portal desativado. Reative o cliente antes de aprovar o acesso.',409);
  }else throw new AppError('Escolha entre criar a empresa e vincular a uma já cadastrada.');
  if(linked.cnpj)await audit(tx,actor,'Comercial: CNPJ vinculado à empresa',orgId,{cnpj:s.cnpj,signupId:s.id});
  const userId=randomUUID();
  const taken=new AppError('Este e-mail já tem acesso ao portal.',409);
  if(await tx.first('SELECT 1 FROM portal_users WHERE lower(email)=?',s.email))throw taken;
  try{await tx.savepoint(()=>tx.run('INSERT INTO portal_users(id,org_id,name,email,created_at,created_by) VALUES(?,?,?,?,?,?)',userId,orgId,s.person_name,s.email,t,actor.id));}
  catch(e){if(isUnique(e))throw taken;throw e;}
  const link=linkOf(base,'convite',await createInvite(tx,userId,'convite',actor.id));
  await decide(tx,s,actor,"status='aprovado',decided_at=?,decided_by=?,decided_by_name=?,result_org_id=?,result_user_id=?",t,actor.id,actor.name,orgId,userId);
  await audit(tx,actor,'Comercial: cadastro aprovado',s.id,{kind:s.kind,mode,orgId,userId,cnpj:s.cnpj,email:s.email,clientClass:cls});
  return {orgId,userId,link,mail:{to:s.email,name:s.person_name,link}};
 });
}

export type SignupRefusalMail={to:string;name:string;reason:string};

export async function refuseSignup(ex:Database,actor:Member,input:{id:unknown;version:unknown;reason:unknown}):Promise<{ok:true;mail:SignupRefusalMail}>{
 const id=required(input.id,'Cadastro',100),version=versionOf(input.version),reason=required(input.reason,'Motivo',500);
 return ex.tx(async tx=>{
  const s=await lockedSignup(tx,id,version,'em_analise');
  await decide(tx,s,actor,"status='recusado',refuse_reason=?,decided_at=?,decided_by=?,decided_by_name=?",reason,nowIso(),actor.id,actor.name);
  await audit(tx,actor,'Comercial: cadastro recusado',s.id,{cnpj:s.cnpj,email:s.email,reason});
  return {ok:true as const,mail:{to:s.email,name:s.person_name,reason}};
 });
}

/** Volta um cadastro recusado para a análise (limpa o motivo e a decisão). Respeita o teto de cadastros em análise. */
export async function reopenSignup(ex:Database,actor:Member,input:{id:unknown;version:unknown}):Promise<{ok:true}>{
 const id=required(input.id,'Cadastro',100),version=versionOf(input.version);
 return ex.tx(async tx=>{
  await lockQueue(tx);
  const s=await lockedSignup(tx,id,version,'recusado');
  if(await pendingSignups(tx)>=MAX_OPEN)throw new AppError(CEILING,503);
  await decide(tx,s,actor,"status='em_analise',refuse_reason='',decided_at=NULL,decided_by=NULL,decided_by_name=''");
  await audit(tx,actor,'Comercial: cadastro reaberto',s.id,{cnpj:s.cnpj,email:s.email,reason:s.refuse_reason});
  return {ok:true as const};
 });
}

// ---------------------------------------------------------------- E-mail (depois da resposta, só com o e-mail ligado)

export async function sendApprovalMail(m:SignupApprovalMail):Promise<void>{
 const mailer=portalMailer();
 if(!mailer.available())return;
 await mailer.send(m.to,'Cadastro aprovado no portal Nautilus',
  `Olá, ${m.name}.\n\nSeu cadastro no portal Nautilus foi aprovado. Para criar a sua senha, acesse: ${m.link} (o link vale por 7 dias e pode ser usado uma vez).\n`,`portal-cadastro-aprovado/${randomUUID()}`);
}
export async function sendRefusalMail(m:SignupRefusalMail):Promise<void>{
 const mailer=portalMailer();
 if(!mailer.available())return;
 await mailer.send(m.to,'Cadastro no portal Nautilus',
  `Olá, ${m.name}.\n\nSeu cadastro no portal Nautilus não foi aprovado. Motivo: ${m.reason}\n`,`portal-cadastro-recusado/${randomUUID()}`);
}
