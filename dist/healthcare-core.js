export const HEALTH_UNIVERSE = Object.freeze([
  {symbol:'TEM',name:'Tempus AI',market:'US',track:'诊断与数据',benchmark:'XLV',watch:'区分数据与应用有机增长、并表和经营现金流。',ir:'https://investors.tempus.com/'},
  {symbol:'GEHC',name:'GE HealthCare',market:'US',track:'医学影像',benchmark:'XLV',watch:'看有机订单和利润率；AI 产品不是单列收入。',ir:'https://investor.gehealthcare.com/'},
  {symbol:'HTFL',name:'Heartflow',market:'US',track:'临床辅助诊断',benchmark:'XLV',watch:'看冠脉分析的付费检查量、支付覆盖和净亏损。',ir:'https://ir.heartflow.com/'},
  {symbol:'SDGR',name:'Schrödinger',market:'US',track:'研发软件',benchmark:'XBI',watch:'开发 Bunsen 时常与 Anthropic 合作沟通，未绑定单一模型；看付费部署。',ir:'https://ir.schrodinger.com/'},
  {symbol:'RXRX',name:'Recursion',market:'US',track:'AI 制药',benchmark:'XBI',watch:'看临床数据能否复现，以及烧钱速度和增发稀释。',ir:'https://ir.recursion.com/'},
  {symbol:'BMY',name:'百时美施贵宝',market:'US',track:'大型药企对照',benchmark:'XLV',watch:'与 Anthropic 企业级签约，并另签 Bunsen 软件协议；区分试点与持续使用。',ir:'https://news.bms.com/'},
  {symbol:'3696.HK',code:'03696.HK',name:'英矽智能',market:'HK',track:'AI 制药',watch:'跟踪三期数据、授权到账及稀释；Anthropic 是目标渠道，非已公布伙伴。',ir:'https://ir.insilico.com/'},
  {symbol:'688271.SS',code:'688271.SH',name:'联影医疗',market:'CN',track:'医学影像',watch:'跟踪订单转化与利润，区分设备收入和 AI 收入。',ir:'https://www.sse.com.cn/assortment/stock/list/info/company/index.shtml?COMPANY_CODE=688271'},
  {symbol:'XLV',name:'美国医疗板块 ETF',market:'US',track:'基准',reference:true},
  {symbol:'XBI',name:'美国生物科技 ETF',market:'US',track:'基准',reference:true},
]);

export const HEALTH_MARKETS = Object.freeze({
  US:{currency:'USD',zone:'America/New_York',close:'16:15',label:'美股'},
  HK:{currency:'HKD',zone:'Asia/Hong_Kong',close:'16:25',label:'港股'},
  CN:{currency:'CNY',zone:'Asia/Shanghai',close:'15:15',label:'A 股'},
});

export const HEALTH_EVENT_TYPES = Object.freeze({
  earnings:'财报与指引',commercial:'合同与合作',clinical:'临床',regulatory:'审批与支付',
  financing:'融资',acquisition:'并购',product:'产品',
});
export const HEALTH_THRESHOLDS = Object.freeze({absDay:5, relativeDay:3, recentDays:30, newsLimit:40});
const HEALTH_SOURCE_DOMAINS = [
  'sec.gov','fda.gov','clinicaltrials.gov','cms.gov','hkexnews.hk','sse.com.cn','cninfo.com.cn','nmpa.gov.cn',
  'tempus.com','gehealthcare.com','heartflow.com','schrodinger.com','recursion.com','insilico.com',
  'united-imaging.com','bms.com','anthropic.com',
];
const healthBySymbol = new Map(HEALTH_UNIVERSE.map(x=>[x.symbol,x]));
const validNum = x => typeof x==='number'&&Number.isFinite(x);
const positiveNum = x => validNum(x)&&x>0;
const pctMove = (last,first) => Number((100*(last/first-1)).toFixed(4));
const DAY_MS = 86_400_000;
const utcDayMs = d => Date.parse(d+'T00:00:00Z');
const isDay = x => typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(x)&&
  Number.isFinite(utcDayMs(x))&&new Date(utcDayMs(x)).toISOString().slice(0,10)===x;

export function healthDay(epoch,zone='Asia/Shanghai') {
  return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(epoch);
}
const healthClock = (epoch,zone) => new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(epoch);

export function healthQuoteUrl(symbol,host='query1.finance.yahoo.com') {
  if(!healthBySymbol.has(symbol)||!['query1.finance.yahoo.com','query2.finance.yahoo.com'].includes(host)) throw new Error('unknown provider or symbol');
  return 'https://'+host+'/v8/finance/chart/'+encodeURIComponent(symbol)+'?interval=1d&range=3mo&includePrePost=false';
}

export function parseHealthChart(payload,symbol,now=Date.now()) {
  const item=healthBySymbol.get(symbol), market=HEALTH_MARKETS[item?.market];
  const s=payload?.chart?.result?.[0], m=s?.meta, bar=s?.indicators?.quote?.[0];
  if(!market||m?.symbol!==symbol||m.currency!==market.currency||(m.dataGranularity&&m.dataGranularity!=='1d')||
    !Array.isArray(s.timestamp)||s.timestamp.length>125||!Array.isArray(bar?.close)) throw new Error('invalid daily chart');
  const today=healthDay(now,market.zone), clock=healthClock(now,market.zone);
  const start=m.currentTradingPeriod?.regular?.start*1000, end=m.currentTradingPeriod?.regular?.end*1000;
  const vendorSession=Number.isFinite(start)&&Number.isFinite(end)&&start<end&&end-start<12*60*60_000&&
    healthDay(start,market.zone)===today&&healthDay(end,market.zone)===today;
  const closed=vendorSession ? now>=end+15*60_000 : clock>=market.close;
  const days=new Map();
  for(let i=0;i<s.timestamp.length;i++) {
    const time=s.timestamp[i]*1000, close=bar.close[i], volume=bar.volume?.[i];
    if(!Number.isSafeInteger(time)||time<=0||time>now||!positiveNum(close)) continue;
    const session=healthDay(time,market.zone);
    if(session>today||(session===today&&!closed)) continue;
    days.set(session,{session,close,volume:positiveNum(volume)?volume:null});
  }
  const all=[...days.values()].sort((a,b)=>a.session.localeCompare(b.session));
  const last=all.at(-1), prev=all.at(-2);
  if(!last||!prev) throw new Error('fewer than two completed sessions');
  const prior=all.slice(-21,-1), full=prior.length===20;
  const avg=full&&prior.every(x=>x.volume!==null)?prior.reduce((s,x)=>s+x.volume,0)/20:null;
  return {symbol,session:last.session,currency:market.currency,close:last.close,
    dayPct:pctMove(last.close,prev.close),periodPct:full?pctMove(last.close,prior[0].close):null,
    volumeRatio:avg&&last.volume?Number((last.volume/avg).toFixed(3)):null};
}

function shortText(value,max) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>max) throw new Error('missing or overlong event text');
  return value.trim();
}
export function healthEventKey(event) { return event.source; }
export function healthEvent(input,now=Date.now()) {
  const age=(utcDayMs(healthDay(now))-utcDayMs(input?.date))/DAY_MS;
  if(!isDay(input?.date)||!Number.isFinite(age)||age < -1||age>180) throw new Error('invalid event date');
  if(!Object.hasOwn(HEALTH_EVENT_TYPES,input.type)||typeof input.material!=='boolean') throw new Error('invalid event classification');
  if(!Array.isArray(input.symbols)||input.symbols.length<1||input.symbols.length>8||
    input.symbols.some(x=>!healthBySymbol.has(x)||healthBySymbol.get(x).reference)) throw new Error('invalid event symbols');
  const source = new URL(shortText(input.source,520));
  if(source.protocol!=='https:'||source.username||source.password||source.port||
    !HEALTH_SOURCE_DOMAINS.some(d=>source.hostname===d||source.hostname.endsWith('.'+d))) throw new Error('use an approved primary-source URL');
  for(const key of [...source.searchParams.keys()]) if(key.startsWith('utm_')||key==='_bhlid') source.searchParams.delete(key);
  source.hash='';
  return {date:input.date,symbols:[...new Set(input.symbols)],type:input.type,material:input.material,
    title:shortText(input.title,90),summary:shortText(input.summary,240),next:shortText(input.next,160),source:source.href};
}

export function checkHealthQuote(q,now=Date.now()) {
  const spec=healthBySymbol.get(q?.symbol), market=HEALTH_MARKETS[spec?.market];
  if(!market||q.currency!==market.currency||!isDay(q.session)||q.session>healthDay(now,market.zone)||
    (q.session===healthDay(now,market.zone)&&healthClock(now,market.zone)<market.close)||
    !positiveNum(q.close)||q.close>1e6||!validNum(q.dayPct)||q.dayPct<=-100||q.dayPct>300||
    (q.periodPct!==null&&(!validNum(q.periodPct)||q.periodPct<=-100||q.periodPct>2000))||
    (q.volumeRatio!==null&&(!positiveNum(q.volumeRatio)||q.volumeRatio>1000))) throw new Error('invalid completed-session quote');
  return {symbol:q.symbol,currency:q.currency,session:q.session,close:q.close,dayPct:q.dayPct,
    periodPct:q.periodPct,volumeRatio:q.volumeRatio};
}

export function relativeHealthDay(item,quotes) {
  const q=quotes[item.symbol], b=quotes[item.benchmark];
  return q&&b&&q.session===b.session&&validNum(q.dayPct)&&validNum(b.dayPct)?q.dayPct-b.dayPct:null;
}

export function healthBreadth(quotes,missing=[]) {
  const sample=HEALTH_UNIVERSE.filter(x=>x.market==='US'&&!x.reference);
  const day=sample.map(x=>quotes[x.symbol]?.session).filter(Boolean).sort().at(-1)??null;
  const available=sample.filter(x=>quotes[x.symbol]?.session===day&&!missing.includes(x.symbol));
  const relatives=available.filter(x=>!missing.includes(x.benchmark)).map(x=>relativeHealthDay(x,quotes)).filter(validNum);
  return {day,total:sample.length,available:available.length,up:available.filter(x=>quotes[x.symbol].dayPct>0).length,
    comparable:relatives.length,ahead:relatives.filter(x=>x>0).length};
}

export function mergeHealthSnapshot(previous,{quotes:incoming,events:headlines,missing},now=Date.now()) {
  const quotes={...previous.quotes}, missingSet=new Set(missing);
  for(const q of incoming) {
    if(!quotes[q.symbol]||q.session>=quotes[q.symbol].session) {
      quotes[q.symbol]=q; missingSet.delete(q.symbol);
    } else missingSet.add(q.symbol);
  }
  const names=new Set(previous.events.map(healthEventKey)), events=[...previous.events], newEvents=[];
  for(const h of headlines) {
    const key=healthEventKey(h);
    if(!names.has(key)) { names.add(key); events.push(h); newEvents.push(h); }
  }
  const moves=[];
  for(const x of HEALTH_UNIVERSE.filter(x=>!x.reference)) {
    const q=quotes[x.symbol], prev=previous.quotes[x.symbol];
    if(!prev||!q||q.session<=prev.session||missingSet.has(x.symbol)||
      (utcDayMs(healthDay(now,HEALTH_MARKETS[x.market].zone))-utcDayMs(q.session))/DAY_MS>4||
      Math.abs(q.dayPct)<HEALTH_THRESHOLDS.absDay) continue;
    const relative=relativeHealthDay(x,quotes);
    if(x.benchmark&&(missingSet.has(x.benchmark)||relative===null||Math.sign(relative)!==Math.sign(q.dayPct)||
      Math.abs(relative)<HEALTH_THRESHOLDS.relativeDay)) continue;
    moves.push({symbol:x.symbol,session:q.session,dayPct:q.dayPct,relative});
  }
  events.sort((a,b)=>b.date.localeCompare(a.date));
  return {snapshot:{version:1,checkedAt:new Date(now).toISOString(),quotes,
    events:events.slice(0,HEALTH_THRESHOLDS.newsLimit),missing:[...missingSet]},
    newEvents,materialEvents:newEvents.filter(x=>x.material),moves};
}
