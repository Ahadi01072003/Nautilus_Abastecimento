// Endereços do portal do cliente que a equipe divulga. `/cliente` é o endereço curto: o redirecionamento mora em
// next.config.ts (tests/portal-links.test.ts confere que os dois lados batem).
export const PORTAL_SHORT_PATH='/cliente';
export const PORTAL_LOGIN_PATH='/portal/entrar';
export const PORTAL_SIGNUP_PATH='/portal/cadastro';

export type PortalLink={id:'entrada'|'cadastro';label:string;hint:string;url:string};

/** Os links que o Comercial copia para o cliente, montados sobre o endereço em que o sistema está aberto. */
export function portalLinks(origin:string):PortalLink[]{
 const base=origin.trim().replace(/\/+$/,'');
 return [
  {id:'entrada',label:'Entrada do portal',hint:'Para entrar no portal ou, no primeiro acesso, cadastrar a empresa.',url:`${base}${PORTAL_SHORT_PATH}`},
  {id:'cadastro',label:'Cadastro de empresa nova',hint:'Abre direto o formulário. O cadastro fica em análise até o Comercial aprovar.',url:`${base}${PORTAL_SIGNUP_PATH}`},
 ];
}
