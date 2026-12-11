// Somente desenvolvimento: dados do Comercial v2 (Entrega 1) no banco da interface, para conferir as telas de Clientes do portal.
// Uso: APP_URL=http://127.0.0.1:3137 DATABASE_URL=postgres://postgres@127.0.0.1:55432/nautilus_ui npx tsx scripts/ui/seed-comercial.ts
// Cria, se faltar (rodar de novo não duplica; cada passo confere antes):
//  - os três preços (Spot, Recorrente, Fixo) de 3 serviços e de 2 tipos de equipamento (um terceiro tipo fica sem preço);
//  - 3 clientes com portal: Equinor Brasil (CNPJ com letras; Spot → Recorrente → Fixo, 2 preços especiais, 2 usuários),
//    Oceânica (Recorrente) e Porto Azul (Spot), cada um com 1 pedido em validação (3 classes na fila);
//  - Costa Verde Marítima: pedido enviado como Spot e classe trocada para Recorrente depois (selo "Spot" + "agora Recorrente" na fila;
//    "Pela tabela de hoje" no detalhe);
//  - 3 cadastros em análise (empresa nova com nome e raiz parecidos de duas empresas existentes; acesso à Equinor com domínio diferente;
//    filial da Oceânica, que tem portal, com e-mail de outro domínio)
//    e 1 recusado. Tudo pelas funções do próprio sistema (cadastro público, aprovação, classe, preço especial, pedido).
import {db,type Row} from '../../lib/db';
import {cnpjCheckDigits} from '../../lib/cnpj';
import {derivedPrices} from '../../lib/commercial-pricing';
import {registryMutate} from '../../lib/registry';
import {commercialMutate} from '../../lib/portal-admin';
import {submitSignup} from '../../lib/portal-signup';
import {saveBerth} from '../../lib/berths';
import {submitBooking,proposeBooking,answerProposal} from '../../lib/bookings';
import {hashPassword} from '../../lib/auth';
import type {Member} from '../../lib/permissions';

if(!/\/nautilus_ui(\?|$)/.test(process.env.DATABASE_URL||'')){console.error('Use DATABASE_URL do banco nautilus_ui (somente desenvolvimento).');process.exit(1);}

const cnpjOf=(base12:string)=>base12+cnpjCheckDigits(base12);
const C_EQNR=cnpjOf('12ABC34501DE'),C_OCEA=cnpjOf('223344550001'),C_PAZ=cnpjOf('334455660001');
const C_COSTA=cnpjOf('667788990001');
const C_OCEA_FILIAL=cnpjOf('223344550002');
const C_NAVEMAR=cnpjOf('456789010001'),C_NAVEMAR_FILIAL=cnpjOf('456789010002'),C_MARUJO=cnpjOf('556677880001');
const M=(me:Member)=>(path:string,body:Row)=>commercialMutate(path,body,me) as Promise<Row>;

async function baseData(me:Member){
 const mut=M(me);
 // Tipo de atividade dos serviços (o cadastro de tipos é outra tela; aqui só o mínimo).
 let at=await db().first<{id:string}>('SELECT id FROM activity_types WHERE system=0 AND active=1 ORDER BY created_at LIMIT 1');
 if(!at){
  const id='at'+crypto.randomUUID().slice(0,8),t=new Date().toISOString();
  await db().run("INSERT INTO activity_types(id,code,name,active,created_at,created_by,updated_at) VALUES(?,'ATC-UI','Atracação e apoio',1,?,?,?)",id,t,me.id,t);
  at={id};
 }
 // Serviços com os três preços (Recorrente = Spot × 0,9 e Fixo = Spot × 0,8, na dezena de reais).
 const services:Record<string,string>={};
 for(const [name,spot] of [['Atracação',65000],['Fundeio',15000],['Apoio de guindaste',25000]] as const){
  const old=await db().first<{id:string}>('SELECT id FROM portal_services WHERE lower(name)=lower(?)',name);
  if(old){services[name]=old.id;continue;}
  const d=derivedPrices(spot);
  services[name]=((await mut('commercial/services/save',{name,description:'',hourlyCents:spot,recorrenteCents:d.recorrenteCents,fixoCents:d.fixoCents,activityTypeId:at.id,active:true})).id) as string;
 }
 // Tipos de equipamento: dois com preço, um sem ("Sem preço"). O tipo nasce sem preço; o Comercial define.
 const types:Record<string,string>={};
 for(const [name,macro,spot] of [['Empilhadeira','empilhadeira',18000],['Guindaste','guindaste_trelicado',150000],['Ponte 50t','ponte_rolante',null]] as const){
  let t=await db().first<Row>('SELECT id,hourly_cents,updated_at FROM equipment_types WHERE name=?',name);
  if(!t)t=await registryMutate('registry/equipment-types',{name,macroType:macro},me) as Row;
  types[name]=t.id;
  if(spot!=null&&t.hourly_cents==null){
   const cur=await db().first<{updated_at:string}>('SELECT updated_at FROM equipment_types WHERE id=?',t.id);
   const d=derivedPrices(spot);
   await mut('commercial/equipment-prices/save',{id:t.id,updatedAt:cur!.updated_at,prices:{spotCents:spot,recorrenteCents:d.recorrenteCents,fixoCents:d.fixoCents}});
  }
 }
 // Um berço (o pedido só pede que haja berço livre em cada hora).
 if(!await db().first('SELECT 1 FROM berths')){
  const loc=(await db().first<{id:string}>("SELECT id FROM locations WHERE active=1 AND kind='unidade' ORDER BY created_at LIMIT 1"))?.id
   ??((await registryMutate('registry/locations',{kind:'unidade',name:'Base Açu'},me)) as Row).id;
  await saveBerth(db(),me,{name:'Berço 1',locationId:loc,active:true,position:1});
 }
 // Conferência dos conflitos (Entrega 2): um segundo berço, para os três pedidos do mesmo horário passarem da capacidade (Conflito) e um par caber (Simultâneo).
 if(!await db().first("SELECT 1 FROM berths WHERE name='Berço 2'")){
  const first=(await db().first<{location_id:string}>('SELECT location_id FROM berths ORDER BY created_at LIMIT 1'))!;
  await saveBerth(db(),me,{name:'Berço 2',locationId:first.location_id,active:true,position:2});
 }
 return {services,types};
}

const person=(over:Row)=>({legalName:'',tradeName:'',companyPhone:'(22) 2733-0000',city:'Macaé',uf:'RJ',personName:'',jobTitle:'Comprador',personPhone:'(22) 99999-0000',email:'',acceptTerms:true,...over});
async function openSignup(email:string):Promise<Row|null>{return db().first<Row>('SELECT * FROM portal_signups WHERE email=? ORDER BY created_at DESC LIMIT 1',email);}

/** Cliente com portal pelo caminho real: cadastro público → aprovação (empresa nova, classe Spot) → trocas de classe. */
async function client(me:Member,o:{legal:string;trade:string;acronym:string;color:string;cnpj:string;personName:string;jobTitle:string;email:string;classes:[string,string][]}){
 const mut=M(me);
 let org=await db().first<{id:string}>('SELECT id FROM requester_orgs WHERE lower(name)=lower(?)',o.trade);
 if(!org){
  if(!await openSignup(o.email))await submitSignup(db(),person({cnpj:o.cnpj,legalName:o.legal,tradeName:o.trade,personName:o.personName,jobTitle:o.jobTitle,email:o.email}));
  const s=(await openSignup(o.email))!;
  const r=await mut('commercial/signups/approve',{id:s.id,version:s.version,mode:'nova',newOrg:{name:o.trade,acronym:o.acronym,color:o.color},clientClass:'spot'});
  org={id:r.orgId};
 }
 const cur=(await db().first<{client_class:string}>('SELECT client_class FROM portal_clients WHERE org_id=?',org.id))!.client_class;
 // Trocas pedidas, na ordem; só as que ainda faltam (a classe atual já cumpre o resto).
 const order=o.classes.map(c=>c[0]),at=order.lastIndexOf(cur);
 if(at<0)return org.id; // a classe atual veio de uma troca feita depois (por outra parte da semente): não volta atrás
 for(const [cls,reason] of o.classes.slice(at+1))await mut('commercial/clients/class',{orgId:org.id,clientClass:cls,reason});
 return org.id;
}

async function bookingOf(me:Member,orgId:string,serviceId:string,vessel:string,dayOffset:number,hour:number){
 if(await db().first('SELECT 1 FROM berth_bookings WHERE org_id=?',orgId))return;
 const u=await db().first<Row>('SELECT id,org_id,name,email FROM portal_users WHERE org_id=? ORDER BY created_at LIMIT 1',orgId);
 const d=new Date();d.setUTCHours(hour+3,0,0,0);d.setUTCDate(d.getUTCDate()+dayOffset);
 const starts=d.toISOString(),ends=new Date(d.getTime()+4*3600_000).toISOString();
 await submitBooking(db(),{user:{id:u!.id,org_id:u!.org_id,name:u!.name,email:u!.email},sessionId:crypto.randomUUID()},{serviceId,onboard:{name:'Comandante da Semente',phone:'(21) 99999-0000'},vessel:{name:vessel,flag:'Brasil'},startsAt:starts,endsAt:ends,notes:'Pedido da conferência de telas'});
 void me;
}

/** Entrega 2 (pedido livre), só o mínimo para conferir as telas do portal: documentos no serviço Atracação, um tipo de equipamento a mais,
 *  senha de desenvolvimento da Ana (Equinor) e um pedido dela com proposta (linha retirada, linha mudada, linha incluída, ajuste e outro horário). */
async function pedidoLivre(me:Member,orgId:string,services:Record<string,string>,types:Record<string,string>){
 const mut=M(me);
 const sv=(await db().first<Row>('SELECT * FROM portal_services WHERE id=?',services['Atracação']))!;
 if(!(sv.documents as unknown[]|null)?.length)await mut('commercial/services/save',{id:sv.id,name:sv.name,description:sv.description,hourlyCents:sv.hourly_cents,recorrenteCents:sv.recorrente_cents,fixoCents:sv.fixo_cents,activityTypeId:sv.activity_type_id,active:true,version:sv.version,
  documents:[{name:'APR do cliente',description:'Análise preliminar de risco da operação'},{name:'Plano de atracação',description:''},{name:'Certificado de classe da embarcação',description:'Válido na data do serviço'}]});
 let munck=await db().first<Row>("SELECT id,hourly_cents FROM equipment_types WHERE name='Caminhão munck'");
 if(!munck)munck=await registryMutate('registry/equipment-types',{name:'Caminhão munck',macroType:'guindaste_trelicado'},me) as Row;
 if(munck.hourly_cents==null){
  const cur=await db().first<{updated_at:string}>('SELECT updated_at FROM equipment_types WHERE id=?',munck.id);
  const d=derivedPrices(32000);
  await mut('commercial/equipment-prices/save',{id:munck.id,updatedAt:cur!.updated_at,prices:{spotCents:32000,recorrenteCents:d.recorrenteCents,fixoCents:d.fixoCents}});
 }
 const u=(await db().first<Row>("SELECT id,org_id,name,email FROM portal_users WHERE email='ana@equinor-ui.example'"))!;
 await db().run('UPDATE portal_users SET password_hash=? WHERE id=?',await hashPassword('Nautilus@2026'),u.id);
 if(await db().first("SELECT 1 FROM berth_bookings WHERE notes='Pedido livre da conferência de telas'"))return;
 const d=new Date();d.setUTCHours(8+3,0,0,0);d.setUTCDate(d.getUTCDate()+12);
 const starts=d.toISOString(),ends=new Date(d.getTime()+4*3600_000).toISOString(),newEnds=new Date(d.getTime()+6*3600_000).toISOString();
 const docs=((await db().first<Row>('SELECT documents FROM portal_services WHERE id=?',sv.id))!.documents) as {name:string;description:string}[];
 const {documentsVersion}=await import('../../lib/portal-services');
 const r=await submitBooking(db(),{user:{id:u.id,org_id:u.org_id,name:u.name,email:u.email},sessionId:crypto.randomUUID()},{serviceId:sv.id,vesselId:(await db().first<{id:string}>('SELECT id FROM vessels WHERE org_id=? ORDER BY created_at LIMIT 1',u.org_id))!.id,startsAt:starts,endsAt:ends,notes:'Pedido livre da conferência de telas',
  equipment:[{typeId:types['Empilhadeira'],quantity:2,hours:4},{typeId:types['Guindaste'],quantity:1,hours:4}],documentsAck:true,documentsVersion:documentsVersion(docs),onboard:{name:'Marcos Tavares',phone:'(22) 99876-5432'}});
 const b=(await db().first<Row>('SELECT id,version FROM berth_bookings WHERE os_number=?',r.osNumber))!;
 const lines=await db().all<Row>("SELECT l.id,l.kind,t.name FROM berth_booking_lines l LEFT JOIN equipment_types t ON t.id=l.equipment_type_id WHERE l.booking_id=? ORDER BY l.position",b.id);
 const of=(n:string|null)=>lines.find(l=>l.name===n)!;
 const svc=lines.find(l=>l.kind==='servico')!;
 // Serviço de 4 h para 6 h; Empilhadeira de 4 h para 3 h por unidade; Guindaste sai; Caminhão munck entra. O total tem R$ 500,00 de ajuste.
 const hourly=Number((await db().first<Row>('SELECT hourly_cents FROM berth_booking_lines WHERE id=?',svc.id))!.hourly_cents);
 const emp=Number((await db().first<Row>("SELECT hourly_cents FROM berth_booking_lines WHERE id=?",of('Empilhadeira').id))!.hourly_cents);
 const sum=6*hourly+2*3*emp+1*6*32000;
 await proposeBooking(db(),me,{id:b.id,version:b.version,proposedCents:sum+50000,proposalText:'Proposta com horário ajustado e um caminhão munck no lugar do guindaste.',
  period:{startsAt:starts,endsAt:newEnds},
  lines:[{id:svc.id,included:true,quantity:1,hours:6,cents:6*hourly},{id:of('Empilhadeira').id,included:true,quantity:2,hours:3,cents:2*3*emp},{id:of('Guindaste').id,included:false,quantity:1,hours:4,cents:0}],
  added:[{typeId:munck.id,quantity:1,hours:6,cents:6*32000}]});
}

/** Revisão (conferência da tela "Revisar proposta"): pedido da Oceânica já aceito, com proposta que mantém o serviço e a empilhadeira, tira o guindaste do cliente,
 *  inclui um caminhão munck e dá R$ 300,00 de desconto no total. Dia +14, longe dos pedidos em conflito. */
async function pedidoAceito(me:Member,orgId:string,services:Record<string,string>,types:Record<string,string>){
 const NOTE='Pedido aceito da conferência de revisão';
 if(await db().first('SELECT 1 FROM berth_bookings WHERE notes=?',NOTE))return;
 const u=(await db().first<Row>('SELECT id,org_id,name,email FROM portal_users WHERE org_id=? ORDER BY created_at LIMIT 1',orgId))!;
 const session={user:{id:u.id,org_id:u.org_id,name:u.name,email:u.email},sessionId:crypto.randomUUID()};
 const munck=(await db().first<Row>("SELECT id FROM equipment_types WHERE name='Caminhão munck'"))!;
 const d=new Date();d.setUTCHours(8+3,0,0,0);d.setUTCDate(d.getUTCDate()+14);
 const starts=d.toISOString(),ends=new Date(d.getTime()+4*3600_000).toISOString();
 const r=await submitBooking(db(),session,{serviceId:services['Fundeio'],vesselId:(await db().first<{id:string}>('SELECT id FROM vessels WHERE org_id=? ORDER BY created_at LIMIT 1',orgId))!.id,startsAt:starts,endsAt:ends,notes:NOTE,
  equipment:[{typeId:types['Empilhadeira'],quantity:2,hours:4},{typeId:types['Guindaste'],quantity:1,hours:4}],onboard:{name:'Capitão Álvaro',phone:'(21) 97777-2222'}});
 const b=(await db().first<Row>('SELECT id,version FROM berth_bookings WHERE os_number=?',r.osNumber))!;
 const lines=await db().all<Row>('SELECT l.id,l.kind,l.hours,l.quantity,l.hourly_cents,t.name FROM berth_booking_lines l LEFT JOIN equipment_types t ON t.id=l.equipment_type_id WHERE l.booking_id=? ORDER BY l.position',b.id);
 const svc=lines.find(l=>l.kind==='servico')!,emp=lines.find(l=>l.name==='Empilhadeira')!,gui=lines.find(l=>l.name==='Guindaste')!;
 const c={svc:4*Number(svc.hourly_cents),emp:2*4*Number(emp.hourly_cents),munck:1*4*32000};
 const p=await proposeBooking(db(),me,{id:b.id,version:b.version,proposedCents:c.svc+c.emp+c.munck-30000,proposalText:'Mantivemos a empilhadeira, trocamos o guindaste por um caminhão munck e fechamos com desconto.',internalNote:'Desconto de R$ 300,00 pelo volume do trimestre.',
  period:{startsAt:starts,endsAt:ends},
  lines:[{id:svc.id,included:true,quantity:1,hours:4,cents:c.svc},{id:emp.id,included:true,quantity:2,hours:4,cents:c.emp},{id:gui.id,included:false,quantity:1,hours:4,cents:0}],
  added:[{typeId:munck.id,quantity:1,hours:4,cents:c.munck}]});
 await answerProposal(db(),session,{id:b.id,accept:true,proposalVersion:p.proposalVersion});
}

(async()=>{
 const me=await db().first<Member>("SELECT * FROM members WHERE profile='manager' AND active=1 ORDER BY created_at LIMIT 1");
 if(!me)throw new Error('Crie um gestor com scripts/create-admin.mjs.');
 const mut=M(me);
 const {services,types}=await baseData(me);

 // Clientes com portal, cada um de uma classe.
 const eqnr=await client(me,{legal:'Equinor Brasil Energia Ltda',trade:'Equinor Brasil',acronym:'EQNR',color:'#0B5C8A',cnpj:C_EQNR,personName:'Ana Souza',jobTitle:'Compradora',email:'ana@equinor-ui.example',
  classes:[['spot',''],['recorrente','Piloto de três meses'],['fixo','Contrato anual assinado']]});
 const ocea=await client(me,{legal:'Oceânica Serviços Marítimos S.A.',trade:'Oceânica',acronym:'OCEA',color:'#2E7D5B',cnpj:C_OCEA,personName:'Rui Tavares',jobTitle:'Logística',email:'rui@oceanica-ui.example',
  classes:[['spot',''],['recorrente','Volume mensal acima de 40 horas']]});
 const paz=await client(me,{legal:'Porto Azul Offshore Ltda',trade:'Porto Azul',acronym:'PAZ',color:'#B5651D',cnpj:C_PAZ,personName:'Helena Braga',jobTitle:'Gerente de base',email:'helena@portoazul-ui.example',classes:[['spot','']]});
 if(!await db().first("SELECT 1 FROM portal_users WHERE email='pedro@equinor-ui.example'"))await mut('commercial/users/create',{orgId:eqnr,name:'Pedro Lima',email:'pedro@equinor-ui.example'});

 // Preços especiais da Equinor: um serviço e um tipo de equipamento.
 await mut('commercial/client-prices/save',{orgId:eqnr,kind:'servico',itemId:services['Atracação'],hourlyCents:48000});
 await mut('commercial/client-prices/save',{orgId:eqnr,kind:'equipamento',itemId:types['Empilhadeira'],hourlyCents:11000});

 // Três pedidos em validação, de classes diferentes (a fila ordena Fixo, Recorrente, Spot).
 await bookingOf(me,eqnr,services['Atracação'],'Netuno Sul',6,8);
 await bookingOf(me,ocea,services['Fundeio'],'Maré Alta',6,9);
 await bookingOf(me,paz,services['Apoio de guindaste'],'Albatroz',6,10);

 // Classe trocada depois do envio: o pedido nasce Spot e o cliente passa a Recorrente (o valor do pedido continua o do Spot).
 const costa=await client(me,{legal:'Costa Verde Marítima Ltda',trade:'Costa Verde Marítima',acronym:'CVM',color:'#6B4C9A',cnpj:C_COSTA,personName:'Bia Nunes',jobTitle:'Operações',email:'bia@costaverde-ui.example',classes:[['spot','']]});
 await bookingOf(me,costa,services['Atracação'],'Ventania',7,8);
 if((await db().first<{client_class:string}>('SELECT client_class FROM portal_clients WHERE org_id=?',costa))!.client_class==='spot')await mut('commercial/clients/class',{orgId:costa,clientClass:'recorrente',reason:'Contrato de volume assinado depois do pedido'});

 await pedidoLivre(me,eqnr,services,types);
 await pedidoAceito(me,ocea,services,types);
 // Simultâneo: o pedido do Porto Azul divide as horas do pedido da Costa Verde (dia seguinte aos três em Conflito) e os dois cabem nos dois berços.
 if(!await db().first("SELECT 1 FROM berth_bookings WHERE notes='Pedido simultâneo da conferência de telas'")){
  const u=(await db().first<Row>('SELECT id,org_id,name,email FROM portal_users WHERE org_id=? ORDER BY created_at LIMIT 1',paz))!;
  const d=new Date();d.setUTCHours(10+3,0,0,0);d.setUTCDate(d.getUTCDate()+7);
  await submitBooking(db(),{user:{id:u.id,org_id:u.org_id,name:u.name,email:u.email},sessionId:crypto.randomUUID()},{serviceId:services['Fundeio'],onboard:{name:'Imediato do Albatroz',phone:'(21) 98888-1111'},vesselId:(await db().first<{id:string}>('SELECT id FROM vessels WHERE org_id=? ORDER BY created_at LIMIT 1',paz))!.id,startsAt:d.toISOString(),endsAt:new Date(d.getTime()+4*3600_000).toISOString(),notes:'Pedido simultâneo da conferência de telas'});
 }

 // Empresas já cadastradas com nome e raiz de CNPJ parecidos com o cadastro novo (sem portal).
 if(!await db().first("SELECT 1 FROM requester_orgs WHERE acronym='NVS'"))await registryMutate('registry/orgs',{name:'Navemar Serviços Marítimos',acronym:'NVS',category:'cliente',color:'#1F6F8B'},me);
 let filial=await db().first<{id:string}>("SELECT id FROM requester_orgs WHERE acronym='NVR'");
 if(!filial)filial={id:((await registryMutate('registry/orgs',{name:'Navemar Rebocadores Ltda',acronym:'NVR',category:'cliente',color:'#7A4E9C'},me)) as Row).id};
 await db().run('INSERT INTO org_cnpjs(cnpj,org_id,created_at,created_by,created_by_name) VALUES(?,?,?,?,?) ON CONFLICT (cnpj) DO NOTHING',C_NAVEMAR_FILIAL,filial.id,new Date().toISOString(),me.id,me.name);

 // Cadastros: 2 em análise (empresa nova; acesso com domínio diferente) e 1 recusado.
 if(!await openSignup('marina@navemar-ui.example'))await submitSignup(db(),person({cnpj:C_NAVEMAR,legalName:'Navemar Offshore Ltda',tradeName:'Navemar Offshore',personName:'Marina Costa',jobTitle:'Compradora',email:'marina@navemar-ui.example'}));
 if(!await openSignup('lucas.prado@mailbox-ui.example'))await submitSignup(db(),person({cnpj:C_EQNR,legalName:'Equinor Brasil Energia Ltda',personName:'Lucas Prado',jobTitle:'Fiscal de contrato',email:'lucas.prado@mailbox-ui.example'}));
 // Filial (mesma raiz) de cliente com portal, e-mail de domínio diferente: empresa nova com "Vincular a Oceânica" já marcado, com usuários e aviso de domínio.
 if(!await openSignup('joana.filial@mailbox-ui.example'))await submitSignup(db(),person({cnpj:C_OCEA_FILIAL,legalName:'Oceânica Serviços Marítimos Macaé Ltda',tradeName:'Oceânica Macaé',personName:'Joana Filial',jobTitle:'Compradora',email:'joana.filial@mailbox-ui.example'}));
 if(!await openSignup('caio@marujo-ui.example')){
  await submitSignup(db(),person({cnpj:C_MARUJO,legalName:'Marujo Transportes ME',personName:'Caio Marujo',jobTitle:'Sócio',email:'caio@marujo-ui.example'}));
  const s=(await openSignup('caio@marujo-ui.example'))!;
  await mut('commercial/signups/refuse',{id:s.id,version:s.version,reason:'O CNPJ não confere com a razão social informada. Envie o cadastro de novo com os dados do cartão CNPJ.'});
 }
 const n=await db().first<Row>("SELECT count(*) FILTER (WHERE status='em_analise')::int em_analise,count(*) FILTER (WHERE status='recusado')::int recusado FROM portal_signups");
 console.log(JSON.stringify({...n,eqnr,ocea,paz,cnpjs:{eqnr:C_EQNR,navemar:C_NAVEMAR}}));
})().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
