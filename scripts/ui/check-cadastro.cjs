/* eslint-disable @typescript-eslint/no-require-imports -- script de desenvolvimento em CommonJS */
// Somente desenvolvimento: confere a seção "Notificações no sistema" do usuário e o diálogo "Notificações por perfil" (Tarefa 9).
// Uso: node scripts/ui/check-cadastro.cjs --base <url> --user <u> --pass <p> --out <dir> [--widths 320,390,820,1280] [--carla "Carla Dias"] [--paulo "Paulo Lima"]
// Não envia nada (sempre fecha sem salvar). Sai com código 1 se alguma checagem falhar.
const fs=require('node:fs');const path=require('node:path');
const {chromium}=require('/opt/node22/lib/node_modules/playwright');
const arg=(k,d)=>{const i=process.argv.indexOf('--'+k);return i>0?process.argv[i+1]:d};
const base=arg('base').replace(/\/$/,''),user=arg('user'),pass=arg('pass'),out=arg('out','/tmp/telas-cadastro');
const widths=arg('widths','320,390,820,1280').split(',').map(Number),carla=arg('carla','Carla Dias'),paulo=arg('paulo','Paulo Lima');
fs.mkdirSync(out,{recursive:true});
let failed=0;const ok=(name,cond,detail='')=>{if(!cond)failed++;console.log(`${cond?'ok   ':'FALHA'} ${name}${cond?'':' · '+detail}`)};
function inspectDialog(){
 const d=[...document.querySelectorAll('[role=dialog]')].filter(x=>x.getAttribute('data-state')!=='closed').pop();if(!d)return {bad:['sem diálogo']};
 const vis=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'};
 const all=[...d.querySelectorAll('button,input:not([type=hidden]),[role=combobox],[role=switch],[role=checkbox]')].filter(el=>!el.closest('[aria-hidden=true]')&&vis(el));
 const mineOnly=!d.querySelector('.as-body')?d.querySelector('.as-field'):null; // no diálogo do usuário só a seção nova é nossa; o resto do formulário já existia
 const bad=all.filter(el=>!el.matches('[data-slot=dialog-close]')&&(!mineOnly||mineOnly.contains(el))).map(el=>{const t=(el.matches('[role=checkbox]')&&el.closest('label'))||el,r=t.getBoundingClientRect();return {el,w:r.width,h:r.height}}).filter(x=>x.w<43.5||x.h<43.5).map(x=>`"${(x.el.getAttribute('aria-label')||x.el.textContent||x.el.tagName).replace(/\s+/g,' ').trim().slice(0,40)}" ${Math.round(x.w)}×${Math.round(x.h)}`);
 if(d.scrollWidth>d.clientWidth+0.5)bad.push(`rola para o lado ${d.scrollWidth}/${d.clientWidth}`);
 const dr=d.getBoundingClientRect();if(dr.left<-0.5||dr.right>innerWidth+0.5)bad.push('fora da tela');
 return {bad,n:all.length};
}
const sw=page=>page.locator('[role=dialog][data-state=open] .as-list [role=switch]');
(async()=>{
 const browser=await chromium.launch();
 try{
  const lc=await browser.newContext({viewport:{width:1280,height:900}});const lp=await lc.newPage();
  await lp.goto(base+'/');await lp.fill('input[autocomplete=username]',user);await lp.fill('input[autocomplete=current-password]',pass);await lp.click('button[type=submit]');
  await lp.waitForSelector('.n-sidebar, .n-inset',{timeout:20000});const session=await lc.storageState();await lc.close();
  for(const w of widths){
   const ctx=await browser.newContext({viewport:{width:w,height:w<760?800:900},storageState:session,hasTouch:w<760});const page=await ctx.newPage();
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const tab=async()=>{await page.goto(`${base}/?modulo=cad-colaboradores`);await page.getByRole('tab',{name:'Usuários e acessos'}).click();await page.waitForSelector('text=Notificações por perfil')};
   await tab();
   ok(`@${w} sem rolagem lateral na aba`,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   // Diálogo por perfil
   await page.getByRole('button',{name:'Notificações por perfil',exact:true}).click();
   await page.waitForSelector('[role=dialog][data-state=open] .as-list [role=switch]');await page.waitForTimeout(400);
   ok(`@${w} perfil: 15 chaves`,await sw(page).count()===15);
   {const t=await page.locator('[role=dialog][data-state=open] .as-list').innerText();
    ok(`@${w} perfil: os 3 tipos novos nos grupos Manutenção e OS`,/Equipamento bloqueado/.test(t.slice(t.indexOf('MANUTENÇÃO'),t.indexOf('\nOS\n')))&&/Etapa ou OS em atraso[\s\S]*Impacto apontado na OS/.test(t.slice(t.indexOf('\nOS\n'),t.indexOf('ABASTECIMENTO'))),t);}
   await page.screenshot({path:path.join(out,`perfil-${w}.png`)});
   let r=await page.evaluate(inspectDialog);ok(`@${w} perfil: toques de 44 px e sem rolagem lateral (${r.n} controles)`,!r.bad.length,r.bad.join(' · '));
   if(w===1280){
    ok('perfil: mostra quantas pessoas seguem (Mantenedor)',/(\d+) pessoas? segue|seguem este padrão/.test(await page.locator('.as-followers').innerText()),await page.locator('.as-followers').innerText());
    ok('perfil: Salvar desligado sem mudança',await page.getByRole('button',{name:'Salvar',exact:true}).isDisabled());
   }
   // Rascunho: rodapé à vista no celular, Esc e toque fora não fecham, ligar e desligar a mesma chave não conta como mudança, só Cancelar fecha.
   const dlg=page.locator('[role=dialog][data-state=open]'),save=page.getByRole('button',{name:'Salvar',exact:true}),isOpen=async()=>(await dlg.count())>0;
   await dlg.evaluate(el=>{el.scrollTop=el.scrollHeight});await page.waitForTimeout(150);
   const geo=await page.evaluate(()=>{const d=document.querySelector('[role=dialog][data-state=open]'),f=d.querySelector('.modal-footer').getBoundingClientRect(),sws=[...d.querySelectorAll('.as-list [role=switch]')],l=sws[sws.length-1].getBoundingClientRect();return {footTop:f.top,footBottom:f.bottom,lastBottom:l.bottom,vh:innerHeight}});
   ok(`@${w} perfil: rodapé (Cancelar/Salvar) dentro da tela e sem cobrir a última chave`,geo.footBottom<=geo.vh+0.5&&geo.lastBottom<=geo.footTop+0.5,JSON.stringify(geo));
   await dlg.evaluate(el=>{el.scrollTop=0});
   await save.waitFor();
   await page.screenshot({path:path.join(out,`perfil-${w}.png`)});
   const first=sw(page).first(),was=await first.getAttribute('aria-checked');
   await first.click();await first.click();
   ok(`@${w} perfil: ligar e desligar a mesma chave deixa Salvar desligado`,(await first.getAttribute('aria-checked'))===was&&await save.isDisabled()&&!/alterado/.test(await page.locator('[role=dialog] [role=combobox]').first().innerText()));
   await page.keyboard.press('Escape');await page.waitForTimeout(250);
   ok(`@${w} perfil: sem rascunho o Esc fecha`,!(await isOpen()));
   await page.getByRole('button',{name:'Notificações por perfil',exact:true}).click();await page.waitForSelector('[role=dialog][data-state=open] .as-list [role=switch]');await page.waitForTimeout(300);
   await sw(page).first().click();
   ok(`@${w} perfil: mudar uma chave liga Salvar`,await save.isEnabled());
   await page.keyboard.press('Escape');await page.waitForTimeout(300);
   ok(`@${w} perfil: com rascunho, Esc não fecha`,await isOpen());
   await page.mouse.click(4,4);await page.waitForTimeout(300);
   ok(`@${w} perfil: com rascunho, toque fora não fecha`,await isOpen());
   ok(`@${w} perfil: rascunho mantido após Esc e toque fora`,await save.isEnabled());
   // Falha ao salvar: o erro aparece no rodapé fixo (dentro da tela) logo após tocar Salvar, mesmo com a lista rolada ao topo; a última chave ainda rola até acima do rodapé.
   await page.route('**/api/alerts/profile-defaults',route=>route.request().method()==='POST'?route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'Falha simulada ao salvar o padrão.'})}):route.continue());
   await dlg.evaluate(el=>{el.scrollTop=0});await save.click();
   const errBox=page.locator('[role=dialog][data-state=open] .modal-footer .form-error');await errBox.waitFor({timeout:5000});await page.waitForTimeout(200);
   const eg=await page.evaluate(()=>{const e=document.querySelector('[role=dialog][data-state=open] .modal-footer .form-error').getBoundingClientRect();return {top:e.top,bottom:e.bottom,vh:innerHeight}});
   ok(`@${w} perfil: erro de salvamento visível na tela logo após tocar Salvar`,eg.top>=0&&eg.bottom<=eg.vh+0.5&&/Falha simulada/.test(await errBox.innerText()),JSON.stringify(eg));
   ok(`@${w} perfil: após o erro o diálogo segue aberto e o rascunho mantido`,await isOpen()&&await save.isEnabled());
   await dlg.evaluate(el=>{el.scrollTop=el.scrollHeight});await page.waitForTimeout(150);
   const g2=await page.evaluate(()=>{const d=document.querySelector('[role=dialog][data-state=open]'),f=d.querySelector('.modal-footer').getBoundingClientRect(),sws=[...d.querySelectorAll('.as-list [role=switch]')];return {footTop:f.top,footBottom:f.bottom,lastBottom:sws[sws.length-1].getBoundingClientRect().bottom,vh:innerHeight}});
   ok(`@${w} perfil: com rascunho e erro, a última chave rola até acima do rodapé`,g2.footBottom<=g2.vh+0.5&&g2.lastBottom<=g2.footTop+0.5,JSON.stringify(g2));
   if(w===320||w===1280)await page.screenshot({path:path.join(out,`perfil-erro-${w}.png`)});
   await page.unroute('**/api/alerts/profile-defaults');
   await page.getByRole('button',{name:'Cancelar',exact:true}).click();await page.waitForTimeout(300);
   ok(`@${w} perfil: Cancelar fecha com rascunho`,!(await isOpen()));
   // Diálogo do usuário (no padrão e personalizado) em 390 e 1280
   for(const [who,key] of [[carla,'padrao'],[paulo,'personalizado']]){
    await page.getByRole('button',{name:`Editar usuário ${who}`}).click();await page.waitForSelector('.as-field');await page.waitForTimeout(300);
    const badge=await page.locator('.as-head .n-badge').innerText();
    ok(`@${w} ${who}: selo "${key==='padrao'?'Padrão do perfil':'Personalizado'}"`,badge===(key==='padrao'?'Padrão do perfil':'Personalizado'),badge);
    const n=await sw(page).count();ok(`@${w} ${who}: lista filtrada (${n} chaves)`,key==='padrao'?n===8:n===8,String(n));
    ok(`@${w} ${who}: botão "Voltar ao padrão do perfil" ${key==='padrao'?'escondido':'à vista'}`,(await page.getByRole('button',{name:'Voltar ao padrão do perfil'}).count())===(key==='padrao'?0:1));
    await page.locator('.as-field').scrollIntoViewIfNeeded();await page.evaluate(()=>document.querySelector('.as-field')?.scrollIntoView({block:'start'}));await page.waitForTimeout(200);
    if(w===390||w===1280)await page.screenshot({path:path.join(out,`usuario-${key}-${w}.png`)});
    r=await page.evaluate(inspectDialog);ok(`@${w} ${who}: toques de 44 px e sem rolagem lateral (${r.n} controles)`,!r.bad.length,r.bad.join(' · '));
    if(w===1280||w===390){
     if(key==='padrao'){
      const first=sw(page).first(),was=await first.getAttribute('aria-checked');await first.click();
      ok(`${who}: mudar uma chave vira Personalizado`,(await page.locator('.as-head .n-badge').innerText())==='Personalizado'&&(await first.getAttribute('aria-checked'))!==was);
      await page.getByRole('button',{name:'Voltar ao padrão do perfil'}).click();
      ok(`${who}: Voltar ao padrão restaura selo e chave`,(await page.locator('.as-head .n-badge').innerText())==='Padrão do perfil'&&(await first.getAttribute('aria-checked'))===was);
      // Trocar o perfil para Gestão mostra os 15 tipos
      await page.getByRole('combobox',{name:'Perfil do Usuário *'}).click();await page.getByRole('option',{name:'Gestão'}).click();
      ok(`${who}: com perfil Gestão a lista tem 15 chaves`,await sw(page).count()===15,String(await sw(page).count()));
      await page.getByRole('combobox',{name:'Perfil do Usuário *'}).click();await page.getByRole('option',{name:'Almoxarife'}).click();
      ok(`${who}: com perfil Almoxarife não há chaves e o aviso aparece`,(await sw(page).count())===0&&(await page.locator('.as-field .notice').count())===1);
     }
    }
    await page.getByRole('button',{name:'Voltar',exact:true}).click();await page.waitForSelector('[role=dialog][data-state=open]',{state:'detached'});
   }
   ok(`@${w} sem erro de JavaScript`,!errors.length,errors.join(' · '));
   await ctx.close();
  }
 }finally{await browser.close()}
 console.log(failed?`${failed} checagem(ns) falharam.`:'Todas as checagens passaram.');process.exit(failed?1:0);
})().catch(e=>{console.error(e);process.exit(1)});
