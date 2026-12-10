import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember} from './helpers';
import {emitAlert} from '../lib/alerts';
import {profileDefaults,saveProfileDefaults} from '../lib/alert-config';
import {mutate} from '../lib/service';
import {registryState} from '../lib/registry';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let gestao:Member,mant:Member,plan:Member;
let n=0;
const emit=(type:Parameters<typeof emitAlert>[1]['type'])=>db.tx(tx=>emitAlert(tx,{type,dedupeKey:'k'+(++n),title:'Aviso '+n}));
const count=async(m:Member)=>(await db.first<{n:number}>('SELECT count(*) n FROM alert_receipts WHERE member_id=?',m.id))!.n;
const save=async(who:Member,extra:Record<string,unknown>={})=>{const m=(await db.first<Row>('SELECT * FROM members WHERE id=?',who.id))!;return mutate('members',{id:who.id,username:m.username,name:m.name,role:m.profile,capabilities:m.capabilities,...extra},gestao);};
const D=(s:string)=>JSON.parse(s) as Row;
const stored=async(who:Member)=>(await db.first<{alert_types:string[]|null}>('SELECT alert_types FROM members WHERE id=?',who.id))!.alert_types;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 gestao=await addMember(db,'manager');mant=await addMember(db,'maintainer');plan=await addMember(db,'planner');
});
after(async()=>{await ctx.drop();});

test('padrão do perfil: Gestão lê e muda; quem segue o perfil acompanha',async()=>{
 await emit('corretiva_aberta');assert.equal(await count(mant),1);
 const before=await profileDefaults(gestao);
 assert.ok(before.defaults.maintainer.includes('corretiva_aberta'));assert.equal(before.followers.maintainer,1);
 assert.deepEqual(await saveProfileDefaults(gestao,{profile:'maintainer',types:['nc_critica']}),{ok:true});
 await emit('corretiva_aberta');assert.equal(await count(mant),1);
 await emit('nc_critica');assert.equal(await count(mant),2);
 assert.deepEqual((await profileDefaults(gestao)).defaults.maintainer,['nc_critica']);
 const log=await db.first<{detail:string}>("SELECT detail FROM audits WHERE action='Notificações do perfil atualizadas' ORDER BY created_at DESC");
 assert.equal(D(log!.detail).profile,'maintainer');assert.ok(D(log!.detail).before.includes('corretiva_aberta'));assert.deepEqual(D(log!.detail).after,['nc_critica']);
});
test('padrão do perfil: só a Gestão',async()=>{
 await assert.rejects(saveProfileDefaults(plan,{profile:'maintainer',types:[]}),{status:403});
 await assert.rejects(profileDefaults(plan),{status:403});
});
test('padrão do perfil: perfil e lista inválidos recusam',async()=>{
 await assert.rejects(saveProfileDefaults(gestao,{profile:'xyz',types:[]}),{message:'Perfil inválido.'});
 await assert.rejects(saveProfileDefaults(gestao,{profile:'maintainer'}),{message:'Tipo de notificação inválido.'});
 await assert.rejects(saveProfileDefaults(gestao,{profile:'maintainer',types:['xyz']}),{message:'Tipo de notificação inválido.'});
});
test('cadastro: alertTypes personaliza, null volta ao perfil, ausente mantém',async()=>{
 assert.equal(await stored(plan),null);
 await save(plan,{alertTypes:['estoque_minimo','nc_critica']});
 assert.deepEqual(await stored(plan),['nc_critica','estoque_minimo']);
 await save(plan);assert.deepEqual(await stored(plan),['nc_critica','estoque_minimo']);
 await save(plan,{alertTypes:[]});assert.deepEqual(await stored(plan),[]);
 await save(plan,{alertTypes:null});assert.equal(await stored(plan),null);
 const novo=await mutate('members',{username:'novo.alertas',name:'Novo',role:'maintainer',alertTypes:['nc_critica']},gestao) as {id:string};
 assert.deepEqual(await stored({id:novo.id} as Member),['nc_critica']);
 const outro=await mutate('members',{username:'outro.alertas',name:'Outro',role:'maintainer'},gestao) as {id:string};
 assert.equal(await stored({id:outro.id} as Member),null);
});
test('cadastro: tipo inválido recusa',async()=>{
 await assert.rejects(save(plan,{alertTypes:['xyz']}),{message:'Tipo de notificação inválido.'});
 await assert.rejects(save(plan,{alertTypes:'nc_critica'}),{message:'Tipo de notificação inválido.'});
});
test('cadastro: auditoria registra a mudança',async()=>{
 await save(plan,{alertTypes:['os_cancelada']});
 const log=await db.first<{detail:string}>("SELECT detail FROM audits WHERE entity_id=? ORDER BY created_at DESC",plan.id);
 assert.deepEqual(D(log!.detail).after.alertTypes,['os_cancelada']);assert.equal(D(log!.detail).before.alertTypes,null);
 const novo=await db.first<{id:string}>("SELECT id FROM members WHERE username='novo.alertas'");
 const created=await db.first<{detail:string}>("SELECT detail FROM audits WHERE entity_id=? AND action='Acesso criado'",novo!.id);
 assert.deepEqual(D(created!.detail).alertTypes,['nc_critica']);
});
test('Gestão: registryState traz alert_types dos membros e alertDefaults',async()=>{
 const view=await registryState(gestao) as Row;
 assert.ok(view.members.every((m:Row)=>'alert_types' in m));
 assert.deepEqual(view.alertDefaults.maintainer,['nc_critica']);
});
test('cadastro: não-Gestão não altera alertTypes de ninguém (403)',async()=>{
 const antes=await stored(mant);
 await assert.rejects(mutate('members',{id:mant.id,username:'x',name:'X',role:'maintainer',alertTypes:['nc_critica']},plan),{status:403});
 assert.deepEqual(await stored(mant),antes);
});
