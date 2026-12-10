/* eslint-disable @typescript-eslint/no-require-imports -- script de desenvolvimento em CommonJS */
// Somente desenvolvimento: confere à mão a fila de pop-ups (Tarefa 8) com Playwright, no banco da interface.
// Uso: DATABASE_URL=<nautilus_ui> node scripts/ui/check-alerts-fila.cjs --base <url> --user <u> --pass <p> --widths 320,390,820,1280 --out <dir>
// Antes: scripts/ui/seed-alerts.ts (dados). Por largura: abre a Corretivas, grava 7 avisos novos (seed-alerts.ts emit 7), força a consulta e
// grava fila-<largura>.png (cartão com "1 de 7" e Pular). Em 1280 confere ainda: ordem (crítico à frente), X, Esc, Pular, clique no pop-up de OS
// (abre os Apontamentos da OS), clique no de corretiva (abre o registro) e, com prefers-reduced-motion, que o cartão não se desloca.
const fs=require('node:fs'),path=require('node:path');
const {execSync}=require('node:child_process');
const {chromium}=require('playwright');
const a={};for(let i=2;i<process.argv.length;i+=2)a[process.argv[i].slice(2)]=process.argv[i+1];
const base=a.base.replace(/\/$/,''),widths=(a.widths||'320,390,820,1280').split(',').map(Number),out=a.out;
fs.mkdirSync(out,{recursive:true});
// O poll repete até 60 s de avisos: antes de gravar novos, os "live" anteriores voltam 10 min no tempo (e ficam lidos).
const ISO="to_char(now() at time zone 'utc'-interval '10 minutes','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";
const age=()=>execSync(`psql "${process.env.DATABASE_URL}" -q`,{stdio:['pipe','pipe','inherit'],input:`UPDATE alerts SET created_at=${ISO} WHERE dedupe_key LIKE 'ui:live:%' AND created_at>${ISO};
UPDATE alert_receipts SET read_at=COALESCE(read_at,${ISO}),created_at=${ISO} WHERE alert_id IN (SELECT id FROM alerts WHERE dedupe_key LIKE 'ui:live:%');`});
const emit=n=>{age();return execSync(`npx tsx scripts/ui/seed-alerts.ts emit ${n}`,{stdio:'pipe',cwd:path.join(__dirname,'../..')});};
const poll=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
let failed=0;const ok=(name,cond,detail='')=>{if(!cond)failed++;console.log(`${cond?'ok   ':'FALHA'} ${name}${detail?' · '+detail:''}`);};
const text=p=>p.$eval('.al-card',e=>e.innerText.replace(/\s+/g,' ')).catch(()=>null);
(async()=>{
 const browser=await chromium.launch();
 const lctx=await browser.newContext({viewport:{width:1280,height:900}}),lp=await lctx.newPage();
 await lp.goto(base+'/');await lp.fill('input[autocomplete=username]',a.user);await lp.fill('input[autocomplete=current-password]',a.pass);await lp.click('button[type=submit]');
 await lp.waitForSelector('.al-bell');await lp.waitForTimeout(2500);// o primeiro poll grava a marca do resumo no localStorage, que o estado da sessão leva
 const session=await lctx.storageState();await lctx.close();
 const open=async(width,extra={})=>{
  const ctx=await browser.newContext({viewport:{width,height:width<760?844:900},storageState:session,...extra}),p=await ctx.newPage();
  await p.goto(base+'/?modulo=man-corretivas');await p.waitForSelector('.al-bell');await p.waitForSelector('main .page-header + *');await p.waitForTimeout(1500);
  return {ctx,p};
 };
 for(const width of widths){
  const {ctx,p}=await open(width);
  emit(7);await poll(p);await p.waitForSelector('.al-card',{timeout:10000});
  await p.hover('.al-card');await p.waitForTimeout(350);
  const t=await text(p);
  await p.screenshot({path:path.join(out,`fila-${width}.png`)});
  ok(`fila @ ${width}: cartão com contador e Pular`,/1 de \d+/.test(t||'')&&/Pular/.test(t||''),t||'sem cartão');
  const box=await (await p.$('.al-card')).boundingBox(),bar=await (await p.$('header.topbar')).boundingBox();
  ok(`fila @ ${width}: abaixo da barra e inteiro na tela`,box.y>=bar.y+bar.height-0.5&&box.x>=0&&box.x+box.width<=width+0.5,JSON.stringify(box));
  const x=await (await p.$('.al-x')).boundingBox(),k=await (await p.$('.al-skip')).boundingBox();
  ok(`fila @ ${width}: X e Pular com 44 px`,x.width>=43.5&&x.height>=43.5&&k.width>=43.5&&k.height>=43.5,`X ${x.width}×${x.height}, Pular ${k.width}×${k.height}`);
  ok(`fila @ ${width}: sem rolagem lateral`,await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await ctx.close();
 }
 // Comportamento (1280).
 {
  const {ctx,p}=await open(1280);
  emit(7);await poll(p);await p.waitForSelector('.al-card');
  let t=await text(p);
  ok('o primeiro da fila é o crítico (impacto pausa a OS)',/Impacto pausa a OS/.test(t||'')&&/1 de 7/.test(t||''),t);
  ok('crítico com role=alert',!!(await p.$('.al-card[role=alert]')));
  await p.hover('.al-card');await p.waitForTimeout(5600);
  ok('com o mouse em cima o cartão não sai em 5 s',!!(await p.$('.al-card'))&&/1 de 7/.test(await text(p)));
  await p.mouse.move(5,300);await p.waitForTimeout(5800);
  t=await text(p);ok('sem mouse, sai em 5 s e entra o próximo ("2 de 7")',/2 de 7/.test(t||''),t);
  await p.click('.al-x');await p.waitForTimeout(600);
  t=await text(p);ok('X fecha só o cartão da vez ("3 de 7")',/3 de 7/.test(t||''),t);
  await p.keyboard.press('Escape');await p.waitForTimeout(600);
  t=await text(p);ok('Esc faz o mesmo ("4 de 7")',/4 de 7/.test(t||''),t);
  await p.click('.al-skip');await p.waitForTimeout(600);
  ok('Pular esvazia a fila',!(await p.$('.al-card')));
  const unread=await p.getAttribute('.al-bell','aria-label');ok('o que foi pulado continua não lido no sino',/não lidos/.test(unread||''),String(unread));
  // Clique no pop-up de OS: abre os Apontamentos da OS.
  emit(1);await poll(p);await p.waitForSelector('.al-card');t=await text(p);
  ok('pop-up de OS na fila',/Impacto pausa a OS/.test(t||''),t);
  await p.click('.al-body');await p.waitForFunction(()=>location.search.includes('modulo=op-os')&&location.search.includes('os='),null,{timeout:8000});
  await p.waitForSelector('main .page-header + *');await p.waitForTimeout(800);
  ok('clique no pop-up de OS abre op-os com a OS',/modulo=op-os&os=/.test(p.url()),p.url());
  await p.screenshot({path:path.join(out,'clique-os-1280.png')});
  // Clique no pop-up de corretiva: abre o registro.
  await p.evaluate(()=>0);
  emit(2);await poll(p);await p.waitForSelector('.al-card');await p.hover('.al-card');await p.waitForTimeout(300);await p.click('.al-x');await p.waitForTimeout(700);t=await text(p);
  ok('pop-up de corretiva na fila',/Corretiva aberta/.test(t||''),t);
  await p.click('.al-body');await p.waitForSelector('[role=dialog][data-state=open]',{timeout:8000});
  ok('clique no pop-up de corretiva abre o registro',/modulo=man-corretivas&registro=/.test(p.url()),p.url());
  await p.waitForTimeout(600);await p.screenshot({path:path.join(out,'clique-corretiva-1280.png')});
  await ctx.close();
 }
 // Revisão 1: o relógio do cartão para sob um diálogo aberto e o clique navega mesmo com `alerts/read` lento.
 {
  const {ctx,p}=await open(1280);
  while(await p.$('.al-card')){await p.keyboard.press('Escape');await p.waitForTimeout(500);}
  emit(1);await poll(p);await p.waitForSelector('.al-card');
  await p.evaluate(()=>{const d=document.createElement('div');d.id='fake-dialog';d.setAttribute('role','dialog');d.setAttribute('data-state','open');document.body.appendChild(d)});
  await p.waitForTimeout(6500);
  ok('com um diálogo aberto o cartão não some depois de 5 s',!!(await p.$('.al-card')));
  await p.evaluate(()=>document.getElementById('fake-dialog')?.remove());
  await p.waitForTimeout(1500);
  ok('fechado o diálogo, o cartão ainda não sumiu 1,5 s depois (o tempo corre só o que faltava)',!!(await p.$('.al-card')));
  const gone=await p.waitForFunction(()=>!document.querySelector('.al-card'),null,{timeout:8000}).then(()=>true,()=>false);
  ok('fechado o diálogo, o cartão some em até 5 s',gone);
  await ctx.close();
 }
 {
  const {ctx,p}=await open(390);
  while(await p.$('.al-card')){await p.keyboard.press('Escape');await p.waitForTimeout(500);}
  emit(1);await poll(p);await p.waitForSelector('.al-card');
  await p.click('.mobile-menu');await p.waitForSelector('[role=dialog][data-state=open]',{timeout:5000});
  await p.waitForTimeout(6500);
  ok('com a gaveta do menu aberta o cartão não some depois de 5 s',!!(await p.$('.al-card')));
  await ctx.close();
 }
 {
  const {ctx,p}=await open(1280);
  while(await p.$('.al-card')){await p.keyboard.press('Escape');await p.waitForTimeout(500);}
  await p.route('**/api/alerts/read',async r=>{await new Promise(f=>setTimeout(f,12000));await r.continue()});
  emit(1);await poll(p);await p.waitForSelector('.al-card');
  const t0=Date.now();await p.click('.al-body');
  const went=await p.waitForFunction(()=>location.search.includes('modulo=op-os')&&location.search.includes('os='),null,{timeout:3000}).then(()=>true,()=>false);
  ok('clicar no cartão navega mesmo com alerts/read lento (12 s)',went,`${Date.now()-t0} ms; ${p.url()}`);
  await p.waitForTimeout(600);ok('o cartão some ao clicar, sem esperar a rota',!(await p.$('.al-card')),String(await text(p)));
  await p.unroute('**/api/alerts/read');await ctx.close();
 }
 // Menos movimento: só o fade, sem deslocamento.
 {
  const {ctx,p}=await open(1280,{reducedMotion:'reduce'});
  while(await p.$('.al-card')){await p.keyboard.press('Escape');await p.waitForTimeout(500);}// só o cartão novo conta
  // A amostragem começa quando o cartão novo aparece (antes de gravar o aviso) e dura 500 ms (a entrada leva 220 ms).
  const probe=p.evaluate(()=>new Promise(res=>{const seen=[];let t0=0;const g=performance.now();const tick=()=>{const c=document.querySelector('.al-card'),n=performance.now();if(c){if(!t0)t0=n;const s=getComputedStyle(c);seen.push({o:+s.opacity,t:s.transform});}if(t0&&n-t0>500||n-g>20000)res(seen);else requestAnimationFrame(tick)};tick()}));
  emit(1);await poll(p);const seen=await probe;
  const moved=seen.filter(s=>s.t!=='none'&&!/^matrix\(1, 0, 0, 1, 0, 0\)$/.test(s.t)),fading=seen.some(s=>s.o>0&&s.o<1);
  ok('prefers-reduced-motion: o cartão não se desloca e aparece em fade',seen.length>0&&!moved.length&&fading,`${seen.length} amostras, ${moved.length} deslocadas, fade ${fading}; primeiras ${JSON.stringify(seen.slice(0,4))}`);
  await ctx.close();
 }
 await browser.close();
 console.log(failed?`${failed} checagem(ns) falharam.`:'Todas as checagens passaram.');process.exit(failed?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
