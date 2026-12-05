import { xauPerpClosedBars, parseReference, isQuoteStale } from '../dist/feeds.js';
import { AI_WATCH, HOUR, WATCH_RULES, equityActivity } from '../dist/market-watch.js';
import { pathToFileURL } from 'node:url';

function readFeed(reader, key, decode) {
  try {
    const r=reader[key];
    if(!r||r.error) return {error:r?.error??'missing response'};
    if(!Number.isSafeInteger(r.requestedAt)||typeof r.body!=='string') return {error:'invalid response metadata'};
    return decode(JSON.parse(r.body),r.requestedAt);
  } catch(e) {
    return {error:e.message};
  }
}

export function scanFeeds(raw, now=Date.now()) {
  const activity=readFeed(raw,'XAUUSDT:hours',(b,t)=>xauPerpClosedBars(b,t).activity);
  if(!activity.error&&activity.end!==Math.floor(now/HOUR)*HOUR) {
    activity.fresh=false;
    activity.signals=[];
  }
  const mark=readFeed(raw,'XAUUSDT:mark',(b,t)=>parseReference('gold-perp',b,t));
  if(!mark.error) mark.stale=isQuoteStale(mark,now);
  const equities=AI_WATCH.map(x=>({symbol:x.symbol,group:x.group,...readFeed(raw,x.symbol,(b,t)=>equityActivity(b,x.symbol,t))}));
  return {checkedAt:new Date(now).toISOString(),timezone:'Asia/Shanghai',rules:WATCH_RULES,gold:{activity,mark},equities};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const chunks=[];
  for await(const c of process.stdin) chunks.push(c);
  const payload=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/u,''));
  console.log(JSON.stringify(scanFeeds(payload),null,2));
}
