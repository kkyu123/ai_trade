import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkHealthQuote,healthBreadth,healthEvent,mergeHealthSnapshot,parseHealthChart,relativeHealthDay,HEALTH_UNIVERSE } from '../dist/healthcare-core.js';

const base=Date.parse('2026-12-06T04:30:00Z');
const company=symbol=>HEALTH_UNIVERSE.find(x=>x.symbol===symbol);
const quote=(symbol,session,dayPct)=>({symbol,session,dayPct,currency:'USD',close:100,periodPct:0,volumeRatio:1});
const example={date:'2026-12-05',symbols:['TEM'],type:'financing',material:true,title:'公司公布已完成融资',
  summary:'检查实际到账及稀释。',next:'对照新股数。',source:'https://investors.tempus.com/news/material-event'};

test('日线不使用当前未收盘的柱；使用交易所时区，支持供应商已确认的半日收盘',()=>{
  const timestamp=[Date.parse('2026-11-25T14:30:00Z')/1000,Date.parse('2026-11-26T14:30:00Z')/1000,Date.parse('2026-11-27T14:30:00Z')/1000];
  const market={meta:{symbol:'TEM',currency:'USD',dataGranularity:'1d',currentTradingPeriod:{regular:{start:timestamp[2],end:Date.parse('2026-11-27T18:00:00Z')/1000}}},
    timestamp,indicators:{quote:[{close:[100,110,121],volume:[10,12,13]}]}};
  const payload={chart:{result:[market]}};
  const early=parseHealthChart(payload,'TEM',Date.parse('2026-11-27T17:55:00Z'));
  assert.equal(early.session,'2026-11-26');
  assert.equal(early.dayPct,10);
  assert.equal(early.periodPct,null);
  assert.equal(parseHealthChart(payload,'TEM',Date.parse('2026-11-27T18:16:00Z')).session,'2026-11-27');
  assert.throws(()=>checkHealthQuote(quote('TEM','2026-11-27',5),Date.parse('2026-11-27T17:59:00Z')),/completed-session/u);
  assert.throws(()=>parseHealthChart(payload,'03696.HK',base),/daily chart/u);
});

test('相对强弱要求同日及有效行业基准，不因同日重跑重复触发',()=>{
  const previous={quotes:{TEM:quote('TEM','2026-12-03',0),XLV:quote('XLV','2026-12-03',0)},events:[]};
  const tem=quote('TEM','2026-12-04',7), ref=quote('XLV','2026-12-04',2);
  assert.equal(relativeHealthDay(company('TEM'),{TEM:tem,XLV:previous.quotes.XLV}),null);
  const incoming={quotes:[tem,ref],events:[healthEvent(example,base)],missing:[]};
  const first=mergeHealthSnapshot(previous,incoming,base);
  assert.deepEqual(first.moves,[{symbol:'TEM',session:'2026-12-04',dayPct:7,relative:5}]);
  assert.equal(first.materialEvents.length,1);
  const second=mergeHealthSnapshot(first.snapshot,incoming,base+1000);
  assert.equal(second.moves.length,0);assert.equal(second.newEvents.length,0);
  const degraded=mergeHealthSnapshot(first.snapshot,{quotes:[previous.quotes.TEM],events:[],missing:['XLV']},base+2000);
  assert.equal(degraded.snapshot.quotes.TEM.session,'2026-12-04');
  assert.deepEqual(healthBreadth(degraded.snapshot.quotes,degraded.snapshot.missing),{day:'2026-12-04',total:6,available:0,up:0,comparable:0,ahead:0});
});

test('公告只接受认可的一手链接，去掉转发跟踪参数；拒绝不实日期与非观察标的',()=>{
  const original=healthEvent(example,base);
  assert.deepEqual(healthEvent({...example,source:example.source+'?utm_source=feed#home'},base),original);
  assert.throws(()=>healthEvent({...example,source:'https://tempus.com.evil.invalid/news'},base),/primary-source/u);
  assert.throws(()=>healthEvent({...example,date:'2026-11-31'},base),/date/u);
  assert.throws(()=>healthEvent({...example,symbols:['XLV']},base),/symbols/u);
});

test('生成的 Worker 保留旧页面并支持私有快照写入与读回',async()=>{
  const main=fileURLToPath(new URL('../scripts/build-site-worker.mjs',import.meta.url));
  await promisify(execFile)(process.execPath,[main]);
  const {default:worker}=await import('../dist/server/index.js');
  const seed=JSON.parse(await readFile(new URL('../dist/data/healthcare.json',import.meta.url),'utf8'));
  const origin='https://research.invalid', send=(path,opts)=>worker.fetch(new Request(origin+path,opts),{BUCKET:bucket});
  let stored, writes=0;
  const bucket={async get(){return stored?{etag:String(writes),json:async()=>JSON.parse(stored)}:null;},
    async put(key,value,{onlyIf}){assert.equal(key,'watch/healthcare-v1.json');assert.ok(onlyIf);writes++;stored=value;return {};}};
  for(const path of ['/','/guide.html','/healthcare.html','/healthcare.js','/data/healthcare.json']) assert.equal((await send(path)).status,200,path);
  assert.equal((await send('/missing')).status,404);
  assert.equal((await (await send('/api/healthcare')).json()).origin,'seed');
  const preserve=Date.now;
  Date.now=()=>base;
  try {
    const body=JSON.stringify({events:[example],quotes:Object.values(seed.quotes)});
    const headers={'Content-Type':'application/json','X-AI-Trade-Job':'healthcare-watch'};
    assert.equal((await send('/api/healthcare',{method:'POST',headers:{...headers,Origin:origin},body})).status,403);
    const result=await send('/api/healthcare',{method:'POST',headers,body});
    assert.equal(result.status,200);
    const report=await result.json();
    assert.equal(report.quoteCount,HEALTH_UNIVERSE.length);
    assert.equal(report.newEvents,1);assert.equal(writes,1);
    const readback=await (await send('/api/healthcare')).json();
    assert.equal(readback.origin,'online');assert.equal(readback.checkedAt,report.checkedAt);
    assert.equal(readback.events[0].source,example.source);
  } finally { Date.now=preserve; }
});
