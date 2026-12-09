// Manutenção · Entrega 2 (KPIs), parte de banco: jornada da frota guardada em maintenance_settings (migração 0040),
// editável pela Manutenção e usada para congelar o lucro cessante só nas horas de jornada.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,key} from './helpers';
import {registryMutate} from '../lib/registry';
import {maintenanceMutate,jornadaSetting} from '../lib/maintenance';
import {DEFAULT_JORNADA} from '../lib/maintenance-jornada';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member,operator:Member;
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const setting=()=>db.first('SELECT jornada_start,jornada_end,updated_at FROM maintenance_settings WHERE id=?','frota') as Promise<Row>;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');
 operator=await addMember(db,'operator');
});
after(async()=>{await ctx.drop();});

test('jornada padrão 08:00–20:00 vem da migração',async()=>{
 const s=await setting();
 assert.equal(s.jornada_start,'08:00');assert.equal(s.jornada_end,'20:00');
 assert.deepEqual(await jornadaSetting(db),DEFAULT_JORNADA);
});

test('concluir corretiva de sexta 18h a segunda 10h congela 28 h',async()=>{
 const {id:typeId}=await registryMutate('registry/equipment-types',{name:'Empilhadeira',hourlyValue:'180,00'},manager) as Row;
 await db.run('UPDATE equipment SET type_id=? WHERE id=?',typeId,'eq1');
 // sexta 06/11 18:00 SP (21:00Z) até segunda 09/11 10:00 SP (13:00Z): 2 + 12 + 12 + 2 h dentro de 08:00–20:00
 const r=await maintenanceMutate('maint/corrective',{operationKey:key(),equipmentId:'eq1',origin:'outro',failure:'Vazamento',responsibleName:'Equipe da oficina',stopped:true,
  startedAt:'2026-11-06T21:00:00Z',endedAt:'2026-11-09T13:00:00Z',downtimeStart:'2026-11-06T21:00:00Z',downtimeEnd:'2026-11-09T13:00:00Z',points:['Cilindro trocado']},tech) as Row;
 const rec=await db.first('SELECT lost_hours::float8 lost_hours,lost_cents FROM maintenance_records WHERE id=?',r.id) as Row;
 assert.equal(rec.lost_hours,28);assert.equal(rec.lost_cents,504000);
});

test('maint/jornada: Manutenção altera, Operação recebe 403, updatedAt velho recebe 409, auditoria registra antes e depois',async()=>{
 const before=await setting();
 await rejects(maintenanceMutate('maint/jornada',{start:'06:00',end:'22:00',updatedAt:before.updated_at},operator),403);
 const r=await maintenanceMutate('maint/jornada',{start:'06:00',end:'24:00',updatedAt:before.updated_at},tech) as Row;
 assert.deepEqual(r.jornada,{start:'06:00',end:'24:00'});
 const after=await setting();
 assert.equal(after.jornada_start,'06:00');assert.equal(after.jornada_end,'24:00');
 assert.equal(r.updatedAt,after.updated_at);
 assert.deepEqual(await jornadaSetting(db),{start:'06:00',end:'24:00'});
 await rejects(maintenanceMutate('maint/jornada',{start:'07:00',end:'19:00',updatedAt:before.updated_at},tech),409,/alterada por outra pessoa/);
 const a=await db.first("SELECT detail FROM audits WHERE action='Manutenção: jornada da frota atualizada'") as Row;
 const d=typeof a.detail==='string'?JSON.parse(a.detail):a.detail;
 assert.deepEqual(d.before,{start:'08:00',end:'20:00'});assert.deepEqual(d.after,{start:'06:00',end:'24:00'});
 // o gestor também altera
 const m=await maintenanceMutate('maint/jornada',{start:'08:00',end:'20:00',updatedAt:after.updated_at},manager) as Row;
 assert.deepEqual(m.jornada,DEFAULT_JORNADA);
});

test('maint/jornada recusa 20:00→08:00 com 400 /Jornada inválida/',async()=>{
 const s=await setting();
 await rejects(maintenanceMutate('maint/jornada',{start:'20:00',end:'08:00',updatedAt:s.updated_at},tech),400,/Jornada inválida/);
 await rejects(maintenanceMutate('maint/jornada',{start:'8h',end:'20:00',updatedAt:s.updated_at},tech),400,/Jornada inválida/);
 assert.deepEqual(await setting(),s);
});

test('jornadaSetting recusa linha corrompida em vez de tratar como 00:00',async()=>{
 await db.run("ALTER TABLE maintenance_settings DROP CONSTRAINT maintenance_settings_format_check, DROP CONSTRAINT maintenance_settings_order_check");
 await db.run("UPDATE maintenance_settings SET jornada_start='abc' WHERE id='frota'");
 await assert.rejects(jornadaSetting(db),/Jornada inválida/);
});
