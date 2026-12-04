// Data civil (AAAA-MM-DD) no calendário de São Paulo. Sem dependências: usada no servidor e nas telas.
/** America/Sao_Paulo é UTC−3 sem horário de verão. Único ponto que assume isso (berços, agenda do portal). */
export const SP_OFFSET_HOURS=3;
const FMT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});

/** "Hoje" para prazos e validades: depois das 21h em Brasília o UTC já virou o dia, aqui não. */
export function saoPauloDate(at:Date=new Date()):string{
 const p=Object.fromEntries(FMT.formatToParts(at).map(x=>[x.type,x.value]));
 return `${p.year}-${p.month}-${p.day}`;
}
