import { DAY, normalizeBars, timeMs } from './engine.js';

export const QUOTE_REFRESH_MS = 30_000;
export const HISTORY_REFRESH_MS = 300_000;
export const QUOTE_STALE_MS = 180_000;
const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;
const MAX_CLOCK_AHEAD_MS = 90_000;

export const FEEDS = Object.freeze({
  'gold-auto': Object.freeze({
    id:'gold-auto', label:'XAU/USD', kind:'online', interval:'30m', sampled:true, unit:'USD/盎司',
    detail:'近 48 小时 · 30 分钟采样棒',
    source:'XAUS 公开分时采样（约 5 分钟一笔），不是券商原始 K 线。',
    quoteBy:'Gold API', quoteDocs:'https://gold-api.com/docs',
    quoteUrl:'https://api.gold-api.com/price/XAU',
    historyUrl:'https://xaus.com/api/v1/intraday?symbol=xau&hours=48',
  }),
  'btc-auto': Object.freeze({
    id:'btc-auto', label:'BTC/USDT', kind:'online', interval:'1d', sampled:false, unit:'USDT',
    detail:'Binance Spot · 已收盘日线',
    source:'Binance 公开现货日线；排除尚未收盘的最后一根。',
    quoteBy:'Binance Spot', quoteDocs:'https://developers.binance.com/en/docs/products/spot/faqs/market_data_only',
    quoteUrl:'https://data-api.binance.vision/api/v3/aggTrades?symbol=BTCUSDT&limit=1',
    historyUrl:'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=400',
  }),
});

const dataError = () => new Error('行情源返回的数据格式或时间异常。');
const numeric = raw => (typeof raw==='number'||typeof raw==='string') && String(raw).trim()!==''?Number(raw):NaN;
const positive = raw => {
  const price=numeric(raw);
  if(!Number.isFinite(price)||price<=0||price>1e12) throw dataError();
  return price;
};
const checkedTime = (raw, now) => {
  let time;
  try { time=timeMs(raw); } catch { throw dataError(); }
  if(time>now+MAX_CLOCK_AHEAD_MS) throw dataError();
  return time;
};

export function parseReference(id, payload, now=Date.now()) {
  if(id==='gold-auto' && payload?.symbol==='XAU' && payload?.currency==='USD') {
    return { price:positive(payload.price), time:checkedTime(payload.updatedAt,now) };
  }
  if(id==='btc-auto' && Array.isArray(payload) && payload.length===1) {
    const item=payload[0];
    return { price:positive(item?.p), time:checkedTime(item?.T,now) };
  }
  throw dataError();
}

export function refreshDue(lastAttempt, interval, now) {
  return lastAttempt===null || now-lastAttempt>=interval || now<lastAttempt;
}

export function isQuoteStale(quote, now=Date.now()) {
  return !quote || now-quote.time > QUOTE_STALE_MS || quote.time-now>MAX_CLOCK_AHEAD_MS;
}

export function goldSampleBars(payload, now=Date.now()) {
  if(!['xau','xauusd'].includes(String(payload?.symbol).toLowerCase()) ||
    payload?.currency!=='USD' || !Array.isArray(payload.points) || payload.points.length>2000 ||
    payload.data_state?.status==='unavailable') throw dataError();
  const points=payload.points.map(p=>({time:checkedTime(p?.t,now),price:positive(p?.p)}))
    .sort((a,b)=>a.time-b.time);
  if(points.some((p,i)=>i>0 && points[i-1].time===p.time)) throw dataError();
  const blocks=new Map();
  for(const p of points) {
    if(p.time>now || p.time<now-48*60*MINUTE) continue;
    const start=Math.floor(p.time/HALF_HOUR)*HALF_HOUR;
    if(start+HALF_HOUR>now) continue;
    const block=blocks.get(start)??[];
    block.push(p);
    blocks.set(start,block);
  }
  const ready=[];
  for(const [start,p] of blocks) {
    if(p.length<4 || p[0].time-start>7*MINUTE ||
      start+HALF_HOUR-p.at(-1).time>7*MINUTE ||
      p.some((row,i)=>i>0 && row.time-p[i-1].time > 8*MINUTE)) continue;
    const values=p.map(row=>row.price);
    ready.push([start,values[0],Math.max(...values),Math.min(...values),values.at(-1)]);
  }
  if(ready.length<2) throw new Error('完整的黄金采样区间不足。部分时段可能没有报价；不补虚拟 K 线。');
  return { bars:normalizeBars(ready), cached:payload.data_state?.status==='stale' };
}

export function btcClosedBars(payload, now=Date.now()) {
  if (!Array.isArray(payload) || payload.length>500) throw dataError();
  const parsed=[];
  for(const b of payload) {
    if(!Array.isArray(b)||b.length<7 || !Number.isSafeInteger(b[0]) || b[0]%DAY!==0 || b[6]!==b[0]+DAY-1) throw dataError();
    if(b[6]>=now) continue;
    parsed.push(b.slice(0,6));
  }
  if(parsed.length<2) throw new Error('BTC 已收盘日线数量不足。');
  return { bars:normalizeBars(parsed), cached:false };
}

async function publicJson(url, fetcher) {
  const r=await fetcher(url,{
    method:'GET', credentials:'omit', redirect:'error', mode:'cors',
    referrerPolicy:'no-referrer', headers:{Accept:'application/json'}, signal:AbortSignal.timeout(9000),
  });
  if(!r.ok) throw new Error('行情源暂时不可用（HTTP '+r.status+'）。');
  return r.json();
}

export async function fetchOnline(id, part, { fetcher=fetch, now=()=>Date.now() }={}) {
  const feed=Object.hasOwn(FEEDS,id)?FEEDS[id]:null;
  if(!feed || !['quote','history'].includes(part)) throw new Error('未知行情源。');
  const data=await publicJson(part==='quote'?feed.quoteUrl:feed.historyUrl,fetcher);
  const at=now();
  if(part==='quote') return parseReference(id,data,at);
  return id==='gold-auto' ? goldSampleBars(data,at) : btcClosedBars(data,at);
}
