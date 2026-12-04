import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMOS } from '../dist/demo.js';
import { breakoutSignals, DAY, importMarket, intervalOf, localBounds, measureRisk, normalizeBars, replay, timeMs } from '../dist/engine.js';

const origin = Date.UTC(2026,0,1);
const make = prices => prices.map((price,i)=>({
  time:origin+i*DAY,open:price,high:price,low:price,close:price,volume:0,
}));
const closeTo=(obs,exp,eps=1e-9)=>assert.ok(Math.abs(obs-exp)<eps,obs+' != '+exp);

test('日期、UTC 偏移量、秒与毫秒使用统一开盘时点；拒绝无时区和错误日期',()=>{
  assert.equal(timeMs('2026-01-01'),origin);
  assert.equal(timeMs('2026-01-01T08:00:00+08:00'),origin);
  assert.equal(timeMs(origin/1000),origin);
  assert.equal(timeMs(origin),origin);
  assert.throws(()=>timeMs('2026-01-01 08:00:00'),/时间/u);
  assert.throws(()=>timeMs('2026-02-29'),/时间/u);
  assert.equal(localBounds('2026-01-02','2026-01-02').start, origin+16*3_600_000);
  assert.throws(()=>localBounds('2026-01-02','2026-01-01'),/晚于/u);
});

test('UTF-8 BOM、中文表头、引号及未排序 CSV，交易量字段为空时保留缺值',()=>{
  const [d]=importMarket('\uFEFF"日期","开盘",最高,最低,收盘,成交量\r\n2026-01-02,"104",106,103,105,11\r\n2026-01-01,100,105,99,104,\r\n','练习.csv');
  assert.equal(d.label,'练习.csv'); assert.equal(d.interval,'1d');
  assert.deepEqual(d.bars.map(r=>[r.time,r.close,r.volume]),[[origin,104,null],[origin+DAY,105,11]]);
  const [tsv]=importMarket('time\topen\thigh\tlow\tclose\n2026-01-01\t1\t2\t1\t2\n2026-01-02\t2\t3\t1\t2','file.tsv');
  assert.equal(tsv.bars.length,2);
});

test('仓库 K 线字典格式、多组行情和时间字段别名',()=>{
  const raw=[[origin/1000,10,11,8,9,2],[origin/1000+86400,9,12,9,11,3]];
  const sets=importMarket(JSON.stringify({'daily:test:one':{c:raw,pair:'ONE',interval:'1d'},'daily:test:two':{c:raw,pair:'TWO'}}),'klines.json');
  assert.deepEqual(sets.map(d=>[d.label,d.interval,d.bars.length]),[['ONE','1d',2],['TWO','1d',2]]);
  assert.equal(normalizeBars([{date:'2026-01-01',o:2,h:2,l:1,c:1},{time:'2026-01-02',o:1,h:2,l:1,c:2}])[0].close,1);
});

test('无表头、字段重复、错误 OHLC 与重复 K 线明确拒绝',()=>{
  assert.throws(()=>importMarket('time,o,h,l,c,c\n2026-01-01,1,2,1,1,1'),/重复/u);
  assert.throws(()=>importMarket('time,o,h,l,c\n2026-01-01,2,1,1,2\n2026-01-02,1,2,1,1'),/OHLC/u);
  assert.throws(()=>importMarket('time,o,h,l,c\n2026-01-01,1,2,1,1\n2026-01-01,1,2,1,1'),/重复开盘/u);
  assert.throws(()=>importMarket('time,o,h,l\n2026-01-01,1,2,1'),/表头/u);
});

test('未来价格修改不改动以前的信号；周线窗口前缀预热',()=>{
  const bars=DEMOS[0].bars;
  const opts={entry:20,exit:10,week:20,daily:true};
  const earlier=breakoutSignals(bars.slice(0,310),opts);
  const full=breakoutSignals(bars,opts);
  assert.deepEqual(full.slice(0,310),earlier);
  assert.ok(earlier.some(r=>r.weekReady));
  assert.ok(!earlier.slice(0,90).some(r=>r.weekReady));
});

test('信号后的下一根开盘、窗口末价、买卖成本及两基准',()=>{
  const bars=make([80,90,100,120,119,105,130,110]);
  const run=replay(bars,{entry:2,exit:2,week:20,bp:10,starting:1000,daily:false,delay:1});
  const [plain,hold,cash]=run.variants;
  assert.deepEqual(run.variants.map(x=>x.mode),['plain','hold','cash']);
  assert.equal(plain.trades[0].entrySignalTime,bars[2].time);
  assert.equal(plain.trades[0].entryTime,bars[3].time);
  assert.equal(plain.trades[0].exitSignalTime,bars[5].time);
  assert.equal(plain.trades[0].exitTime,bars[6].time);
  closeTo(plain.trades[0].net,1000/(120*1.001)*(130*.999-120*1.001));
  closeTo(cash.net,0);
  closeTo(hold.value,1000/(80*1.001)*110*.999);
});

test('回放末根排除、延迟成交和日线过滤均参与输出',()=>{
  const bars=DEMOS[0].bars;
  const opts={entry:20,exit:10,week:20,bp:10,delay:2,dropLast:true,daily:true};
  const r=replay(bars,opts);
  assert.equal(r.last,bars.at(-2).time);
  assert.ok(r.weeklyReady);
  assert.equal(r.variants.length,4);
  for (const t of r.variants[0].trades) {
    assert.equal(bars.findIndex(b=>b.time===t.entryTime)-bars.findIndex(b=>b.time===t.entrySignalTime),2);
  }
  assert.equal(intervalOf(make([80,90,100,110])),'1d');
});

test('模拟做空费用、压力和名义敞口正确；价格方向出错时报错',()=>{
  const x={direction:'short',capital:10000,entry:3800,stop:3830,target:3730,riskPct:.5,capPct:100,step:.01,bp:8,carry:0,gap:50};
  const r=measureRisk(x);
  assert.equal(r.quantity,1.38);
  closeTo(r.stopLoss,49.82352); closeTo(r.reward,88.28688);
  assert.ok(r.stressLoss>r.maxRisk);
  const capped=measureRisk({...x,capPct:1});
  assert.equal(capped.quantity,.02); assert.equal(capped.capBinds,true);
  const long=measureRisk({...x,direction:'long',stop:3770,target:3870,gap:100,carry:3});
  assert.ok(long.stressLoss>long.stopLoss && long.breakEven>x.entry);
  assert.throws(()=>measureRisk({...x,direction:'long'}),/做多/u);
});
