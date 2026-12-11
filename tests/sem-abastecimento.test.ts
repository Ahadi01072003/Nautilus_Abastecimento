// Equipamento sem combustível compatível: o cadastro aceita (o campo é opcional), mas o equipamento
// some do Abastecimento (listas, solicitação, agendamento e registro), no servidor e no banco.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {state,mutate} from '../lib/service';
import {registryState,registryMutate} from '../lib/registry';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,fueler:Member,type:string;
const key=()=>crypto.randomUUID();
const rejects=(p:Promise<unknown>,status:number,pattern?:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{if(status)assert.equal(e.status,status,e.message);if(pattern)assert.match(e.message,pattern);return true;});
const eq=(id:string)=>db.first('SELECT * FROM equipment WHERE id=?',id) as Promise<Row>;
const save=(e:Row,fuelIds:unknown)=>registryMutate('registry/equipment',{id:e.id,tag:e.tag,description:e.description,typeId:type,fuelIds,active:true},manager) as Promise<{id:string}>;
const listed=async(who:Member,id:string)=>((await state(who)).equipment as Row[]).some(e=>e.id===id);

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 fueler=await addMember(db,'fueler');
 type=((await registryMutate('registry/equipment-types',{name:'Plataforma'},manager)) as {id:string}).id;
 await mutate('stock',{fuelId:'diesel',operationKey:key(),reason:'Carga inicial',quantity:500},manager);
});
after(async()=>{await ctx.drop();});

test('cadastro: combustível é opcional; vazio grava {} e a lista do cadastro continua mostrando',async()=>{
 const a=await registryMutate('registry/equipment',{tag:'pta-10',description:'Plataforma elétrica',typeId:type,fuelIds:[]},manager) as {id:string};
 assert.deepEqual((await eq(a.id)).fuel_ids,[]);
 // Sem o campo (tela antiga ou integração) também vale como "sem abastecimento".
 const b=await registryMutate('registry/equipment',{tag:'pta-11',description:'Plataforma 11',typeId:type},manager) as {id:string};
 assert.deepEqual((await eq(b.id)).fuel_ids,[]);
 const reg=await registryState(manager);
 assert.ok((reg.equipment as Row[]).some(e=>e.id===a.id),'segue nos Cadastros gerais');
 // Ainda recusa combustível inexistente quando algum é informado.
 await rejects(registryMutate('registry/equipment',{tag:'pta-12',description:'X',typeId:type,fuelIds:['nao-existe']},manager),400,/inválido/);
});

test('abastecimento: sem combustível fica fora das listas e o servidor recusa com mensagem clara',async()=>{
 const {id}=await registryMutate('registry/equipment',{tag:'pta-20',description:'Plataforma 20',typeId:type,fuelIds:[]},manager) as {id:string};
 assert.equal(await listed(manager,id),false,'gestor não vê na lista do Abastecimento');
 assert.equal(await listed(fueler,id),false,'abastecedor não vê');
 assert.equal(await listed(manager,'eq1'),true,'equipamento com combustível continua');
 await rejects(mutate('appointments',{operationKey:key(),equipmentId:id,fuelId:'diesel',hourmeter:10},fueler),400,/PTA-20 não tem combustível compatível/);
 await rejects(mutate('supplies',{operationKey:key(),equipmentId:id,fuelId:'diesel',operatorId:'op1',quantity:5,occurredAt:new Date().toISOString(),notes:'Exceção'},manager),400,/PTA-20 não tem combustível compatível/);
 // O banco barra sozinho: os gatilhos exigem fuel_id = ANY(fuel_ids), falso com a lista vazia.
 const t=new Date().toISOString();
 await assert.rejects(db.run('INSERT INTO appointments(id,operation_key,equipment_id,equipment_tag,equipment_name,fuel_id,fuel_name,hourmeter_milli,requester_id,requester_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',key(),key(),id,'PTA-20','Plataforma 20','diesel','Diesel',0,fueler.id,fueler.name,t,t),/Equipamento incompatível ou inativo/);
 await assert.rejects(db.run("INSERT INTO supplies(id,operation_key,fuel_id,equipment_id,operator_id,quantity_milli,occurred_at,created_at,author_id,author_name,equipment_tag,equipment_name,operator_name,fuel_name,unit,notes) VALUES(?,?,'diesel',?,'op1',1000,?,?,?,?,'PTA-20','Plataforma 20','Operador Um','Diesel','L','Exceção')",key(),key(),id,t,t,manager.id,manager.name),/Equipamento incompatível ou inativo/);
 // Voltando a ter combustível, volta para o Abastecimento.
 await save(await eq(id),['diesel']);
 assert.equal(await listed(fueler,id),true);
});

test('tirar todos os combustíveis com solicitação aberta é recusado; depois de cancelar, permitido',async()=>{
 const {id}=await registryMutate('registry/equipment',{tag:'pta-30',description:'Plataforma 30',typeId:type,fuelIds:['diesel','gas']},manager) as {id:string};
 const ap=await mutate('appointments',{operationKey:key(),equipmentId:id,fuelId:'gas',hourmeter:1},fueler) as {id:string};
 await rejects(save(await eq(id),[]),409,/PTA-30 tem 1 abastecimento\(s\) de Gás solicitado/);
 // Tirar só o diesel (sem solicitação aberta) continua permitido.
 await save(await eq(id),['gas']);
 const v=(await db.first('SELECT version FROM appointments WHERE id=?',ap.id))!.version;
 await mutate('appointments/cancel',{id:ap.id,version:v,reason:'Equipamento deixou de abastecer'},manager);
 await save(await eq(id),[]);
 assert.deepEqual((await eq(id)).fuel_ids,[]);
 assert.equal(await listed(manager,id),false);
});

test('solicitação reaberta de equipamento que deixou de abastecer: agendar é recusado com o motivo, cancelar funciona',async()=>{
 const {id}=await registryMutate('registry/equipment',{tag:'pta-40',description:'Plataforma 40',typeId:type,fuelIds:['diesel']},manager) as {id:string};
 const ap=await mutate('appointments',{operationKey:key(),equipmentId:id,fuelId:'diesel',hourmeter:1},fueler) as {id:string};
 let v=(await db.first('SELECT version FROM appointments WHERE id=?',ap.id))!.version;
 await mutate('appointments/schedule',{id:ap.id,version:v,scheduledAt:new Date(Date.now()+3600000).toISOString()},manager);
 const s=await mutate('supplies',{operationKey:key(),appointmentId:ap.id,equipmentId:id,fuelId:'diesel',operatorId:'op1',quantity:5,occurredAt:new Date().toISOString(),hourmeter:2},manager) as {id:string};
 // Realizado o abastecimento, não há solicitação aberta: o combustível pode ser retirado.
 await save(await eq(id),[]);
 // Cancelar o consumo reabre a solicitação (gatilho do banco) para um equipamento que não abastece mais.
 await mutate('supplies/cancel',{id:s.id,reason:'Lançado errado'},manager);
 const reopened=(await db.first('SELECT status,version FROM appointments WHERE id=?',ap.id))!;
 assert.equal(reopened.status,'requested');
 v=reopened.version;
 await rejects(mutate('appointments/schedule',{id:ap.id,version:v,scheduledAt:new Date(Date.now()+3600000).toISOString()},manager),409,/PTA-40 não tem mais combustível compatível/);
 await mutate('appointments/cancel',{id:ap.id,version:v,reason:'Equipamento não abastece mais'},manager);
 assert.equal((await db.first('SELECT status FROM appointments WHERE id=?',ap.id))!.status,'cancelled');
});
