import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises';
import { extname } from 'node:path';

const files=new URL('../dist/',import.meta.url);
const manifest=new URL('../.openai/hosting.json',import.meta.url);
const config=JSON.parse(await readFile(manifest,'utf8'));
if(config.static||config.r2!=='BUCKET') throw new Error('Site worker requires the BUCKET binding');
const source=await readFile(new URL('../worker/healthcare-worker.js',import.meta.url),'utf8');
const core=await readFile(new URL('healthcare-core.js',files),'utf8');
const seed=JSON.parse(await readFile(new URL('data/healthcare.json',files),'utf8'));
const assets={};
for(const entry of await readdir(files,{withFileTypes:true})) {
  if(entry.isFile()&&['.html','.css','.js','.svg'].includes(extname(entry.name))) assets['/'+entry.name]=await readFile(new URL(entry.name,files),'utf8');
}
assets['/data/healthcare.json']=JSON.stringify(seed);
if(!assets['/index.html']||!assets['/healthcare.html']) throw new Error('Required site pages are missing');
await mkdir(new URL('server/',files),{recursive:true});
await mkdir(new URL('.openai/',files),{recursive:true});
await writeFile(new URL('.openai/hosting.json',files),JSON.stringify(config,null,2)+'\n');
await writeFile(new URL('server/index.js',files),core+'\nconst SITE_ASSETS = '+JSON.stringify(assets)+';\nconst HEALTH_SEED = '+JSON.stringify(seed)+';\n'+source);
