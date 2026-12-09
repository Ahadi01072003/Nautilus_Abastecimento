/* eslint-disable @typescript-eslint/no-require-imports -- script de desenvolvimento em CommonJS */
// Somente desenvolvimento: checagem de layout de telas inteiras com Playwright, tela por tela e largura por largura.
// Uso: node scripts/ui/check-telas.cjs --base <url> --user <u> --pass <p> --modules <id,id,…> --widths <320,360,…> --out <dir>
//      [--checks rolagem,toques,barra,erros]  (padrão: todas)
//      [--dialogs "<id>:<botão>|<botão>;<id>:<botão>"]  (opcional: diálogos abertos pela tela, só abaixo de 760 px)
// Entra uma vez pela tela de login (a sessão vale para todas as larguras) e, para cada tela × largura, abre
// /?modulo=<id>, espera a tela carregar e grava <id>-<largura>.png (deviceScaleFactor 1, página inteira). Confere:
//  - a tela abriu (liberada para o usuário e sem esqueleto de carregamento);
//  - a página não rola para o lado;
//  - abaixo de 760 px, todo botão visível (button ou role=button) tem pelo menos 44 × 44 px (toques);
//  - a barra do topo cabe numa linha: "BASE AÇU" e o nome do módulo sem quebrar e nada passando da borda direita (barra);
//  - nenhum erro de JavaScript na página (erros).
// --checks escolhe quais conferir além de "tela aberta" (ex.: só rolagem e barra numa tela de outra tarefa, cujos
// botões menores que 44 px já existiam).
// --dialogs (opcional): abaixo de 760 px, toca no botão com aquele nome (o primeiro da tela), espera o diálogo, confere
// que todo botão, campo, interruptor e caixa de seleção dele tem pelo menos 44 × 44 px (a caixa de seleção dentro de um
// rótulo vale pelo rótulo) e que o diálogo não rola para o lado, grava <id>-<largura>-dialogo-<n>.png e fecha com Esc.
// Não envia nada.
// Em 429 (limite de leituras ou de login por minuto) espera virar o minuto e tenta de novo, até 3 vezes.
// Grava report.json em --out e sai com código 1 se alguma checagem falhar (2 se faltar argumento).
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

const WIDTHS=[320,360,390,414,768,820,1024,1180,1280,1440,1920];
const PHONE=760;
const CHECKS=['rolagem','toques','barra','erros'];
function args(){
 const a={},v=process.argv.slice(2);
 for(let i=0;i<v.length;i++){if(!v[i].startsWith('--'))continue;a[v[i].slice(2)]=v[i+1];i++;}
 for(const k of ['base','user','pass','modules','out'])if(!a[k]){console.error(`Falta --${k}.`);process.exit(2);}
 const modules=a.modules.split(',').map(s=>s.trim()).filter(Boolean);
 if(!modules.length){console.error('Informe ao menos uma tela em --modules.');process.exit(2);}
 return {base:a.base.replace(/\/$/,''),user:a.user,pass:a.pass,modules,out:a.out,
  widths:a.widths?a.widths.split(',').map(Number).filter(Boolean):WIDTHS,checks:checksOf(a.checks),dialogs:dialogsOf(a.dialogs)};
}
/** "man-ncs:Abrir corretiva|Sem ação;man-corretivas:Registrar manutenção" → {"man-ncs":["Abrir corretiva","Sem ação"],…} */
function dialogsOf(v){
 const out={};if(!v)return out;
 for(const part of v.split(';').map(x=>x.trim()).filter(Boolean)){
  const i=part.indexOf(':');if(i<1){console.error('--dialogs: use <id>:<botão>|<botão>;…');process.exit(2);}
  out[part.slice(0,i).trim()]=part.slice(i+1).split('|').map(x=>x.trim()).filter(Boolean);
 }
 return out;
}
function checksOf(v){
 if(!v)return CHECKS;
 const list=v.split(',').map(s=>s.trim()).filter(Boolean),bad=list.filter(c=>!CHECKS.includes(c));
 if(bad.length||!list.length){console.error(`--checks aceita: ${CHECKS.join(', ')}.`);process.exit(2);}
 return list;
}

/** Roda na página: devolve as checagens de layout da tela aberta. */
function inspect({phone,checks}){
 const out=[],iw=window.innerWidth,sw=document.documentElement.scrollWidth;
 if(checks.includes('rolagem'))out.push({name:'sem rolagem lateral',ok:sw<=iw,detail:`scrollWidth ${sw} / innerWidth ${iw}`});
 const bar=document.querySelector('header.topbar');
 if(checks.includes('barra')&&bar){
  // Texto de uma linha: altura de até 1,5 linha. Elementos da barra: nenhum passa da borda direita da tela.
  const wrapped=[...bar.querySelectorAll('.site-location,.topbar-title')].filter(el=>{const s=getComputedStyle(el),lh=parseFloat(s.lineHeight)||parseFloat(s.fontSize)*1.2;return el.getBoundingClientRect().height>lh*1.5;})
   .map(el=>`"${el.textContent}" em ${Math.round(el.getBoundingClientRect().height)} px`);
  const over=[...bar.querySelectorAll('*')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.right>iw+0.5;}).map(el=>`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} até ${Math.round(el.getBoundingClientRect().right)}`);
  out.push({name:'barra do topo numa linha e inteira',ok:!wrapped.length&&!over.length,detail:[...wrapped.map(w=>'quebra: '+w),...over.map(x=>'fora: '+x)].join(' · ')||'ok'});
 }
 if(checks.includes('toques')&&iw<phone){
  const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&Number(s.opacity)!==0;};
  const all=[...document.querySelectorAll('button,[role=button]')].filter(visible);
  const small=all.map(b=>{const r=b.getBoundingClientRect();return {b,w:r.width,h:r.height};}).filter(x=>x.w<44-0.5||x.h<44-0.5)
   .map(x=>`"${(x.b.getAttribute('aria-label')||x.b.textContent||x.b.className||'').toString().replace(/\s+/g,' ').trim().slice(0,40)}" ${Math.round(x.w)}×${Math.round(x.h)}`);
  out.push({name:'toques de 44 × 44 px',ok:!small.length,detail:small.join(' · ')||`${all.length} botões conferidos`});
 }
 return out;
}

/** Roda na página: toques do diálogo aberto (o de cima). A caixa de seleção dentro de um rótulo vale pelo rótulo. */
function inspectDialog(){
 const open=[...document.querySelectorAll('[role=dialog]')].filter(d=>d.getAttribute('data-state')!=='closed');
 const d=open[open.length-1];
 if(!d)return {ok:false,detail:'nenhum diálogo aberto'};
 const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&Number(s.opacity)!==0;};
 const all=[...d.querySelectorAll('button,input:not([type=hidden]),select,textarea,[role=button],[role=combobox],[role=switch],[role=checkbox]')]
  .filter(el=>!el.closest('[aria-hidden=true]')&&visible(el));
 const small=all.map(el=>{const t=(el.matches('[role=checkbox],input[type=checkbox]')&&el.closest('label'))||el,r=t.getBoundingClientRect();return {el,w:r.width,h:r.height};})
  .filter(x=>x.w<44-0.5||x.h<44-0.5)
  .map(x=>`"${(x.el.getAttribute('aria-label')||x.el.textContent||x.el.getAttribute('placeholder')||x.el.tagName).toString().replace(/\s+/g,' ').trim().slice(0,40)}" ${Math.round(x.w)}×${Math.round(x.h)}`);
 // O diálogo também não pode rolar para o lado.
 const wide=d.scrollWidth>d.clientWidth+0.5?[`diálogo rola para o lado: scrollWidth ${d.scrollWidth} / clientWidth ${d.clientWidth}`]:[];
 return {ok:!small.length&&!wide.length,detail:[...wide,...small].join(' · ')||`${all.length} controles conferidos, sem rolagem lateral`};
}

(async()=>{
 const o=args();
 fs.mkdirSync(o.out,{recursive:true});
 const browser=await chromium.launch(),report=[];let failed=0;
 /** Abre (go) e espera a tela (ready); em 429, espera virar o minuto e tenta de novo. */
 const opener=page=>{
  let limited=false;page.on('response',r=>{if(r.status()===429)limited=true;});
  return async(go,ready)=>{
   for(let attempt=0;;attempt++){
    limited=false;await go();
    const ok=await ready().then(()=>true,e=>{if(!limited||attempt>=3)throw e;return false;});
    if(ok&&!limited)return;
    if(attempt>=3)return;
    console.log(`      429: aguardando o próximo minuto (tentativa ${attempt+2})`);
    await page.waitForTimeout(61000-Date.now()%60000);
   }
  };
 };
 try{
  // Login pela tela, uma vez: a sessão (cookie) é reaproveitada em todas as larguras.
  const loginCtx=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1});
  const loginPage=await loginCtx.newPage();
  await opener(loginPage)(async()=>{
   await loginPage.goto(o.base+'/');
   await loginPage.fill('input[autocomplete=username]',o.user);
   await loginPage.fill('input[autocomplete=current-password]',o.pass);
   await loginPage.click('button[type=submit]');
  },()=>loginPage.waitForSelector('.n-sidebar, .n-inset',{timeout:20000}));
  const session=await loginCtx.storageState();
  await loginCtx.close();
  for(const width of o.widths){
   const ctx=await browser.newContext({viewport:{width,height:width<PHONE?844:900},deviceScaleFactor:1,storageState:session});
   const page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message.split('\n')[0]));
   const open=opener(page);
   for(const id of o.modules){
    const png=path.join(o.out,`${id}-${width}.png`);
    errors.length=0;
    let checks;
    try{
     await open(()=>page.goto(`${o.base}/?modulo=${encodeURIComponent(id)}`),async()=>{
      await page.waitForSelector('main .page-header',{timeout:20000});
      // A tela liberada aparece logo depois do cabeçalho; carregada quando não há mais esqueleto nem erro de carga.
      await page.waitForFunction(m=>new URLSearchParams(location.search).get('modulo')===m&&!!document.querySelector('main .page-header + *')&&!document.querySelector('main [data-slot=skeleton]'),id,{timeout:20000});
      const fail=await page.$('main .error-panel');
      if(fail)throw new Error(`erro na tela: ${(await fail.innerText()).replace(/\s+/g,' ').slice(0,200)}`);
     });
     await page.waitForTimeout(700);// animações de abertura (painel de baixo: 500 ms)
     await page.screenshot({path:png,fullPage:true});
     checks=await page.evaluate(inspect,{phone:PHONE,checks:o.checks});
    }catch(e){
     await page.screenshot({path:png,fullPage:true}).catch(()=>{});
     const text=await page.evaluate(()=>document.body.innerText.replace(/\s+/g,' ').slice(0,300)).catch(()=>'');
     const allowed=await page.evaluate(()=>new URLSearchParams(location.search).get('modulo')).catch(()=>null);
     checks=[{name:'tela aberta',ok:false,detail:`${e.message.split('\n')[0]}${allowed!==id?` · a URL ficou em "${allowed||'painel'}" (tela não liberada?)`:''} · ${text}`}];
    }
    // Diálogos (opcional, só no celular): abre cada um pelo botão da tela, confere os toques e fecha.
    if(width<PHONE&&checks[0]?.name!=='tela aberta')for(const [n,name] of (o.dialogs[id]||[]).entries()){
     try{
      await page.getByRole('button',{name,exact:true}).first().click();
      await page.waitForSelector('[role=dialog][data-state=open]',{timeout:10000});
      await page.waitForTimeout(500);
      await page.screenshot({path:path.join(o.out,`${id}-${width}-dialogo-${n+1}.png`)});
      const r=await page.evaluate(inspectDialog);
      checks.push({name:`diálogo "${name}": toques de 44 × 44 px e sem rolagem lateral`,ok:r.ok,detail:r.detail});
      await page.keyboard.press('Escape');
      await page.waitForSelector('[role=dialog][data-state=open]',{state:'detached',timeout:5000}).catch(()=>{});
      await page.waitForTimeout(300);
     }catch(e){checks.push({name:`diálogo "${name}"`,ok:false,detail:e.message.split('\n')[0]});}
    }
    if(o.checks.includes('erros'))checks.push({name:'sem erro de JavaScript',ok:!errors.length,detail:errors.join(' · ')||'nenhum'});
    const bad=checks.filter(c=>!c.ok);failed+=bad.length;
    report.push({module:id,width,png,ok:!bad.length,checks});
    console.log(`${bad.length?'FALHA':'ok   '} ${id} @ ${width}${bad.map(c=>`\n      ${c.name}: ${c.detail}`).join('')}`);
   }
   await ctx.close();
  }
 }finally{await browser.close();}
 fs.writeFileSync(path.join(o.out,'report.json'),JSON.stringify({failed,checks:o.checks,results:report},null,1));
 console.log(failed?`${failed} checagem(ns) falharam.`:'Todas as checagens passaram.');
 process.exit(failed?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
