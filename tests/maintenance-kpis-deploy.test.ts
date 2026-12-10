// Manutenção · Entrega 2: código no ar antes da migração 0040 (tabela maintenance_settings ainda não existe). Banco isolado,
// onde a tabela é apagada: a jornada cai na padrão, concluir corretiva e os indicadores seguem funcionando.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,key,priceType} from './helpers';
import {maintenanceMutate,jornadaSetting} from '../lib/maintenance';
import {maintenanceKpis} from '../lib/maintenance-kpis';
import {DEFAULT_JORNADA} from '../lib/maintenance-jornada';
import {registryMutate} from '../lib/registry';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,tech:Member;
before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 const manager=await addMember(db,'manager',{mustChange:false});tech=await addMember(db,'maintainer');
 const {id}=await registryMutate('registry/equipment-types',{name:'Empilhadeira'},manager) as Row;
 await priceType(db,id,18000);
 await db.run('UPDATE equipment SET type_id=? WHERE id=?',id,'eq1');
 await db.run('DROP TABLE maintenance_settings');
});
after(async()=>{await ctx.drop();});

test('sem a tabela maintenance_settings: jornadaSetting devolve a padrão, também dentro de uma transação que segue viva',async()=>{
 assert.deepEqual(await jornadaSetting(db),DEFAULT_JORNADA);
 await db.tx(async tx=>{assert.deepEqual(await jornadaSetting(tx),DEFAULT_JORNADA);assert.equal((await tx.first('SELECT 1 n'))!.n,1);});
});

test('sem a tabela: concluir corretiva congela o lucro pela jornada padrão e maint/kpis responde com jornadaUpdatedAt nulo',async()=>{
 const r=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:'eq1',origin:'outro',failure:'Vazamento',responsibleName:'Oficina',stopped:true,
  startedAt:'2026-11-06T21:00:00Z',endedAt:'2026-11-09T13:00:00Z',downtimeStart:'2026-11-06T21:00:00Z',downtimeEnd:'2026-11-09T13:00:00Z',points:['Cilindro trocado']},tech) as Row;
 const rec=await db.first('SELECT lost_hours::float8 lost_hours,lost_cents FROM maintenance_records WHERE id=?',r.id) as Row;
 assert.equal(rec.lost_hours,28);assert.equal(rec.lost_cents,504000);
 const k=await maintenanceKpis(tech,new URL('http://x/api/maint/kpis?from=2026-11-01&to=2026-11-14'));
 assert.deepEqual(k.jornada,DEFAULT_JORNADA);assert.equal(k.jornadaUpdatedAt,null);assert.equal(k.canEdit,true);
});

test('sem a tabela: salvar a jornada falha com mensagem clara (503), sem erro cru do banco',async()=>{
 await assert.rejects(maintenanceMutate('maint/jornada',{start:'06:00',end:'22:00',updatedAt:'x'},tech),(e:{status?:number;message:string})=>{
  assert.equal(e.status,503);assert.match(e.message,/migração|atualização do banco/i);return true;});
});
