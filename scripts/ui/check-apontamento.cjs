/* eslint-disable @typescript-eslint/no-require-imports -- script de desenvolvimento em CommonJS */
// Somente desenvolvimento: checagem da tela de Apontamentos (Operação › OS) com Playwright.
// Uso: node scripts/ui/check-apontamento.cjs --base <url> --user <u> --pass <p> --scenarios <json|arquivo> --out <dir> [--widths 320,360,…]
// --scenarios recebe a saída do seed ({<cenário>: <workOrderId>}), em texto ou num arquivo.
// Para cada cenário × largura: grava um PNG (deviceScaleFactor 1) e confere
//  - a página não rola para o lado;
//  - nome e texto dos marcadores (.stl-name, .stl-text) não ficam cortados;
//  - a pílula do contador (.stl-count) não cobre o nome nem o texto do marcador (.stl-copy);
//  - as abas (Apontamentos, Checklists, Histórico) cabem na linha, sem aba escondida pela rolagem;
//  - abaixo de 760 px, todo botão visível da linha do tempo, da barra fixa ([data-os-bar]), do aviso de OS pausada
//    (.os-paused) e do "Trocar OS" (.os-switch) tem 44 × 44 px;
//  - com a página rolada até o fim, o último elemento do conteúdo não fica embaixo da barra fixa;
//  - abaixo de 760 px, numa tela baixa da mesma largura (320 × 568, 360 × 640, 390 × 664, 414 × 736), o primeiro
//    botão da barra abre o formulário rápido com o foco na Descrição e ela (rótulo e campo) inteira à vista entre a
//    alça e o Salvar fixo.
// Grava report.json em --out e sai com código 1 se alguma checagem falhar.
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

const WIDTHS=[320,360,390,414,768,820,1024,1180,1280,1440,1920];
function args(){
 const a={},v=process.argv.slice(2);
 for(let i=0;i<v.length;i++){if(!v[i].startsWith('--'))continue;a[v[i].slice(2)]=v[i+1];i++;}
 for(const k of ['base','user','pass','scenarios','out'])if(!a[k]){console.error(`Falta --${k}.`);process.exit(2);}
 const raw=a.scenarios.trim().startsWith('{')?a.scenarios:fs.readFileSync(a.scenarios,'utf8');
 return {base:a.base.replace(/\/$/,''),user:a.user,pass:a.pass,scenarios:JSON.parse(raw),out:a.out,
  widths:a.widths?a.widths.split(',').map(Number).filter(Boolean):WIDTHS};
}

/** Roda na página: devolve as checagens desta tela. */
function inspect(){
 const out=[],visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
 const sw=document.documentElement.scrollWidth,iw=window.innerWidth;
 out.push({name:'sem rolagem lateral',ok:sw<=iw,detail:`scrollWidth ${sw} / innerWidth ${iw}`});
 const cut=[...document.querySelectorAll('.stl-name,.stl-text')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>`${el.className}: "${el.textContent}" (${el.scrollWidth}>${el.clientWidth})`);
 out.push({name:'nomes e textos sem corte',ok:!cut.length,detail:cut.join(' · ')||`${document.querySelectorAll('.stl-name,.stl-text').length} conferidos`});
 const hit=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
 const over=[...document.querySelectorAll('.stl-item')].filter(li=>{const c=li.querySelector('.stl-count'),t=li.querySelector('.stl-copy');return c&&t&&hit(c.getBoundingClientRect(),t.getBoundingClientRect());})
  .map(li=>`"${li.querySelector('.stl-count').textContent}" sobre "${li.querySelector('.stl-name')?.textContent}"`);
 out.push({name:'contador não cobre nome nem texto',ok:!over.length,detail:over.join(' · ')||`${document.querySelectorAll('.stl-count').length} contadores conferidos`});
 const tabs=document.querySelector('.os-tabs [role=tablist]');
 if(tabs){const r=tabs.getBoundingClientRect(),hidden=[...tabs.querySelectorAll('[role=tab]')].filter(t=>{const b=t.getBoundingClientRect();return b.right>r.right+1||b.left<r.left-1;}).map(t=>`"${t.textContent}"`);
  out.push({name:'abas cabem na linha',ok:!hidden.length,detail:hidden.length?`fora da vista: ${hidden.join(', ')} (${tabs.scrollWidth}>${tabs.clientWidth})`:`${tabs.querySelectorAll('[role=tab]').length} abas em ${tabs.clientWidth} px`});}
 const bar=document.querySelector('[data-os-bar]');
 if(iw<760){
  const small=[...document.querySelectorAll('.stl button,[data-os-bar] button,.os-paused button,.os-switch button,.occ-list button,.os-strip .text-action')].filter(visible).map(b=>{const r=b.getBoundingClientRect();return {b,w:r.width,h:r.height};})
   .filter(x=>x.w<44||x.h<44).map(x=>`"${(x.b.getAttribute('aria-label')||x.b.textContent||'').trim().slice(0,40)}" ${Math.round(x.w)}×${Math.round(x.h)}`);
  out.push({name:'toques de 44 × 44 px',ok:!small.length,detail:small.join(' · ')||'ok'});
 }
 if(iw<760){
  // Com Operação, a dispensa fica só no "⋯" da barra fixa: o link .in-bar da faixa não pode aparecer.
  const inBar=[...document.querySelectorAll('.os-strip-dispense.in-bar')],shown=inBar.filter(visible);
  out.push({name:'Dispensar só no menu da barra',ok:!shown.length,detail:shown.length?`${shown.length} link(s) visível(is) na faixa`:`${inBar.length} link(s) na faixa, ocultos`});
 }
 if(bar&&visible(bar)){
  window.scrollTo(0,document.documentElement.scrollHeight);
  const top=bar.getBoundingClientRect().top,fixed=el=>{for(let e=el;e&&e!==document.body;e=e.parentElement){const p=getComputedStyle(e).position;if(p==='fixed'||p==='sticky')return true;}return false;};
  const root=document.querySelector('main')||document.body;
  let last=null,bottom=-Infinity;
  for(const el of root.querySelectorAll('*')){
   if(bar.contains(el)||el.children.length||!visible(el)||fixed(el))continue;
   const b=el.getBoundingClientRect().bottom;if(b>bottom){bottom=b;last=el;}
  }
  out.push({name:'conteúdo não fica sob a barra fixa',ok:bottom<=top+1,detail:`último elemento ${last?last.tagName.toLowerCase()+'.'+[...last.classList].join('.'):'—'} termina em ${Math.round(bottom)}; barra começa em ${Math.round(top)}`});
 }else out.push({name:'conteúdo não fica sob a barra fixa',ok:true,detail:'sem barra fixa nesta tela'});
 return out;
}

/** Altura da tela baixa de cada largura de celular (outras larguras: 16:9). */
const SHORT={320:568,360:640,390:664,414:736};
/** Formulário rápido aberto pela barra fixa: a Descrição (onde cai o foco) aparece inteira acima do Salvar. */
async function quickForm(page,width){
 const name='formulário rápido: Descrição à vista acima do Salvar';
 const btn=page.locator('[data-os-bar] .os-bar-acts button').first();
 if(!await btn.isVisible().catch(()=>false))return {name,ok:true,detail:'sem barra fixa nesta tela'};
 const height=SHORT[width]||Math.round(width*16/9);
 await page.setViewportSize({width,height});
 try{
  await page.evaluate(()=>window.scrollTo(0,0));
  await btn.click();
  await page.waitForSelector('.os-quick');
  await page.waitForTimeout(800);// animação de abertura (500 ms) e rolagem até o campo em foco
  const m=await page.evaluate(()=>{
   const q=document.querySelector('.os-quick'),t=q.querySelector('textarea'),f=t.closest('.n-field').getBoundingClientRect();
   return {focus:document.activeElement===t,top:Math.round(f.top),bottom:Math.round(f.bottom),
    grip:Math.round(q.querySelector('.os-quick-grip').getBoundingClientRect().bottom),foot:Math.round(q.querySelector('.os-quick-foot').getBoundingClientRect().top)};
  });
  return {name,ok:m.focus&&m.top>=m.grip-1&&m.bottom<=m.foot+1,
   detail:`${width}×${height}: Descrição de ${m.top} a ${m.bottom}; alça termina em ${m.grip}; Salvar começa em ${m.foot}${m.focus?'':'; foco fora da Descrição'}`};
 }finally{
  await page.keyboard.press('Escape');
  await page.waitForSelector('.os-quick',{state:'detached'}).catch(()=>{});
  await page.setViewportSize({width,height:844});
 }
}

(async()=>{
 const o=args();
 fs.mkdirSync(o.out,{recursive:true});
 const browser=await chromium.launch(),report=[];let failed=0;
 try{
  for(const width of o.widths){
   const ctx=await browser.newContext({viewport:{width,height:width<760?844:900},deviceScaleFactor:1});
   const page=await ctx.newPage();
   page.on('pageerror',e=>console.log(width,'pageerror:',e.message));
   // O servidor limita leituras e logins por minuto (429): espera virar o minuto e tenta de novo.
   let limited=false;page.on('response',r=>{if(r.status()===429)limited=true;});
   const open=async(go,selector)=>{
    for(let attempt=0;;attempt++){
     limited=false;await go();
     const ok=await page.waitForSelector(selector,{timeout:20000}).then(()=>true,e=>{if(!limited||attempt>=3)throw e;return false;});
     if(ok&&!limited)return;
     if(attempt>=3)return;
     await page.waitForTimeout(61000-Date.now()%60000);
    }
   };
   await open(async()=>{
    await page.goto(o.base+'/');
    await page.fill('input[autocomplete=username]',o.user);
    await page.fill('input[autocomplete=current-password]',o.pass);
    await page.click('button[type=submit]');
   },'.n-sidebar, .n-inset');
   for(const [name,id] of Object.entries(o.scenarios)){
    const png=path.join(o.out,`${name}-${width}.png`);
    let checks;
    try{
     await open(()=>page.goto(`${o.base}/?modulo=op-os&os=${encodeURIComponent(id)}`),'.stl .stl-btn');
     await page.waitForTimeout(400);
     await page.screenshot({path:png,fullPage:true});
     checks=await page.evaluate(inspect);
     if(width<760)checks.push(await quickForm(page,width).catch(e=>({name:'formulário rápido: Descrição à vista acima do Salvar',ok:false,detail:e.message.split('\n')[0]})));
    }catch(e){
     await page.screenshot({path:png,fullPage:true}).catch(()=>{});
     const text=await page.evaluate(()=>document.body.innerText.replace(/\s+/g,' ').slice(0,300)).catch(()=>'');
     checks=[{name:'linha do tempo na tela',ok:false,detail:`${e.message.split('\n')[0]} · ${text}`}];
    }
    const bad=checks.filter(c=>!c.ok);failed+=bad.length;
    report.push({scenario:name,width,png,ok:!bad.length,checks});
    console.log(`${bad.length?'FALHA':'ok   '} ${name} @ ${width}${bad.map(c=>`\n      ${c.name}: ${c.detail}`).join('')}`);
   }
   await ctx.close();
  }
 }finally{await browser.close();}
 fs.writeFileSync(path.join(o.out,'report.json'),JSON.stringify({failed,results:report},null,1));
 console.log(failed?`${failed} checagem(ns) falharam.`:'Todas as checagens passaram.');
 process.exit(failed?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
