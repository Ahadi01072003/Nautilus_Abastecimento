import {test} from 'node:test';
import assert from 'node:assert/strict';
import {error} from '../lib/api-error';

const unique=async(constraint_name:string)=>{const r=error({code:'23505',message:'duplicate key',constraint_name});return {status:r.status,body:await r.json() as {error:string}};};

test('23505 dos índices únicos do portal enxuto vira 409 com mensagem clara',async()=>{
 const cases:Record<string,string>={
  berths_name_key:'Já existe um berço com este nome.',
  portal_services_name_key:'Já existe um serviço com este nome.',
  vessels_org_name_key:'Já existe uma embarcação com este nome para este cliente.',
  portal_users_email_key:'Este e-mail já tem acesso ao portal.',
 };
 for(const [name,message] of Object.entries(cases)){
  const r=await unique(name);
  assert.equal(r.status,409,name);assert.equal(r.body.error,message,name);
 }
});

test('a restrição do M1 (vessels_org_id_imo_key) não existe mais e cai na mensagem genérica',async()=>{
 const r=await unique('vessels_org_id_imo_key');
 assert.equal(r.status,409);assert.equal(r.body.error,'Este cadastro ou lançamento já existe. Atualize a tela.');
});
