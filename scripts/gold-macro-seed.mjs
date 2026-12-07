import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { GoldMacro } from '../dist/gold-macro-core.js';
import { createGoldMacroService } from '../worker/gold-macro-sync.js';

// Checked against BLS's two "Schedule of Releases" pages on 2026-12-08 Beijing.
// The public BLS HTML/ICS service can deny software clients; keep the dated official list as a fallback.
const blsSchedules={
  jobs:[
    ['2026-10','2026-11-06'],['2026-11','2026-12-04'],['2026-12','2027-01-08'],
    ['2027-01','2027-02-05'],['2027-02','2027-03-05'],['2027-03','2027-04-02'],['2027-04','2027-05-07'],
    ['2027-05','2027-06-04'],['2027-06','2027-07-02'],['2027-07','2027-08-06'],['2027-08','2027-09-03'],
    ['2027-09','2027-10-08'],['2027-10','2027-11-05'],['2027-11','2027-12-03']
  ],
  cpi:[
    ['2026-10','2026-11-10'],['2026-11','2026-12-10'],['2026-12','2027-01-13'],
    ['2027-01','2027-02-11'],['2027-02','2027-03-10'],['2027-03','2027-04-13'],['2027-04','2027-05-12'],
    ['2027-05','2027-06-10'],['2027-06','2027-07-14'],['2027-07','2027-08-11'],['2027-08','2027-09-14'],
    ['2027-09','2027-10-14'],['2027-10','2027-11-10'],['2027-11','2027-12-10']
  ]
};
const fallback=Object.entries(blsSchedules).flatMap(([kind,list])=>list.map(([period,d])=>GoldMacro.event({
  kind,period,at:GoldMacro.etTimestamp(d,'08:30'),
})));
const path=new URL('../dist/data/gold-macro.json',import.meta.url);
let previous={version:1,timezone:'Asia/Shanghai',events:[]};
try { previous=JSON.parse(await readFile(path,'utf8')); } catch(e) { if(e.code!=='ENOENT')throw e; }
const seeded={
  ...previous,version:1,seedSourceAsOf:'2026-12-08',
  // A recent authoritative sync (or subsequently amended date) takes priority over the built-in list.
  events:GoldMacro.joinEvents(fallback,previous.events),
};
const snapshot=await createGoldMacroService(GoldMacro).sync(seeded,Date.now(),true);
if(!snapshot.events.some(e=>e.result)) throw new Error('The official sources returned no verified releases; keep the current snapshot.');
await mkdir(new URL('../dist/data/',import.meta.url),{recursive:true});
await writeFile(path,JSON.stringify(snapshot,null,2)+'\n','utf8');
console.log(JSON.stringify({checkedAt:snapshot.checkedAt,events:snapshot.events.length,published:snapshot.events.filter(e=>e.result).length,
  next:snapshot.events.filter(e=>Date.parse(e.at)>Date.now()).slice(0,7).map(({kind,at})=>({kind,beijing:GoldMacro.formatBj(at,true)})),
  calendarHealth:snapshot.calendarHealth},null,2));
