import assert from 'node:assert/strict';
import {test} from 'node:test';
import {HOUR,equityActivity,equitiesWidgetURL} from '../dist/market-watch.js';
import {FEEDS,fetchOnline,parseReference,xauPerpClosedBars} from '../dist/feeds.js';
import {scanFeeds} from '../scripts/market-scan.mjs';

const head=Date.UTC(2026,11,4,9);
const candle=(t,p=3780,high=p+2,low=p-2,taker='55')=>[t,String(p),String(high),String(low),String(p),'100',t+HOUR-1,'0',1,taker];
const data=(p=3820)=>[...Array.from({length:24},(_,i)=>candle(head+i*HOUR)),
  candle(head+24*HOUR,p),candle(head+25*HOUR,3700)];
const now=head+25*HOUR+300_000;

test('永续只使用已收盘小时；主动买占比、连续 24 小时区间和小时异动可以复算',()=>{
  assert.equal(Object.keys(FEEDS)[0],'gold-perp');
  const x=xauPerpClosedBars(data(),now);
  assert.equal(x.bars.length,25);
  assert.equal(x.activity.close,3820);
  assert.equal(x.activity.high,3782);
  assert.equal(x.activity.low,3778);
  assert.equal(x.activity.buyPct,55);
  assert.deepEqual(x.activity.signals,['hour-up','range-up']);
  assert.equal(xauPerpClosedBars(data(3740),now).activity.signals.join(','),'hour-down,range-down');
  assert.deepEqual(xauPerpClosedBars(data().slice(0,-1),now+HOUR).activity.signals,[]);
  const gap=xauPerpClosedBars(data().filter((_,i)=>i!==12),now);
  assert.equal(gap.activity.high,null);
  assert.deepEqual(gap.activity.signals,['hour-up']);
});

test('校验永续价格来源、资金费和成交量；不允许错误标的或权重',async()=>{
  assert.throws(()=>xauPerpClosedBars([candle(head),candle(head+HOUR,3780,3782,3778,'101')],now),/异常/u);
  assert.throws(()=>parseReference('gold-perp',{symbol:'XAUTUSDT',markPrice:'3780',time:now},now),/异常/u);
  const q=await fetchOnline('gold-perp','quote',{now:()=>now,fetcher:async(url,opts)=>{
    assert.match(url,/^https:\/\/fapi\.binance\.com\/.*symbol=XAUUSDT$/u);
    assert.equal(opts.credentials,'omit');
    return {ok:true,json:async()=>({symbol:'XAUUSDT',markPrice:'3801.12',indexPrice:'3799',time:now-1000,lastFundingRate:'0.0001'})};
  }});
  assert.deepEqual(q,{price:3801.12,index:3799,funding:.0001,time:now-1000});
});

const regular=Date.UTC(2026,11,4,14,30), close=regular+6.5*HOUR, step=300_000;
function stocks(at=regular+13*step+1000) {
  const times=[regular-86_400_000+6.5*HOUR,...Array.from({length:13},(_,i)=>regular+i*step)];
  return {chart:{result:[{meta:{symbol:'NVDA',currency:'USD',regularMarketPrice:105,regularMarketTime:Math.floor(at/1000),
    regularMarketChangePercent:5,currentTradingPeriod:{regular:{start:regular/1000,end:close/1000}}},
    timestamp:times.map(t=>t/1000),indicators:{quote:[{close:[100,...Array.from({length:12},()=>100),103]}]}}]}};
}

test('美股只对新鲜的常规盘及已确认的刚收盘数据告警，周末不重复告警',()=>{
  const t=regular+13*step+1000;
  const x=equityActivity(stocks(t),'NVDA',t);
  assert.equal(x.session,'regular');
  assert.equal(x.dayPct,5);
  assert.ok(Math.abs(x.hourPct-3)<1e-10);
  assert.deepEqual(x.flags,['hour-up','day-up']);
  const stale=equityActivity(stocks(t),'NVDA',t+30*60_000);
  assert.deepEqual(stale.flags,[]);
  const weekend=equityActivity(stocks(close),'NVDA',close+18*HOUR);
  assert.equal(weekend.session,'closed');
  assert.deepEqual(weekend.flags,[]);
  const recentlyClosed=equityActivity(stocks(close),'NVDA',close+5*60_000);
  assert.equal(recentlyClosed.session,'recent-close');
  assert.deepEqual(recentlyClosed.flags,['day-up']);
});

test('取数失败单独留档、过小时边界不误报；AI 看板使用隔离的固定来源',()=>{
  const scan=scanFeeds({'XAUUSDT:hours':{body:JSON.stringify(data()),requestedAt:now},NVDA:{error:'HTTP 429'}},now+HOUR);
  assert.deepEqual(scan.gold.activity.signals,[]);
  assert.equal(scan.gold.activity.fresh,false);
  assert.deepEqual(scan.equities[0],{symbol:'NVDA',group:'AI 龙头',error:'HTTP 429'});
  const frame=new URL(equitiesWidgetURL());
  assert.equal(frame.host,'www.tradingview-widget.com');
  assert.deepEqual(JSON.parse(decodeURIComponent(frame.hash.slice(1))).symbolsGroups.flatMap(g=>g.symbols.map(s=>s.name)),
    ['NASDAQ:NVDA','NASDAQ:AMD','NASDAQ:AVGO','NASDAQ:GOOGL','NASDAQ:SOXX']);
});
