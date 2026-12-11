// Endereços do portal do cliente que a equipe divulga. `/cliente` é o endereço curto: o redirecionamento mora em
// next.config.ts (tests/portal-links.test.ts confere que os dois lados batem).
export const PORTAL_SHORT_PATH='/cliente';
export const PORTAL_HOME_PATH='/portal';
export const PORTAL_LOGIN_PATH='/portal/entrar';
export const PORTAL_SIGNUP_PATH='/portal/cadastro';

export type PortalLink={id:'entrada'|'cadastro';label:string;url:string};

/** Os links que o Comercial copia para o cliente, montados sobre o endereço oficial do sistema (APP_URL) ou, sem ele, o da tela. */
export function portalLinks(origin:string):PortalLink[]{
 const base=origin.trim().replace(/\/+$/,'');
 return [
  {id:'entrada',label:'Link do portal',url:`${base}${PORTAL_SHORT_PATH}`},
  {id:'cadastro',label:'Link do cadastro',url:`${base}${PORTAL_SIGNUP_PATH}`},
 ];
}
