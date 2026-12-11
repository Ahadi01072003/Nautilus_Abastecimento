// Conflitos de horário entre pedidos ativos (só Comercial; nada daqui vai ao portal). Puro: sem banco e sem node:,
// para a tela do Comercial importar os tipos. Instantes em ms, em hora cheia; fim exclusivo (períodos encostados não se sobrepõem).
const HOUR=3600000;

export type ConflictBooking={id:string;startsMs:number;endsMs:number};
/** Berço ocupado por pedido confirmado ou bloqueio. */
export type Busy={berthId:string;startsMs:number;endsMs:number};
export type Stretch={startsMs:number;endsMs:number;requests:number;occupied:number;capacity:number};
/** `groupIds`: os outros pedidos do grupo (ligados em cadeia); `overlapIds`: os que dividem alguma hora com este. */
export type ConflictInfo={state:'conflito'|'simultaneo'|null;groupIds:string[];overlapIds:string[];worst:Stretch|null};

/** Situação de cada pedido pelas horas do próprio pedido (spec §6.6): Conflito se alguma hora tem pedidos + berços ocupados acima da
 * capacidade; Simultâneo se divide hora com outro pedido e cabe; nulo se está sozinho e com berço. `worst` é o trecho contínuo mais longo
 * do pedido com a maior demanda (Conflito) ou, no Simultâneo, com a maior demanda entre as horas compartilhadas. */
export function conflicts(bookings:ConflictBooking[],busy:Busy[],capacity:number):Map<string,ConflictInfo>{
 const out=new Map<string,ConflictInfo>();
 if(!bookings.length)return out;
 // Pedidos por hora: todos os que cobrem uma hora pertencem ao mesmo grupo, então a contagem global por hora vale como a do grupo.
 const cover=new Map<number,number>();
 let lo=Infinity,hi=-Infinity;
 for(const b of bookings){
  lo=Math.min(lo,b.startsMs);hi=Math.max(hi,b.endsMs);
  for(let t=b.startsMs;t<b.endsMs;t+=HOUR)cover.set(t,(cover.get(t)||0)+1);
 }
 // Berços distintos ocupados por hora, só na janela dos pedidos.
 const taken=new Map<number,Set<string>>();
 for(const o of busy){
  for(let t=Math.max(o.startsMs,lo);t<Math.min(o.endsMs,hi);t+=HOUR){
   let s=taken.get(t);
   if(!s)taken.set(t,s=new Set());
   s.add(o.berthId);
  }
 }
 // Grupos: varredura por início; um pedido que começa antes do fim corrente entra no grupo (fim exclusivo: encostar não liga).
 const sorted=[...bookings].sort((a,b)=>a.startsMs-b.startsMs||a.endsMs-b.endsMs||(a.id<b.id?-1:1));
 const groups:ConflictBooking[][]=[];
 let end=-Infinity;
 for(const b of sorted){
  if(b.startsMs>=end)groups.push([]);
  groups[groups.length-1].push(b);
  end=Math.max(end,b.endsMs);
 }
 for(const g of groups){
  for(const b of g){
   const others=g.filter(x=>x.id!==b.id);
   const overlapIds=others.filter(x=>x.startsMs<b.endsMs&&x.endsMs>b.startsMs).map(x=>x.id);
   let conflito=false,shared=false,best=-1;
   const hours:{t:number;requests:number;occupied:number}[]=[];
   for(let t=b.startsMs;t<b.endsMs;t+=HOUR){
    const requests=cover.get(t)||0,occupied=taken.get(t)?.size||0;
    if(requests+occupied>capacity)conflito=true;
    if(requests>1)shared=true;
    hours.push({t,requests,occupied});
   }
   const state=conflito?'conflito':shared?'simultaneo':null;
   let worst:Stretch|null=null;
   if(state){
    const cand=hours.filter(h=>state==='conflito'||h.requests>1);
    for(const h of cand)best=Math.max(best,h.requests+h.occupied);
    let bestLen=0;
    for(let i=0;i<cand.length;){
     const h=cand[i];
     if(h.requests+h.occupied!==best){i++;continue;}
     let j=i+1;
     while(j<cand.length&&cand[j].t===cand[j-1].t+HOUR&&cand[j].requests===h.requests&&cand[j].occupied===h.occupied)j++;
     if(j-i>bestLen){bestLen=j-i;worst={startsMs:h.t,endsMs:cand[j-1].t+HOUR,requests:h.requests,occupied:h.occupied,capacity};}
     i=j;
    }
   }
   out.set(b.id,{state,groupIds:others.map(x=>x.id),overlapIds,worst});
  }
 }
 return out;
}
