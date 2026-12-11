// Endereço do banco: a produção usa o próprio endereço; prévias e teste precisam de usuário próprio.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {databaseUrl} from '../lib/db';

const PROD='postgres://nautilus_app.abcdef:segredo%40prod@aws-x.pooler.supabase.com:6543/postgres';

test('sem usuário próprio, usa o endereço como está (local e produção da Vercel)',()=>{
 assert.equal(databaseUrl({DATABASE_URL:PROD}),PROD);
 assert.equal(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production'}),PROD);
});

test('sem endereço, não conecta',()=>{
 assert.throws(()=>databaseUrl({}),/DATABASE_URL/);
});

test('com usuário próprio, troca usuário e senha e mantém o servidor e o projeto',()=>{
 const u=new URL(databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'nautilus_teste_app',DATABASE_PASSWORD:'a/b@c'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_teste_app.abcdef');
 assert.equal(decodeURIComponent(u.password),'a/b@c');
 assert.equal(u.host,'aws-x.pooler.supabase.com:6543');assert.equal(u.pathname,'/postgres');
 const local=new URL(databaseUrl({DATABASE_URL:'postgres://postgres@127.0.0.1:5432/x',DATABASE_USER:'t',DATABASE_PASSWORD:'p'}));
 assert.equal(local.username,'t');
});

test('produção com usuário e senha próprios: a senha nova substitui a do endereço',()=>{
 const u=new URL(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'production',DATABASE_USER:'nautilus_app',DATABASE_PASSWORD:'nova'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_app.abcdef');
 assert.equal(decodeURIComponent(u.password),'nova');
});

test('prévia de ramo sem usuário próprio se recusa a usar o banco da produção',()=>{
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'claude/qualquer'}),/produção/);
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'development'}),/produção/);
 // Com o usuário do teste, a prévia conecta com ele.
 const u=new URL(databaseUrl({DATABASE_URL:PROD,VERCEL_ENV:'preview',DATABASE_USER:'nautilus_teste_app',DATABASE_PASSWORD:'p'}));
 assert.equal(decodeURIComponent(u.username),'nautilus_teste_app.abcdef');
});

test('ambiente de teste sem usuário próprio se recusa a usar o banco da produção',()=>{
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,NAUTILUS_AMBIENTE:'teste'}),/produção/);
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,VERCEL_GIT_COMMIT_REF:'teste'}),/produção/);
 assert.throws(()=>databaseUrl({DATABASE_URL:PROD,DATABASE_USER:'x'}),/senha/i);
});
