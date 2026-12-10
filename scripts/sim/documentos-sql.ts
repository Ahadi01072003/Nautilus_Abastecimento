// Simulação dos documentos de equipamento (Entrega 4): SQL aplicável por cima da carga da Manutenção (apply-01…NN).
// - documentos.sql: recusa a produção, a ausência de equipamentos SIM- e a segunda carga; cria, se não existirem pelo nome,
//   os 5 tipos de documento (configuração: ficam na remoção), as exigências por tipo de equipamento (ON CONFLICT DO NOTHING)
//   e os documentos dos equipamentos SIM- (cerca de 2 vencidos, 5 vencendo, 4 faltando, 1 encerrado e o resto em dia),
//   com algumas versões antigas de histórico. Cada versão leva um PDF mínimo ("Documento simulado").
// - documentos-remove.sql: apaga só sim-doc-%/sim-docv-% (travas das duas tabelas desligadas dentro do arquivo).
// Sem BEGIN/COMMIT e sem citar esquema: rodam como o dono das tabelas, numa transação dada por quem roda.
import {buildSimulation,REAL_TESTE,rngOf,type EquipmentRow} from './manutencao-model';
import {q,lit,guard,productionCheck,removeDocumentsSql} from './manutencao-sql';

/** Equipamentos SIM- e membros da Manutenção não dependem de "hoje": basta uma data dentro do histórico. */
const MODEL_TODAY='2026-12-08';
const DAY=86400000;

type DocType={id:string;name:string;hasExpiry:boolean;alertDays:number;equipmentTypes:string[]};
const ALL_TYPES=['Empilhadeira','Guindaste','Guindaste de apoio','Pórtico','Ponte 130t','Ponte 50t','PEMT','PTA'];
export const DOC_TYPES:DocType[]=[
 {id:'doc-tipo-laudo-carga',name:'Laudo de carga',hasExpiry:true,alertDays:30,equipmentTypes:['Empilhadeira','Guindaste','Guindaste de apoio','Pórtico','Ponte 130t','Ponte 50t']},
 {id:'doc-tipo-art',name:'ART',hasExpiry:true,alertDays:15,equipmentTypes:['Guindaste','Pórtico','Ponte 130t','Ponte 50t']},
 {id:'doc-tipo-inspecao-nr-12',name:'Inspeção NR-12',hasExpiry:true,alertDays:7,equipmentTypes:ALL_TYPES},
 {id:'doc-tipo-seguro',name:'Seguro',hasExpiry:true,alertDays:3,equipmentTypes:['Guindaste','Guindaste de apoio']},
 {id:'doc-tipo-manual-fabricante',name:'Manual do fabricante',hasExpiry:false,alertDays:3,equipmentTypes:[]},
];

const FILE_NAMES:Record<string,string>={'Laudo de carga':'laudo-de-carga','ART':'art','Inspeção NR-12':'inspecao-nr-12','Seguro':'apolice-seguro','Manual do fabricante':'manual-fabricante'};

/** PDF mínimo válido (uma página com o texto "Documento simulado"), com a tabela de referências cruzadas correta. */
export function minimalPdf():Buffer{
 const stream='BT /F1 18 Tf 72 720 Td (Documento simulado) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let out='%PDF-1.4\n';const offsets:number[]=[];
 objects.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
 const xref=out.length;
 out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}`
  +`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
 return Buffer.from(out,'latin1');
}

const addDays=(date:string,n:number)=>new Date(Date.parse(date+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const stamp=(date:string)=>`${date}T12:00:00.000Z`;
const pad=(n:number,size:number)=>String(n).padStart(size,'0');

type Situation='vencido'|'vencendo'|'em_dia'|'encerrado'|'faltando';
type Version={id:string;expiresOn:string|null;createdAt:string;notes:string};
type Doc={id:string;equipment:EquipmentRow;type:DocType;closed:boolean;createdAt:string;versions:Version[]};

export function documentsSql(o:{today:string;seed:number;skip?:string[]}):{apply:string;remove:string}{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(o.today)||Number.isNaN(Date.parse(o.today+'T00:00:00Z')))throw new Error('--today deve ser uma data AAAA-MM-DD.');
 if(!Number.isSafeInteger(o.seed)||o.seed<0)throw new Error('--seed deve ser um número inteiro não negativo.');
 const sim=buildSimulation({today:MODEL_TODAY,seed:o.seed,real:REAL_TESTE,skip:o.skip??[]});
 const maintainers=sim.members.filter(m=>m.profile==='maintainer');
 const r=rngOf(o.seed>>>0,'documentos');
 const int=(lo:number,hi:number)=>lo+Math.floor(r()*(hi-lo+1));
 const pick=<T,>(list:readonly T[])=>list[Math.floor(r()*list.length)];
 const shuffle=<T,>(list:readonly T[])=>{const out=[...list];for(let i=out.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;};

 // Linhas exigidas (equipamento SIM- × tipo de documento) em ordem estável; a situação de cada uma sai do sorteio.
 const lines=sim.equipment.flatMap(e=>DOC_TYPES.filter(t=>t.equipmentTypes.includes(e.type_name)).map(t=>({equipment:e,type:t})));
 const order=shuffle(lines);
 const plan:Situation[]=[...Array(Math.min(4,order.length)).fill('faltando'),...Array(2).fill('vencido'),...Array(5).fill('vencendo'),'encerrado'];
 const docs:Doc[]=[];let docN=0,verN=0;
 order.forEach((line,i)=>{
  const s:Situation=plan[i]??'em_dia';
  if(s==='faltando')return;
  const t=line.type;
  // Validade atual pela situação, respeitando o prazo de aviso do tipo.
  const expiresOn=s==='vencido'?addDays(o.today,-int(1,25))
   :s==='vencendo'?addDays(o.today,int(0,t.alertDays))
   :s==='encerrado'?addDays(o.today,-int(30,120))
   :addDays(o.today,t.alertDays+int(1,320));
  // Histórico: parte dos documentos tem 1 a 2 versões antigas (validades de 1 ano antes, a cada renovação).
  const old=r()<0.4?int(1,2):0;
  const sentDaysAgo=s==='vencido'||s==='encerrado'?int(200,400):int(2,150);
  const versions:Version[]=[];
  for(let k=old;k>=0;k--){
   const sent=addDays(o.today,-(sentDaysAgo+k*365));
   versions.push({id:`sim-docv-${pad(++verN,3)}`,expiresOn:t.hasExpiry?addDays(expiresOn,-k*365):null,createdAt:stamp(sent),
    notes:k===0?(r()<0.3?'Renovação conforme vistoria.':''):'Versão anterior.'});
  }
  docs.push({id:`sim-doc-${pad(++docN,3)}`,equipment:line.equipment,type:t,closed:s==='encerrado',createdAt:versions[0].createdAt,versions});
 });
 // Manual do fabricante (sem vencimento, sem exigência): alguns equipamentos o têm, para mostrar a situação "sem vencimento".
 const manual=DOC_TYPES[4];
 for(const e of shuffle(sim.equipment).slice(0,3)){
  const sent=stamp(addDays(o.today,-int(60,400)));
  docs.push({id:`sim-doc-${pad(++docN,3)}`,equipment:e,type:manual,closed:false,createdAt:sent,versions:[{id:`sim-docv-${pad(++verN,3)}`,expiresOn:null,createdAt:sent,notes:''}]});
 }
 const author=()=>pick(maintainers);
 const pdf=minimalPdf(),hex=pdf.toString('hex');
 const types=DOC_TYPES.map(t=>`INSERT INTO document_types(id,name,has_expiry,alert_days,active,created_at,updated_at)\nSELECT ${[lit(t.id),lit(t.name)].join(',')},${t.hasExpiry},${t.alertDays},1,${lit(stamp(o.today))},${lit(stamp(o.today))}\nWHERE NOT EXISTS (SELECT 1 FROM document_types WHERE lower(name) = lower(${q(t.name)}));\n`).join('');
 const reqs=DOC_TYPES.flatMap(t=>t.equipmentTypes.map(n=>`(${lit(t.name)},${lit(n)})`));
 const typeOf=(t:DocType)=>`(SELECT id FROM document_types WHERE lower(name) = lower(${q(t.name)}))`;
 const docRows:string[]=[],verRows:string[]=[];
 for(const d of docs){
  const a=author(),first=d.versions[0];
  const closedAt=d.closed?stamp(addDays(o.today,-int(1,20))):null,closer=d.closed?author():null;
  docRows.push(`(${[lit(d.id),lit(d.equipment.id),typeOf(d.type),lit(d.closed?'encerrado':'ativo'),lit(first.createdAt),lit(a.id),lit(a.name),
   lit(closedAt),lit(closer?.id??null),lit(closer?.name??null),lit(d.closed?'Equipamento substituído (simulado).':null)].join(',')})`);
  d.versions.forEach((v,i)=>{
   const by=i===0?a:author();
   verRows.push(`(${[lit(v.id),lit(d.id),lit(v.expiresOn),lit(v.notes),lit(`${FILE_NAMES[d.type.name]}-${d.equipment.tag.toLowerCase()}.pdf`),"'application/pdf'",pdf.length,`decode('${hex}','hex')`,lit(v.createdAt),lit(by.id),lit(by.name)].join(',')})`);
  });
 }
 const ins=(table:string,cols:string,rows:string[])=>`INSERT INTO ${table}(${cols}) VALUES\n${rows.join(',\n')};\n`;
 const apply=`-- NAUTILUS · Simulação dos documentos de equipamento (Entrega 4): tipos, exigências e documentos dos SIM-\n-- Gerado pela semente ${o.seed}, hoje ${o.today}. Aplique por cima da carga da Manutenção (apply-01…NN).\n`
  +'-- Sem BEGIN/COMMIT: rode numa transação, por exemplo psql --single-transaction -v ON_ERROR_STOP=1 -f <arquivo>.\n\n'
  +guard([productionCheck('Simulação não pode ser aplicada na produção.'),
   "IF NOT EXISTS (SELECT 1 FROM equipment WHERE id LIKE 'sim-%') THEN RAISE EXCEPTION 'Carregue a simulação da Manutenção antes.'; END IF;",
   "IF EXISTS (SELECT 1 FROM equipment_documents WHERE id LIKE 'sim-doc-%') THEN RAISE EXCEPTION 'Documentos simulados já aplicados: rode documentos-remove.sql antes.'; END IF;",
   `IF EXISTS (SELECT 1 FROM (VALUES ${[...new Set(docs.map(d=>d.equipment.id))].map(x=>`(${lit(x)})`).join(',')}) v(id) WHERE NOT EXISTS (SELECT 1 FROM equipment e WHERE e.id = v.id)) THEN RAISE EXCEPTION 'Faltam equipamentos SIM- desta semente: gere os documentos com a mesma semente e o mesmo --skip-real da simulação.'; END IF;`,
   `IF (SELECT count(*) FROM members WHERE id IN (${maintainers.map(m=>lit(m.id)).join(',')}) AND profile = 'maintainer') <> ${maintainers.length} THEN RAISE EXCEPTION 'Faltam as pessoas SIM da Manutenção desta simulação.'; END IF;`])
  +'\n-- Tipos de documento (configuração: ficam na remoção), só os que ainda não existem pelo nome.\n'+types
  +'\n-- Exigências pelos tipos de equipamento da simulação (tipo ausente é ignorado).\n'
  +`INSERT INTO document_type_requirements(document_type_id,equipment_type_id)\nSELECT dt.id, et.id FROM (VALUES\n${reqs.join(',\n')}\n) v(doc_name, eq_name)\nJOIN document_types dt ON lower(dt.name) = lower(v.doc_name)\nJOIN equipment_types et ON lower(et.name) = lower(v.eq_name)\nON CONFLICT DO NOTHING;\n`
  +'\n-- Documentos dos equipamentos SIM- (os que faltam entre as exigências ficam sem documento de propósito).\n'
  +ins('equipment_documents','id,equipment_id,document_type_id,status,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name,close_reason',docRows)
  +'\n-- Versões do arquivo (PDF mínimo "Documento simulado"); as antigas formam o histórico.\n'
  +ins('equipment_document_versions','id,document_id,expires_on,notes,file_name,content_type,size_bytes,content,created_at,created_by,created_by_name',verRows);

 const remove=`-- NAUTILUS · Simulação dos documentos de equipamento (Entrega 4): remoção (só sim-doc-%/sim-docv-%; os tipos ficam)\n-- Sem BEGIN/COMMIT: rode numa transação.\n\n`
  +guard([productionCheck('Simulação não pode ser removida na produção.')])
  +removeDocumentsSql();
 return {apply,remove};
}
