import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember} from './helpers';
import {modules,canCommercial,isCommercialLead,type Member} from '../lib/permissions';
import type {Database} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
before(async()=>{ctx=await freshDatabase();db=ctx.database;});
after(async()=>{await ctx.drop();});

const t=()=>new Date().toISOString();
const code=async(p:Promise<unknown>)=>{try{await p;}catch(e){return (e as {code?:string}).code;}return undefined;};
const org=async(id:string)=>{
 await db.run("INSERT INTO requester_orgs(id,name,acronym,category,color,created_at,updated_at) VALUES(?,?,?,'cliente','#112233',?,?)",id,'Cliente '+id,id.toUpperCase(),t(),t());
 await db.run("INSERT INTO portal_clients(org_id,created_at) VALUES(?,?)",id,t());
};
const user=(org_id:string,email:string)=>db.run("INSERT INTO portal_users(id,org_id,name,email,role,created_at) VALUES(?,?,?,?,'solicitante',?)",crypto.randomUUID(),org_id,'Ana',email,t());
const vessel=(org_id:string,imo:string)=>db.run("INSERT INTO vessels(id,org_id,name,imo,loa_m,beam_m,draft_m,created_at,updated_at) VALUES(?,?,?,?,200,32,12,?,?)",crypto.randomUUID(),org_id,'Navio',imo,t(),t());

test('auditoria do portal só aceita inclusão',async()=>{
 await db.run("INSERT INTO portal_audits(id,actor_kind,actor_name,entity,entity_id,action,created_at) VALUES('a1','sistema','Sistema','x','1','criou',?)",t());
 await assert.rejects(db.run("UPDATE portal_audits SET action='y' WHERE id='a1'"),/somente de inclusão/);
 await assert.rejects(db.run("DELETE FROM portal_audits WHERE id='a1'"),/somente de inclusão/);
});

test('condições gerais só aceitam inclusão',async()=>{
 const m=await addMember(db,'manager');
 await db.run("INSERT INTO portal_terms(version,body,created_at,created_by,created_by_name) VALUES(1,?,?,?,'Gestor')",'Condições gerais de uso do portal.',t(),m.id);
 await assert.rejects(db.run("UPDATE portal_terms SET body='Outro texto das condições gerais.' WHERE version=1"),/somente de inclusão/);
 await assert.rejects(db.run("DELETE FROM portal_terms WHERE version=1"),/somente de inclusão/);
});

test('membro aceita os acessos do Comercial',async()=>{
 const m=await addMember(db,'operator');
 await db.run("UPDATE members SET capabilities='{comercial,comercial_resp,berco}' WHERE id=?",m.id);
 // A lista é um superconjunto da 0031 da main (avaliacoes).
 await db.run("UPDATE members SET capabilities='{abastecimento,planejamento,operacao,manutencao,cadastros,acompanhamento,financeiro,ferramentaria,avaliacoes,comercial,comercial_resp,berco}' WHERE id=?",m.id);
 assert.equal(await code(db.run("UPDATE members SET capabilities='{vendas}' WHERE id=?",m.id)),'23514');
});

test('e-mail do usuário do portal é minúsculo e único',async()=>{
 await org('ema');
 assert.equal(await code(user('ema','Ana@x.com')),'23514');
 await user('ema','ana@x.com');
 assert.equal(await code(user('ema','ana@x.com')),'23505');
});

test('liberação de novo cadastro do app: 0 ou 1, padrão 0',async()=>{
 await org('enr');
 await user('enr','enr@x.com');
 assert.equal((await db.first("SELECT totp_enroll_ok FROM portal_users WHERE email='enr@x.com'"))?.totp_enroll_ok,0);
 assert.equal(await code(db.run("UPDATE portal_users SET totp_enroll_ok=2 WHERE email='enr@x.com'")),'23514');
});

test('embarcação: IMO de 7 dígitos, único por cliente',async()=>{
 await org('ca');await org('cb');
 assert.equal(await code(vessel('ca','123')),'23514');
 await vessel('ca','1234567');
 await vessel('cb','1234567');
 assert.equal(await code(vessel('ca','1234567')),'23505');
});

test('permissões: Comercial vê Clientes do portal',()=>{
 const base={id:'m',name:'M',profile:'operator'} as Member;
 const com={...base,capabilities:['comercial']},lead={...base,capabilities:['comercial_resp']},ber={...base,capabilities:['berco']};
 assert.ok(modules(com).includes('com-clientes'));
 assert.ok(canCommercial(com));assert.ok(!isCommercialLead(com));
 assert.ok(canCommercial(lead)&&isCommercialLead(lead));
 assert.ok(!canCommercial(ber)&&!isCommercialLead(ber)&&!modules(ber).includes('com-clientes'));
});
