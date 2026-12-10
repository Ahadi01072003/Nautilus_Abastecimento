/* eslint-disable @typescript-eslint/no-require-imports -- script de desenvolvimento em CommonJS */
// Somente desenvolvimento: confere à mão, com Playwright e no banco da interface, três itens da onda de correção final das notificações:
//  I1  estando em Apontamentos com a OS A, tocar no pop-up da OS B abre a B;
//  M2  rajada de mais de 10 avisos: o último cartão da fila é "e mais k avisos no sino" e abre o sino (PNG fila-<largura>.png);
//  M6  o resumo "Você tem N avisos não lidos" aparece uma vez por login: não de novo ao abrir outra aba, sim num login novo.
// Uso: DATABASE_URL=<nautilus_ui> node scripts/ui/check-final-fix.cjs --base <url> --user <u> --pass <p> --out <dir>
const fs=require('node:fs'),path=require('node:path'),{execSync}=require('node:child_process');
const {chromium}=require('playwright');
const a={};for(let i=2;i<process.argv.length;i+=2)a[process.argv[i].slice(2)]=process.argv[i+1];
const base=a.base.replace(/\/$/,''),out=a.out;fs.mkdirSync(out,{recursive:true});
const seed=(...args)=>execSync(`npx tsx scripts/ui/seed-alerts.ts ${args.join(' ')}`,{stdio:'pipe',cwd:path.join(__dirname,'../..')}).toString();
const poll=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
let failed=0;const ok=(name,cond,detail='')=>{if(!cond)failed++;console.log(`${cond?'ok   ':'FALHA'} ${name}${detail?' · '+detail:''}`);};
const text=p=>p.$eval('.al-card',e=>e.innerText.replace(/\s+/g,' ')).catch(()=>null);
(async()=>{
 const browser=await chromium.launch();
 const login=async()=>{
  const c=await browser.newContext({viewport:{width:1280,height:900}}),p=await c.newPage();
  await p.goto(base+'/');await p.fill('input[autocomplete=username]',a.user);await p.fill('input[autocomplete=current-password]',a.pass);await p.click('button[type=submit]');
  await p.waitForSelector('.al-bell');return {c,p};
 };
 const {c:lctx,p:lp}=await login();await lp.waitForTimeout(2500);const session=await lctx.storageState();await lctx.close();
 const open=async(width,url,state=session)=>{
  const ctx=await browser.newContext({viewport:{width,height:width<760?844:900},storageState:state}),p=await ctx.newPage();
  await p.goto(base+url);await p.waitForSelector('.al-bell');await p.waitForSelector('main .page-header + *');await p.waitForTimeout(1800);
  return {ctx,p};
 };
 const drain=async p=>{while(await p.$('.al-card')){await p.keyboard.press('Escape');await p.waitForTimeout(450);}};
 // I1
 {
  const ids=JSON.parse(seed('os-b'));
  const {ctx,p}=await open(1280,`/?modulo=op-os&os=${ids.a}`);
  await drain(p);
  const shown=()=>p.$eval('.ap',e=>e.innerText).catch(()=>'');
  ok('I1: abriu em Apontamentos com a OS A',/OS da conferência de telas/.test(await shown())&&!/OS B da conferência/.test((await shown()).split('Atendimentos')[0]||''),p.url());
  seed('emit-os',ids.b);await poll(p);await p.waitForSelector('.al-card',{timeout:10000});
  // Os lembretes vencidos do banco podem vir na frente: avança até o cartão da OS B.
  for(let i=0;i<30&&!/OS B cancelada/.test(await text(p)||'');i++){await p.click('.al-x');await p.waitForTimeout(520);}
  ok('I1: pop-up da OS B na fila',/OS B cancelada/.test(await text(p)||''),String(await text(p)));
  await p.click('.al-body');await p.waitForFunction(id=>location.search.includes('os='+id),ids.b,{timeout:8000}).catch(()=>{});
  await p.waitForTimeout(1500);
  ok('I1: a URL aponta para a OS B',p.url().includes('os='+ids.b),p.url());
  const body=await shown();
  // A execução (coluna da direita) é da OS B: o título da B aparece fora da lista de OS.
  const exec=await p.$eval('.ap',e=>[...e.children].filter(c=>!c.classList.contains('ap-list')).map(c=>c.innerText).join(' ')).catch(()=>'');
  ok('I1: a tela de execução passou a mostrar a OS B',/OS B da conferência de telas/.test(exec),exec.slice(0,160).replace(/\s+/g,' ')||body.slice(0,120));
  await p.screenshot({path:path.join(out,'i1-os-b-1280.png')});
  await ctx.close();
 }
 // M2: rajada de 12 → 10 cartões + "e mais 2 avisos no sino"
 for(const width of [320,390,820,1280]){
  const {ctx,p}=await open(width,'/?modulo=man-corretivas');
  await drain(p);
  seed('emit','12');await poll(p);await p.waitForSelector('.al-card',{timeout:10000});
  let t=await text(p);const total=+(/1 de (\d+)/.exec(t||'')||[])[1];
  // 10 avisos novos + o cartão do fim (+ lembretes vencidos do banco, se houver).
  ok(`M2 @ ${width}: a rodada tem pelo menos 11 cartões`,total>=11,t||'sem cartão');
  for(let i=0;i<total-1;i++){await p.click('.al-x');await p.waitForTimeout(520);}
  t=await text(p);ok(`M2 @ ${width}: o último é "e mais 2 avisos no sino"`,/e mais 2 avisos no sino/.test(t||'')&&new RegExp(`${total} de ${total}`).test(t||''),t||'sem cartão');
  const box=await (await p.$('.al-card')).boundingBox(),bar=await (await p.$('header.topbar')).boundingBox();
  ok(`M2 @ ${width}: abaixo da barra e inteiro na tela`,box.y>=bar.y+bar.height-0.5&&box.x>=0&&box.x+box.width<=width+0.5,JSON.stringify(box));
  await p.hover('.al-card');await p.waitForTimeout(300);
  await p.screenshot({path:path.join(out,`fila-${width}.png`)});
  await p.click('.al-body');await p.waitForSelector('.al-panel',{timeout:5000}).then(()=>ok(`M2 @ ${width}: tocar no cartão abre o sino`,true),()=>ok(`M2 @ ${width}: tocar no cartão abre o sino`,false));
  await ctx.close();
 }
 // M6
 {
  seed('emit','3');
  const {ctx,p}=await open(1280,'/?modulo=man-corretivas');
  await p.evaluate(()=>localStorage.removeItem('al-resumo'));await p.reload();await p.waitForSelector('.al-bell');
  await p.waitForFunction(()=>/não lidos/.test(document.querySelector('.al-card')?.textContent||''),null,{timeout:10000}).catch(()=>{});
  ok('M6: o resumo aparece ao abrir o sistema',/não lidos/.test(await text(p)||''),String(await text(p)));
  const p2=await ctx.newPage();await p2.goto(base+'/?modulo=man-corretivas');await p2.waitForSelector('.al-bell');await p2.waitForTimeout(3500);
  const t2=await text(p2);ok('M6: numa segunda aba do mesmo login o resumo não volta',!/não lidos/.test(t2||''),String(t2));
  await ctx.close();
  const {c:c2,p:p3}=await login();await p3.waitForTimeout(3500);
  const t3=await text(p3);ok('M6: num login novo o resumo volta',/não lidos/.test(t3||''),String(t3));
  await c2.close();
 }
 await browser.close();
 console.log(failed?`${failed} checagem(ns) falharam.`:'Todas as checagens passaram.');process.exit(failed?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
