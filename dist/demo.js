import { DAY } from './engine.js';

function random(seed) {
  let x = seed;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0)/4294967296;
  };
}

function demo(id, label, base, cycle, isCrypto) {
  const rng = random(isCrypto ? 20113 : 47029);
  const from = Date.UTC(2025,5,2), to = Date.UTC(2026,11,4);
  let prev = base;
  const bars = [];
  const round = x => Math.round(x*100)/100;
  for (let t=from; t<=to; t+=DAY) {
    const dow = new Date(t).getUTCDay();
    if (!isCrypto && (dow===0 || dow===6)) continue;
    const i = bars.length;
    const phase = Math.floor(i/54)%cycle.length;
    const d = (rng()-.5) * .016 + Math.sin(i/8)*.002 + cycle[phase];
    const open = round(prev*(1+(rng()-.5)*.004));
    const close = round(open*(1+d*(isCrypto?1.7:1)));
    const high = round(Math.max(open,close)*(1+.001+rng()*.006));
    const low = round(Math.min(open,close)*(1-.001-rng()*.006));
    bars.push({time:t,open,high,low,close,volume:null});
    prev=close;
  }
  return { id,label,kind:'demo',interval:'1d',detail:'合成历史 · 日线',source:'固定随机种子生成，价格与日期均为演练用途。',bars };
}

export const DEMOS = [
  demo('xau-demo','XAU/USD',3350,[.0018,-.0014,.0025,-.0012,.0015,-.0024,.0012,.0019], false),
  demo('btc-demo','BTC/USDT',63000,[.0012,-.0016,.0028,-.0019,.0019,-.0026,.0008,.0011], true),
];
