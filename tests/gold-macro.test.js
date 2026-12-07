import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GoldMacro as G } from '../dist/gold-macro-core.js';
import { createGoldMacroService } from '../worker/gold-macro-sync.js';

const service=createGoldMacroService(G);
const fixed=Date.parse('2026-12-08T17:58:00Z');
const iso=t=>new Date(t).toISOString();
const source='https://fred.stlouisfed.org/series/PAYEMS';
const e=G.event({kind:'jobs',period:'2026-11',at:'2026-12-04T13:30:00Z'});

test('北京时间倒计时处理纽约冬夏令时、跨日和非法日期',()=>{
  assert.equal(G.etTimestamp('2027-01-08','08:30'),'2027-01-08T13:30:00.000Z');
  assert.equal(G.etTimestamp('2027-04-02','08:30'),'2027-04-02T12:30:00.000Z');
  assert.equal(G.formatBj(G.etTimestamp('2026-12-09','14:00'),true),'2026-12-10 03:00');
  assert.equal(G.etTimestamp('2027-03-14','02:30'),null);
  assert.equal(G.etTimestamp('2027-02-30','08:30'),null);
  assert.equal(G.isInstant('2026-02-30T09:00:00Z'),false);
  assert.deepEqual(G.countdown('2026-12-08T18:00:00Z',fixed),[0,0,2,0]);
  assert.equal(G.countdown('2026-12-08T17:58:00Z',fixed),null);
});

test('官方日历解析：参考月份独立于发布日期；Fed 常规时刻不伪装为确认时刻',()=>{
  const input='BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Personal Income and Outlays\\, November 2026\r\nDTSTART:20261223T133000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';
  assert.equal(service.parse.ics(input,'bea')[0].period,'2026-11');
  assert.equal(service.parse.ics(input,'bea')[0].at,'2026-12-23T13:30:00.000Z');
  const table='<tr><td>December 2026</td><td>Jan. 08, 2027</td><td>08:30 AM</td></tr>';
  assert.equal(service.parse.blsCalendar(table,'jobs')[0].at,'2027-01-08T13:30:00.000Z');
  const fed='<h4>2027 FOMC Meetings</h4><div class="row fomc-meeting"><div class="fomc-meeting__month"><strong>March</strong></div><div class="fomc-meeting__date">16-17*</div></div>';
  const decision=service.parse.fedCalendar(fed)[0];
  assert.equal(decision.at,'2027-03-17T18:00:00.000Z');
  assert.equal(decision.timing,'usual');
  assert.equal(G.officialUrl('https://www.bls.gov.example.com/a'),null);
  assert.equal(G.officialUrl('https://evil.example@www.bls.gov/a'),null);
});

test('比较分别用同比百分点、基点或人数差，不把新增就业正负翻转当增长率',()=>{
  const pct=G.measure('a','CPI','percent',3.8,{period:'2026-09',value:3.4},{period:'2025-10',value:2.7});
  assert.deepEqual(G.compare(pct,pct.yearAgo),{value:1.1,unit:'pp',basis:null});
  const jobs=G.measure('a','非农','thousand',-6,{period:'2026-10',value:144},{period:'2025-11',value:29});
  assert.deepEqual(G.compare(jobs,jobs.yearAgo),{value:-35,unit:'thousand',basis:null});
  const f=G.measure('r','Fed','range',[4,4.25],{period:'2026-10-28',value:[3.75,4]});
  assert.deepEqual(G.compare(f,f.previous),{value:25,unit:'bp',basis:'目标区间'});
  const auction=G.measure('x','利率','auction-yield',5.111,{period:'2026-11-10',value:5.02});
  assert.equal(G.compare(auction,auction.previous).value,9.1);
  assert.equal(G.compare(G.measure('x','缺基数','percent',null),pct.previous),null);
});

test('区间、价格和缺值从原始公告或对应系列解析',()=>{
  assert.deepEqual(service.parse.fedRange('<h3>Federal Reserve issues FOMC statement</h3><p>The Committee decided to maintain the target range for the federal funds rate at 3-3/4 to 4 percent.</p>'),[3.75,4]);
  assert.deepEqual(service.parse.fedRange('<h3>Federal Reserve issues FOMC statement</h3><p>The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent.</p>'),[4,4.25]);
  assert.deepEqual(service.parse.fedRange('<h3>Federal Reserve issues FOMC statement</h3><p>Lower the target range for the federal funds rate by 1/4 percentage point to 4 to 4‑1/4 percent.</p>'),[4,4.25]);
  assert.deepEqual(service.parse.fedRange('<h1>FOMC statement</h1><p>Lower the target range for the federal funds rate by 25 basis points to 0 to 1/4 percent.</p>'),[0,.25]);
  assert.equal(service.parse.fedRange('<p>We prefer a target range for the federal funds rate at 3 to 4 percent.</p>'),null);
  const bea='<h1>News Release</h1><h1>Personal Income and Outlays, October 2026</h1><p>From the preceding month, the PCE price index for October fell 0.3 percent. Excluding food and energy, the PCE price index was unchanged.</p><p>From the same month one year ago, the PCE price index for October increased 3.8 percent. Excluding food and energy, the PCE price index increased 3.3 percent from one year ago.</p><h2>Personal Income and Related Measures</h2>';
  assert.deepEqual(service.parse.beaRelease(bea,'2026-10'),{headYoY:3.8,coreYoY:3.3,headMoM:-0.3,coreMoM:0});
  assert.equal(service.parse.beaRelease(bea,'2026-11'),null);
  const c=service.parse.fredCsv('observation_date,CPIAUCNS\n2025-10-01,.\n2026-10-01,337.511\n','CPIAUCNS');
  assert.equal(c.has('2025-10'),false);
  assert.equal(c.get('2026-10'),337.511);
});

test('FRED 回退只接受准确的当期月份，并保留已公布前值的统计口径',async()=>{
  const maps={
    PAYEMS:'2024-10-01,990\n2024-11-01,1000\n2025-10-01,1010\n2025-11-01,1020\n2026-09-01,1050\n2026-10-01,1070\n2026-11-01,1064',
    UNRATE:'2025-11-01,4.2\n2026-10-01,4.4\n2026-11-01,4.0'
  };
  const f=createGoldMacroService(G,{fetcher:async u=>{
    const id=new URL(u).searchParams.get('id');
    return maps[id]?new Response('observation_date,'+id+'\n'+maps[id]):new Response(null,{status:403});
  }});
  const before={version:1,calendarCheckedAt:iso(fixed),events:[e]};
  const snap=await f.sync(before,fixed);
  const m=snap.events[0].result.measures;
  assert.equal(m[0].actual,-6);
  assert.equal(m[0].previous.value,20);
  assert.equal(m[0].yearAgo.value,10);
  assert.equal(m[2].actual,4.3);
  assert.equal(snap.events[0].result.source,source);
  assert.equal(G.eventStatus(snap.events[0],fixed),'published');
});

test('拍卖按原始期限区分续发和 TIPS；到点空数据仍等待，官方结果到达后 R2 回读',async()=>{
  const at='2026-12-08T18:00:00.000Z';
  const event=G.event({kind:'auction10',period:'2026-12-08',at,timing:'bid-close',ref:'91282CRX1'});
  const row={
    securityType:'Note', originalSecurityTerm:'10-Year', securityTerm:'9-Year 11-Month', inflationProtected:'No',
    announcementDate:'2026-12-03T00:00:00', competitiveAuctionCloseDate:'2026-12-08T00:00:00',
    competitiveAuctionCloseTime:'01:00 PM',cusip:'91282CRX1', highYield:'',bidToCoverRatio:'',
  };
  assert.equal(service.parse.treasury([row,{...row,inflationProtected:'Yes'}]).length,1);
  const seed={version:1,calendarCheckedAt:iso(fixed),events:[event]};
  let now=fixed, stored=null, ready=false, revised=false, attempts=0;
  const handler=createGoldMacroService(G,{clock:()=>now,fetcher:async u=>{
    attempts++;
    if(u.includes('/auctioned'))return Response.json([{...row,highYield:ready?(revised?'5.211':'5.111'):'',bidToCoverRatio:ready?'2.36':''}]);
    if(u.includes('/announced'))return Response.json([row,{...row,competitiveAuctionCloseDate:'2026-11-10T00:00:00',highYield:'5.02',bidToCoverRatio:'2.4'}]);
    if(u.includes('/auctions_query'))return Response.json({data:[{security_type:'Note',original_security_term:'10-Year',inflation_index_security:'No',
      auction_date:'2025-12-10',closing_time_comp:'01:00 PM',cusip:'91282CPZ7',high_yield:'4.5',bid_to_cover_ratio:'2.5'}]});
    return new Response(null,{status:404});
  }});
  const bucket={async get(){return stored===null?null:{etag:'mock',json:async()=>structuredClone(stored)};},
    async put(key,value){assert.equal(key,'watch/gold-macro-v1.json');stored=JSON.parse(value);return {etag:'mock'};}};
  const req=new Request('https://site.example/api/gold-macro');
  const read=async()=>await (await handler.route(req,{bucket,seed})).json();
  assert.equal((await read()).origin,'live');
  assert.equal(attempts,0); // The first GET initializes storage, not an early publication.
  now+=3*60_000;
  assert.equal(G.eventStatus((await read()).events[0],now),'awaiting');
  const after=attempts;ready=true;
  assert.equal((await read()).events[0].result,null);
  assert.equal(attempts,after); // rate limit retries within a publication window
  now+=60_000;
  const announced=(await read()).events[0];
  assert.equal(announced.result.measures[0].actual,5.111);
  assert.equal(announced.result.measures[0].previous.value,5.02);
  assert.equal(announced.result.measures[0].yearAgo.value,4.5);
  assert.equal(announced.studyObservation.syncedAt,iso(now));
  assert.equal(announced.studyObservation.measures[0].actual,5.111);
  assert.deepEqual((await read()).events[0],stored.events[0]);
  revised=true;now+=25*60_000;
  const later=(await handler.sync(stored,now,true)).events.find(e=>e.id===event.id);
  assert.equal(later.result.measures[0].actual,5.211);
  assert.deepEqual(later.studyObservation,announced.studyObservation);
  const late=(await handler.sync(seed,now,true)).events.find(e=>e.id===event.id);
  assert.ok(late.result);
  assert.equal(late.studyObservation,undefined);
  assert.equal((await handler.route(new Request(req.url,{method:'POST'}),{bucket,seed})).status,405);
});

test('出厂快照保留可核验的正式日程和已公布结果，不给未来事件填数',()=>{
  const data=JSON.parse(readFileSync(new URL('../dist/data/gold-macro.json',import.meta.url),'utf8'));
  const now=Date.parse(data.checkedAt);
  assert.equal(data.version,1);
  assert.ok(data.events.some(e=>e.kind==='jobs'&&e.result));
  assert.ok(data.events.some(e=>e.kind==='fomc'&&e.result));
  assert.ok(data.events.every(e=>G.officialUrl(e.calendar)&&(!e.result||Date.parse(e.at)<=now)));
  assert.ok(data.events.some(e=>Date.parse(e.at)>now));
});
