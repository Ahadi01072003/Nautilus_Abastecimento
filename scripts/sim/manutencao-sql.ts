// Simulação da Manutenção: transforma o modelo (manutencao-model.ts) em SQL.
// - apply-01…NN: carga, cada arquivo com menos de 1,5 MB. O apply-01 recusa a produção, a segunda carga e reais fora do
//   esperado (tipo diferente ou horímetro já registrado), grava a configuração (tipo macro, valor/hora e modelos
//   pré-uso, só o que falta), as pessoas, os equipamentos e os planos; os outros levam o histórico por grupo de
//   equipamentos, em ordem cronológica por equipamento. As travas do banco ficam ligadas: o checklist entra em
//   rascunho, recebe as respostas e a leitura e só então é concluído.
// - remove.sql: lista as linhas reais que dependem do simulado (em NOTICE e num resultado no fim, que o editor do
//   Supabase mostra), apaga só o simulado, com os tratamentos de NC (desligando as travas das tabelas tocadas durante
//   a remoção), e mantém, desativado, o simulado que alguma linha real usa. A configuração fica.
// - mirror-teste.sql: os tipos e os 13 equipamentos reais do teste, para banco local ou de teste automatizado.
// Os arquivos não abrem nem fecham transação (quem roda dá a transação), não trocam de papel e não citam esquema:
// rodam como o dono das tabelas.
import type {Sim,EquipmentRow} from './manutencao-model';
import {derivedPrices} from '../../lib/commercial-pricing';

/** Limite de cada arquivo de carga (o teste exige menos de 1,5 MB; sobra folga). */
const FILE_LIMIT=1_350_000;
const NOT_ON_PRODUCTION='Simulação não pode ser aplicada na produção.';

export const q=(v:string)=>`'${v.replace(/'/g,"''")}'`;
export function lit(v:unknown):string{
 if(v==null)return 'NULL';
 if(typeof v==='number'){if(!Number.isFinite(v))throw new Error(`Número inválido: ${v}.`);return String(v);}
 if(typeof v==='string')return q(v);
 throw new Error(`Valor sem conversão para SQL: ${JSON.stringify(v)}.`);
}
const textArray=(list:string[])=>q('{'+list.map(x=>'"'+x.replace(/["\\]/g,'\\$&')+'"').join(',')+'}');
const json=(v:unknown)=>q(JSON.stringify(v));
const values=(rows:string[])=>rows.join(',\n');
const insert=(table:string,cols:string,rows:string[])=>rows.length?`INSERT INTO ${table}(${cols}) VALUES\n${values(rows)};\n`:'';
export const guard=(checks:string[])=>`DO $$\nBEGIN\n${checks.map(c=>'  '+c).join('\n')}\nEND $$;\n`;
export const productionCheck=(message:string)=>`IF current_schema() = 'nautilus' THEN RAISE EXCEPTION '${message}'; END IF;`;
const typeId=(name:string)=>`(SELECT id FROM equipment_types WHERE lower(name) = lower(${q(name)}))`;
const slug=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const NOW_ISO=`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

function header(sim:Sim,what:string,notes:string[]=[]){
 return `-- NAUTILUS · Simulação da Manutenção (Entrega 1): ${what}\n-- Gerado pela semente ${sim.seed}, hoje ${sim.today}; histórico de ${sim.startIso} a ${sim.endIso}.\n`
  +(sim.skipped.length?`-- Reais deixados de fora (--skip-real): ${sim.skipped.join(', ')}.\n`:'')
  +notes.map(n=>`-- ${n}\n`).join('')
  +'-- Sem BEGIN/COMMIT: rode numa transação, por exemplo psql --single-transaction -v ON_ERROR_STOP=1 -f <arquivo>.\n\n';
}

/** Linhas de um equipamento, uma tupla por linha de tabela, na ordem cronológica do modelo. */
type Chunk={tag:string,instances:string[],answers:string[],readings:string[],completions:string[],impediments:string[],records:string[],closures:string[]};

export function toSql(sim:Sim):{apply:string[],remove:string,mirror:string}{
 const simId=new Map(sim.equipment.map(e=>[e.tag,e.id]));
 const eq=(tag:string)=>simId.has(tag)?q(simId.get(tag)!):`(SELECT id FROM equipment WHERE tag = ${q(tag)})`;

 const chunks:Chunk[]=sim.fleet.map(e=>({
  tag:e.tag,
  instances:sim.instances.filter(i=>i.equipment_tag===e.tag).map(i=>`(${[lit(i.id),lit(i.version_id),eq(i.equipment_tag),lit(i.hourmeter),lit(i.created_at),lit(i.created_by),lit(i.created_by_name),lit(i.operation_key)].join(',')})`),
  answers:[],readings:[],completions:[],impediments:[],records:[],closures:[],
 }));
 const chunkOf=new Map(chunks.map(c=>[c.tag,c]));
 const instanceTag=new Map(sim.instances.map(i=>[i.id,i.equipment_tag]));
 for(const a of sim.answers)chunkOf.get(instanceTag.get(a.instance_id)!)!.answers.push(`(${[a.instance_id,a.version_id,a.question_id,a.answer,a.note,a.answered_at,a.answered_by,a.answered_by_name].map(lit).join(',')})`);
 for(const r of sim.readings)chunkOf.get(r.equipment_tag)!.readings.push(`(${[lit(r.id),eq(r.equipment_tag),"'horimetro'",lit(r.value),lit(r.read_at),lit(r.registered_at),lit(r.source),lit(r.record_id),lit(r.note),lit(r.author_id),lit(r.author_name)].join(',')})`);
 for(const i of sim.instances)chunkOf.get(i.equipment_tag)!.completions.push(`(${[i.id,i.completed_at,i.completed_by,i.completed_by_name,i.reading_id].map(lit).join(',')})`);
 for(const i of sim.impediments)chunkOf.get(i.equipment_tag)!.impediments.push(`(${[lit(i.id),eq(i.equipment_tag),...[i.kind,i.reason,i.source_ref,i.opened_at,i.opened_by,i.opened_by_name,i.released_at,i.released_by,i.released_by_name,i.release_reason,i.release_evidence].map(lit)].join(',')})`);
 for(const r of sim.records)chunkOf.get(r.equipment_tag)!.records.push(`(${[lit(r.id),lit(r.kind),eq(r.equipment_tag),...[r.plan_id,r.cycle,r.due_label,r.status,r.started_at,r.ended_at,r.responsible_id,r.responsible_name].map(lit),
  textArray(r.team_ids),lit(r.reading),lit(r.reading_kind),json(r.items),json(r.nonconformities),
  ...[r.notes,r.failure,r.stopped,r.impediment_id,r.late,r.operation_key,r.created_at,r.created_by,r.created_by_name,r.closed_at,r.closed_by,r.closed_by_name,
   r.origin,r.checklist_instance_id,r.checklist_question_id,r.downtime_start,r.downtime_end,r.parts_cents,r.labor_cents,r.lost_hours,r.lost_cents].map(lit)].join(',')})`);

 for(const c of sim.closures)chunkOf.get(c.equipment_tag)!.closures.push(`(${[lit(c.id),eq(c.equipment_tag),lit(c.template_id),`lower(btrim(${lit(c.item_text)}))`,
  ...[c.action,c.reason,c.record_id,c.closed_at,c.closed_by,c.closed_by_name,c.operation_key].map(lit)].join(',')})`);

 const body=(list:Chunk[])=>{
  const all=(k:keyof Omit<Chunk,'tag'>)=>list.flatMap(c=>c[k]);
  return '-- Checklists em rascunho, com o horímetro informado.\n'
   +insert('checklist_instances','id,version_id,equipment_id,hourmeter,created_at,created_by,created_by_name,operation_key',all('instances'))
   +'\n-- Respostas (rascunho aceita respostas).\n'
   +insert('checklist_answers','instance_id,version_id,question_id,answer,note,answered_at,answered_by,answered_by_name',all('answers'))
   +'\n-- Leituras de horímetro (checklist e preventiva), em ordem cronológica por equipamento: passam pela trava das leituras.\n'
   +insert('equipment_readings','id,equipment_id,kind,value,read_at,registered_at,source,record_id,note,author_id,author_name',all('readings'))
   +'\n-- Conclusão dos checklists com a leitura que o horímetro gerou.\n'
   +`UPDATE checklist_instances i SET status = 'concluido', completed_at = v.completed_at, completed_by = v.completed_by, completed_by_name = v.completed_by_name, reading_id = v.reading_id\nFROM (VALUES\n${values(all('completions'))}\n) v(id, completed_at, completed_by, completed_by_name, reading_id)\nWHERE i.id = v.id;\n`
   +'\n-- Impedimentos: NC crítica (checklist) e manutenção (falha na operação); só os das corretivas abertas continuam.\n'
   +insert('equipment_impediments','id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name,released_at,released_by,released_by_name,release_reason,release_evidence',all('impediments'))
   +'\n-- Corretivas (parada, custos e lucro cessante congelado) e preventivas (marco do ciclo e leitura no fim).\n'
   +insert('maintenance_records','id,kind,equipment_id,plan_id,cycle,due_label,status,started_at,ended_at,responsible_id,responsible_name,team_ids,reading,reading_kind,items,nonconformities,'
    +'notes,failure,stopped,impediment_id,late,operation_key,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name,origin,checklist_instance_id,checklist_question_id,'
    +'downtime_start,downtime_end,parts_cents,labor_cents,lost_hours,lost_cents',all('records'))
   +'\n-- Tratamento das NC comuns antigas (corretiva ou sem ação), com a mesma chave de item da lista de NC em aberto.\n'
   +insert('checklist_nc_closures','id,equipment_id,template_id,item_key,action,reason,record_id,closed_at,closed_by,closed_by_name,operation_key',all('closures'));
 };

 // apply-01: recusas, configuração, pessoas, equipamentos e planos; depois os grupos de equipamentos.
 // Reais usados pela simulação (os do --skip-real ficam de fora): têm de existir, com o tipo esperado e sem horímetro.
 const realUsed=sim.fleet.filter(e=>e.real),realTags=realUsed.map(e=>e.tag),tags=`${textArray(realTags)}::text[]`;
 const expected=`(VALUES ${realUsed.map(e=>`(${lit(e.tag)},${lit(e.typeName)})`).join(',')}) v(tag, type_name)`;
 const wrongType=`FROM ${expected} JOIN equipment e ON e.tag = v.tag LEFT JOIN equipment_types t ON t.id = e.type_id WHERE t.id IS NULL OR lower(t.name) <> lower(v.type_name)`;
 const meters=`FROM equipment_meter m JOIN equipment e ON e.id = m.equipment_id WHERE m.kind = 'horimetro' AND e.tag = ANY(${tags})`;
 const realChecks=realUsed.length?[
  `IF EXISTS (SELECT 1 ${wrongType}) THEN`,
  `  RAISE EXCEPTION 'Tipo dos equipamentos reais diferente do esperado: %', (SELECT string_agg(v.tag || ': ' || coalesce(t.name, 'sem tipo') || ' → ' || v.type_name, ', ' ORDER BY v.tag) ${wrongType});`,
  'END IF;',
  `IF EXISTS (SELECT 1 ${meters}) THEN`,
  "  RAISE EXCEPTION 'Equipamentos reais já têm horímetro registrado: %. Gere a simulação com --skip-real para deixá-los de fora.', (SELECT string_agg(x.tag || ' ('"
   +" || translate(to_char(x.value, 'FM999,999,990.0'), ',.', '.,') || ' h em ' || to_char(x.read_at::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') || ')', ', ' ORDER BY x.tag)"
   +` FROM (SELECT DISTINCT ON (e.id) e.tag, m.value, m.read_at ${meters} ORDER BY e.id, m.read_at::timestamptz DESC, m.value DESC) x);`,
  'END IF;']:[];
 const setup=header(sim,'carga, arquivo 01 (configuração, pessoas, equipamentos e planos)',
  ['Atenção: enquanto a simulação estiver carregada, o horímetro simulado dos equipamentos reais vale na conferência de solicitações e abastecimentos deles.'])
  +guard([productionCheck(NOT_ON_PRODUCTION),
   "IF EXISTS (SELECT 1 FROM equipment WHERE id LIKE 'sim-%') THEN RAISE EXCEPTION 'Simulação já aplicada: rode remove.sql antes.'; END IF;",
   "IF NOT EXISTS (SELECT 1 FROM members WHERE profile = 'manager' AND active = 1) THEN RAISE EXCEPTION 'Cadastre um gestor ativo antes da simulação.'; END IF;",
   `IF EXISTS (SELECT 1 FROM unnest(${tags}) t WHERE NOT EXISTS (SELECT 1 FROM equipment e WHERE e.tag = t)) THEN`,
   `  RAISE EXCEPTION 'Faltam equipamentos reais do teste (em banco local, rode mirror-teste.sql antes): %', (SELECT string_agg(t, ', ') FROM unnest(${tags}) t WHERE NOT EXISTS (SELECT 1 FROM equipment e WHERE e.tag = t));`,
   'END IF;',...realChecks])
  +'\n-- Configuração (fica depois da remoção): tipos que faltam, tipo macro e valor/hora onde ainda estão vazios.\n'
  +sim.types.filter(t=>t.id).map(t=>`INSERT INTO equipment_types(id,name,description,active,macro_type,hourly_cents,recorrente_cents,fixo_cents,created_at,updated_at)\nSELECT ${[t.id,t.name].map(lit).join(',')},'',1,${lit(t.macro)},${t.hourlyCents},${derivedPrices(t.hourlyCents).recorrenteCents},${derivedPrices(t.hourlyCents).fixoCents},${lit(sim.startIso)},${lit(sim.startIso)}\nWHERE NOT EXISTS (SELECT 1 FROM equipment_types WHERE lower(name) = lower(${q(t.name)}));\n`).join('')
  +`UPDATE equipment_types t SET macro_type = v.macro, updated_at = ${NOW_ISO}\nFROM (VALUES ${sim.types.map(t=>`(${lit(t.name)},${lit(t.macro)})`).join(',')}) v(name, macro)\nWHERE lower(t.name) = lower(v.name) AND t.macro_type IS NULL;\n`
  +`UPDATE equipment_types t SET hourly_cents = v.cents, recorrente_cents = v.rec, fixo_cents = v.fix, updated_at = ${NOW_ISO}\nFROM (VALUES ${sim.types.map(t=>`(${lit(t.name)},${t.hourlyCents},${derivedPrices(t.hourlyCents).recorrenteCents},${derivedPrices(t.hourlyCents).fixoCents})`).join(',')}) v(name, cents, rec, fix)\nWHERE lower(t.name) = lower(v.name) AND t.hourly_cents IS NULL;\n`
  +'\n-- Modelos pré-uso por tipo macro (versão 1, itens do Anexo A, opcionais: o pré-uso do equipamento é preenchido fora da OS), ligados a cada tipo do macro. O autor é o primeiro gestor ativo.\n'
  +sim.templates.map(t=>`DO $$\nDECLARE author record;\nBEGIN\n  SELECT id, name INTO author FROM members WHERE profile = 'manager' AND active = 1 ORDER BY created_at, id LIMIT 1;\n`
   +`  IF NOT EXISTS (SELECT 1 FROM checklist_templates WHERE code = ${q(t.code)}) THEN\n`
   +`    INSERT INTO checklist_templates(id,code,active,current_version,created_at,created_by,updated_at) VALUES (${lit(t.id)},${lit(t.code)},1,1,${lit(sim.startIso)},author.id,${lit(sim.startIso)});\n`
   +`    INSERT INTO checklist_versions(id,template_id,version,title,description,instructions,moment,mandatory,general_use,notes,created_at,created_by,created_by_name)\n`
   +`      VALUES (${lit(t.versionId)},${lit(t.id)},1,${lit(t.title)},'',${lit(t.instructions)},'pre_uso',0,0,'',${lit(sim.startIso)},author.id,author.name);\n`
   +`    INSERT INTO checklist_questions(id,version_id,position,text,required,critical,target,allow_na,note_on,evidence_on) VALUES\n`
   +t.questions.map(x=>`      (${[lit(x.id),lit(t.versionId),x.position,lit(x.text),1,x.critical?1:0,"'equipamento'",x.critical?0:1,"'{NC}'","'{}'"].join(',')})`).join(',\n')+';\n'
   +`    INSERT INTO checklist_links(id,version_id,equipment_type_id) SELECT ${q(t.versionId+'-')} || ty.id, ${lit(t.versionId)}, ty.id FROM equipment_types ty WHERE ty.macro_type = ${lit(t.macro)};\n`
   +`  ELSIF NOT EXISTS (SELECT 1 FROM checklist_versions WHERE id = ${lit(t.versionId)}) THEN\n`
   +`    RAISE EXCEPTION 'O modelo de checklist ${t.code} já existe e não foi criado pela simulação: troque o código dele antes da carga.';\n`
   +'  END IF;\nEND $$;\n').join('')
  +'\n-- Pessoas SIM: senha inutilizável, troca obrigatória; e os colaboradores correspondentes.\n'
  +insert('members','id,username,email,name,profile,active,created_at,password_hash,must_change_password,password_changed_at,capabilities',
   sim.members.map(m=>`(${[lit(m.id),lit(m.username),'NULL',lit(m.name),lit(m.profile),1,lit(m.created_at),"'!sim-disabled'",1,'NULL',textArray(m.capabilities)].join(',')})`))
  +insert('operators','id,name,badge,active,member_id',sim.operators.map(p=>`(${[lit(p.id),lit(p.name),"''",1,lit(p.member_id)].join(',')})`))
  +'\n-- Equipamentos SIM- (os reais entram pela tag).\n'
  +insert('equipment','id,tag,description,type,type_id,fuel_ids,active,capacity',sim.equipment.map((e:EquipmentRow)=>
   `(${[lit(e.id),lit(e.tag),lit(e.description),`(SELECT name FROM equipment_types WHERE lower(name) = lower(${q(e.type_name)}))`,typeId(e.type_name),"'{}'",1,lit(e.capacity)].join(',')})`))
  +'\n-- Um plano preventivo por horímetro por equipamento; marco zero na primeira leitura simulada.\n'
  +insert('maintenance_plans','id,equipment_id,name,method,interval_value,tolerance_value,anchor_reading,cycle_mode,tasks,estimated_minutes,active,version,created_at,created_by,updated_at',
   sim.plans.map(p=>`(${[lit(p.id),eq(p.equipment_tag),lit(p.name),"'horimetro'",lit(p.interval_value),lit(p.tolerance_value),lit(p.anchor_reading),"'fixo'",json(p.tasks),lit(p.estimated_minutes),1,0,lit(p.created_at),lit(p.created_by),lit(p.created_at)].join(',')})`));

 // Empacota os equipamentos em arquivos de menos de FILE_LIMIT bytes, sem partir um equipamento.
 const size=(c:Chunk)=>[c.instances,c.answers,c.readings,c.completions,c.impediments,c.records,c.closures].reduce((n,list)=>n+list.reduce((m,s)=>m+Buffer.byteLength(s,'utf8')+2,0),0);
 const groups:Chunk[][]=[[]];let used=Buffer.byteLength(setup,'utf8')+4000;
 for(const c of chunks){
  const n=size(c);
  if(groups.at(-1)!.length&&used+n>FILE_LIMIT){groups.push([]);used=4000;}
  groups.at(-1)!.push(c);used+=n;
 }
 const apply=groups.map((list,i)=>{
  const name=`apply-${String(i+1).padStart(2,'0')}.sql`,first=sim.instances.find(x=>x.equipment_tag===list[0].tag)!.id;
  const intro=i===0?setup:header(sim,`carga, arquivo ${String(i+1).padStart(2,'0')} (${list.map(c=>c.tag).join(', ')})`)
   +guard([productionCheck(NOT_ON_PRODUCTION),
    "IF NOT EXISTS (SELECT 1 FROM equipment WHERE id LIKE 'sim-%') THEN RAISE EXCEPTION 'Rode apply-01.sql antes deste arquivo.'; END IF;",
    `IF EXISTS (SELECT 1 FROM checklist_instances WHERE id = ${q(first)}) THEN RAISE EXCEPTION 'Arquivo ${name} já aplicado.'; END IF;`]);
  return `${intro}\n-- Histórico de ${list.map(c=>c.tag).join(', ')}.\n${body(list)}`;
 });

 return {apply,remove:removeSql(sim),mirror:mirrorSql(sim)};
}

/** Trecho de remoção, usado no início do remove.sql da Manutenção e no documentos-remove.sql: travas das duas tabelas desligadas e religadas
 * dentro do próprio arquivo; documento simulado com versão real fica (a versão real o segura). */
export function removeDocumentsSql():string{
 return "DO $$\nBEGIN\n  IF to_regclass('equipment_documents') IS NOT NULL AND to_regclass('equipment_document_versions') IS NOT NULL THEN\n"
  +'    ALTER TABLE equipment_document_versions DISABLE TRIGGER USER;\n    ALTER TABLE equipment_documents DISABLE TRIGGER USER;\n'
  +"    DELETE FROM equipment_document_versions WHERE id LIKE 'sim-docv-%';\n"
  +"    DELETE FROM equipment_documents d WHERE d.id LIKE 'sim-doc-%' AND NOT EXISTS (SELECT 1 FROM equipment_document_versions v WHERE v.document_id = d.id);\n"
  +'    ALTER TABLE equipment_documents ENABLE TRIGGER USER;\n    ALTER TABLE equipment_document_versions ENABLE TRIGGER USER;\n  END IF;\nEND $$;\n';
}

/** Tabelas com coluna equipment_id: uma linha real nelas apontando para um SIM- segura o equipamento. */
const EQUIPMENT_DEPENDENTS=['appointments','equipment_documents','supplies','reservations','checklist_links','checklist_requirements','checklist_instances','checklist_nc_closures',
 'equipment_impediments','equipment_readings','equipment_uses','maintenance_plans','maintenance_records','occurrences','recovery_rates'];
/** Outras ligações de uma linha real com uma linha simulada: coluna, o que é a linha simulada, o que acontece com ela e de
 * onde vem o equipamento. */
const OTHER_DEPENDENTS:{table:string,col:string,what:string,action:string,equipment:string}[]=[
 {table:'maintenance_records',col:'checklist_instance_id',what:'checklist',action:'checklist simulado mantido',equipment:'x.equipment_id'},
 {table:'maintenance_records',col:'impediment_id',what:'impedimento',action:'impedimento simulado mantido',equipment:'x.equipment_id'},
 {table:'maintenance_records',col:'released_impediment_id',what:'impedimento',action:'impedimento simulado mantido',equipment:'x.equipment_id'},
 {table:'maintenance_records',col:'plan_id',what:'plano',action:'plano simulado desativado',equipment:'x.equipment_id'},
 {table:'maintenance_records',col:'responsible_id',what:'colaborador',action:'colaborador simulado desativado',equipment:'x.equipment_id'},
 {table:'occurrences',col:'impediment_id',what:'impedimento',action:'impedimento simulado mantido',equipment:'(SELECT i.equipment_id FROM equipment_impediments i WHERE i.id = x.impediment_id)'},
 {table:'maintenance_notes',col:'record_id',what:'registro de manutenção',action:'registro simulado mantido',equipment:'(SELECT r.equipment_id FROM maintenance_records r WHERE r.id = x.record_id)'},
 {table:'checklist_nc_closures',col:'record_id',what:'registro de manutenção',action:'registro simulado mantido',equipment:'x.equipment_id'},
 {table:'supplies',col:'operator_id',what:'colaborador',action:'colaborador simulado desativado',equipment:'x.equipment_id'}];
/** Tabelas com trava que a remoção apaga. */
const GUARDED=['checklist_nc_closures','maintenance_records','checklist_answers','checklist_instances','equipment_readings','equipment_impediments'];

function removeSql(sim:Sim){
 const dependents=[
  ...EQUIPMENT_DEPENDENTS.map(t=>`SELECT ${q(t)}, x.id, e.tag, 'equipamento desativado', 'equipamento ' || e.tag FROM ${t} x JOIN equipment e ON e.id = x.equipment_id WHERE e.id LIKE 'sim-%' AND x.id NOT LIKE 'sim-%'`),
  ...OTHER_DEPENDENTS.map(d=>`SELECT ${q(d.table)}, x.id, (SELECT tag FROM equipment WHERE id = ${d.equipment}), ${q(d.action)}, ${q(d.what+' ')} || x.${d.col} FROM ${d.table} x WHERE x.${d.col} LIKE 'sim-%' AND x.id NOT LIKE 'sim-%'`),
  `SELECT 'plan_step_people', x.plan_step_id, NULL, 'colaborador simulado desativado', 'colaborador ' || x.operator_id FROM plan_step_people x WHERE x.operator_id LIKE 'sim-%'`,
 ];
 const keepOrDelete=(table:string,label:string,name:string,why:string)=>`  FOR r IN SELECT id, ${name==='name'?'name':`${name} AS name`} FROM ${table} WHERE id LIKE 'sim-%' ORDER BY id LOOP\n`
  +`    BEGIN\n      DELETE FROM ${table} WHERE id = r.id;\n      n := n + 1;\n    EXCEPTION WHEN foreign_key_violation THEN\n`
  +`      UPDATE ${table} SET active = 0 WHERE id = r.id;\n      RAISE NOTICE '${label} simulado % mantido e desativado: ${why}', r.name;\n    END;\n  END LOOP;\n  counts := counts || n;\n  n := 0;\n`;
 return header(sim,'remoção (só o simulado; a configuração fica)')
  +guard([productionCheck('Simulação não pode ser removida na produção.')])
  +"SET LOCAL lock_timeout = '15s';\n"
  +'\n-- 0. Documentos simulados (se a simulação dos documentos foi carregada); os tipos de documento ficam.\n'
  +removeDocumentsSql()
  +'\n-- 1. Linhas reais que dependem do simulado (o simulado que elas usam fica, desativado quando é equipamento, plano ou pessoa),\n'
  +'--    guardadas antes de apagar: saem em NOTICE e no resultado do fim do arquivo.\n'
  +'CREATE TEMP TABLE IF NOT EXISTS sim_dependencias (tabela text, id text, equipamento text, acao text, simulado text) ON COMMIT DROP;\n'
  +'TRUNCATE sim_dependencias;\n'
  +`INSERT INTO sim_dependencias (tabela, id, equipamento, acao, simulado)\n    ${dependents.join('\n    UNION ALL ')};\n`
  +'DO $$\nDECLARE r record;\nBEGIN\n  FOR r IN SELECT * FROM sim_dependencias ORDER BY tabela, id LOOP\n'
  +"    RAISE NOTICE 'Linha real: % % depende do simulado (%).', r.tabela, r.id, r.simulado;\n  END LOOP;\nEND $$;\n"
  +'\n-- 2. Travas desligadas só nas tabelas que a remoção apaga, até o fim deste arquivo.\n'
  +GUARDED.map(t=>`ALTER TABLE ${t} DISABLE TRIGGER USER;\n`).join('')
  +'\n-- 3. Apaga em ordem de dependência o que nenhuma linha real usa; o resto fica (equipamento, plano e pessoa desativados).\n'
  +'DO $$\nDECLARE r record; n int := 0; counts int[] := ARRAY[]::int[];\nBEGIN\n'
  +"  DELETE FROM checklist_nc_closures WHERE id LIKE 'sim-%';\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n;\n'
  +"  DELETE FROM maintenance_records x WHERE x.id LIKE 'sim-%'\n    AND NOT EXISTS (SELECT 1 FROM maintenance_notes m WHERE m.record_id = x.id)\n    AND NOT EXISTS (SELECT 1 FROM checklist_nc_closures c WHERE c.record_id = x.id);\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n;\n'
  +"  DELETE FROM checklist_answers a WHERE a.instance_id LIKE 'sim-%'\n    AND NOT EXISTS (SELECT 1 FROM maintenance_records m WHERE m.checklist_instance_id = a.instance_id);\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n;\n'
  +"  DELETE FROM checklist_instances x WHERE x.id LIKE 'sim-%'\n    AND NOT EXISTS (SELECT 1 FROM maintenance_records m WHERE m.checklist_instance_id = x.id);\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n;\n'
  +"  DELETE FROM equipment_readings x WHERE x.id LIKE 'sim-%'\n    AND NOT EXISTS (SELECT 1 FROM checklist_instances i WHERE i.reading_id = x.id);\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n;\n'
  +"  DELETE FROM equipment_impediments x WHERE x.id LIKE 'sim-%'\n    AND NOT EXISTS (SELECT 1 FROM maintenance_records m WHERE x.id IN (m.impediment_id, m.released_impediment_id))\n    AND NOT EXISTS (SELECT 1 FROM occurrences o WHERE o.impediment_id = x.id);\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n;\n'
  +"  DELETE FROM maintenance_plans x WHERE x.id LIKE 'sim-%' AND NOT EXISTS (SELECT 1 FROM maintenance_records m WHERE m.plan_id = x.id);\n"
  +'  GET DIAGNOSTICS n = ROW_COUNT; counts := counts || n; n := 0;\n'
  +"  FOR r IN SELECT p.id, e.tag FROM maintenance_plans p JOIN equipment e ON e.id = p.equipment_id WHERE p.id LIKE 'sim-%' AND p.active = 1 LOOP\n"
  +"    UPDATE maintenance_plans SET active = 0 WHERE id = r.id;\n    RAISE NOTICE 'Plano simulado de % mantido e desativado: há manutenção real nele.', r.tag;\n  END LOOP;\n"
  +keepOrDelete('operators','Colaborador','name','há linha real ligada a ele.')
  +keepOrDelete('members','Usuário','name','há linha real ligada a ele.')
  +keepOrDelete('equipment','Equipamento','tag','há linha real ligada a ele.')
  +"  RAISE NOTICE 'Simulação removida: % tratamentos de NC, % corretivas e preventivas, % respostas, % checklists, % leituras, % impedimentos, % planos, % colaboradores, % usuários e % equipamentos.',\n"
  +'    counts[1], counts[2], counts[3], counts[4], counts[5], counts[6], counts[7], counts[8], counts[9], counts[10];\nEND $$;\n'
  +'\n-- 4. Travas religadas.\n'
  +GUARDED.map(t=>`ALTER TABLE ${t} ENABLE TRIGGER USER;\n`).join('')
  +'\n-- 5. Linhas reais que dependem do simulado, como resultado (o editor do Supabase não mostra NOTICE).\n'
  +"SELECT tabela, id, equipamento, acao FROM sim_dependencias\nUNION ALL SELECT NULL, NULL, NULL, 'nenhuma dependência real' WHERE NOT EXISTS (SELECT 1 FROM sim_dependencias)\nORDER BY 1, 2;\n";
}

function mirrorSql(sim:Sim){
 const real=sim.real,typeNames=[...new Set(real.map(e=>e.typeName))];
 return header(sim,'espelho do teste (só para banco local ou de teste automatizado): os tipos e os equipamentos reais, pelas mesmas tags')
  +guard([productionCheck('Espelho do teste não pode ser aplicado na produção.')])
  +`INSERT INTO equipment_types(id,name,description,active,created_at,updated_at)\nSELECT v.id, v.name, '', 1, ${lit(sim.startIso)}, ${lit(sim.startIso)}\n`
  +`FROM (VALUES ${typeNames.map(n=>`(${lit('espelho-tipo-'+slug(n))},${lit(n)})`).join(',')}) v(id, name)\nWHERE NOT EXISTS (SELECT 1 FROM equipment_types t WHERE lower(t.name) = lower(v.name));\n`
  +`INSERT INTO equipment(id,tag,description,type,type_id,fuel_ids,active,capacity)\nSELECT v.id, v.tag, v.description, t.name, t.id, '{}'::text[], 1, ''\n`
  +`FROM (VALUES\n${real.map(e=>`  (${[lit('espelho-'+slug(e.tag)),lit(e.tag),lit(`${e.typeName} ${e.tag} (espelho do teste)`),lit(e.typeName)].join(',')})`).join(',\n')}\n) v(id, tag, description, type_name)\n`
  +'JOIN equipment_types t ON lower(t.name) = lower(v.type_name)\nWHERE NOT EXISTS (SELECT 1 FROM equipment e WHERE e.tag = v.tag);\n';
}
