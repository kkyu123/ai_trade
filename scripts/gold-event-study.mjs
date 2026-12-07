import { readFile, writeFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { GoldMacro as G } from '../dist/gold-macro-core.js';
import { createGoldMacroService } from '../worker/gold-macro-sync.js';
import { GOLD_EVENT_RULES as R, goldEventArchiveRows, goldEventClassify, goldEventKlineUrl, goldEventPrices, goldEventWindow } from '../dist/gold-event-study-core.js';

const now=Date.now(), start=Date.parse('2026-01-05T00:00:00Z');
const output=new URL('../dist/data/gold-event-study.json',import.meta.url);
const macro=JSON.parse(await readFile(new URL('../dist/data/gold-macro.json',import.meta.url),'utf8'));
const parser=createGoldMacroService(G).parse;
const pth={jobs:'https://www.bls.gov/schedule/2026/home.htm',cpi:'https://www.bls.gov/schedule/2026/home.htm'};
// U.S. agency publication times; this includes the shifted February 2026 release dates.
const releaseDays={
  jobs:[['2025-12','01-09'],['2026-01','02-11'],['2026-02','03-06'],['2026-03','04-03'],['2026-04','05-08'],
    ['2026-05','06-05'],['2026-06','07-02'],['2026-07','08-07'],['2026-08','09-04'],['2026-09','10-02'],['2026-10','11-06'],['2026-11','12-04']],
  cpi:[['2025-12','01-13'],['2026-01','02-13'],['2026-02','03-11'],['2026-03','04-10'],['2026-04','05-12'],
    ['2026-05','06-10'],['2026-06','07-14'],['2026-07','08-12'],['2026-08','09-11'],['2026-09','10-14'],['2026-10','11-10']]
};
const sources={
  fed:G.topics.fomc.calendar,bea:'https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics',
  treasury:'https://www.treasurydirect.gov/TA_WS/securities/auctioned?format=json',
  fiscal:'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query'
};
const vintageIds={jobs:['PAYEMS','net'],cpi:['CPIAUCSL','mom'],pce:['PCEPILFE','core-pce-mom']};
const normal=new Map();
const stored=await readFile(output,'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const priorRows=new Map(goldEventArchiveRows(stored).map(e=>[e.id,e]));
const num=x=>/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(x??'')?Number(x):null;
const round=x=>+x.toFixed(1);

async function get(url,format='text',limit=4_000_000) {
  if(!normal.has(url))normal.set(url,(async()=>{
    for(let attempt=0;attempt<2;attempt++){
      try{
        const r=await fetch(url,{signal:AbortSignal.timeout(8000),redirect:'error'});
        if((r.status===404||r.status===403)&&attempt===0)return null;
        if(r.status!==200||Number(r.headers.get('content-length'))>limit)continue;
        if(format==='binary'){
          const b=Buffer.from(await r.arrayBuffer());return b.length<=limit?b:null;
        }
        const b=await r.text();
        return b.length<=limit?format==='json'?JSON.parse(b):b:null;
      }catch{}
    }
    return null;
  })());
  return normal.get(url);
}
function oneZipCsv(file,expected) {
  if(!Buffer.isBuffer(file)||file.length<50)return null;
  let tail=file.length-22;
  while(tail>=0&&tail>=file.length-65_557&&file.readUInt32LE(tail)!==0x06054b50)tail--;
  if(tail<0||tail<file.length-65_557||file.readUInt16LE(tail+10)!==1)return null;
  const central=file.readUInt32LE(tail+16);
  if(central+46>tail||file.readUInt32LE(central)!==0x02014b50)return null;
  const method=file.readUInt16LE(central+10), compressed=file.readUInt32LE(central+20), plain=file.readUInt32LE(central+24);
  const len=file.readUInt16LE(central+28),offset=file.readUInt32LE(central+42);
  if(central+46+len>tail||file.toString('utf8',central+46,central+46+len)!==expected||plain>160_000||offset+30>central||file.readUInt32LE(offset)!==0x04034b50)return null;
  if(file.readUInt16LE(central+8)&1)return null;
  const entry=offset+30+file.readUInt16LE(offset+26)+file.readUInt16LE(offset+28);
  if(entry+compressed>central||!([0,8].includes(method)))return null;
  const bytes=method===8?inflateRawSync(file.subarray(entry,entry+compressed),{maxOutputLength:160_000}):file.subarray(entry,entry+compressed);
  return bytes.length===plain?bytes.toString('utf8'):null;
}
async function prices(at) {
  const day=at.slice(0,10), name=R.symbol+'-5m-'+day;
  const zipUrl='https://data.binance.vision/data/futures/um/daily/klines/'+R.symbol+'/5m/'+name+'.zip';
  const packed=await get(zipUrl,'binary',160_000);
  try{
    const csv=oneZipCsv(packed,name+'.csv');
    const made=csv&&goldEventPrices(csv.trim().split(/\r?\n/).map(l=>l.split(',')),at,now);
    if(made?.complete)return {price:made,priceSource:zipUrl};
  }catch{}
  const url=goldEventKlineUrl(at);
  const made=goldEventPrices(await get(url,'json',50_000),at,now);
  return made?.complete?{price:made,priceSource:url}:null;
}
async function vintage(e) {
  const [series,key]=vintageIds[e.kind], day=G.etDay(Date.parse(e.at)), prev=G.shiftMonth(e.period,-1), base=G.shiftMonth(e.period,-2);
  const params=new URLSearchParams({id:series,cosd:base+'-01',coed:e.period+'-01',vintage_date:day});
  const url='https://alfred.stlouisfed.org/graph/alfredgraph.csv?'+params;
  const csv=await get(url), [header,...lines]=String(csv??'').trim().split(/\r?\n/);
  if(header!=='observation_date,'+series+'_'+day.replace(/-/g,''))return {values:[],dataSource:url};
  const map=new Map(lines.flatMap(line=>{
    const [d,s]=line.split(','),v=num(s);
    return d&&/^\d{4}-\d{2}-01$/.test(d)&&v!==null?[[d.slice(0,7),v]]:[];
  }));
  const [x,y,z]=[e.period,prev,base].map(m=>map.get(m));
  const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&b>0?(e.kind==='jobs'?a-b:round(100*(a/b-1))):null;
  return {values:[{key,actual:diff(x,y),previous:diff(y,z)}],dataSource:url};
}
const reviewed=Object.entries(releaseDays).flatMap(([kind,list])=>list.map(([period,d])=>G.event({
  kind,period,at:G.etTimestamp('2026-'+d,'08:30'),calendar:pth[kind],
  releaseUrl:'https://www.bls.gov/news.release/archives/'+(kind==='jobs'?'empsit':'cpi')+'_'+d.replace('-','')+'2026.htm'
})));
const fedQ=get(sources.fed), beaQ=get(sources.bea), auctionQ=get(sources.treasury,'json');
const fiscalQ=get(sources.fiscal+'?'+new URLSearchParams({
  filter:'original_security_term:in:(10-Year,30-Year),inflation_index_security:eq:No,auction_date:gte:2025-12-01',
  fields:'auction_date,original_security_term,security_type,cusip,high_yield,bid_to_cover_ratio,closing_time_comp,inflation_index_security',
  sort:'-auction_date','page[size]':'80'
}),'json');
const [federal,bea,recent,fiscal]=await Promise.all([fedQ,beaQ,auctionQ,fiscalQ]);
const fed=parser.fedCalendar(federal??'');
const pce=parser.ics(bea??'','bea');
const auctionRows=new Map();
for(const row of [...parser.treasury(fiscal,true),...parser.treasury(recent)]){
  if(row.yield!==null&&row.cover>0)auctionRows.set(row.e.id,row);
}
const allAuctions=[...auctionRows.values()].sort((a,b)=>a.e.at.localeCompare(b.e.at));
const base=G.joinEvents(macro.events,[...reviewed,...fed,...pce,...allAuctions.map(x=>x.e)]);
const candidates=base.filter(e=>{
  const w=goldEventWindow(e.at);
  return w&&w.at>=start&&w.exit<=now;
});
for(const e of candidates)if(priorRows.get(e.id)?.at!==e.at)priorRows.delete(e.id);
const settled=new Array(candidates.length);
let tried=0;
async function collect(e) {
  const old=priorRows.get(e.id);
  if(old&&old.values.length&&old.values.every(x=>x.actual!==null&&x.previous!==null))return old;
  const priceQ=old?Promise.resolve({price:old.price,priceSource:old.priceSource}):prices(e.at);
  let data;
  if(vintageIds[e.kind])data=await vintage(e);
  else if(e.kind==='fomc'){
    const last=fed.filter(x=>x.period<e.period).at(-1);
    const [a,b]=await Promise.all([e.releaseUrl?get(e.releaseUrl):null,last?.releaseUrl?get(last.releaseUrl):null]);
    data={values:[{key:'fed-range',actual:parser.fedRange(a??''),previous:parser.fedRange(b??'')}],dataSource:e.releaseUrl};
  }else{
    const a=auctionRows.get(e.id),b=allAuctions.filter(x=>x.e.kind===e.kind&&x.e.period<e.period).at(-1);
    data={values:[{key:'high-yield',actual:a?.yield??null,previous:b?.yield??null},{key:'cover',actual:a?.cover??null,previous:b?.cover??null}],dataSource:a?.source??sources.treasury};
  }
  const p=await priceQ;
  if(!p)return old??null;
  const values=data.values.length?data.values:old?.values??[];
  const known=goldEventClassify(e.kind,values).side!==null;
  return {id:e.id,kind:e.kind,at:e.at,period:e.period,
    eligible:!e.kind.startsWith('auction')&&known&&e.timing!=='usual',
    timing:e.kind.startsWith('auction')?'auction-cutoff':vintageIds[e.kind]?'release-day-vintage':'official-statement',
    calendar:e.calendar,dataSource:data.dataSource,priceSource:p.priceSource,values,
    price:Object.fromEntries(['base','confirmed','entry','exit'].map(x=>[x,p.price[x]]))};
}
await Promise.all(Array.from({length:6},async()=>{
  for(;;){
    const i=tried++;
    if(i>=candidates.length)return;
    const e=candidates[i];
    try{settled[i]=await collect(e);}catch{settled[i]=priorRows.get(e.id)??null;}
  }
}));
const rows=[...new Map([...priorRows.values(),...settled.filter(Boolean)].map(e=>[e.id,e])).values()]
  .filter(e=>goldEventWindow(e.at)?.exit<=now).sort((a,b)=>a.at.localeCompare(b.at));
if(rows.length<20||rows.filter(x=>x.eligible).length<12)throw new Error('Insufficient verified source coverage; do not replace the existing archive.');
const coverage=Object.fromEntries(Object.keys(G.topics).map(k=>[k,{
  candidates:candidates.filter(x=>x.kind===k).length,withPrice:rows.filter(x=>x.kind===k).length,
  withComparableData:rows.filter(x=>x.kind===k&&goldEventClassify(k,x.values).side!==null).length,
  eligible:rows.filter(x=>x.kind===k&&x.eligible).length
}]));
const generated={version:1,ruleVersion:R.version,symbol:R.symbol,generatedAt:new Date(now).toISOString(),coverage,
  rows:rows.map(e=>({...e,price:Object.fromEntries(['base','confirmed','entry','exit'].map(x=>[x,e.price[x]]))}))};
await writeFile(output,JSON.stringify(generated,null,2)+'\n');
console.log(JSON.stringify({generatedAt:generated.generatedAt,samples:rows.length,coverage},null,2));
