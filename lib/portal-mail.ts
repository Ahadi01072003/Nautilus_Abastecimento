import {env} from './db';
import {emailSetup,sendResendEmail} from './resend';

/** Envio de e-mails do portal (código de acesso, convite, recuperação de senha). */
export type PortalMailer={available():boolean;send(to:string,subject:string,body:string,key:string):Promise<void>};

const resendMailer:PortalMailer={
 available:()=>env().EMAIL_ENABLED==='true'&&emailSetup().ready,
 send:async(to,subject,body,key)=>{await sendResendEmail(to,subject,body,key);},
};
let override:PortalMailer|null=null;

export const portalMailer=():PortalMailer=>override||resendMailer;
/** Usado somente pelos testes automatizados. */
export function setPortalMailer(m:PortalMailer|null){override=m;}
