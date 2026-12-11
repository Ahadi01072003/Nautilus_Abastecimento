import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hourlyReadLine,money,reaisToCents,centsToReais,priceLine,blockPeriod,weekWindow,placeBar,serviceTypeOptions,proposalDraft,revisionStart,todayPrices,draftTotal,calculatedTotal,proposalCompare,conflictSummary,previousProposal,keepEdits,revisionTotal,openedTouched,requestedPeriodNote,shortPeriod,type LineEdit,type DraftLine,type BookingDetail} from '../lib/commercial-ui';

const nb=(s:string)=>s.replace(/\s/g,' ');

test('money: R$ no formato pt-BR',()=>{
 assert.equal(nb(money(150000)),'R$ 1.500,00');
 assert.equal(nb(money(0)),'R$ 0,00');
 assert.equal(money(null),'—');
});

test('reaisToCents: aceita vírgula, ponto de milhar e ponto decimal; recusa o resto',()=>{
 assert.equal(reaisToCents('1.500,00'),150000);
 assert.equal(reaisToCents('1500,5'),150050);
 assert.equal(reaisToCents('1500.50'),150050);
 assert.equal(reaisToCents('1500'),150000);
 assert.equal(reaisToCents('1.500'),150000);
 assert.equal(reaisToCents('R$ 2.345,67'),234567);
 assert.equal(reaisToCents('0,01'),1);
 for(const bad of ['','abc','-10','1,234','10,999','1.50.0'])assert.equal(reaisToCents(bad),null,bad);
 assert.equal(centsToReais(150050),'1500,50');
 assert.equal(reaisToCents(centsToReais(987654)),987654);
});

test('priceLine: horas × valor/hora = total',()=>{
 assert.equal(nb(priceLine(4,150000)),'4 h × R$ 1.500,00 = R$ 6.000,00');
 assert.equal(nb(priceLine(1,45000)),'1 h × R$ 450,00 = R$ 450,00');
});

test('blockPeriod: horas cheias de São Paulo viram ISO em UTC, fim exclusivo',()=>{
 assert.deepEqual(blockPeriod('2026-12-07',8,'2026-12-07',12),{startsAt:'2026-12-07T11:00:00.000Z',endsAt:'2026-12-07T15:00:00.000Z'});
 // 21h de São Paulo já é o dia seguinte em UTC; fim 00:00 do dia seguinte = até 24:00.
 assert.deepEqual(blockPeriod('2026-12-31',21,'2027-01-01',0),{startsAt:'2027-01-01T00:00:00.000Z',endsAt:'2027-01-01T03:00:00.000Z'});
 assert.equal(blockPeriod('2026-12-07',12,'2026-12-07',12),null);
 assert.equal(blockPeriod('2026-12-07',12,'2026-12-07',8),null);
 assert.equal(blockPeriod('',8,'2026-12-07',12),null);
});

test('weekWindow e placeBar: barra recortada na janela de 7 dias, em fração da largura',()=>{
 const w=weekWindow('2026-12-07');
 assert.equal(w.startMs,Date.parse('2026-12-07T03:00:00Z'));
 assert.equal(w.endMs-w.startMs,7*24*3600000);
 assert.equal(w.days.length,7);
 assert.equal(w.days[6],'2026-12-13');
 // 12 h a partir das 00h do 1º dia: começa em 0 e ocupa 12/168.
 const a=placeBar(w,'2026-12-07T03:00:00Z','2026-12-07T15:00:00Z')!;
 assert.equal(a.left,0);assert.ok(Math.abs(a.width-12/168)<1e-9);
 assert.equal(a.clipStart,false);assert.equal(a.clipEnd,false);
 // Começa antes da janela: recortada no início.
 const b=placeBar(w,'2026-12-06T03:00:00Z','2026-12-07T09:00:00Z')!;
 assert.equal(b.left,0);assert.ok(Math.abs(b.width-6/168)<1e-9);assert.equal(b.clipStart,true);
 // Termina depois da janela: recortada no fim.
 const c=placeBar(w,'2026-12-13T21:00:00Z','2026-12-15T03:00:00Z')!;
 assert.ok(Math.abs(c.left+c.width-1)<1e-9);assert.equal(c.clipEnd,true);
 // Fora da janela.
 assert.equal(placeBar(w,'2026-12-20T03:00:00Z','2026-12-20T05:00:00Z'),null);
});

test('serviceTypeOptions: só tipos ativos, mais o tipo inativo atual do serviço marcado (inativo)',()=>{
 const types=[{id:'a',code:'ATR',name:'Atracação',active:1},{id:'b',code:'OLD',name:'Antigo',active:0},{id:'c',code:'X',name:'Outro antigo',active:0}];
 assert.deepEqual(serviceTypeOptions(types,''),[{value:'a',label:'ATR · Atracação'}]);
 assert.deepEqual(serviceTypeOptions(types,'a'),[{value:'a',label:'ATR · Atracação'}]);
 assert.deepEqual(serviceTypeOptions(types,'b'),[{value:'a',label:'ATR · Atracação'},{value:'b',label:'OLD · Antigo (inativo)'}]);
 // Tipo que nem veio na lista: aparece como inativo, sem pré-selecionar uma opção que não existe.
 assert.deepEqual(serviceTypeOptions(types,'z'),[{value:'a',label:'ATR · Atracação'},{value:'z',label:'Tipo inativo'}]);
});

test('hourlyReadLine: o texto de leitura do valor/hora do tipo (Manutenção e Cadastros)',()=>{
 assert.equal(hourlyReadLine(150000),'R$ 1.500,00/h · preço Spot, definido pelo Comercial');
 assert.equal(hourlyReadLine(0),'R$ 0,00/h · preço Spot, definido pelo Comercial');
 assert.equal(hourlyReadLine(null),'Sem preço · definido pelo Comercial');
 assert.equal(hourlyReadLine(undefined),'Sem preço · definido pelo Comercial');
});

// Pedido livre: serviço de 8 h (09h–17h de 15/12), guindaste 2 un × 6 h pedido pelo cliente, uma empilhadeira que o Comercial incluiu antes.
const START='2026-12-15T12:00:00.000Z',END=(h:number)=>new Date(Date.parse(START)+h*3600000).toISOString();
const detail=():BookingDetail=>({starts_at:START,ends_at:END(8),lines:[
 {id:'s',kind:'servico',origin:'cliente',equipment_type_id:null,type_name:null,quantity:1,hours:8,hourly_cents:100000,computed_cents:800000,today_hourly_cents:120000,in_proposal:1,proposed_quantity:1,proposed_hours:8,proposed_cents:800000},
 {id:'g',kind:'equipamento',origin:'cliente',equipment_type_id:'t1',type_name:'Guindaste',quantity:2,hours:6,hourly_cents:50000,computed_cents:600000,today_hourly_cents:60000,in_proposal:1,proposed_quantity:2,proposed_hours:3,proposed_cents:250000},
 {id:'p',kind:'equipamento',origin:'cliente',equipment_type_id:'t2',type_name:'Plataforma',quantity:1,hours:4,hourly_cents:30000,computed_cents:120000,today_hourly_cents:null,in_proposal:0,proposed_quantity:null,proposed_hours:null,proposed_cents:null},
 {id:'e',kind:'equipamento',origin:'comercial',equipment_type_id:'t3',type_name:'Empilhadeira',quantity:1,hours:5,hourly_cents:20000,computed_cents:100000,today_hourly_cents:25000,in_proposal:1,proposed_quantity:1,proposed_hours:5,proposed_cents:90000},
]});
const span=(h:number)=>({startsAt:START,endsAt:END(h)});
const by=(l:DraftLine[],id:string)=>l.find(x=>x.id===id)!;

test('proposalDraft: período mais curto corta as horas; serviço = horas do período; valor = qtd × horas × valor/hora gravado',()=>{
 const l=proposalDraft(detail(),span(4));
 assert.equal(by(l,'s').hours,4);assert.equal(by(l,'s').cents,400000);
 assert.equal(by(l,'g').hours,4);assert.equal(by(l,'g').quantity,2);assert.equal(by(l,'g').cents,2*4*50000);
 assert.equal(by(l,'p').hours,4);assert.equal(by(l,'p').cents,30000*4);
 // A linha que o Comercial incluiu antes não tem original do cliente: parte da própria proposta (5 h → 4 h) e recalcula pelo valor/hora gravado.
 assert.equal(by(l,'e').hours,4);assert.equal(by(l,'e').cents,4*20000);
});

test('proposalDraft: período mais longo volta às horas pedidas pelo cliente, não às já propostas; a linha tirada volta à proposta',()=>{
 const l=proposalDraft(detail(),span(12));
 assert.equal(by(l,'s').hours,12);assert.equal(by(l,'s').cents,1200000);
 assert.equal(by(l,'g').hours,6);assert.equal(by(l,'g').cents,2*6*50000);   // pedido: 6 h; a proposta anterior tinha 3 h
 assert.equal(by(l,'p').included,true);                                       // estava fora (in_proposal=0): a revisão parte do pedido original
 assert.equal(by(l,'e').hours,5);assert.equal(by(l,'e').cents,90000);          // incluída pelo Comercial: mantém o valor proposto se as horas não mudam
 assert.deepEqual(l.map(x=>x.id),['s','g','p','e']);
 assert.equal(by(l,'e').origin,'comercial');assert.equal(by(l,'s').origin,'cliente');
});

test('proposalDraft: o período atual dá as horas pedidas (equipamento menor que o período fica como pedido)',()=>{
 const l=proposalDraft(detail(),span(8));
 assert.equal(by(l,'g').hours,6);assert.equal(by(l,'s').hours,8);
 assert.equal(by(l,'g').todayCents,60000);assert.equal(by(l,'p').todayCents,null);
});

test('todayPrices: troca o valor pelo de hoje onde há preço; a linha sem preço de hoje fica como está',()=>{
 const base=proposalDraft(detail(),span(8));
 const t=todayPrices(base,detail());
 assert.equal(by(t,'s').cents,8*120000);
 assert.equal(by(t,'g').cents,2*6*60000);
 assert.equal(by(t,'p').cents,by(base,'p').cents);   // sem preço de hoje
 assert.equal(by(t,'e').cents,5*25000);
 // O valor/hora em uso passa a ser o de hoje (os recálculos seguintes partem dele); sem preço de hoje, fica o gravado.
 assert.equal(by(t,'g').hourlyCents,60000);assert.equal(by(t,'p').hourlyCents,30000);
 // Não muda a entrada e preserva o que o Comercial desmarcou.
 assert.equal(by(base,'s').cents,800000);
 const off=base.map(x=>x.id==='g'?{...x,included:false}:x);
 assert.equal(by(todayPrices(off,detail()),'g').included,false);
 // Linha nova (sem id): usa o preço de hoje que já traz.
 const novo:DraftLine={id:null,typeId:'t9',kind:'equipamento',name:'Gerador',origin:'novo',included:true,quantity:2,hours:3,cents:1,hourlyCents:10000,todayCents:15000};
 assert.equal(todayPrices([novo],detail())[0].cents,2*3*15000);
});

test('draftTotal: soma só as linhas que ficam na proposta',()=>{
 const l=proposalDraft(detail(),span(8));
 // 800000 + 600000 + 120000 + 90000
 assert.equal(draftTotal(l),1610000);
 assert.equal(draftTotal(l.map(x=>x.id==='p'?{...x,included:false}:x)),1490000);
 assert.equal(draftTotal([]),0);
});

test('conflictSummary: trecho, pedidos e berços livres no singular e no plural',()=>{
 const at=(h:number)=>Date.parse('2026-12-15T00:00:00Z')+(h+3)*3600000; // hora de São Paulo
 const w=(requests:number,occupied:number,capacity:number)=>({startsMs:at(13),endsMs:at(15),requests,occupied,capacity});
 assert.equal(conflictSummary(w(3,1,2),'conflito'),'15/12 13h–15h · 3 pedidos para 1 berço livre (1 de 2 já ocupado)');
 assert.equal(conflictSummary(w(3,0,2),'conflito'),'15/12 13h–15h · 3 pedidos para 2 berços livres');
 assert.equal(conflictSummary(w(1,2,2),'conflito'),'15/12 13h–15h · 1 pedido para nenhum berço livre (2 de 2 já ocupados)');
 assert.equal(conflictSummary(w(2,0,3),'simultaneo'),'15/12 13h–15h · 2 pedidos no mesmo horário, cabem em 3 berços livres');
 assert.equal(conflictSummary(w(2,2,3),'simultaneo'),'15/12 13h–15h · 2 pedidos no mesmo horário, cabem em 1 berço livre (2 de 3 já ocupados)');
 // Vira o dia: fim à meia-noite é 24h; fim em outro dia mostra a data.
 assert.equal(conflictSummary({...w(2,0,2),startsMs:at(22),endsMs:at(24)},'conflito'),'15/12 22h–24h · 2 pedidos para 2 berços livres');
 assert.equal(conflictSummary({...w(2,0,2),startsMs:at(22),endsMs:at(26)},'conflito'),'15/12 22h–16/12 02h · 2 pedidos para 2 berços livres');
});

test('todayPrices: linha sem preço de hoje mantém o valor que está nela (digitado), não volta ao inicial',()=>{
 const base=proposalDraft(detail(),span(8)).map(x=>x.id==='p'?{...x,cents:77700}:x);
 assert.equal(by(todayPrices(base,detail()),'p').cents,77700);
});

test('calculatedTotal e proposalCompare: calculado = Σ quantidade × horas × valor/hora em uso; total abaixo é desconto, acima é acréscimo',()=>{
 const l=proposalDraft(detail(),span(8));   // s 8×100000, g 2×6×50000, p 4×30000, e 1×5×20000
 assert.equal(calculatedTotal(l),800000+600000+120000+100000);
 // Linha tirada não conta; o valor/hora em uso é o da linha (depois de "tabela de hoje", o de hoje).
 assert.equal(calculatedTotal(l.map(x=>x.id==='p'?{...x,included:false}:x)),1500000);
 assert.equal(calculatedTotal(todayPrices(l,detail()).filter(x=>x.id==='g')),2*6*60000);
 // Valores digitados diferentes do calculado: aparece a soma das linhas; o total sobre o calculado.
 const typed=l;   // a Empilhadeira do Comercial vale 90000 (digitado) e não 100000: soma 1610000, calculado 1620000
 const c=proposalCompare(typed,1500000);
 assert.deepEqual(c,{calculated:1620000,sum:1610000,sumDiffers:true,total:1500000,vsCalculated:{kind:'desconto',cents:120000},adjust:-110000});
 assert.deepEqual(proposalCompare(typed,1700000).vsCalculated,{kind:'acréscimo',cents:80000});
 // Total igual ao calculado: sem desconto nem acréscimo; soma igual ao calculado: não repete a soma.
 const same=proposalCompare(l.map(x=>x.id==='e'?{...x,cents:100000}:x),1620000);
 assert.equal(same.vsCalculated,null);assert.equal(same.sumDiffers,false);assert.equal(same.adjust,0);
 // Total em branco (campo inválido): sem comparação.
 assert.equal(proposalCompare(l,null).vsCalculated,null);assert.equal(proposalCompare(l,null).adjust,null);
});

// Revisão: o pedido já teve proposta (proposal_version>0). Guindaste 3 h × 2 por R$ 2.500 (valor digitado), Plataforma do cliente fora,
// Empilhadeira do Comercial dentro, e outro horário proposto e ainda não aceito (um dia depois, 8 h).
const NEXT_DAY='2026-12-16T12:00:00.000Z',NEXT_END=new Date(Date.parse(NEXT_DAY)+8*3600000).toISOString();
const revised=():BookingDetail&{proposed_starts_at:string|null;proposed_ends_at:string|null}=>({...detail(),proposal_version:1,proposed_cents:1500000,computed_cents:1520000,proposed_starts_at:NEXT_DAY,proposed_ends_at:NEXT_END});

test('revisionStart: com proposta anterior parte dela (período proposto pendente, total proposto); sem proposta, do pedido',()=>{
 const r=revisionStart(revised());
 assert.deepEqual(r,{period:{startsAt:NEXT_DAY,endsAt:NEXT_END},fromProposal:true,totalCents:1500000});
 // Proposta aceita: o período proposto já virou o atual (proposed_* nulo): abre com o atual.
 assert.deepEqual(revisionStart({...revised(),proposed_starts_at:null,proposed_ends_at:null}).period,{startsAt:START,endsAt:END(8)});
 // Primeira proposta: pedido original, sem total.
 assert.deepEqual(revisionStart({...detail(),proposal_version:0}),{period:{startsAt:START,endsAt:END(8)},fromProposal:false,totalCents:null});
 assert.deepEqual(revisionStart(detail()).fromProposal,false);
});

test('proposalDraft (revisão): cada linha como estava na proposta anterior; a do cliente tirada continua tirada; a incluída pelo Comercial com seus valores',()=>{
 const rv=revised(),l=proposalDraft(rv,revisionStart(rv).period,'proposta');
 assert.equal(by(l,'s').included,true);assert.equal(by(l,'s').hours,8);assert.equal(by(l,'s').cents,800000);
 // Guindaste: 2 un × 3 h proposto (o pedido era 6 h) e o valor digitado de R$ 2.500, não 2×3×500.
 assert.equal(by(l,'g').included,true);assert.deepEqual([by(l,'g').quantity,by(l,'g').hours,by(l,'g').cents],[2,3,250000]);
 // Plataforma saiu da proposta: volta desmarcada, com o que o cliente pediu para o caso de voltar.
 assert.equal(by(l,'p').included,false);assert.deepEqual([by(l,'p').quantity,by(l,'p').hours,by(l,'p').cents],[1,4,120000]);
 // Empilhadeira incluída pelo Comercial: seus valores.
 assert.equal(by(l,'e').included,true);assert.deepEqual([by(l,'e').hours,by(l,'e').cents,by(l,'e').origin],[5,90000,'comercial']);
 assert.equal(draftTotal(l),800000+250000+90000);
 assert.deepEqual(l.map(x=>x.id),['s','g','p','e']);
 // O valor/hora gravado continua o da linha (base dos recálculos).
 assert.equal(by(l,'g').hourlyCents,50000);
});

test('proposalDraft (revisão): valor proposto só vale se quantidade e horas ainda são as propostas; senão recalcula pelo valor/hora',()=>{
 const rv=revised();
 // Período proposto mais curto que as horas propostas do equipamento (5 h → 4 h): corta e recalcula.
 const l=proposalDraft(rv,span(4),'proposta');
 assert.equal(by(l,'e').hours,4);assert.equal(by(l,'e').cents,4*20000);
 assert.equal(by(l,'s').hours,4);assert.equal(by(l,'s').cents,400000);
 // Pedido sem proposta nunca parte da proposta, mesmo que peçam: usa o original.
 const first=proposalDraft({...detail(),proposal_version:0},span(8),'proposta');
 assert.equal(by(first,'p').included,true);assert.equal(by(first,'g').hours,6);
});

test('proposalDraft (revisão) ao mudar o período: a base volta a ser o pedido do cliente (sugestões); a tirada volta à base original',()=>{
 const l=proposalDraft(revised(),span(12));   // sem o 3º argumento: do pedido original
 assert.equal(by(l,'g').hours,6);assert.equal(by(l,'p').included,true);
});

test('shortPeriod: "15/12 13h–17h", vira o dia com 24h ou a data do fim',()=>{
 const at=(h:number)=>new Date(Date.parse('2026-12-15T03:00:00Z')+h*3600000).toISOString();
 assert.equal(shortPeriod({startsAt:at(13),endsAt:at(17)}),'15/12 13h–17h');
 assert.equal(shortPeriod({startsAt:at(22),endsAt:at(24)}),'15/12 22h–24h');
 assert.equal(shortPeriod({startsAt:at(22),endsAt:at(26)}),'15/12 22h–16/12 02h');
});

test('requestedPeriodNote: período pedido que difere do atual, em texto curto; igual ou ausente, nada',()=>{
 const at=(h:number)=>new Date(Date.parse('2026-12-15T03:00:00Z')+h*3600000).toISOString();   // hora de São Paulo
 const asked={startsAt:at(9),endsAt:at(17)},now={startsAt:at(13),endsAt:at(17)};
 assert.equal(requestedPeriodNote(asked,now),'Horário pedido: de 15/12 09h–17h para 15/12 13h–17h.');
 assert.equal(requestedPeriodNote(asked,asked),'');
 assert.equal(requestedPeriodNote({startsAt:null,endsAt:null},now),'');
});

test('previousProposal: total e ajuste (total proposto − soma das linhas na proposta); sem proposta, nulo',()=>{
 const line=(id:string,inP:number,c:number|null)=>({id,kind:'equipamento' as const,origin:'cliente' as const,equipment_type_id:null,type_name:null,quantity:1,hours:4,hourly_cents:1000,computed_cents:4000,in_proposal:inP,today_hourly_cents:null,proposed_quantity:inP?1:null,proposed_hours:inP?4:null,proposed_cents:c});
 const d={proposal_version:1,proposed_cents:1000000,computed_cents:2000000,lines:[line('a',1,600000),line('b',1,360000),line('c',0,null)]};
 assert.deepEqual(previousProposal(d),{totalCents:1000000,adjustCents:40000});
 assert.deepEqual(previousProposal({...d,proposed_cents:960000}),{totalCents:960000,adjustCents:0});
 assert.deepEqual(previousProposal({...d,proposed_cents:900000})!.adjustCents,-60000);
 // Sem linhas: o calculado do pedido faz de base.
 assert.deepEqual(previousProposal({...d,lines:[],proposed_cents:1700000}),{totalCents:1700000,adjustCents:-300000});
 assert.equal(previousProposal({...d,proposal_version:0}),null);
 assert.equal(previousProposal({...d,proposed_cents:null}),null);
});

test('keepEdits: período novo mantém quantidade e valor digitados; horas digitadas só são cortadas; o que não foi tocado segue a sugestão',()=>{
 const fresh:DraftLine={id:'e',typeId:'t',kind:'equipamento',name:'Empilhadeira',origin:'cliente',included:true,quantity:2,hours:4,cents:2*4*1000,hourlyCents:1000,todayCents:1000};
 const e=(o:Partial<LineEdit>):LineEdit=>({quantity:2,hours:4,cents:8000,hoursTouched:false,valueTouched:false,...o});
 // Nada tocado: a sugestão.
 assert.deepEqual(keepEdits(fresh,e({}),4),fresh);
 // Quantidade digitada fica; o valor (não tocado) acompanha.
 assert.deepEqual(keepEdits(fresh,e({quantity:3}),4),{...fresh,quantity:3,cents:12000});
 // Horas digitadas (6) com período de 5 h: cortadas em 5; com 8 h: ficam 6.
 assert.equal(keepEdits(fresh,e({hours:6,hoursTouched:true}),5).hours,5);
 assert.equal(keepEdits(fresh,e({hours:6,hoursTouched:true}),8).hours,6);
 // Valor digitado fica, mesmo com horas e quantidade novas.
 const v=keepEdits(fresh,e({quantity:3,hours:3,hoursTouched:true,cents:777700,valueTouched:true}),4);
 assert.deepEqual([v.quantity,v.hours,v.cents],[3,3,777700]);
 // Campo vazio na digitação (null) cai na sugestão.
 assert.deepEqual(keepEdits(fresh,e({quantity:null,hours:null,hoursTouched:true,cents:null,valueTouched:true}),4),fresh);
 // Serviço: horas são as do período; só o valor digitado fica.
 const svc:DraftLine={...fresh,kind:'servico',quantity:1,hours:6,cents:6000};
 assert.deepEqual(keepEdits(svc,e({cents:5000,valueTouched:true}),6),{...svc,cents:5000});
 assert.deepEqual(keepEdits(svc,e({}),6),svc);
 assert.equal(keepEdits(svc,undefined,6),svc);
});

test('revisionTotal: na revisão o total acompanha as linhas e mantém o ajuste anterior; "usar a soma" zera o ajuste',()=>{
 const rv=revised(),prev=previousProposal(rv)!,l=proposalDraft(rv,revisionStart(rv).period,'proposta');
 // Ao abrir é o total anterior.
 assert.equal(revisionTotal(l,prev.adjustCents),prev.totalCents);
 // Tirar a Empilhadeira (R$ 900) baixa o total pelo valor dela e mantém o ajuste.
 const without=l.map(x=>x.id==='e'?{...x,included:false}:x);
 assert.equal(revisionTotal(without,prev.adjustCents),prev.totalCents-90000);
 assert.equal(revisionTotal(without,prev.adjustCents)-draftTotal(without),prev.adjustCents);
 // Usar a soma das linhas: total = soma.
 assert.equal(revisionTotal(without,0),draftTotal(without));
 // Primeira proposta: ajuste 0, total = soma.
 assert.equal(revisionTotal(proposalDraft(detail(),span(8)),0),draftTotal(proposalDraft(detail(),span(8))));
});

test('openedTouched: linha do cliente que a proposta anterior mexeu abre como mexida; sem diferença, segue a sugestão',()=>{
 const rv=revised(),l=proposalDraft(rv,revisionStart(rv).period,'proposta');
 // Guindaste: pedido 2 × 6 h, proposto 2 × 3 h por R$ 2.500: horas e valor mexidos; as horas digitadas são as propostas.
 assert.deepEqual(openedTouched(by(l,'g'),rv),{ht:true,vt:true,hw:3});
 // Serviço igual ao pedido, Plataforma fora da proposta e linha do Comercial (sem pedido original): nada.
 assert.equal(openedTouched(by(l,'s'),rv),null);
 assert.equal(openedTouched(by(l,'p'),rv),null);
 assert.equal(openedTouched(by(l,'e'),rv),null);
 // Só o valor diferente do pedido: valor mexido, horas não.
 assert.deepEqual(openedTouched({...by(l,'g'),hours:6,cents:700000},rv),{ht:false,vt:true,hw:null});
 // Mudar o período mantém a quantidade e o valor e só corta as horas, como nas linhas do Comercial.
 const g=by(l,'g'),fresh=by(proposalDraft(rv,span(2)),'g');
 const k=keepEdits({...fresh,hourlyCents:g.hourlyCents},{quantity:g.quantity,hours:g.hours,cents:g.cents,hoursTouched:true,valueTouched:true},2);
 assert.deepEqual([k.quantity,k.hours,k.cents],[2,2,250000]);
});
