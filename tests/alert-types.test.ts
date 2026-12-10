import test from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase} from './helpers';
import {ALERT_ORDER,ALERT_TYPES,COMMERCIAL_TYPES,DEFAULT_PROFILE_TYPES,MODULE_LABEL,canResolve,cleanTypes,defaultTypesFor,effectiveTypes,sameTypes,targetFor,visibleTypes,withType} from '../lib/alert-types';
import type {Member} from '../lib/permissions';

const who=(profile:Member['profile'],capabilities:string[]=[]):Member=>({id:'1',name:'x',profile,capabilities});

test('targetFor: Mantenedor recebe NC crítica com a corretiva',()=>{
 assert.deepEqual(targetFor('nc_critica',{profile:'maintainer',capabilities:[],name:'m',id:'1'},{registro:'r1'}),{view:'man-corretivas',registro:'r1'});
 assert.deepEqual(targetFor('nc_critica',who('maintainer'),{}),{view:'man-corretivas'});
});

test('targetFor: Planejador sem Operação cai no Painel central',()=>{
 assert.deepEqual(targetFor('nc_critica',who('planner'),{registro:'r1'}),{view:'painel'});
 assert.equal(targetFor('corretiva_aberta',who('planner'),{registro:'r1'}),null);
 assert.deepEqual(targetFor('nc_critica',who('operator'),{}),{view:'op-painel'});
});

test('targetFor: OS leva aos Apontamentos ou à lista',()=>{
 assert.deepEqual(targetFor('os_lancada',who('operator'),{os:'w1'}),{view:'op-os',os:'w1'});
 assert.deepEqual(targetFor('os_cancelada',who('planner'),{os:'w1'}),{view:'plan-os'});
 assert.equal(targetFor('os_impacto',who('almoxarife'),{os:'w1'}),null);
});

test('targetFor: abastecimento segue quem agenda e quem registra',()=>{
 assert.deepEqual(targetFor('abast_solicitacao',who('planner',['abastecimento']),{}),{view:'solicitacoes'});
 assert.equal(targetFor('abast_solicitacao',who('planner'),{}),null);
 assert.deepEqual(targetFor('abast_agendado',who('fueler'),{}),{view:'solicitacoes'});
 assert.equal(targetFor('abast_agendado',who('planner',['abastecimento']),{}),null);
 assert.deepEqual(targetFor('estoque_minimo',who('manager'),{}),{view:'alertas'});
 assert.equal(targetFor('estoque_minimo',who('planner',['abastecimento']),{}),null);
 assert.deepEqual(targetFor('preventiva_atrasada',who('maintainer'),{}),{view:'man-painel'});
 assert.equal(targetFor('preventiva_atrasada',who('operator'),{}),null);
});

test('catálogo: rótulos, módulos e ordem da tabela 7.1',()=>{
 assert.deepEqual(ALERT_ORDER.map(t=>ALERT_TYPES[t].label),['NC crítica','Corretiva aberta','Equipamento bloqueado','Equipamento liberado','Preventiva atrasada','OS lançada','OS cancelada','Impacto que pausa a OS','Etapa ou OS em atraso','Impacto apontado na OS','Nova solicitação de abastecimento','Abastecimento agendado','Estoque mínimo','Documento vencendo','Documento vencido','Cadastro do portal em análise','Novo pedido do portal','Proposta respondida pelo cliente']);
 assert.deepEqual(MODULE_LABEL,{manutencao:'Manutenção',os:'OS',abastecimento:'Abastecimento',comercial:'Comercial'});
 assert.equal(ALERT_TYPES.nc_critica.severity,'critico');
 assert.equal(ALERT_TYPES.equipamento_liberado.severity,'ok');
 assert.equal(ALERT_TYPES.os_lancada.severity,'info');
 assert.equal(ALERT_TYPES.estoque_minimo.severity,'atencao');
 for(const t of ['equipamento_bloqueado','os_atraso','os_impacto_apontado'] as const){assert.equal(ALERT_TYPES[t].severity,'atencao',t);assert.equal(ALERT_TYPES[t].repeats,false,t);}
 assert.equal(ALERT_TYPES.equipamento_bloqueado.module,'manutencao');
 assert.equal(ALERT_TYPES.os_atraso.module,'os');
 assert.equal(ALERT_TYPES.os_impacto_apontado.module,'os');
 assert.deepEqual(ALERT_ORDER.slice(-5),['doc_vencendo','doc_vencido','portal_cadastro','portal_pedido','portal_resposta']);
 for(const t of ['portal_cadastro','portal_pedido','portal_resposta'] as const){assert.equal(ALERT_TYPES[t].module,'comercial',t);assert.equal(ALERT_TYPES[t].severity,'info',t);assert.equal(ALERT_TYPES[t].repeats,true,t);}
});

test('targetFor: os novos alertas levam à tela certa ou a lugar nenhum',()=>{
 assert.deepEqual(targetFor('equipamento_bloqueado',who('planner'),{}),{view:'painel'});
 assert.deepEqual(targetFor('equipamento_bloqueado',who('operator'),{}),{view:'op-painel'});
 assert.equal(targetFor('equipamento_bloqueado',who('almoxarife'),{}),null);
 assert.deepEqual(targetFor('os_atraso',who('operator'),{os:'w1'}),{view:'op-os',os:'w1'});
 assert.deepEqual(targetFor('os_atraso',who('planner'),{os:'w1'}),{view:'plan-os'});
 assert.equal(targetFor('os_impacto_apontado',who('maintainer'),{os:'w1'}),null);
 assert.deepEqual(targetFor('os_impacto_apontado',who('operator'),{os:'w1'}),{view:'op-os',os:'w1'});
});

test('effectiveTypes: personalizado vence o padrão; nulo segue o perfil',()=>{
 const def=DEFAULT_PROFILE_TYPES.maintainer;
 assert.deepEqual(effectiveTypes(null,def),def);
 assert.deepEqual(effectiveTypes(undefined,def),def);
 assert.deepEqual(effectiveTypes(['os_lancada'],def),['os_lancada']);
 assert.deepEqual(effectiveTypes([],def),[]);
 assert.deepEqual(effectiveTypes(['os_lancada','nc_critica','xyz'],def),['nc_critica','os_lancada']);
});

test('cleanTypes: valida, tira repetição e ordena',()=>{
 assert.deepEqual(cleanTypes(['os_lancada','nc_critica','nc_critica']),['nc_critica','os_lancada']);
 assert.deepEqual(cleanTypes([]),[]);
 assert.equal(cleanTypes(null),null);
 assert.equal(cleanTypes(undefined),null);
 assert.throws(()=>cleanTypes(['xyz']),/Tipo de notificação inválido\./);
 assert.throws(()=>cleanTypes('nc_critica'),/Tipo de notificação inválido\./);
 assert.throws(()=>cleanTypes([1]),/Tipo de notificação inválido\./);
});

test('migração 0041: tabelas e padrões por perfil',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  for(const name of ['alert_profile_defaults','alerts','alert_receipts','alert_sweeps','alert_preventive_seen'])
   assert.ok(await db.first("SELECT 1 AS ok FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=?",name),name);
  const col=await db.first("SELECT data_type FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='members' AND column_name='alert_types'");
  assert.ok(col);
  assert.equal((await db.first('SELECT count(*)::int AS n FROM members WHERE alert_types IS NOT NULL'))?.n,0);
  const rows=await db.all('SELECT profile,types FROM alert_profile_defaults');
  assert.equal(rows.length,6);
  for(const r of rows)assert.deepEqual(r.types,DEFAULT_PROFILE_TYPES[r.profile as keyof typeof DEFAULT_PROFILE_TYPES],r.profile);
 }finally{await t.drop();}
});

test('visibleTypes: só o que o perfil e os acessos do formulário permitem receber, na ordem do catálogo',()=>{
 assert.deepEqual(visibleTypes('fueler',[],[]),['abast_agendado']);
 assert.deepEqual(visibleTypes('almoxarife',[],[]),[]);
 // Planejador sem Abastecimento não vê "Nova solicitação"; com o acesso, passa a ver (a lista reage ao formulário).
 assert.ok(!visibleTypes('planner',[],[]).includes('abast_solicitacao'));
 assert.ok(visibleTypes('planner',['abastecimento'],[]).includes('abast_solicitacao'));
 assert.ok(visibleTypes('operator',['manutencao'],[]).includes('corretiva_aberta'));
 // A Gestão abre todos os tipos, inclusive os três do Comercial.
 assert.equal(visibleTypes('manager',[],[]).length,ALERT_ORDER.length);
});

test('withType: liga ou desliga um tipo mantendo a ordem do catálogo e sem repetir',()=>{
 assert.deepEqual(withType(['estoque_minimo','nc_critica'],'os_lancada',true),['nc_critica','os_lancada','estoque_minimo']);
 assert.deepEqual(withType(['nc_critica','os_lancada'],'nc_critica',false),['os_lancada']);
 assert.deepEqual(withType(['nc_critica'],'nc_critica',true),['nc_critica']);
 assert.deepEqual(withType([],'nc_critica',false),[]);
});

test('sameTypes: compara as listas como conjunto, na ordem do catálogo',()=>{
 assert.equal(sameTypes(['os_lancada','nc_critica'],['nc_critica','os_lancada']),true);
 assert.equal(sameTypes(withType(withType(['nc_critica'],'os_lancada',true),'os_lancada',false),['nc_critica']),true);
 assert.equal(sameTypes(['nc_critica'],['nc_critica','os_lancada']),false);
 assert.equal(sameTypes([],[]),true);
 assert.equal(sameTypes(['nc_critica'],['os_lancada']),false);
});

test('targetFor: avisos do Comercial levam a Cadastros ou a Pedidos, só a quem tem o acesso comercial',()=>{
 for(const who_ of [who('manager'),who('operator',['comercial']),who('planner',['planejamento','comercial'])]){
  assert.deepEqual(targetFor('portal_cadastro',who_,{}),{view:'com-clientes',filtro:'cadastros'},who_.profile);
  assert.deepEqual(targetFor('portal_pedido',who_,{}),{view:'com-pedidos'},who_.profile);
  assert.deepEqual(targetFor('portal_resposta',who_,{}),{view:'com-pedidos'},who_.profile);
 }
 for(const p of ['operator','planner','maintainer','fueler','almoxarife'] as const)
  for(const t of ['portal_cadastro','portal_pedido','portal_resposta'] as const)assert.equal(targetFor(t,who(p,p==='planner'?['planejamento']:[]),{}),null,p+' '+t);
 for(const t of COMMERCIAL_TYPES)assert.ok(canResolve(t,who('operator',['comercial']))&&!canResolve(t,who('operator')),t);
});

test('defaultTypesFor: padrão do perfil mais os do Comercial para quem tem o acesso, na ordem do catálogo',()=>{
 assert.deepEqual(COMMERCIAL_TYPES,['portal_cadastro','portal_pedido','portal_resposta']);
 assert.deepEqual(defaultTypesFor(DEFAULT_PROFILE_TYPES.operator,[]),DEFAULT_PROFILE_TYPES.operator);
 assert.deepEqual(defaultTypesFor(DEFAULT_PROFILE_TYPES.operator,['planejamento']),DEFAULT_PROFILE_TYPES.operator);
 assert.deepEqual(defaultTypesFor(DEFAULT_PROFILE_TYPES.operator,['comercial']),[...DEFAULT_PROFILE_TYPES.operator,...COMMERCIAL_TYPES]);
 assert.deepEqual(defaultTypesFor(['portal_pedido','nc_critica'],['comercial']),['nc_critica','portal_cadastro','portal_pedido','portal_resposta'],'sem repetir e na ordem do catálogo');
 assert.deepEqual(defaultTypesFor([],['comercial']),COMMERCIAL_TYPES);
});

test('formulário: o padrão por acesso nunca marca o que a pessoa não veria, e a Gestão vê tudo o que marca',()=>{
 // O padrão da Gestão (16) é um subconjunto do que ela abre (18): a lista só difere do padrão quando o usuário mexe.
 const padrao=effectiveTypes(null,defaultTypesFor(DEFAULT_PROFILE_TYPES.manager,[]));
 const vis=visibleTypes('manager',[],[]);
 assert.ok(padrao.every(t=>vis.includes(t)));
 assert.ok(!sameTypes(padrao,vis),'os dois que a Gestão não recebe por padrão continuam desmarcados');
 assert.deepEqual(vis.filter(t=>!padrao.includes(t)),['os_lancada','abast_agendado']);
 assert.ok(sameTypes(withType(withType(padrao,'os_lancada',true),'os_lancada',false),padrao),'ligar e desligar volta ao padrão');
 // Planejador com Comercial vê os três e eles já vêm marcados no padrão por acesso; sem o acesso, nem aparecem.
 const planner=visibleTypes('planner',['planejamento','comercial'],[]);
 const marcados=effectiveTypes(null,defaultTypesFor(DEFAULT_PROFILE_TYPES.planner,['planejamento','comercial']));
 for(const t of COMMERCIAL_TYPES){assert.ok(planner.includes(t),t);assert.ok(marcados.includes(t),t);}
 assert.ok(!visibleTypes('planner',['planejamento'],[]).includes('portal_pedido'));
});
