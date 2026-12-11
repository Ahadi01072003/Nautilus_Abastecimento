// Link do portal do cliente: o endereço curto /cliente leva à entrada do portal, e os links que o Comercial copia batem com as rotas.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import nextConfig from '../next.config';
import {PORTAL_LOGIN_PATH,PORTAL_SHORT_PATH,PORTAL_SIGNUP_PATH,portalLinks} from '../lib/portal-links';

const routeFile=(path:string)=>`app${path}/page.tsx`;

test('o endereço curto /cliente (e /clientes) redireciona, sem cache, para a entrada do portal', async()=>{
 const redirects=await nextConfig.redirects!();
 for(const source of [PORTAL_SHORT_PATH,'/clientes']){
  const r=redirects.find(x=>x.source===source);
  assert.ok(r,`falta o redirecionamento de ${source}`);
  assert.equal(r.destination,PORTAL_LOGIN_PATH);
  assert.equal(r.permanent,false);
 }
});

test('as rotas de destino existem e o endereço curto não é uma página própria', ()=>{
 assert.ok(existsSync(routeFile(PORTAL_LOGIN_PATH)),'entrada do portal');
 assert.ok(existsSync(routeFile(PORTAL_SIGNUP_PATH)),'cadastro do portal');
 assert.ok(!existsSync(`app${PORTAL_SHORT_PATH}`),'uma pasta app/cliente ficaria escondida pelo redirecionamento');
});

test('portalLinks monta os dois links sobre o endereço do sistema, sem barra dobrada', ()=>{
 const links=portalLinks('https://nautilus.exemplo.com.br/');
 assert.deepEqual(links.map(l=>[l.id,l.url]),[
  ['entrada','https://nautilus.exemplo.com.br/cliente'],
  ['cadastro','https://nautilus.exemplo.com.br/portal/cadastro'],
 ]);
 assert.equal(portalLinks('http://localhost:3137')[0].url,'http://localhost:3137/cliente');
});
