import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {AppError,email} from './domain';
import {env} from './db';

/** IMO: 7 dígitos; o último é a soma dos 6 primeiros ponderados por 7..2, módulo 10. */
export function imo(value:unknown):string{
 const bad='IMO inválido: confira os 7 dígitos.';
 const s=String(value??'').trim().replace(/^imo\s*/i,'');
 if(!/^\d{7}$/.test(s))throw new AppError(bad);
 const sum=[...s.slice(0,6)].reduce((a,d,i)=>a+Number(d)*(7-i),0);
 if(sum%10!==Number(s[6]))throw new AppError(bad);
 return s;
}
export function mmsi(value:unknown):string|null{
 const s=String(value??'').trim();
 if(!s)return null;
 if(!/^\d{9}$/.test(s))throw new AppError('MMSI deve ter 9 dígitos.');
 return s;
}
export function meters(value:unknown,label:string,max:number):number{
 const msg=`${label}: informe um valor maior que 0 e até ${max} m, com até 2 casas.`;
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>max)throw new AppError(msg);
 if(Math.abs(value*100-Math.round(value*100))>1e-7)throw new AppError(msg);
 return value;
}

const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf:Buffer){
 let bits=0,acc=0,out='';
 for(const b of buf){acc=(acc<<8)|b;bits+=8;while(bits>=5){out+=B32[(acc>>>(bits-5))&31];bits-=5}acc&=(1<<bits)-1}
 if(bits>0)out+=B32[(acc<<(5-bits))&31];
 return out;
}
function base32Decode(s:string){
 let bits=0,acc=0;const out:number[]=[];
 for(const c of s.replace(/=+$/,'').toUpperCase()){
  const v=B32.indexOf(c);if(v<0)throw new AppError('Segredo do autenticador inválido.');
  acc=(acc<<5)|v;bits+=5;if(bits>=8){out.push((acc>>>(bits-8))&255);bits-=8}acc&=(1<<bits)-1;
 }
 return Buffer.from(out);
}

export const totpSecret=()=>base32Encode(crypto.randomBytes(20));
export function totpCode(secret:string,step:number):string{
 const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(step));
 const h=crypto.createHmac('sha1',base32Decode(secret)).update(msg).digest();
 const o=h[h.length-1]&15;
 const n=((h[o]&0x7f)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3];
 return String(n%1_000_000).padStart(6,'0');
}
const same=(a:string,b:string)=>a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function totpVerify(secret:string,code:string,nowMs:number,lastStep:number|null):number|null{
 const step=Math.floor(nowMs/30000),given=String(code??'').trim();
 if(!/^\d{6}$/.test(given))return null;
 for(const s of [step-1,step,step+1]){
  if(lastStep!==null&&s<=lastStep)continue;
  if(same(totpCode(secret,s),given))return s;
 }
 return null;
}
export function otpauthUri(secret:string,mail:string):string{
 return `otpauth://totp/Nautilus%20OceanPact:${mail}?secret=${secret}&issuer=Nautilus%20OceanPact&digits=6&period=30`;
}
export const totpQrSvg=(uri:string):Promise<string>=>QRCode.toString(uri,{type:'svg',margin:1});

const DEV_KEY=crypto.createHash('sha256').update('nautilus-portal-totp-dev-key').digest();
function sealKey():Buffer{
 const raw=env().PORTAL_TOTP_KEY;
 if(!raw){
  if(process.env.NODE_ENV==='production')throw new AppError('Chave do autenticador não configurada no servidor.',500);
  return DEV_KEY;
 }
 const key=Buffer.from(raw,'base64');
 if(key.length!==32)throw new AppError('Chave do autenticador não configurada no servidor.',500);
 return key;
}
const b64=(b:Buffer)=>b.toString('base64url');
export function sealSecret(plain:string):string{
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',sealKey(),iv,{authTagLength:16});
 const ct=Buffer.concat([c.update(plain,'utf8'),c.final()]);
 return `v1.${b64(iv)}.${b64(c.getAuthTag())}.${b64(ct)}`;
}
export function openSecret(sealed:string):string{
 const [v,iv,tag,ct,...rest]=String(sealed).split('.');
 if(v!=='v1'||!iv||!tag||!ct||rest.length)throw new AppError('Segredo do autenticador ilegível.',500);
 const d=crypto.createDecipheriv('aes-256-gcm',sealKey(),Buffer.from(iv,'base64url'),{authTagLength:16});
 d.setAuthTag(Buffer.from(tag,'base64url'));
 return Buffer.concat([d.update(Buffer.from(ct,'base64url')),d.final()]).toString('utf8');
}

export const newCode=()=>String(crypto.randomInt(0,1_000_000)).padStart(6,'0');
export const hashCode=(code:string,salt:string)=>crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
export function maskEmail(mail:string):string{
 const at=mail.lastIndexOf('@');
 return `${mail.slice(0,Math.min(2,at))}***${mail.slice(at)}`;
}
export const normalizeEmail=(value:unknown):string=>email(String(value??'').trim().toLowerCase());
