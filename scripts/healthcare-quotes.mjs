import { readFile,writeFile } from 'node:fs/promises';
import { HEALTH_UNIVERSE,mergeHealthSnapshot,parseHealthChart } from '../dist/healthcare-core.js';

if(process.argv.slice(2).some(a=>a!=='--seed')) throw new Error('Usage: healthcare-quotes.mjs [--seed]');
const chunks=[];
for await(const chunk of process.stdin) chunks.push(chunk);
const raw=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/u,'')), now=Date.now();
const quotes=[], missing=[];
for(const {symbol} of HEALTH_UNIVERSE) {
  try { quotes.push(parseHealthChart(raw[symbol],symbol,now)); }
  catch { missing.push(symbol); }
}
if(process.argv.includes('--seed')) {
  if(!quotes.length) throw new Error('No completed-session quotes available; seed left unchanged');
  const path=new URL('../dist/data/healthcare.json',import.meta.url);
  const prev=JSON.parse(await readFile(path,'utf8'));
  const {snapshot}=mergeHealthSnapshot(prev,{quotes,events:[],missing},now);
  await writeFile(path,JSON.stringify(snapshot,null,2)+'\n','utf8');
}
console.log(JSON.stringify({checkedAt:new Date(now).toISOString(),quotes,missing},null,2));
