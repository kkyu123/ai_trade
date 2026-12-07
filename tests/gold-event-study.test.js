import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GOLD_EVENT_RULES as R, goldEventArchiveRows, goldEventAssess, goldEventClassify, goldEventHistory, goldEventKlineUrl, goldEventPrices, goldEventValues, goldEventWindow } from '../dist/gold-event-study-core.js';

const at='2026-12-04T13:30:00.000Z', minute=60_000, day=86_400_000, w=goldEventWindow(at);
const vals=(actual,previous=0,key='net')=>[{key,actual,previous}];
const price=(side=1,ret=.6)=>({base:100,confirmed:100+side*.2,latest:100+side*.2,first15Pct:side*.2,holdPct:side*ret,complete:true});
const comparable=(i,side=1,ret=.6)=>({id:'sample:'+i,kind:'jobs',at:w.at-(i+1)*day,values:vals(-side*100),eligible:true,price:price(side,ret)});
const event={kind:'jobs',at,eligible:true};
const signal=(overrides={})=>goldEventAssess({event,values:vals(-100),price:price(),archive:Array.from({length:5},(_,i)=>comparable(i)),
  now:w.confirm,knownAt:w.at+2*minute,...overrides});
const candles=Array.from({length:17},(_,i)=>{
  const openTime=w.pre+i*R.barMs, open=100+i/10, close=i===0?100:100+(i+1)/10;
  return [openTime,String(open),String(close+.1),String(open-.15),String(close),'0',openTime+R.barMs-1];
});

test('价格锚定 5 分钟整点，排除未收盘、重复、缺段和异常成交 OHLC',()=>{
  assert.equal(goldEventWindow(w.at+1),null);
  assert.equal(goldEventKlineUrl(at,w.confirm-1),null);
  const url=new URL(goldEventKlineUrl(at,w.confirm));
  assert.equal(url.searchParams.get('limit'),'4');
  assert.equal(url.searchParams.get('endTime'),String(w.confirm-1));
  assert.equal(goldEventPrices(candles,at,w.confirm-1),null);
  const first=goldEventPrices(candles,at,w.confirm);
  assert.equal(first.first15Pct,.4);
  assert.equal(first.entry,null);
  assert.equal(first.holdPct,null);
  assert.equal(first.latest,100.4);
  const full=goldEventPrices(candles,at,w.exit);
  assert.equal(full.entry,100.5);
  assert.equal(full.exit,101.7);
  assert.equal(full.holdPct,1.19403);
  assert.equal(goldEventPrices(candles.filter((_,i)=>i!==1),at,w.exit),null);
  assert.equal(goldEventPrices(candles.filter((_,i)=>i!==7),at,w.exit).complete,false);
  assert.equal(goldEventPrices([...candles,candles[0]],at,w.exit),null);
  const bad=candles.map(x=>[...x]);bad[1][2]='99';
  assert.equal(goldEventPrices(bad,at,w.confirm),null);
});

test('宏观变化使用一致的上期口径，债券两项指标需同时确认',()=>{
  const jobs=goldEventValues('jobs',{measures:[{key:'unemployment',actual:4}, {key:'net',actual:-6,previous:{value:144}}]});
  assert.deepEqual(goldEventClassify('jobs',jobs),{side:1,delta:-150,reason:'aligned'});
  assert.equal(goldEventClassify('jobs',vals(49)).side,0);
  assert.equal(goldEventClassify('jobs',vals(50)).side,-1);
  assert.equal(goldEventClassify('jobs',vals(null)).side,null);
  assert.equal(goldEventClassify('cpi',vals(.3,.2,'mom')).side,-1);
  assert.equal(goldEventClassify('pce',vals(.1,.2,'core-pce-mom')).side,1);
  assert.equal(goldEventClassify('fomc',vals([3.75,4],[4,4.25],'fed-range')).delta,-25);
  assert.equal(goldEventClassify('fomc',vals(4,4.25,'fed-range')).side,null);
  assert.equal(goldEventClassify('auction10',[...vals(4.20,4.24,'high-yield'),...vals(2.55,2.5,'cover')]).side,1);
  assert.equal(goldEventClassify('auction10',[...vals(4.20,4.24,'high-yield'),...vals(2.42,2.5,'cover')]).side,0);
});

test('窗口内才允许方向，等待数据或完成 K 线，窗口外只做复盘',()=>{
  assert.equal(signal({now:w.at-1}).reason,'before-release');
  assert.equal(signal({knownAt:null}).reason,'awaiting-data');
  assert.equal(signal({now:w.confirm-1}).reason,'awaiting-close');
  assert.equal(signal({price:null}).reason,'quotes-missing');
  assert.equal(signal({price:price(-1)}).reason,'not-confirmed');
  assert.equal(signal().side,1);
  assert.equal(signal({values:vals(100),price:price(-1),archive:Array.from({length:5},(_,i)=>comparable(i,-1))}).side,-1);
  assert.equal(signal({now:w.entry,knownAt:w.entry}).reason,'late-data');
  assert.equal(signal({now:w.entry}).reason,'expired');
  assert.equal(signal({now:w.exit,retrospective:true,event:{...event,eligible:false}}).reason,'reference-only');
  const replay=signal({now:w.exit,retrospective:true,price:{...price(),latest:98}});
  assert.equal(replay.retrospective,true);
  assert.equal(replay.side,1); // the later exit price does not invalidate the earlier replay.
});

test('分组历史不偷看当期或未来，少量样本和成本压力不过关默认观望',()=>{
  const old=Array.from({length:4},(_,i)=>comparable(i));
  const archive=[...old,{...comparable(4),at:w.at},{...comparable(5),at:w.at+day},
    {...comparable(6),price:price(-1)},{...comparable(7),eligible:false},{...comparable(8),kind:'pce'},comparable(1)];
  const h=goldEventHistory('jobs',1,w.confirm,archive);
  assert.equal(h.available,6);
  assert.equal(h.n,4);
  assert.equal(signal({archive}).reason,'too-few');
  assert.equal(signal({archive:Array.from({length:5},(_,i)=>comparable(i,1,.23))}).reason,'weak-history');
  const wins=signal({archive:[...old,comparable(4,1,-.2)]});
  assert.equal(wins.history.winRate,.8);
  assert.equal(wins.history.medianNet,.45);
  assert.equal(wins.history.worstNet,-.35);
  assert.equal(wins.side,1);
});

test('发布包只使用可核验的币安成交窗口，样本可追到发布当天口径',()=>{
  const raw=JSON.parse(readFileSync(new URL('../dist/data/gold-event-study.json',import.meta.url),'utf8'));
  const rows=goldEventArchiveRows(raw);
  assert.equal(rows.length,raw.rows.length);
  assert.ok(rows.length>=60);
  assert.equal(goldEventArchiveRows({...raw,ruleVersion:'other'}).length,0);
  assert.ok(rows.every(e=>e.price.complete&&e.at<raw.generatedAt&&new URL(e.dataSource).protocol==='https:'&&
    ['data.binance.vision','fapi.binance.com'].includes(new URL(e.priceSource).hostname)));
  assert.ok(rows.filter(e=>e.kind.startsWith('auction')).every(e=>!e.eligible&&e.timing==='auction-cutoff'));
  const nfp=rows.find(e=>e.id==='jobs:2026-11');
  assert.deepEqual(nfp.values,vals(-6,144));
  assert.equal(nfp.price.first15Pct,1.942735);
  assert.equal(goldEventHistory('jobs',1,goldEventWindow(nfp.at).confirm,rows).n,4);
});
