// Simulação da Manutenção: grava os arquivos SQL da carga, da remoção e do espelho do teste numa pasta.
// Uso: npx tsx scripts/sim/manutencao-sim.ts --out <pasta> [--today 2026-12-08] [--seed 20261208] [--skip-real <TAG,TAG,…|all>]
// --skip-real deixa de fora reais que já têm horímetro registrado (o apply-01 recusa a carga e lista quais): eles ficam
// sem leituras, checklists, planos e corretivas simuladas, e um SIM- do mesmo tipo entra no lugar de cada um.
// Rode cada arquivo numa transação: psql <url> --single-transaction -v ON_ERROR_STOP=1 -f <arquivo>
// (mirror-teste.sql só em banco local; depois apply-01.sql…apply-NN.sql em ordem). Nunca na produção.
// Os arquivos gerados não entram no Git.
import {mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {buildSimulation,parseSkipReal,REAL_TESTE} from './manutencao-model';
import {toSql} from './manutencao-sql';

function option(name:string,fallback?:string){
 const i=process.argv.indexOf(`--${name}`);
 if(i<0)return fallback;
 const v=process.argv[i+1];
 if(!v||v.startsWith('--'))throw new Error(`Informe o valor de --${name}.`);
 return v;
}

function main(){
 const out=option('out'),today=option('today','2026-12-08')!,seed=Number(option('seed','20261208')),skipRaw=option('skip-real');
 if(!out)throw new Error('Uso: npx tsx scripts/sim/manutencao-sim.ts --out <pasta> [--today 2026-12-08] [--seed 20261208] [--skip-real <TAG,TAG,…|all>]');
 if(!Number.isSafeInteger(seed)||seed<0)throw new Error('--seed deve ser um número inteiro não negativo.');
 const skip=skipRaw?parseSkipReal(skipRaw,REAL_TESTE):[];
 const sim=buildSimulation({today,seed,real:REAL_TESTE,skip});
 const sql=toSql(sim);
 mkdirSync(out,{recursive:true});
 // Arquivos de carga de uma geração anterior (com mais partes) não podem sobrar na pasta.
 for(const f of readdirSync(out))if(/^apply-\d+\.sql$/.test(f))rmSync(join(out,f));
 const files:[string,string][]=[...sql.apply.map((s,i)=>[`apply-${String(i+1).padStart(2,'0')}.sql`,s] as [string,string]),['remove.sql',sql.remove],['mirror-teste.sql',sql.mirror]];
 for(const [name,text] of files)writeFileSync(join(out,name),text);
 const kb=(s:string)=>(Buffer.byteLength(s,'utf8')/1024).toLocaleString('pt-BR',{maximumFractionDigits:0});
 console.log(`Simulação (semente ${seed}, hoje ${today}${skip.length?`, sem os reais ${skip.join(', ')}`:''}) gravada em ${out}:`);
 for(const [name,text] of files)console.log(`  ${name.padEnd(17)} ${kb(text).padStart(6)} KB`);
 const corrective=sim.records.filter(r=>r.kind==='corretiva');
 console.log(`  ${sim.fleet.length} equipamentos (${sim.equipment.length} SIM-), ${sim.members.length} pessoas SIM, ${sim.instances.length} checklists, ${sim.answers.length} respostas, `
  +`${sim.readings.length} leituras, ${corrective.length} corretivas (${corrective.filter(r=>r.status==='em_andamento').length} abertas), ${sim.records.length-corrective.length} preventivas.`);
}

try{main();}catch(e){console.error((e as Error).message);process.exit(1);}
