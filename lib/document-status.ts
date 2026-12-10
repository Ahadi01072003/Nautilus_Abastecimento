// Situação de cada documento de equipamento. Módulo puro (sem servidor): usado pelas leituras, pelos avisos e pela tela.
export type DocStatus='vencido'|'vencendo'|'em_dia'|'sem_vencimento'|'faltando'|'encerrado';
/** Pior primeiro. */
export const STATUS_ORDER:DocStatus[]=['vencido','vencendo','faltando','em_dia','sem_vencimento','encerrado'];

/** Dias entre duas datas civis AAAA-MM-DD (to − from), sem fuso. */
export function civilDays(from:string,to:string):number{
 return Math.round((Date.parse(`${to}T00:00:00Z`)-Date.parse(`${from}T00:00:00Z`))/86400000);
}

/** O documento vale até o fim do dia da validade; avisa a partir de validade − prazo. */
export function expiryStatus(v:{hasExpiry:boolean;expiresOn:string|null;alertDays:number},today:string):{status:'vencido'|'vencendo'|'em_dia'|'sem_vencimento';daysLeft:number|null}{
 if(!v.hasExpiry)return {status:'sem_vencimento',daysLeft:null};
 // Defensivo: tipo com vencimento e documento sem data não deve existir; trata como vencido.
 if(!v.expiresOn)return {status:'vencido',daysLeft:null};
 const daysLeft=civilDays(today,v.expiresOn);
 return {status:daysLeft<0?'vencido':daysLeft<=v.alertDays?'vencendo':'em_dia',daysLeft};
}

export type DocTypeInfo={id:string;name:string;hasExpiry:boolean;alertDays:number;active:boolean};
export type DocRecord={documentId:string;typeId:string;status:'ativo'|'encerrado';createdAt:string;closedAt:string|null;closeReason:string|null;version:{id:string;expiresOn:string|null;fileName:string;createdAt:string;createdByName:string;notes:string}|null};
export type DocLine={typeId:string;typeName:string;typeActive:boolean;required:boolean;status:DocStatus;daysLeft:number|null;expiresOn:string|null;documentId:string|null;versionId:string|null;fileName:string|null;sentAt:string|null;sentByName:string|null;notes:string;closedAt:string|null;closeReason:string|null};

const ts=(s:string|null)=>s?Date.parse(s):-Infinity;
/** Encerrado mais recente: por closedAt, depois por createdAt. */
const newerClosed=(a:DocRecord,b:DocRecord)=>ts(b.closedAt)-ts(a.closedAt)||ts(b.createdAt)-ts(a.createdAt);

/** Uma linha por tipo: documento ativo, senão o encerrado mais recente, senão "faltando" (se exigido e ativo). */
export function equipmentLines(a:{types:Map<string,DocTypeInfo>;requiredTypeIds:Set<string>;docs:DocRecord[]},today:string):DocLine[]{
 const byType=new Map<string,DocRecord[]>();
 for(const d of a.docs){const l=byType.get(d.typeId);if(l)l.push(d);else byType.set(d.typeId,[d])}
 const lines:DocLine[]=[];
 for(const t of a.types.values()){
  const required=a.requiredTypeIds.has(t.id),docs=byType.get(t.id)??[];
  const base={typeId:t.id,typeName:t.name,typeActive:t.active,required};
  const active=docs.find(d=>d.status==='ativo');
  const doc=active??docs.filter(d=>d.status==='encerrado').sort(newerClosed)[0];
  if(!doc){
   if(required&&t.active)lines.push({...base,status:'faltando',daysLeft:null,expiresOn:null,documentId:null,versionId:null,fileName:null,sentAt:null,sentByName:null,notes:'',closedAt:null,closeReason:null});
   continue;
  }
  const v=doc.version,expiresOn=v?.expiresOn??null;
  const s=active?expiryStatus({hasExpiry:t.hasExpiry,expiresOn,alertDays:t.alertDays},today):{status:'encerrado' as const,daysLeft:null};
  lines.push({...base,status:s.status,daysLeft:s.daysLeft,expiresOn,documentId:doc.documentId,versionId:v?.id??null,fileName:v?.fileName??null,sentAt:v?.createdAt??null,sentByName:v?.createdByName??null,notes:v?.notes??'',closedAt:doc.closedAt,closeReason:doc.closeReason});
 }
 // Exigidos primeiro, depois pior situação, validade mais próxima (sem data por último) e nome.
 return lines.sort((x,y)=>
  Number(y.required)-Number(x.required)
  ||STATUS_ORDER.indexOf(x.status)-STATUS_ORDER.indexOf(y.status)
  ||(x.expiresOn===y.expiresOn?0:x.expiresOn===null?1:y.expiresOn===null?-1:x.expiresOn<y.expiresOn?-1:1)
  ||x.typeName.localeCompare(y.typeName,'pt-BR'));
}

/** Conta só tipos ativos; devolve todas as situações (zeradas quando não há linhas). */
export const counts=(lines:DocLine[]):Record<DocStatus,number>=>{
 const c=Object.fromEntries(STATUS_ORDER.map(s=>[s,0])) as Record<DocStatus,number>;
 for(const l of lines)if(l.typeActive)c[l.status]++;
 return c;
};
