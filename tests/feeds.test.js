import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY } from '../dist/engine.js';
import { btcClosedBars, fetchOnline, goldSampleBars, isQuoteStale, parseReference, QUOTE_REFRESH_MS, refreshDue } from '../dist/feeds.js';

const start=Date.UTC(2026,11,4,12,0,0), minute=60_000;

test('黄金与 BTC 参考价严格按各自口径，校验源时间并识别旧报价',()=>{
  const g=parseReference('gold-auto',{symbol:'XAU',currency:'USD',price:3780.1,updatedAt:new Date(start).toISOString()},start);
  const b=parseReference('btc-auto',[{p:'48123.40',T:start}],start);
  assert.deepEqual(g,{price:3780.1,time:start});
  assert.deepEqual(b,{price:48123.4,time:start});
  assert.equal(isQuoteStale(g,start+minute),false);
  assert.equal(isQuoteStale(g,start+minute*4),true);
  assert.throws(()=>parseReference('gold-auto',{symbol:'XAU',currency:'EUR',price:12,updatedAt:new Date(start).toISOString()},start),/异常/u);
  assert.throws(()=>parseReference('btc-auto',[{p:'12',T:start+300000}],start),/异常/u);
});

test('只用覆盖充分的闭合黄金采样棒；不补数据缺口',()=>{
  const points=[0,5,10,15,20,25,30,35,40,45,50,55,60,65,70,80,85,90,95].map((m,i)=>({t:(start+m*minute)/1000,p:100+i}));
  const result=goldSampleBars({symbol:'XAU',currency:'USD',points},start+96*minute);
  assert.deepEqual(result.bars.map(b=>[b.time,b.open,b.high,b.low,b.close]),[
    [start,100,105,100,105],[start+30*minute,106,111,106,111],
  ]);
  assert.throws(()=>goldSampleBars({symbol:'XAU',currency:'USD',points:points.slice(0,5)},start+96*minute),/区间不足/u);
});

test('BTC 日线丢掉尚未收盘的 K 线，拒绝不一致的时间窗',()=>{
  const d=Date.UTC(2026,11,4);
  const sample=[-2,-1,0].map(i=>{const t=d+i*DAY;return [t,'100','105','95','103','1',t+DAY-1];});
  assert.deepEqual(btcClosedBars(sample,start).bars.map(b=>b.time),[d-2*DAY,d-DAY]);
  assert.throws(()=>btcClosedBars([[d,'1','2','1','1','0',d+DAY]],start),/异常/u);
});

test('固定公开接口仅 GET、无凭证；轮询不早于设定间隔',async()=>{
  const r=await fetchOnline('gold-auto','quote',{
    now:()=>start,
    fetcher:async(url,opts)=>{
      assert.equal(url,'https://api.gold-api.com/price/XAU');
      assert.equal(opts.method,'GET');
      assert.equal(opts.credentials,'omit');
      return {ok:true,json:async()=>({symbol:'XAU',currency:'USD',price:3700,updatedAt:new Date(start).toISOString()})};
    },
  });
  assert.equal(r.price,3700);
  assert.equal(refreshDue(null,QUOTE_REFRESH_MS,start),true);
  assert.equal(refreshDue(start,QUOTE_REFRESH_MS,start+29999),false);
  assert.equal(refreshDue(start,QUOTE_REFRESH_MS,start+30000),true);
  await assert.rejects(fetchOnline('invalid','quote'),/未知/u);
});
