import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { goldEventImpact } from '../dist/gold-event-impact.js';
import { goldEventArchiveRows } from '../dist/gold-event-study-core.js';

const day=86_400_000, minute=60_000, at=Date.parse('2026-12-04T13:30:00Z');
const iso=t=>new Date(t).toISOString();
const event={id:'jobs:2026-11',kind:'jobs',at:iso(at)};
const history=(values)=>values.map((first15Pct,i)=>({id:'past:'+i,kind:'jobs',at:iso(at-(i+2)*day),price:{first15Pct}}));

test('已收盘的首 15 分钟按绝对值分档，相同涨跌幅同一强度',()=>{
  for(const [magnitude,tier] of [[0,'low'],[.19,'low'],[.20,'medium'],[.44,'medium'],[.45,'high'],[.79,'high'],[.80,'extreme'],[1.94,'extreme']]){
    for(const sign of [1,-1]){
      const move=sign*magnitude;
      const score=goldEventImpact(event,{now:at+15*minute,price:{first15Pct:move}});
      assert.equal(score.tier,tier);
      assert.equal(score.source,'measured');
      assert.equal(score.pct,move||0);
    }
  }
});

test('发布前只看最近一年同类、已收盘且不同时间的样本，中位数抵抗离群值',()=>{
  const rows=history([.21,-.34,-.48,.45,3.5]);
  const unreliable=[
    {...rows[0],id:'stale',at:iso(at-370*day),price:{first15Pct:4}},
    {...rows[1],id:'duplicate'},
    {...rows[0],id:'future',at:iso(at+day),price:{first15Pct:8}},
    {...rows[0],id:'unclosed',at:iso(at-minute*10),price:{first15Pct:7}},
    {...rows[0],id:'different',kind:'cpi',at:iso(at-day),price:{first15Pct:6}},
    {...rows[0],id:event.id,at:iso(at-10*day),price:{first15Pct:5}},
  ];
  const options={now:at-minute,price:{first15Pct:9}};
  const result=goldEventImpact(event,{...options,history:[...rows,...unreliable]});
  assert.deepEqual(result,{tier:'high',source:'reference',label:'高波动',auction:false,n:5,pct:.45});
  assert.equal(goldEventImpact(event,{...options,history:rows.slice(1)}).source,'thin');
});

test('窗口未收盘或没有实测不沿用参考强度；拍卖保留竞标锚点',()=>{
  const rows=history([1,1,1,1,1]);
  assert.equal(goldEventImpact(event,{now:at,history:rows}).source,'forming');
  assert.equal(goldEventImpact(event,{now:at+14*minute,price:{first15Pct:1},history:rows}).source,'forming');
  assert.equal(goldEventImpact(event,{now:at+15*minute,history:rows}).source,'unavailable');
  assert.equal(goldEventImpact(event,{now:at+16*minute,price:{first15Pct:NaN},history:rows}).tier,'unknown');
  assert.equal(goldEventImpact({...event,kind:'auction10'},{now:at+15*minute,price:{first15Pct:.14}}).auction,true);
});

test('真实档案中 12 月 4 日非农强于多数事件，未来标注明确是历史参考',()=>{
  const archive=goldEventArchiveRows(JSON.parse(readFileSync(new URL('../dist/data/gold-event-study.json',import.meta.url),'utf8')));
  const sample=archive.find(r=>r.id===event.id);
  const now=Date.parse('2026-12-08T00:00:00Z');
  const measured=goldEventImpact(sample,{now,price:sample.price,history:archive});
  assert.deepEqual(measured,{tier:'extreme',source:'measured',label:'剧烈波动',auction:false,n:1,pct:1.94});
  const ref=(kind)=>goldEventImpact({kind,id:kind+':next',at:iso(now+day)},{now,history:archive});
  assert.equal(ref('jobs').tier,'high');
  assert.equal(ref('fomc').tier,'high');
  assert.equal(ref('cpi').tier,'medium');
  assert.equal(ref('auction10').tier,'low');
  assert.equal(ref('auction10').source,'reference');
});
