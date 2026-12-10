// Notificações: padrão de tipos de cada perfil, só para a Gestão (alert-defaults.ts tem a leitura sem checagem).
// Fica fora de alerts.ts, que não pode importar registry: os módulos de domínio importam alerts (emitAlert).
import {AppError} from './domain';
import {db,type Row} from './db';
import {requireProfile,profiles,type Member,type Profile} from './permissions';
import {audit} from './registry';
import {cleanTypes} from './alert-types';
import {readProfileDefaults} from './alert-defaults';

/** Só a Gestão. */
export async function profileDefaults(a:Member){requireProfile(a,['manager']);return readProfileDefaults();}
/** Só a Gestão: grava o padrão do perfil; quem não foi personalizado acompanha na próxima emissão. */
export async function saveProfileDefaults(a:Member,body:Row):Promise<{ok:true}>{
 requireProfile(a,['manager']);
 if(!profiles.includes(body.profile))throw new AppError('Perfil inválido.');
 const profile=body.profile as Profile,types=cleanTypes(body.types);
 if(!types)throw new AppError('Tipo de notificação inválido.');
 await db().tx(async tx=>{
  const old=await tx.first<{types:string[]}>('SELECT types FROM alert_profile_defaults WHERE profile=? FOR UPDATE',profile);
  await tx.run('INSERT INTO alert_profile_defaults(profile,types,updated_at,updated_by) VALUES(?,?::text[],?,?) ON CONFLICT (profile) DO UPDATE SET types=EXCLUDED.types,updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by',profile,types,new Date().toISOString(),a.id);
  await audit(tx,a,'Notificações do perfil atualizadas',profile,{profile,before:old?.types??[],after:types});
 });
 return {ok:true};
}
