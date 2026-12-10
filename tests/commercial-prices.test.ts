import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addActivityType,addPortalClient,priceType,seedOperation} from './helpers';
import {registryMutate} from '../lib/registry';
import {maintenanceMutate,maintenanceRecord} from '../lib/maintenance';
import {commercialGet,commercialMutate} from '../lib/portal-admin';
import {derivedPrices} from '../lib/commercial-pricing';
import {servicePriceFor} from '../lib/commercial-prices';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,manager:Member,com:Member,tech:Member,seq=0;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const g=(path:string,m:Member)=>commercialGet(path,new URL('http://x/api/'+path),m) as Promise<Row&Row[]>;
const mut=(path:string,body:Record<string,unknown>,m:Member)=>commercialMutate(path,body,m) as Promise<Row>;
const newType=async(name:string)=>(await registryMutate('registry/equipment-types',{name:name+' '+(++seq),macroType:'empilhadeira'},manager) as Row).id as string;
const type=(id:string)=>db.first('SELECT * FROM equipment_types WHERE id=?',id) as Promise<Row>;
const audits=(action:string,entityId:string)=>db.all('SELECT author_id,detail FROM audits WHERE action=? AND entity_id=? ORDER BY created_at',action,entityId);
const HORA_FORA='O valor/hora agora é o preço Spot do tipo, definido no Comercial › Equipamentos.';

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 await db.run("UPDATE maintenance_settings SET jornada_start='00:00',jornada_end='24:00' WHERE id='frota'");
 manager=await addMember(db,'manager',{mustChange:false});
 // Só com a capacidade comercial (sem perfil de gestão): a auditoria também tem de aceitar quem não é gestor.
 com=await addMember(db,'operator');await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial'],com.id);
 tech=await addMember(db,'maintainer');
});
after(async()=>{await ctx.drop();});

test('serviço: salva Spot, Recorrente e Fixo e audita',async()=>{
 const at=await addActivityType(db);
 const {id}=await mut('commercial/services/save',{name:'Atracação '+(++seq),hourlyCents:65000,recorrenteCents:59000,fixoCents:52000,activityTypeId:at,active:true},com);
 let s=(await g('commercial/services',com)).services.find((x:Row)=>x.id===id)!;
 assert.deepEqual([s.hourly_cents,s.recorrente_cents,s.fixo_cents],[65000,59000,52000]);
 // Os três valores são do Comercial: Recorrente e Fixo próprios sobrevivem a uma edição que muda o Spot.
 await mut('commercial/services/save',{id,version:s.version,name:s.name,hourlyCents:70000,recorrenteCents:61000,fixoCents:50000,activityTypeId:at,active:true},com);
 s=(await g('commercial/services',com)).services.find((x:Row)=>x.id===id)!;
 assert.deepEqual([s.hourly_cents,s.recorrente_cents,s.fixo_cents],[70000,61000,50000]);
 const logs=await audits('Comercial: serviço salvo',id);
 assert.equal(logs.length,2);
 assert.equal(logs[0].author_id,com.id);
 const d0=JSON.parse(logs[0].detail),d1=JSON.parse(logs[1].detail);
 assert.equal(d0.before,null);
 assert.deepEqual([d0.after.hourlyCents,d0.after.recorrenteCents,d0.after.fixoCents],[65000,59000,52000]);
 assert.deepEqual([d1.before.hourlyCents,d1.before.recorrenteCents,d1.before.fixoCents],[65000,59000,52000]);
 assert.deepEqual([d1.after.hourlyCents,d1.after.recorrenteCents,d1.after.fixoCents],[70000,61000,50000]);
});

test('serviço: Recorrente ou Fixo faltando é recusado',async()=>{
 const at=await addActivityType(db),base={name:'Sem valor '+(++seq),hourlyCents:65000,activityTypeId:at,active:true};
 await rejects(mut('commercial/services/save',{...base,fixoCents:52000},com),400,/^Valor por hora inválido\.$/);
 await rejects(mut('commercial/services/save',{...base,recorrenteCents:59000},com),400,/^Valor por hora inválido\.$/);
 await rejects(mut('commercial/services/save',{...base,recorrenteCents:59000,fixoCents:-1},com),400,/^Valor por hora inválido\.$/);
 assert.equal(await db.first('SELECT 1 FROM portal_services WHERE name=?',base.name),null);
});

test('tipo: Comercial grava os três; limpar grava os três nulos',async()=>{
 const id=await newType('Guindaste');
 let t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[null,null,null],'tipo novo nasce sem preço');
 const list=async()=>(await g('commercial/equipment-prices',com)).find((x:Row)=>x.id===id)!;
 let r=await mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:{spotCents:65000,recorrenteCents:59000,fixoCents:52000}},com);
 assert.deepEqual(r,{id,spotChanged:true});
 t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[65000,59000,52000]);
 const row=await list();
 assert.deepEqual([row.name,row.macro_type,row.units,row.hourly_cents,row.recorrente_cents,row.fixo_cents,row.updated_at],[t.name,'empilhadeira',0,65000,59000,52000,t.updated_at]);
 // Só Recorrente e Fixo mudam: o Spot é o mesmo, então não há aviso de lucro cessante.
 r=await mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:{spotCents:65000,recorrenteCents:58000,fixoCents:51000}},com);
 assert.deepEqual(r,{id,spotChanged:false});
 // Versão velha: 409, nada muda.
 await rejects(mut('commercial/equipment-prices/save',{id,updatedAt:'2000-01-01T00:00:00.000Z',prices:{spotCents:1,recorrenteCents:1,fixoCents:1}},com),409,/Atualize a tela/);
 t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[65000,58000,51000]);
 // Limpar: os três nulos.
 r=await mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:null},com);
 assert.deepEqual(r,{id,spotChanged:true});
 t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[null,null,null]);
 // Valor inválido e tipo inexistente.
 await rejects(mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:{spotCents:100,recorrenteCents:null,fixoCents:100}},com),400,/^Valor por hora inválido\.$/);
 await rejects(mut('commercial/equipment-prices/save',{id:'nao-existe',updatedAt:t.updated_at,prices:null},com),404);
 // Auditoria: antes e depois, e o guard aceita quem só tem a capacidade comercial.
 const logs=(await audits('Comercial: preço do tipo de equipamento alterado',id)).map(l=>({author:l.author_id,...JSON.parse(l.detail)}));
 assert.equal(logs.length,3);
 assert.ok(logs.every(l=>l.author===com.id));
 assert.deepEqual(logs[0].before,{hourlyCents:null,recorrenteCents:null,fixoCents:null});
 assert.deepEqual(logs[0].after,{hourlyCents:65000,recorrenteCents:59000,fixoCents:52000});
 assert.deepEqual(logs[2].after,{hourlyCents:null,recorrenteCents:null,fixoCents:null});
});

test('tipo: só prices:null explícito limpa; ausente ou não-objeto dá 400 e não apaga',async()=>{
 const id=await newType('Trator');
 let t=await type(id);
 await mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:{spotCents:70000,recorrenteCents:64000,fixoCents:57000}},com);
 t=await type(id);
 const antes=[t.hourly_cents,t.recorrente_cents,t.fixo_cents];
 assert.deepEqual(antes,[70000,64000,57000]);
 const msg=/^Valor por hora inválido\.$/;
 await rejects(mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at},com),400,msg);
 await rejects(mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:undefined},com),400,msg);
 for(const prices of ['0','texto',0,123,true,[]])await rejects(mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices},com),400,msg);
 t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],antes,'recusas não mexem nos três preços');
 const r=await mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:null},com);
 assert.deepEqual(r,{id,spotChanged:true});
 t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[null,null,null]);
});

test('tipo: lista só os tipos ativos, por nome, com a quantidade de equipamentos',async()=>{
 const id=await newType('Zebra'),off=await newType('Inativo');
 await db.run('UPDATE equipment_types SET active=0 WHERE id=?',off);
 await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'x','x',?,ARRAY[]::text[],1)",crypto.randomUUID(),'ZB-'+seq,id);
 await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'x','x',?,ARRAY[]::text[],0)",crypto.randomUUID(),'ZB-OFF-'+seq,id);
 const list=await g('commercial/equipment-prices',com);
 assert.ok(!list.some((x:Row)=>x.id===off));
 const names=list.map((x:Row)=>String(x.name).toLowerCase());
 assert.deepEqual(names,[...names].sort(),'por nome');
 assert.equal(list.find((x:Row)=>x.id===id)!.units,1,'conta só equipamento ativo');
 assert.equal(typeof list[0].units,'number');
});

test('tipo: sem acesso comercial recusado',async()=>{
 const id=await newType('Sem acesso'),t=await type(id);
 for(const who of [tech,await addMember(db,'planner')]){
  await rejects(g('commercial/equipment-prices',who),403);
  await rejects(mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:{spotCents:1000,recorrenteCents:900,fixoCents:800}},who),403);
 }
 assert.equal((await type(id)).hourly_cents,null);
});

test('lucro cessante usa o Spot',async()=>{
 const typeId=await newType('Empilhadeira'),eq='eq-lc-'+seq;
 await priceType(db,typeId,25000);
 await db.run("INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active) VALUES(?,?,'x','x',?,ARRAY[]::text[],1)",eq,'LC-'+seq,typeId);
 const iso=(h:number)=>new Date(Date.now()-h*3600000).toISOString();
 const s=await maintenanceMutate('maint/corrective',{operationKey:crypto.randomUUID(),equipmentId:eq,startedAt:iso(4),downtimeStart:iso(5),responsibleName:'Oficina',stopped:true,failure:'Mangueira rompida'},tech) as Row;
 await maintenanceMutate('maint/finish',{id:s.id,endedAt:iso(1),items:['Troca da mangueira']},tech);
 const d=(await maintenanceRecord(tech,s.id)).record as Row;
 assert.deepEqual([d.lost_hours,d.lost_cents,d.hourly_cents],[4,100000,25000],'4 h × R$ 250,00 (Spot)');
 // O Comercial muda o Spot depois: o que já foi congelado não muda.
 const t=await type(typeId);
 await mut('commercial/equipment-prices/save',{id:typeId,updatedAt:t.updated_at,prices:{spotCents:30000,...derivedPrices(30000)}},com);
 assert.equal(((await maintenanceRecord(tech,s.id)).record as Row).lost_cents,100000);
});

test('Manutenção e Cadastros não mudam mais o valor/hora',async()=>{
 const id=await newType('Intocável');
 await priceType(db,id,40000);
 let t=await type(id);
 for(const v of ['250,00','',null,0])
  await rejects(maintenanceMutate('maint/equipment-type',{id,hourlyValue:v,updatedAt:t.updated_at},tech),400,new RegExp('^'+HORA_FORA.replace(/[.*+?^${}()|[\]\\›]/g,'\\$&')+'$'));
 await rejects(registryMutate('registry/equipment-types',{id,updatedAt:t.updated_at,name:t.name,hourlyValue:'250,00'},manager),400,/^O valor\/hora agora é o preço Spot do tipo, definido no Comercial › Equipamentos\.$/);
 await rejects(registryMutate('registry/equipment-types',{name:'Novo com valor',hourlyValue:'100,00'},manager),400,/Comercial › Equipamentos/);
 assert.equal(await db.first("SELECT 1 FROM equipment_types WHERE name='Novo com valor'"),null);
 t=await type(id);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[40000,derivedPrices(40000).recorrenteCents,derivedPrices(40000).fixoCents]);
 // Sem `hourlyValue`, o tipo macro continua sendo salvo e os três preços ficam como estavam (inclusive valores próprios do Comercial).
 await mut('commercial/equipment-prices/save',{id,updatedAt:t.updated_at,prices:{spotCents:40000,recorrenteCents:33000,fixoCents:31000}},com);
 t=await type(id);
 await maintenanceMutate('maint/equipment-type',{id,macroType:'pta',updatedAt:t.updated_at},tech);
 t=await type(id);
 assert.deepEqual([t.macro_type,t.hourly_cents,t.recorrente_cents,t.fixo_cents],['pta',40000,33000,31000]);
 await registryMutate('registry/equipment-types',{id,updatedAt:t.updated_at,name:t.name,macroType:'guindaste_trelicado',description:'d'},manager);
 t=await type(id);
 assert.deepEqual([t.macro_type,t.description,t.hourly_cents,t.recorrente_cents,t.fixo_cents],['guindaste_trelicado','d',40000,33000,31000]);
 // Tipo novo pelos Cadastros nasce sem preço.
 const novo=(await registryMutate('registry/equipment-types',{name:'Nascido sem preço',macroType:'pta'},manager) as Row).id;
 t=await type(novo);
 assert.deepEqual([t.hourly_cents,t.recorrente_cents,t.fixo_cents],[null,null,null]);
});

test('nenhum caminho de produção deriva Recorrente e Fixo por conta própria',async()=>{
 const {readdirSync,readFileSync,statSync}=await import('node:fs');
 const {join}=await import('node:path');
 const hits:string[]=[];
 const walk=(dir:string)=>{for(const f of readdirSync(dir)){const p=join(dir,f);if(statSync(p).isDirectory()){if(!['node_modules','.next'].includes(f))walk(p);}else if(/\.tsx?$/.test(f)&&/derivedPrices/.test(readFileSync(p,'utf8')))hits.push(p.replace(process.cwd()+'/',''));}};
 for(const d of ['lib'])walk(join(process.cwd(),d));
 assert.deepEqual(hits.sort(),['lib/commercial-pricing.ts']);
});

// ---------------------------------------------------------------- Classe do cliente e preço especial

const detailOf=(orgId:string,m:Member)=>commercialGet('commercial/client',new URL('http://x/api/commercial/client?orgId='+orgId),m) as Promise<Row>;
const newService=async(spot:number,rec:number,fixo:number)=>(await mut('commercial/services/save',{name:'Serviço '+(++seq),hourlyCents:spot,recorrenteCents:rec,fixoCents:fixo,activityTypeId:await addActivityType(db),active:true},com)).id as string;
const wait=()=>new Promise(r=>setTimeout(r,5));

test('classe: troca com histórico e auditoria',async()=>{
 const {orgId}=await addPortalClient(db);
 assert.equal((await detailOf(orgId,com)).client.client_class,'spot');
 assert.deepEqual(await mut('commercial/clients/class',{orgId,clientClass:'recorrente',reason:'  Contrato anual  '},com),{orgId,clientClass:'recorrente'});
 await wait();
 await mut('commercial/clients/class',{orgId,clientClass:'fixo'},com);
 const d=await detailOf(orgId,com);
 assert.equal(d.client.client_class,'fixo');
 assert.deepEqual(d.classHistory.map((h:Row)=>[h.from_class,h.to_class,h.reason,h.changed_by]),[['recorrente','fixo','',com.id],['spot','recorrente','Contrato anual',com.id]]);
 assert.deepEqual(d.cnpjs,[]);
 const logs=await audits('Comercial: classe do cliente alterada',orgId);
 assert.equal(logs.length,2);assert.equal(logs[0].author_id,com.id);
 const d0=JSON.parse(logs[0].detail);
 assert.deepEqual([d0.before,d0.after,d0.reason],['spot','recorrente','Contrato anual']);
 await rejects(mut('commercial/clients/class',{orgId,clientClass:'ouro'},com),400,/^Classe inválida\.$/);
 await rejects(mut('commercial/clients/class',{orgId:'nao-existe',clientClass:'fixo'},com),404);
});

test('classe: mesma classe recusada',async()=>{
 const {orgId}=await addPortalClient(db);
 await rejects(mut('commercial/clients/class',{orgId,clientClass:'spot'},com),400,/^O cliente já está nesta classe\.$/);
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM portal_client_class_history WHERE org_id=?',orgId))!.n,0);
 assert.equal((await audits('Comercial: classe do cliente alterada',orgId)).length,0);
});

test('classe: sem acesso comercial recusado',async()=>{
 const {orgId}=await addPortalClient(db);
 const op=await addMember(db,'operator');
 for(const m of [tech,op])await rejects(mut('commercial/clients/class',{orgId,clientClass:'fixo'},m),403);
 assert.equal((await detailOf(orgId,com)).client.client_class,'spot');
 for(const path of ['commercial/client-prices/save','commercial/client-prices/remove'])await rejects(mut(path,{},tech),403);
});

test('preço especial: serviço usa o especial; remover volta à classe',async()=>{
 const {orgId}=await addPortalClient(db);
 const sv=await newService(100000,90000,80000);
 await mut('commercial/clients/class',{orgId,clientClass:'fixo'},com);
 assert.deepEqual(await servicePriceFor(db,orgId,sv),{hourlyCents:80000,clientClass:'fixo',source:'classe'});
 const {id}=await mut('commercial/client-prices/save',{orgId,kind:'servico',itemId:sv,hourlyCents:70000},com);
 assert.deepEqual(await servicePriceFor(db,orgId,sv),{hourlyCents:70000,clientClass:'fixo',source:'especial'});
 // Salvar de novo atualiza o mesmo preço (um por item).
 assert.equal((await mut('commercial/client-prices/save',{orgId,kind:'servico',itemId:sv,hourlyCents:71000},com)).id,id);
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM portal_client_prices WHERE org_id=?',orgId))!.n,1);
 const p=(await detailOf(orgId,com)).prices;
 assert.equal(p.length,1);
 assert.equal(p[0].kind,'servico');assert.equal(p[0].item_id,sv);assert.equal(p[0].hourly_cents,71000);assert.equal(p[0].class_cents,80000);assert.ok(p[0].item_name);
 assert.deepEqual(await mut('commercial/client-prices/remove',{id},com),{ok:true});
 assert.deepEqual(await servicePriceFor(db,orgId,sv),{hourlyCents:80000,clientClass:'fixo',source:'classe'});
 const logs=await audits('Comercial: preço especial alterado',orgId);
 assert.equal(logs.length,3);assert.equal(logs[0].author_id,com.id);
 const d=logs.map(l=>JSON.parse(l.detail));
 assert.deepEqual([d[0].before,d[0].after.hourlyCents,d[1].before.hourlyCents,d[1].after.hourlyCents,d[2].before.hourlyCents,d[2].after],[null,70000,70000,71000,71000,null]);
 await rejects(mut('commercial/client-prices/remove',{id},com),404);
 await rejects(servicePriceFor(db,orgId,'nao-existe'),404);
});

test('preço especial: tipo de equipamento sem preço aceita especial; class_cents null na ficha',async()=>{
 const {orgId}=await addPortalClient(db);
 const t=await newType('Plataforma');
 const {id}=await mut('commercial/client-prices/save',{orgId,kind:'equipamento',itemId:t,hourlyCents:25000},com);
 let p=(await detailOf(orgId,com)).prices;
 assert.deepEqual([p[0].id,p[0].kind,p[0].item_id,p[0].hourly_cents,p[0].class_cents],[id,'equipamento',t,25000,null]);
 await mut('commercial/clients/class',{orgId,clientClass:'recorrente'},com);
 await priceType(db,t,100000);
 p=(await detailOf(orgId,com)).prices;
 assert.equal(p[0].class_cents,derivedPrices(100000).recorrenteCents);
 assert.equal((await db.first('SELECT equipment_type_id,service_id FROM portal_client_prices WHERE id=?',id))!.service_id,null);
});

test('preço especial: valor, item e cliente inválidos',async()=>{
 const {orgId}=await addPortalClient(db);
 const sv=await newService(100000,90000,80000),t=await newType('Munck');
 const base={orgId,kind:'servico',itemId:sv,hourlyCents:1000};
 for(const v of [-1,100000001,10.5,'1000',null,undefined])await rejects(mut('commercial/client-prices/save',{...base,hourlyCents:v},com),400,/^Valor por hora inválido\.$/);
 await mut('commercial/client-prices/save',{...base,hourlyCents:0},com);
 await mut('commercial/client-prices/save',{...base,hourlyCents:100000000},com);
 await rejects(mut('commercial/client-prices/save',{...base,itemId:'nao-existe'},com),404);
 await rejects(mut('commercial/client-prices/save',{...base,itemId:t},com),404); // id de tipo em kind servico
 await rejects(mut('commercial/client-prices/save',{...base,kind:'equipamento',itemId:sv},com),404);
 await rejects(mut('commercial/client-prices/save',{...base,orgId:'nao-existe'},com),404);
 await rejects(mut('commercial/client-prices/save',{...base,kind:'outro'},com),400);
});
