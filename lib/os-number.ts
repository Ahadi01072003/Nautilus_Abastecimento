/** Número da OS como aparece nas telas e nos avisos ("OS 000012"). Folha sem imports: `planning` e `alerts` usam, e um importa o outro. */
export const osNumber=(n:number)=>'OS '+String(n).padStart(6,'0');
