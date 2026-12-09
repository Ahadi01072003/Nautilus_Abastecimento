// Notificações: leitura do padrão de tipos por perfil. Folha (só db, permissions e alert-types), para registry
// poder importá-la sem ciclo com alert-config (que importa registry por causa de `audit`).
import {db} from './db';
import {profiles,type Profile} from './permissions';
import {effectiveTypes,type AlertType} from './alert-types';

/** Padrão de tipos de cada perfil (sem perfil gravado = nada) e quantos ativos o seguem (`alert_types` nulo). Sem checagem de acesso: quem chama decide. */
export async function readProfileDefaults(){
 const defaults=Object.fromEntries(profiles.map(p=>[p,[] as AlertType[]])) as Record<Profile,AlertType[]>;
 const followers=Object.fromEntries(profiles.map(p=>[p,0])) as Record<Profile,number>;
 for(const d of await db().all<{profile:Profile;types:string[]}>('SELECT profile,types FROM alert_profile_defaults'))if(d.profile in defaults)defaults[d.profile]=effectiveTypes(d.types,[]);
 for(const f of await db().all<{profile:Profile;n:number}>('SELECT profile,count(*)::int n FROM members WHERE active=1 AND alert_types IS NULL GROUP BY profile'))if(f.profile in followers)followers[f.profile]=f.n;
 return {defaults,followers};
}
