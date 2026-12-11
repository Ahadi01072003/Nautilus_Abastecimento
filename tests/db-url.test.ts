// Endereço do banco: a produção usa o próprio endereço; prévias e teste precisam de usuário próprio.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import {databaseUrl} from '../lib/db';

const PROD='postgres://nautilus_app.abcdef:segredo%40prod@aws-x.pooler.supabase.com:6543/postgres';
const code=(re:RegExp,c:string)=>(e:unknown)=>re.test((e as Error).message)&&(e as {code?:string}).code===c;

test('sem usuário próprio, usa o endereço como está (local e produção da Vercel)',()=>{
 assert.equal(databaseUrl({DATABASE_URL:PROD}),PROD);
 assert.equal(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production'}),PROD);
});

test('sem endereço, ou com endereço inválido, não conecta e não repete o endereço no erro',()=>{
 assert.throws(()=>databaseUrl({}),code(/DATABASE_URL/,'DB_CONFIG'));
 assert.throws(()=>databaseUrl({DATABASE_URL:'  '}),code(/DATABASE_URL/,'DB_CONFIG'));
 assert.throws(()=>databaseUrl({DATABASE_URL:'//u:segredo@host/db',DATABASE_USER:'u',DATABASE_PASSWORD:'p'}),
  (e:unknown)=>code(/válido/,'DB_CONFIG')(e)&&!(e as Error).message.includes('segredo'));
});

test('com usuário próprio, troca usuário e senha e mantém servidor, projeto e parâmetros',()=>{
 const u=new URL(databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'nautilus_teste_app',DATABASE_PASSWORD:'a/b@c'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_teste_app.abcdef');
 assert.equal(decodeURIComponent(u.password),'a/b@c');
 assert.equal(u.host,'aws-x.pooler.supabase.com:6543');assert.equal(u.pathname,'/postgres');
 // Conexão direta (usuário sem ponto): troca o usuário inteiro.
 const local=new URL(databaseUrl({DATABASE_URL:'postgres://postgres@127.0.0.1:5432/x',DATABASE_USER:'t',DATABASE_PASSWORD:'p'}));
 assert.equal(local.username,'t');
 // Parâmetros do endereço continuam.
 const q=new URL(databaseUrl({DATABASE_URL:`${PROD}?sslmode=require&application_name=nautilus`,DATABASE_USER:'u',DATABASE_PASSWORD:'p'}));
 assert.equal(q.searchParams.get('sslmode'),'require');assert.equal(q.searchParams.get('application_name'),'nautilus');
});

test('DATABASE_USER com o nome completo do pooler não duplica o projeto',()=>{
 const u=new URL(databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'nautilus_app2.abcdef',DATABASE_PASSWORD:'p'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_app2.abcdef');
 const t=new URL(databaseUrl({DATABASE_URL:PROD,DATABASE_USER:' nautilus_app2 ',DATABASE_PASSWORD:'p'}));
 assert.equal(decodeURIComponent(t.username),'nautilus_app2.abcdef');
});

test('senha com símbolos chega intacta ao driver do banco',async()=>{
 const senha="p%25 #?:/@'()*!ção\\x";
 const url=databaseUrl({DATABASE_URL:`${PROD}?sslmode=require`,DATABASE_USER:'nautilus_app2',DATABASE_PASSWORD:senha});
 const sql=postgres(url,{max:1});
 try{
  const o=sql.options as unknown as {user:string;pass:string;host:string[];port:number[];database:string};
  assert.equal(o.user,'nautilus_app2.abcdef');
  assert.equal(o.pass,senha);
  assert.deepEqual(o.host,['aws-x.pooler.supabase.com']);assert.deepEqual(o.port,[6543]);
  assert.equal(o.database,'postgres');
 }finally{await sql.end({timeout:0});}
});

test('produção com usuário e senha próprios: a senha nova substitui a do endereço',()=>{
 const u=new URL(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production',DATABASE_USER:'nautilus_app',DATABASE_PASSWORD:'nova'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_app.abcdef');
 assert.equal(decodeURIComponent(u.password),'nova');
});

test('senha sem usuário, usuário sem senha ou senha com espaço nas pontas: erro claro em vez de usar a senha velha',()=>{
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production',DATABASE_PASSWORD:'nova'}),code(/DATABASE_USER/,'DB_CONFIG'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'x'}),code(/senha/i,'DB_CONFIG'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'x',DATABASE_PASSWORD:''}),code(/senha/i,'DB_CONFIG'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'x',DATABASE_PASSWORD:'nova\n'}),code(/pontas/,'DB_CONFIG'));
 // Texto vazio conta como ausente: produção sem usuário segue com o endereço.
 assert.equal(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production',DATABASE_USER:'',DATABASE_PASSWORD:''}),PROD);
});

test('prévia de ramo sem usuário próprio se recusa a usar o banco da produção',()=>{
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'claude/qualquer'}),code(/produção/,'DB_BLOCKED'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'preview',DATABASE_USER:''}),code(/produção/,'DB_BLOCKED'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'development'}),code(/produção/,'DB_BLOCKED'));
 // Com o usuário do teste, a prévia conecta com ele.
 const u=new URL(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'preview',DATABASE_USER:'nautilus_teste_app',DATABASE_PASSWORD:'p'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_teste_app.abcdef');
});

test('ambiente de teste sem usuário próprio se recusa a usar o banco da produção, mesmo marcado como produção',()=>{
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,NAUTILUS_AMBIENTE:'teste'}),code(/produção/,'DB_BLOCKED'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_GIT_COMMIT_REF:'teste'}),code(/produção/,'DB_BLOCKED'));
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'teste'}),code(/produção/,'DB_BLOCKED'));
});
