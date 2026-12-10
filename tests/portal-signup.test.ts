import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addPortalClient,addPortalUser,addMember} from './helpers';
import {setPortalMailer} from '../lib/portal-mail';
import {portalLogin,acceptInvite} from '../lib/portal-auth';
import {cnpjCheckDigits,cnpjDigits} from '../lib/cnpj';
import {submitSignup,similarOrgs,pendingSignups,listSignups,signupDetail,approveSignup,refuseSignup,reopenSignup} from '../lib/portal-signup';
import {commercialGet,commercialMutate} from '../lib/portal-admin';
import {TERMS_VERSION} from '../lib/portal-terms';
import {POST} from '../app/api/portal/v1/[...path]/route';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';

const OK='Cadastro enviado. O Comercial da Nautilus vai analisar. Quando for aprovado, você receberá um link para criar a sua senha.';
const GENERIC='Não foi possível concluir o cadastro com estes dados.';
const CEILING='Cadastro temporariamente indisponível. Tente mais tarde.';
const STALE='Outra pessoa já analisou este cadastro. Atualize a tela.';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,seq=0;
let mailOn=true;
let sent:{to:string;subject:string;body:string;key:string}[]=[];
before(async()=>{
 process.env.APP_URL='https://portal.test';
 ctx=await freshDatabase();db=ctx.database;
 setPortalMailer({available:()=>mailOn,send:async(to,subject,body,key)=>{sent.push({to,subject,body,key});}});
});
after(async()=>{setPortalMailer(null);delete process.env.APP_URL;await ctx.drop();});
beforeEach(()=>{mailOn=true;sent=[];});

const rejects=(promise:Promise<unknown>,status:number,pattern?:RegExp|string)=>assert.rejects(promise,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(typeof pattern==='string')assert.equal(e.message,pattern);else if(pattern)assert.match(e.message,pattern);return true;});
async function comercial():Promise<Member>{
 const m=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial'],m.id);
 return m;
}
const mut=(path:string,body:Record<string,unknown>,m:Member)=>commercialMutate(path,body,m) as Promise<Row>;
const g=(path:string,m:Member,query='')=>commercialGet(path,new URL(`http://x/api/${path}${query}`),m) as Promise<Row>;

/** CNPJ válido a partir de 12 dígitos de base (calcula os dois verificadores). */
function cnpjOf(base12:string):string{
 const dv=(b:string)=>{const w=[6,5,4,3,2,9,8,7,6,5,4,3,2].slice(13-b.length);const s=[...b].reduce((a,c,i)=>a+Number(c)*w[i],0)%11;return s<2?0:11-s;};
 const a=dv(base12),b=dv(base12+a);return base12+a+b;
}
let cn=0;
/** Raiz nova (8 dígitos) + filial 0001. */
const newCnpj=(root?:string,branch='0001')=>cnpjOf((root||String(10000000+(++cn)*7))+branch);
const mail=()=>`pessoa${++seq}@cliente${seq}.com`;
const base=(over:Row={}):Row=>({cnpj:newCnpj(),legalName:'Empresa Marítima Ltda',tradeName:'Marítima',companyPhone:'(21) 3333-4444',city:'Macaé',uf:'RJ',personName:'Fulana de Tal',jobTitle:'Compradora',personPhone:'+55 21 99999-0000',email:mail(),acceptTerms:true,...over});
const open=(email:string)=>db.first('SELECT * FROM portal_signups WHERE email=?',email) as Promise<Row>;
async function link(orgId:string,cnpj:string,when?:string){
 await db.run('INSERT INTO org_cnpjs(cnpj,org_id,created_at) VALUES(?,?,?)',cnpj,orgId,when||new Date().toISOString());
}
/** Org cliente sem portal. */
async function bareOrg(name?:string){
 const {orgId}=await addPortalClient(db,{name});
 await db.run('DELETE FROM portal_clients WHERE org_id=?',orgId);
 return orgId;
}
async function sign(over:Row={}){const b=base(over);await submitSignup(db,b);return (await open(b.email as string)).id as string;}

test('cadastro: empresa nova com CNPJ desconhecido',async()=>{
 const b=base();
 assert.deepEqual(await submitSignup(db,b),{ok:true,message:OK});
 const s=await open(b.email as string);
 assert.equal(s.status,'em_analise');assert.equal(s.kind,'empresa_nova');assert.equal(s.target_org_id,null);
 assert.equal(s.terms_version,TERMS_VERSION);assert.equal(TERMS_VERSION,1);
 assert.equal(s.cnpj,b.cnpj);assert.equal(s.version,0);assert.equal(s.uf,'RJ');
});

test('cadastro: CNPJ com máscara e texto colado vira 14 dígitos',async()=>{
 const c=newCnpj(),masked=`CNPJ: ${c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5')} `;
 const b=base({cnpj:masked});
 await submitSignup(db,b);
 assert.equal((await open(b.email as string)).cnpj,c);
});

test('cadastro: CNPJ de cliente com portal vira acesso; sem portal e mesma raiz viram empresa nova com sugestão',async()=>{
 const withPortal=(await addPortalClient(db,{name:'Cliente Com Portal'})).orgId;
 const c1=newCnpj();await link(withPortal,c1);
 const semPortal=await bareOrg('Cliente Sem Portal'),c2=newCnpj();await link(semPortal,c2);
 const root=String(30000000+(++cn)),grupoA=await bareOrg('Grupo A'),grupoB=await bareOrg('Grupo B');
 await link(grupoA,cnpjOf(root+'0002'));await link(grupoB,cnpjOf(root+'0003'));
 await db.run("UPDATE requester_orgs SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?",grupoB);
 const rs=[];
 const emails=[mail(),mail(),mail(),mail(),mail()];
 rs.push(await submitSignup(db,base({cnpj:c1,email:emails[0]})));
 rs.push(await submitSignup(db,base({cnpj:c2,email:emails[1]})));
 rs.push(await submitSignup(db,base({cnpj:cnpjOf(root+'0001'),email:emails[2]})));
 rs.push(await submitSignup(db,base({email:emails[3]})));
 assert.deepEqual(rs[0],rs[1]);assert.deepEqual(rs[1],rs[2]);assert.deepEqual(rs[2],rs[3]);
 const [a,b,r,n]=await Promise.all(emails.slice(0,4).map(open));
 assert.equal(a.kind,'acesso');assert.equal(a.target_org_id,withPortal);
 assert.equal(b.kind,'empresa_nova');assert.equal(b.target_org_id,semPortal);
 assert.equal(r.kind,'empresa_nova');assert.equal(r.target_org_id,grupoB,'várias na raiz: a empresa mais antiga');
 assert.equal(n.target_org_id,null);
 // O CNPJ exato vence a raiz.
 const c3=cnpjOf(root+'0009'),exata=await bareOrg('Exata');await link(exata,c3);
 await submitSignup(db,base({cnpj:c3,email:emails[4]}));
 assert.equal((await open(emails[4])).target_org_id,exata);
});

test('cadastro: e-mail com conta, em análise ou recusado recebe a recusa genérica',async()=>{
 const {orgId}=await addPortalClient(db);
 const u=await addPortalUser(db,orgId);
 await rejects(submitSignup(db,base({email:u.email.toUpperCase()})),400,GENERIC);
 const id=await sign();const em=(await db.first('SELECT email FROM portal_signups WHERE id=?',id))!.email;
 await rejects(submitSignup(db,base({email:em})),400,GENERIC);
 const com=await comercial();
 await refuseSignup(db,com,{id,version:0,reason:'Sem dados'});
 await rejects(submitSignup(db,base({email:em})),400,GENERIC);
 // Reaberto segue em análise; aprovado vira usuário: ambos continuam recusando.
 await reopenSignup(db,com,{id,version:1});
 await rejects(submitSignup(db,base({email:em})),400,GENERIC);
 await approveSignup(db,com,{id,version:2,mode:'nova',newOrg:{name:'Org '+em,acronym:'AP'+seq},clientClass:'spot'});
 await rejects(submitSignup(db,base({email:em})),400,GENERIC);
});

test('cadastro: CNPJ alfanumérico entra e acha a mesma raiz',async()=>{
 const grupo=await bareOrg('Grupo Alfa'),matriz='12ABC34501DE35';
 assert.equal(cnpjDigits('12.abc.345/01de-35'),matriz);
 await link(grupo,matriz);
 // Outra filial da raiz 12ABC345: o DV vem da função nova (conferido à mão no relatório).
 const filial='12ABC3450002'+cnpjCheckDigits('12ABC3450002');
 assert.match(filial,/^12ABC3450002\d\d$/);assert.notEqual(filial,matriz);
 const b=base({cnpj:filial.replace(/^(..)(...)(...)(....)(..)$/,'$1.$2.$3/$4-$5').toLowerCase()});
 await submitSignup(db,b);
 const s=await open(b.email as string);
 assert.equal(s.cnpj,filial);assert.equal(s.kind,'empresa_nova');assert.equal(s.target_org_id,grupo);
 const d=await signupDetail(db,s.id as string);
 assert.ok(d.suggestions.some(x=>x.orgId===grupo&&x.reason==='raiz'),JSON.stringify(d.suggestions));
 // O CNPJ exato (alfanumérico) de empresa vinculada vence a raiz.
 const e=base({cnpj:matriz});await submitSignup(db,e);
 assert.equal((await open(e.email as string)).target_org_id,grupo);
});

test('cadastro: termos não aceitos, CNPJ inválido e UF inválida têm mensagem clara',async()=>{
 await rejects(submitSignup(db,base({acceptTerms:false})),400,/termos/i);
 await rejects(submitSignup(db,base({acceptTerms:'true'})),400,/termos/i);
 await rejects(submitSignup(db,base({cnpj:'11111111111111'})),400,'CNPJ inválido.');
 await rejects(submitSignup(db,base({cnpj:'12345'})),400,'CNPJ inválido.');
 await rejects(submitSignup(db,base({uf:'XX'})),400,/UF/);
 await rejects(submitSignup(db,base({email:'sem-arroba'})),400,/e-mail/i);
 await rejects(submitSignup(db,base({legalName:''})),400,/obrigat/i);
 await rejects(submitSignup(db,base({legalName:'x'.repeat(121)})),400);
 await rejects(submitSignup(db,base({companyPhone:'123'})),400,/telefone/i);
 await rejects(submitSignup(db,base({personPhone:'abc12345678'})),400,/telefone/i);
 // Sem telefone da empresa e com nome fantasia vazio, a regra é a do brief: telefone é obrigatório, fantasia não.
 await submitSignup(db,base({tradeName:''}));
});

test('cadastro: dois envios simultâneos com o mesmo e-mail',async()=>{
 const em=mail();
 const r=await Promise.allSettled([submitSignup(db,base({email:em})),submitSignup(db,base({email:em,cnpj:newCnpj()}))]);
 const ok=r.filter(x=>x.status==='fulfilled'),bad=r.filter(x=>x.status==='rejected') as PromiseRejectedResult[];
 assert.equal(ok.length,1);assert.equal(bad.length,1);
 assert.equal(bad[0].reason.status,400);assert.equal(bad[0].reason.message,GENERIC);
 assert.equal((await db.first('SELECT count(*)::int n FROM portal_signups WHERE email=?',em))!.n,1);
});

test('cadastro: teto por CNPJ (11º) e teto geral (101º)',async()=>{
 await db.run('DELETE FROM portal_signups');
 const c=newCnpj();
 await db.run(`INSERT INTO portal_signups(id,kind,cnpj,legal_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,created_at)
  SELECT gen_random_uuid()::text,'empresa_nova',?,'X','12345678','C','RJ','P','teto'||g||'@x.com','12345678','J',1,now()::text,now()::text FROM generate_series(1,10) g`,c);
 await rejects(submitSignup(db,base({cnpj:c})),503,CEILING);
 await submitSignup(db,base()); // outro CNPJ ainda passa
 await db.run('DELETE FROM portal_signups');
 await db.run(`INSERT INTO portal_signups(id,kind,cnpj,legal_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,created_at)
  SELECT gen_random_uuid()::text,'empresa_nova',lpad(g::text,14,'0'),'X','12345678','C','RJ','P','geral'||g||'@x.com','12345678','J',1,now()::text,now()::text FROM generate_series(1,100) g`);
 await rejects(submitSignup(db,base()),503,CEILING);
 // O teto vem antes da recusa de e-mail: mesmo e-mail repetido recebe 503 (sem revelar nada) e a validação clara continua antes.
 await rejects(submitSignup(db,base({uf:'XX'})),400,/UF/);
 assert.equal(await pendingSignups(db),100);
 await db.run('DELETE FROM portal_signups');
});

test('cadastro: campo-isca (hp_campo ou o antigo website) preenchido devolve o sucesso sem gravar nada',async()=>{
 const b=base({website:'http://spam.example'});
 const antes=(await db.first<{n:number}>('SELECT count(*)::int n FROM portal_signups'))!.n,alertas=(await db.first<{n:number}>("SELECT count(*)::int n FROM alerts WHERE type='portal_cadastro'"))!.n;
 const avisos:unknown[][]=[],warn=console.warn;console.warn=(...a:unknown[])=>{avisos.push(a);};
 try{assert.deepEqual(await submitSignup(db,b),{ok:true,message:OK});}finally{console.warn=warn;}
 assert.deepEqual(avisos,[['portal signup: isca preenchida']],'um aviso curto, sem dados pessoais');
 // Mesmo com dados inválidos o robô recebe o sucesso, sem aviso.
 assert.deepEqual(await submitSignup(db,base({website:'x',cnpj:'1',acceptTerms:false})),{ok:true,message:OK});
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM portal_signups'))!.n,antes);
 assert.equal((await db.first<{n:number}>("SELECT count(*)::int n FROM alerts WHERE type='portal_cadastro'"))!.n,alertas);
 assert.equal(await open(b.email as string),null);
 // O nome novo da isca vale igual.
 const c=base({hp_campo:'http://spam.example'});
 const warn2=console.warn;console.warn=()=>{};
 try{assert.deepEqual(await submitSignup(db,c),{ok:true,message:OK});}finally{console.warn=warn2;}
 assert.equal(await open(c.email as string),null);
 // Vazio ou ausente: cadastro normal.
 await submitSignup(db,base({website:'',hp_campo:''}));
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM portal_signups'))!.n,antes+1);
});

test('cadastro: caractere nulo, quebra de linha no telefone e UF em minúsculas',async()=>{
 // Nulo nunca vira erro 500 (o Postgres recusa \u0000 em texto): é removido.
 const nulo=base({legalName:'Empresa\u0000 Nula Ltda',city:'Ma\u0000caé',email:'nulo@cliente.com'});
 await submitSignup(db,nulo);
 const r=await open('nulo@cliente.com');
 assert.equal(r.legal_name,'Empresa Nula Ltda');assert.equal(r.city,'Macaé');
 await submitSignup(db,base({email:'nulo2@clie\u0000nte.com'}));
 assert.ok(await open('nulo2@cliente.com'));
 await rejects(submitSignup(db,base({companyPhone:'(21) 3333\n4444'})),400,/telefone/i);
 await rejects(submitSignup(db,base({personPhone:'21\t99999-0000'})),400,/telefone/i);
 await submitSignup(db,base({email:'minus@cliente.com',uf:'rj'}));
 assert.equal((await open('minus@cliente.com')).uf,'RJ');
 await submitSignup(db,base({email:'minus2@cliente.com',uf:' sp '}));
 assert.equal((await open('minus2@cliente.com')).uf,'SP');
});

test('cadastro: caracteres invisíveis (iPhone, U+202E, U+00A0) não quebram nem disfarçam',async()=>{
 await submitSignup(db,base({email:'iphone@cliente.com',personPhone:'\u202A+55\u00A021 99999-0000\u202C',companyPhone:'(21)\u202F3333-4444'}));
 const r=await open('iphone@cliente.com');
 assert.equal(r.person_phone,'+55 21 99999-0000');assert.equal(r.company_phone,'(21) 3333-4444');
 await submitSignup(db,base({email:'rtl@cliente.com',legalName:'Empresa \u202Eadatiram Ltda',personName:'Fulana\u200B de Tal'}));
 const t=await open('rtl@cliente.com');
 assert.equal(t.legal_name,'Empresa adatiram Ltda');assert.equal(t.person_name,'Fulana de Tal');
 const c=newCnpj();
 await submitSignup(db,base({email:'cnpj@cliente.com',cnpj:'\u202A'+c+'\u202C'}));
 assert.equal((await open('cnpj@cliente.com')).cnpj,c);
});

test('cadastro: valor que não é texto é recusado com a recusa genérica de validação',async()=>{
 for(const [k,v] of [['legalName',['a','b']],['legalName',{}],['personName',['x']],['city',{a:1}],['tradeName',['a']],['email',['a@b.com']],['personPhone',12345678],['cnpj',[newCnpj()]]] as [string,unknown][]){
  const antes=(await db.first<{n:number}>('SELECT count(*)::int n FROM portal_signups'))!.n;
  await rejects(submitSignup(db,base({[k]:v})),400);
  assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM portal_signups'))!.n,antes,k);
 }
 // Opcional ausente ou vazio continua valendo.
 await submitSignup(db,base({email:'semfantasia@cliente.com',tradeName:undefined}));
 await submitSignup(db,base({email:'fantasiavazia@cliente.com',tradeName:''}));
});

test('rota: signup sem sessão, limitado a 3 por minuto por endereço',async()=>{
 const call=(b:Row)=>POST(new Request('http://localhost/api/portal/v1/signup',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json','x-forwarded-for':'10.77.0.1'},body:JSON.stringify(b)}));
 for(let i=0;i<3;i++){
  const r=await call(base());
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{ok:true,message:OK});
 }
 assert.equal((await call(base())).status,429);
 // Outro endereço não é afetado.
 const other=await POST(new Request('http://localhost/api/portal/v1/signup',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json','x-forwarded-for':'10.77.0.2'},body:JSON.stringify(base())}));
 assert.equal(other.status,200);
 // E sem Origin é recusado como qualquer POST.
 const noOrigin=await POST(new Request('http://localhost/api/portal/v1/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(base())}));
 assert.equal(noOrigin.status,403);
});

test('similarOrgs: Navemar Offshore Ltda acha Navemar; Equinor Brasil Energia acha Equinor; Ltda sozinho não acha nada',()=>{
 const orgs=[{id:'1',name:'Navemar'},{id:'2',name:'EQUINOR Brasil Energia S.A.'},{id:'3',name:'Outra Coisa Ltda'},{id:'4',name:'Açaí do Brasil'}];
 assert.deepEqual(similarOrgs('Navemar Offshore Ltda',orgs),['1']);
 assert.deepEqual(similarOrgs('Equinor Brasil Energia',orgs),['2']);
 assert.deepEqual(similarOrgs('Ltda',orgs),[]);
 assert.deepEqual(similarOrgs('Brasil',orgs),[]);
 assert.deepEqual(similarOrgs('Acai',orgs),['4']);
});

test('aprovar empresa nova: cria empresa, CNPJ, portal com a classe, histórico, usuário sem senha e convite que define a senha',async()=>{
 const com=await comercial(),b=base({legalName:'Armadora Nova Ltda'});
 await submitSignup(db,b);
 const s=await open(b.email as string);
 const r=await mut('commercial/signups/approve',{id:s.id,version:s.version,mode:'nova',newOrg:{name:'Armadora Nova',acronym:'arnova'},clientClass:'recorrente'},com);
 assert.deepEqual(Object.keys(r).sort(),['link','orgId','userId']);
 assert.match(r.link,/^https:\/\/portal\.test\/portal\/convite\/[A-Za-z0-9_-]{20,}$/);
 const org=await db.first('SELECT * FROM requester_orgs WHERE id=?',r.orgId);
 assert.equal(org!.name,'Armadora Nova');assert.equal(org!.acronym,'ARNOVA');assert.equal(org!.category,'cliente');
 assert.equal((await db.first('SELECT org_id FROM org_cnpjs WHERE cnpj=?',b.cnpj))!.org_id,r.orgId);
 const pc=await db.first('SELECT * FROM portal_clients WHERE org_id=?',r.orgId);
 assert.equal(pc!.client_class,'recorrente');assert.equal(pc!.active,1);assert.equal(pc!.created_by,com.id);
 const h=await db.all('SELECT * FROM portal_client_class_history WHERE org_id=?',r.orgId);
 assert.equal(h.length,1);assert.equal(h[0].from_class,null);assert.equal(h[0].to_class,'recorrente');assert.equal(h[0].changed_by,com.id);
 const u=await db.first('SELECT * FROM portal_users WHERE id=?',r.userId);
 assert.equal(u!.password_hash,null);assert.equal(u!.email,b.email);assert.equal(u!.name,'Fulana de Tal');assert.equal(u!.org_id,r.orgId);
 const after=await open(b.email as string);
 assert.equal(after.status,'aprovado');assert.equal(after.result_org_id,r.orgId);assert.equal(after.result_user_id,r.userId);
 assert.equal(after.decided_by,com.id);assert.ok(after.decided_at);assert.equal(after.version,1);
 const acts=(await db.all('SELECT action FROM audits WHERE author_id=? ORDER BY created_at',com.id)).map(a=>a.action);
 for(const a of ['Comercial: empresa cliente cadastrada','Comercial: CNPJ vinculado à empresa','Comercial: cadastro aprovado'])assert.ok(acts.includes(a),a);
 // E-mail ligado: o link vai por e-mail com o texto do brief.
 assert.equal(sent.length,1);assert.equal(sent[0].to,b.email);
 assert.ok(sent[0].body.includes(`Seu cadastro no portal Nautilus foi aprovado. Para criar a sua senha, acesse: ${r.link} (o link vale por 7 dias e pode ser usado uma vez).`));
 // O convite define a senha e o login funciona.
 const token=r.link.split('/').pop()!;
 const inv=await db.first('SELECT expires_at,created_at FROM portal_invites WHERE user_id=?',r.userId);
 assert.equal(Date.parse(inv!.expires_at)-Date.parse(inv!.created_at),7*86400_000);
 await rejects(portalLogin(b.email,'Barco2026x',null),401);
 await acceptInvite(token,'Barco2026x');
 assert.ok((await portalLogin(b.email,'Barco2026x',null)).token);
});

test('aprovar empresa nova: classe obrigatória, nome repetido e CNPJ já ligado a outra empresa',async()=>{
 const com=await comercial(),id=await sign();
 await rejects(approveSignup(db,com,{id,version:0,mode:'nova',newOrg:{name:'Sem Classe',acronym:'SC'}}),400,'Escolha a classe do cliente.');
 await rejects(approveSignup(db,com,{id,version:0,mode:'nova',newOrg:{name:'Sem Classe',acronym:'SC'},clientClass:'ouro'}),400,'Escolha a classe do cliente.');
 await rejects(approveSignup(db,com,{id,version:0,mode:'nova',newOrg:{name:'',acronym:'SC'},clientClass:'spot'}),400);
 await rejects(approveSignup(db,com,{id,version:0,clientClass:'spot'}),400);
 const {orgId}=await addPortalClient(db,{name:'Nome Repetido'});void orgId;
 await rejects(approveSignup(db,com,{id,version:0,mode:'nova',newOrg:{name:'nome repetido',acronym:'NR'},clientClass:'spot'}),409);
 // Nada ficou gravado nas tentativas que falharam.
 assert.equal((await open((await db.first('SELECT email FROM portal_signups WHERE id=?',id))!.email)).status,'em_analise');
 // CNPJ já de outra empresa: 409 também na criação.
 const c=newCnpj(),dono=await bareOrg('Dona do CNPJ');await link(dono,c);
 const id2=await sign({cnpj:c});
 await rejects(approveSignup(db,com,{id:id2,version:0,mode:'nova',newOrg:{name:'Nova Dona',acronym:'ND'},clientClass:'spot'}),409,'Este CNPJ já é de outra empresa.');
 assert.equal(await db.first("SELECT 1 FROM requester_orgs WHERE name='Nova Dona'"),null);
});

test('aprovar vinculando: grava o CNPJ; CNPJ de outra empresa dá 409; portal existente mantém a classe',async()=>{
 const com=await comercial();
 // Empresa sem portal: abre o portal com a classe e grava o CNPJ.
 const sem=await bareOrg('Vincular Sem Portal'),id=await sign();
 const s=await db.first('SELECT * FROM portal_signups WHERE id=?',id);
 await rejects(approveSignup(db,com,{id,version:0,mode:'vincular',orgId:sem}),400,'Escolha a classe do cliente.');
 const r=await approveSignup(db,com,{id,version:0,mode:'vincular',orgId:sem,clientClass:'fixo'});
 assert.equal(r.orgId,sem);
 assert.equal((await db.first('SELECT client_class FROM portal_clients WHERE org_id=?',sem))!.client_class,'fixo');
 assert.equal((await db.first('SELECT from_class,to_class FROM portal_client_class_history WHERE org_id=?',sem))!.from_class,null);
 assert.equal((await db.first('SELECT org_id FROM org_cnpjs WHERE cnpj=?',s!.cnpj))!.org_id,sem);
 // Portal existente: a classe não muda, clientClass é ignorada; um CNPJ já dela não é regravado nem duplica a auditoria do vínculo.
 const {orgId:comPortal}=await addPortalClient(db,{name:'Vincular Com Portal'});
 await db.run("UPDATE portal_clients SET client_class='recorrente' WHERE org_id=?",comPortal);
 const c=newCnpj();await link(comPortal,c);
 const id2=await sign({cnpj:c});
 const before=(await db.first("SELECT count(*)::int n FROM audits WHERE action='Comercial: CNPJ vinculado à empresa' AND entity_id=?",comPortal))!.n;
 await approveSignup(db,com,{id:id2,version:0,mode:'vincular',orgId:comPortal,clientClass:'fixo'});
 assert.equal((await db.first('SELECT client_class FROM portal_clients WHERE org_id=?',comPortal))!.client_class,'recorrente');
 assert.equal((await db.first('SELECT count(*)::int n FROM portal_client_class_history WHERE org_id=?',comPortal))!.n,0);
 assert.equal((await db.first("SELECT count(*)::int n FROM audits WHERE action='Comercial: CNPJ vinculado à empresa' AND entity_id=?",comPortal))!.n,before);
 // Outro CNPJ novo para a mesma empresa: soma ao que ela já tem.
 const id3=await sign();
 await approveSignup(db,com,{id:id3,version:0,mode:'vincular',orgId:comPortal});
 assert.equal((await db.first('SELECT count(*)::int n FROM org_cnpjs WHERE org_id=?',comPortal))!.n,2);
 // CNPJ de outra empresa: 409 e nada fica.
 const c4=newCnpj(),outra=await bareOrg('Outra Empresa');await link(outra,c4);
 const id4=await sign({cnpj:c4});
 await rejects(approveSignup(db,com,{id:id4,version:0,mode:'vincular',orgId:comPortal}),409,'Este CNPJ já é de outra empresa.');
 assert.equal((await db.first('SELECT status FROM portal_signups WHERE id=?',id4))!.status,'em_analise');
 // Empresa que não é cliente ativa: recusa; portal inativo: 409.
 await rejects(approveSignup(db,com,{id:id4,version:0,mode:'vincular',orgId:'nao-existe'}),400);
 const {orgId:inativo}=await addPortalClient(db,{active:false});
 const id5=await sign();
 await rejects(approveSignup(db,com,{id:id5,version:0,mode:'vincular',orgId:inativo}),409,/Reative/);
});

test('aprovar acesso: usuário na empresa alvo; domainWarning quando o domínio difere',async()=>{
 const com=await comercial();
 const {orgId}=await addPortalClient(db,{name:'Cliente Acesso'});
 await addPortalUser(db,orgId,{email:'chefe@acesso.com'});
 const c=newCnpj();await link(orgId,c);
 const mesmo=await sign({cnpj:c,email:'novo@acesso.com'}),outro=await sign({cnpj:c,email:'novo@outro-dominio.com'});
 const d1=await signupDetail(db,mesmo),d2=await signupDetail(db,outro);
 assert.equal(d1.signup.kind,'acesso');
 assert.equal(d1.domainWarning,false);assert.equal(d2.domainWarning,true);
 assert.deepEqual(d1.users,[{name:'Pessoa chefe',email:'chefe@acesso.com'}]);
 assert.deepEqual(d1.suggestions.filter(x=>x.reason!=='nome').map(x=>({orgId:x.orgId,reason:x.reason,hasPortal:x.hasPortal,clientClass:x.clientClass})),[{orgId,reason:'cnpj',hasPortal:true,clientClass:'spot'}]);
 const r=await mut('commercial/signups/approve',{id:outro,version:0},com);
 assert.equal(r.orgId,orgId);
 const u=await db.first('SELECT * FROM portal_users WHERE id=?',r.userId);
 assert.equal(u!.org_id,orgId);assert.equal(u!.password_hash,null);
 assert.equal((await db.first('SELECT count(*)::int n FROM portal_client_class_history WHERE org_id=?',orgId))!.n,0);
 // Sem usuários na empresa: sem aviso de domínio. Portal desativado: 409.
 const {orgId:vazia}=await addPortalClient(db,{name:'Cliente Vazio'});const c2=newCnpj();await link(vazia,c2);
 const id=await sign({cnpj:c2});
 assert.equal((await signupDetail(db,id)).domainWarning,false);
 await db.run('UPDATE portal_clients SET active=0 WHERE org_id=?',vazia);
 await rejects(approveSignup(db,com,{id,version:0}),409,/Reative/);
});

test('detalhe: sugestão de empresa com portal traz usuários e aviso de domínio; sem portal não traz',async()=>{
 const root=String(60000000+(++cn));
 const {orgId}=await addPortalClient(db,{name:'Matriz Com Portal'});
 await addPortalUser(db,orgId,{email:'chefe@matriz.com'});
 const ina=await addPortalUser(db,orgId,{email:'inativo@matriz.com'});await db.run('UPDATE portal_users SET active=0 WHERE id=?',ina.id);
 await link(orgId,cnpjOf(root+'0001'));
 const sem=await bareOrg('Filial Sem Portal Irma');await link(sem,cnpjOf(root+'0003'));
 const igual=await sign({cnpj:cnpjOf(root+'0002'),email:'novo@matriz.com'}),outro=await sign({cnpj:cnpjOf(root+'0002'),email:'novo@gmail.com'});
 const d=await signupDetail(db,outro),i=await signupDetail(db,igual);
 assert.equal(d.signup.kind,'empresa_nova');
 const com=d.suggestions.find(x=>x.orgId===orgId)!,ss=d.suggestions.find(x=>x.orgId===sem)!;
 assert.equal(com.hasPortal,true);assert.equal(com.domainWarning,true);assert.deepEqual(com.users,[{name:'Pessoa chefe',email:'chefe@matriz.com'}]);
 assert.equal(i.suggestions.find(x=>x.orgId===orgId)!.domainWarning,false);
 assert.equal(ss.hasPortal,false);assert.equal(ss.users,undefined);assert.equal(ss.domainWarning,undefined);
});

test('detalhe: sugestões por CNPJ, raiz e nome, sem repetir a empresa',async()=>{
 const root=String(50000000+(++cn));
 const exata=await bareOrg('Zeta Offshore Servicos'),irma=await bareOrg('Filial Irma'),parecida=await bareOrg('Zeta Comercio');
 await link(exata,cnpjOf(root+'0001'));await link(irma,cnpjOf(root+'0002'));
 const id=await sign({cnpj:cnpjOf(root+'0001'),legalName:'Zeta Offshore Servicos Ltda',tradeName:''});
 const d=await signupDetail(db,id);
 assert.equal(d.signup.kind,'empresa_nova');
 assert.deepEqual(d.suggestions.map(x=>[x.orgId,x.reason,x.hasPortal,x.clientClass]),[[exata,'cnpj',false,null],[irma,'raiz',false,null],[parecida,'nome',false,null]]);
 assert.equal(d.users,undefined);assert.equal(d.domainWarning,undefined);
 await rejects(signupDetail(db,'nao-existe'),404);
});

test('aprovar duas vezes: a segunda dá 409 e nada é criado em dobro',async()=>{
 const com=await comercial(),com2=await comercial(),id=await sign();
 const email=(await db.first('SELECT email FROM portal_signups WHERE id=?',id))!.email;
 const body=(n:string)=>({id,version:0,mode:'nova' as const,newOrg:{name:'Dupla '+n,acronym:'DP'+n},clientClass:'spot'});
 const r=await Promise.allSettled([approveSignup(db,com,body('A')),approveSignup(db,com2,body('B'))]);
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
 const bad=r.find(x=>x.status==='rejected') as PromiseRejectedResult;
 assert.equal(bad.reason.status,409);assert.equal(bad.reason.message,STALE);
 assert.equal((await db.first('SELECT count(*)::int n FROM portal_users WHERE email=?',email))!.n,1);
 assert.equal((await db.first("SELECT count(*)::int n FROM requester_orgs WHERE name LIKE 'Dupla %'"))!.n,1);
 await rejects(approveSignup(db,com,{...body('C'),version:0}),409,STALE);
 await rejects(approveSignup(db,com,{...body('C'),version:1}),409,STALE);
 await rejects(refuseSignup(db,com,{id,version:1,reason:'x'}),409,STALE);
 await rejects(reopenSignup(db,com,{id,version:1}),409,STALE);
 await rejects(approveSignup(db,com,{id:'nao-existe',version:0}),404);
});

test('recusar e reabrir; e-mails só com o e-mail ligado',async()=>{
 const com=await comercial(),id=await sign();
 const s=await db.first('SELECT * FROM portal_signups WHERE id=?',id);
 await rejects(mut('commercial/signups/refuse',{id,version:0,reason:'  '},com),400,/Motivo/);
 await rejects(mut('commercial/signups/refuse',{id,version:0,reason:'x'.repeat(501)},com),400);
 await rejects(mut('commercial/signups/reopen',{id,version:0},com),409,STALE);
 const r=await mut('commercial/signups/refuse',{id,version:0,reason:'CNPJ sem cadastro ativo'},com);
 assert.deepEqual(r,{ok:true});
 assert.equal(sent.length,1);assert.equal(sent[0].to,s!.email);
 assert.ok(sent[0].body.includes('Seu cadastro no portal Nautilus não foi aprovado. Motivo: CNPJ sem cadastro ativo'));
 const rec=await db.first('SELECT * FROM portal_signups WHERE id=?',id);
 assert.equal(rec!.status,'recusado');assert.equal(rec!.refuse_reason,'CNPJ sem cadastro ativo');assert.equal(rec!.decided_by,com.id);assert.equal(rec!.version,1);
 assert.ok((await listSignups(db,'recusado')).some(x=>x.id===id));
 assert.ok(!(await listSignups(db,'em_analise')).some(x=>x.id===id));
 // Reabrir limpa o motivo e a decisão; com o e-mail desligado nada é enviado.
 mailOn=false;sent=[];
 assert.deepEqual(await mut('commercial/signups/reopen',{id,version:1},com),{ok:true});
 const re=await db.first('SELECT * FROM portal_signups WHERE id=?',id);
 assert.equal(re!.status,'em_analise');assert.equal(re!.refuse_reason,'');assert.equal(re!.decided_at,null);assert.equal(re!.decided_by,null);assert.equal(re!.version,2);
 await mut('commercial/signups/refuse',{id,version:2,reason:'De novo'},com);
 const id2=await sign();
 await mut('commercial/signups/approve',{id:id2,version:0,mode:'nova',newOrg:{name:'Sem Email Ltda',acronym:'SEL'},clientClass:'spot'},com);
 assert.deepEqual(sent,[]);
 const acts=(await db.all('SELECT action FROM audits WHERE entity_id=?',id)).map(a=>a.action);
 assert.deepEqual([...new Set(acts)].sort(),['Comercial: cadastro reaberto','Comercial: cadastro recusado']);
 // Recusados: mais novos primeiro; em análise: mais antigos primeiro.
 const ids=[await sign(),await sign()];
 await db.run("UPDATE portal_signups SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?",ids[1]);
 const em=(await listSignups(db,'em_analise')).map(x=>x.id);
 assert.ok(em.indexOf(ids[1])<em.indexOf(ids[0]));
 await refuseSignup(db,com,{id:ids[0],version:0,reason:'a'});await refuseSignup(db,com,{id:ids[1],version:0,reason:'b'});
 const rc=(await listSignups(db,'recusado')).map(x=>x.id);
 assert.ok(rc.indexOf(ids[1])<rc.indexOf(ids[0]));
});

test('reabrir respeita o teto de 100 em análise',async()=>{
 const com=await comercial(),id=await sign();
 await refuseSignup(db,com,{id,version:0,reason:'x'});
 await db.run('DELETE FROM portal_signups WHERE status=?','em_analise');
 await db.run(`INSERT INTO portal_signups(id,kind,cnpj,legal_name,company_phone,city,uf,person_name,email,person_phone,job_title,terms_version,terms_accepted_at,created_at)
  SELECT gen_random_uuid()::text,'empresa_nova',lpad(g::text,14,'0'),'X','12345678','C','RJ','P','reab'||g||'@x.com','12345678','J',1,now()::text,now()::text FROM generate_series(1,100) g`);
 await rejects(reopenSignup(db,com,{id,version:1}),503,CEILING);
 await db.run("DELETE FROM portal_signups WHERE email LIKE 'reab%'");
 await reopenSignup(db,com,{id,version:1});
});

test('criar usuário com e-mail em análise é recusado',async()=>{
 const com=await comercial(),{orgId}=await addPortalClient(db);
 const id=await sign(),em=(await db.first('SELECT email FROM portal_signups WHERE id=?',id))!.email;
 await rejects(mut('commercial/users/create',{orgId,name:'Alguém',email:em},com),409,'Este e-mail tem um cadastro em análise. Analise-o na aba Cadastros.');
 assert.equal(await db.first('SELECT 1 FROM portal_users WHERE email=?',em),null);
});

test('contador: commercial/counts traz signups',async()=>{
 const com=await comercial();
 await db.run('DELETE FROM portal_signups');
 assert.deepEqual(await g('commercial/counts',com),{pending:(await g('commercial/counts',com)).pending,signups:0});
 await sign();await sign();
 const c=await g('commercial/counts',com);
 assert.equal(c.signups,2);assert.equal(typeof c.pending,'number');
 assert.equal(await pendingSignups(db),2);
 const list=await g('commercial/signups',com,'?status=em_analise') as unknown as Row[];
 assert.equal(list.length,2);assert.ok('target_org_name' in list[0]);
 await rejects(g('commercial/signups',com,'?status=aprovado'),400);
 const d=await g('commercial/signup',com,`?id=${list[0].id}`);
 assert.equal(d.signup.id,list[0].id);
 await rejects(g('commercial/signup',com),404);
});

test('quem está em análise não entra',async()=>{
 const b=base();await submitSignup(db,b);
 await rejects(portalLogin(b.email,'Barco2026x',null),401,'E-mail ou senha inválidos.');
 assert.equal(await db.first('SELECT 1 FROM portal_users WHERE email=?',b.email),null);
});
