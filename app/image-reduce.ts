// Redução de imagem antes do envio de documentos: foto de celular passa fácil de 4 MB; PDF não se reduz aqui.
const LIMIT=4*1024*1024;

/** Cabe em `max` no lado maior, mantendo a proporção; nunca amplia. */
export function fitWithin(w:number,h:number,max:number):{w:number;h:number}{
 const big=Math.max(w,h);
 if(big<=max)return {w,h};
 const k=max/big;
 return {w:Math.max(1,Math.round(w*k)),h:Math.max(1,Math.round(h*k))};
}

async function jpeg(file:File,max:number,quality:number):Promise<Blob|null>{
 const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});
 try{
  const {w,h}=fitWithin(bmp.width,bmp.height,max);
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');
  if(!ctx)return null;
  // PNG com transparência vira JPEG: o fundo branco evita o preto.
  ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(bmp,0,0,w,h);
  return await new Promise<Blob|null>(ok=>canvas.toBlob(ok,'image/jpeg',quality));
 }finally{bmp.close()}
}

/** Até o limite, o próprio arquivo. JPG/PNG acima: reduz (2400 px, 0,82; depois 1800 px, 0,7). Senão, erro com a mensagem para a pessoa. */
export async function prepareUpload(file:File,limit=LIMIT):Promise<Blob>{
 if(file.size<=limit)return file;
 if(!/^image\/(jpeg|png)$/.test(file.type))throw new Error(file.type==='application/pdf'?'PDF acima de 4 MB: reduza o arquivo antes de enviar.':'Arquivo acima de 4 MB.');
 for(const [max,quality] of [[2400,0.82],[1800,0.7]] as const){
  let out:Blob|null=null;
  try{out=await jpeg(file,max,quality)}catch{out=null}
  if(out&&out.size<=limit)return out;
 }
 throw new Error('Imagem acima de 4 MB mesmo reduzida.');
}
