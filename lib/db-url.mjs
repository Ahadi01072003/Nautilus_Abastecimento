// Endereço de conexão do banco. Arquivo em JavaScript puro, sem dependências, para que o site (lib/db.ts)
// e os scripts de linha de comando (scripts/*.mjs) usem exatamente a mesma regra.

/**
 * @typedef {{DATABASE_URL?:string;DATABASE_USER?:string;DATABASE_PASSWORD?:string;NAUTILUS_AMBIENTE?:string;
 *  VERCEL_ENV?:string;VERCEL_GIT_COMMIT_REF?:string}} DbEnv
 */

/** Erro de configuração do banco com um código curto, que o /api/health mostra sem expor a mensagem.
 *  @param {string} message @param {'DB_CONFIG'|'DB_BLOCKED'} code */
function fail(message,code){
 return Object.assign(new Error(message),{code});
}

/** Valor da variável, tratando texto vazio como ausente. @param {string|undefined} v */
const value=v=>v===undefined||v.trim()===''?undefined:v;

/**
 * Monta o endereço de conexão.
 *
 * Com DATABASE_USER e DATABASE_PASSWORD, troca só o usuário e a senha de DATABASE_URL e mantém o servidor,
 * a porta, o banco e os parâmetros. É assim que o ramo de teste usa o próprio usuário e que a senha da
 * produção pode ser trocada sem reescrever o endereço inteiro. No pooler do Supabase o usuário vem como
 * "usuario.projeto": DATABASE_USER pode trazer só o nome do papel (o sufixo do projeto é mantido) ou o
 * nome completo, com ponto.
 *
 * Fora da produção da Vercel (prévias de ramos e o ramo de teste), sem usuário próprio, recusa conectar.
 * Isso é uma trava contra uso acidental do banco da produção pelo código do site, não uma barreira:
 * código de um ramo pode ler DATABASE_URL por conta própria. O que fecha o acesso de verdade é a senha
 * da produção não estar nas variáveis das prévias.
 *
 * Sem VERCEL_ENV (máquina local, testes, scripts) não há trava: o endereço informado é usado.
 *
 * @param {DbEnv} e
 * @returns {string}
 */
export function databaseUrl(e){
 const url=value(e.DATABASE_URL),user=value(e.DATABASE_USER)?.trim(),password=value(e.DATABASE_PASSWORD);
 if(!url)throw fail('DATABASE_URL não configurada.','DB_CONFIG');
 const isTest=e.NAUTILUS_AMBIENTE==='teste'||e.VERCEL_GIT_COMMIT_REF==='teste';
 const outsideProduction=!!e.VERCEL_ENV&&e.VERCEL_ENV!=='production';
 if(!user&&password)throw fail('DATABASE_PASSWORD definida sem o usuário (DATABASE_USER): a senha não seria usada.','DB_CONFIG');
 if(!user){
  if(isTest||outsideProduction)throw fail('Fora da produção sem usuário de banco próprio (DATABASE_USER): conexão recusada para não usar o banco da produção.','DB_BLOCKED');
  return url;
 }
 if(!password)throw fail('DATABASE_USER definido sem a senha (DATABASE_PASSWORD).','DB_CONFIG');
 if(password!==password.trim())throw fail('DATABASE_PASSWORD tem espaço ou quebra de linha nas pontas; confira o valor colado.','DB_CONFIG');
 /** @type {URL} */
 let u;
 try{u=new URL(url);}catch{throw fail('DATABASE_URL não é um endereço válido.','DB_CONFIG');}
 const current=decodeURIComponent(u.username),dot=current.indexOf('.');
 const fullUser=user.includes('.')||dot<=0?user:`${user}${current.slice(dot)}`;
 u.username=encodeURIComponent(fullUser);
 u.password=encodeURIComponent(password);
 return u.toString();
}
