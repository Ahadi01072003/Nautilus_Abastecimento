// Simulação dos documentos de equipamento: grava documentos.sql e documentos-remove.sql numa pasta.
// Uso: npx tsx scripts/sim/documentos-sim.ts --out <pasta> --today AAAA-MM-DD [--seed 20261208] [--skip-real <TAG,TAG,…|all>]
// Aplique por cima da carga da Manutenção (apply-01…NN), com a mesma semente e o mesmo --skip-real:
// psql <url> --single-transaction -v ON_ERROR_STOP=1 -f documentos.sql. Nunca na produção. Os arquivos gerados não entram no Git.
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseSkipReal,REAL_TESTE} from './manutencao-model';
import {documentsSql} from './documentos-sql';

function option(name:string,fallback?:string){
 const i=process.argv.indexOf(`--${name}`);
 if(i<0)return fallback;
 const v=process.argv[i+1];
 if(!v||v.startsWith('--'))throw new Error(`Informe o valor de --${name}.`);
 return v;
}

function main(){
 const out=option('out'),today=option('today'),seed=Number(option('seed','20261208')),skipRaw=option('skip-real');
 if(!out||!today)throw new Error('Uso: npx tsx scripts/sim/documentos-sim.ts --out <pasta> --today AAAA-MM-DD [--seed 20261208] [--skip-real <TAG,TAG,…|all>]');
 const skip=skipRaw?parseSkipReal(skipRaw,REAL_TESTE):[];
 const sql=documentsSql({today,seed,skip});
 mkdirSync(out,{recursive:true});
 const files:[string,string][]=[['documentos.sql',sql.apply],['documentos-remove.sql',sql.remove]];
 for(const [name,text] of files)writeFileSync(join(out,name),text);
 console.log(`Documentos simulados (semente ${seed}, hoje ${today}) gravados em ${out}:`);
 for(const [name,text] of files)console.log(`  ${name.padEnd(22)} ${(Buffer.byteLength(text,'utf8')/1024).toFixed(0).padStart(5)} KB`);
}

try{main();}catch(e){console.error((e as Error).message);process.exit(1);}
