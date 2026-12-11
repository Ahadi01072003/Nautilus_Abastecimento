// Link do portal do cliente: o endereço curto /cliente leva ao portal (já logado) ou à entrada, e os links que o Comercial
// copia batem com as rotas.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import nextConfig from '../next.config';
import {PORTAL_COOKIE} from '../lib/portal-auth';
import {PORTAL_HOME_PATH,PORTAL_LOGIN_PATH,PORTAL_SHORT_PATH,PORTAL_SIGNUP_PATH,portalLinks} from '../lib/portal-links';

const root=join(import.meta.dirname,'..');
const routeFile=(path:string)=>join(root,'app',path,'page.tsx');

test('/cliente e /clientes: com o cookie do portal vão ao portal; sem ele, à entrada; sempre 307', async()=>{
 const redirects=await nextConfig.redirects!();
 for(const source of [PORTAL_SHORT_PATH,'/clientes']){
  const rules=redirects.filter(x=>x.source===source);
  assert.equal(rules.length,2,`faltam regras para ${source}`);
  // A primeira que casa vale: a do cookie tem de vir antes da geral.
  const [logged,anyone]=rules;
  assert.deepEqual(logged.has,[{type:'cookie',key:PORTAL_COOKIE}]);
  assert.equal(logged.destination,PORTAL_HOME_PATH);
  assert.equal(anyone.has,undefined);
  assert.equal(anyone.destination,PORTAL_LOGIN_PATH);
  assert.ok(rules.every(r=>r.permanent===false));
 }
});

test('as rotas de destino existem e o endereço curto não é uma página própria', ()=>{
 for(const path of [PORTAL_HOME_PATH,PORTAL_LOGIN_PATH,PORTAL_SIGNUP_PATH])assert.ok(existsSync(routeFile(path)),path);
 assert.ok(!existsSync(join(root,'app',PORTAL_SHORT_PATH)),'uma pasta app/cliente ficaria escondida pelo redirecionamento');
});

test('portalLinks monta os dois links sobre a base, sem barra dobrada', ()=>{
 const links=portalLinks('https://nautilus.exemplo.com.br/');
 assert.deepEqual(links.map(l=>[l.id,l.url]),[
  ['entrada','https://nautilus.exemplo.com.br/cliente'],
  ['cadastro','https://nautilus.exemplo.com.br/portal/cadastro'],
 ]);
 assert.equal(portalLinks('http://localhost:3137')[0].url,'http://localhost:3137/cliente');
});
