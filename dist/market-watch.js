export const HOUR = 3_600_000;
const FIVE = 300_000;
const TOLERANCE = 90_000;
export const GOLD_SYMBOL = 'XAUUSDT';
export const WATCH_RULES = Object.freeze({ goldHourPct:1, goldRangeHours:24, stockHourPct:2, stockDayPct:4 });
export const AI_WATCH = Object.freeze([
  Object.freeze({symbol:'NVDA', name:'英伟达', group:'AI 龙头'}),
  Object.freeze({symbol:'AMD', name:'AMD', group:'AI 龙头'}),
  Object.freeze({symbol:'AVGO', name:'博通', group:'AI 龙头'}),
  Object.freeze({symbol:'GOOGL', name:'Alphabet A', group:'AI 龙头'}),
  Object.freeze({symbol:'SOXX', name:'半导体 ETF', group:'行业基准'}),
]);

const pct = (last, first) => 100*(last/first-1);
const limitHit = (change, threshold) => Number.isFinite(change) && Math.abs(change)+1e-9>=threshold;
const direction = x => x>0?'up':'down';
const checked = x => typeof x==='number' && Number.isFinite(x) && x>0;

export function goldHourActivity(bars, takerByStart, now=Date.now()) {
  const last=bars.at(-1), prev=bars.at(-2);
  if(!last) return null;
  const end=last.time+HOUR, fresh=end===Math.floor(now/HOUR)*HOUR;
  const contiguous=prev?.time===last.time-HOUR;
  const movePct=contiguous?pct(last.close,prev.close):null;
  const prior=bars.slice(-(WATCH_RULES.goldRangeHours+1),-1);
  const exact=prior.length===WATCH_RULES.goldRangeHours &&
    prior.every((b,i)=>b.time===last.time-(prior.length-i)*HOUR);
  const high=exact?Math.max(...prior.map(b=>b.high)):null;
  const low=exact?Math.min(...prior.map(b=>b.low)):null;
  const buy=takerByStart.get(last.time);
  const buyPct=Number.isFinite(buy)&&last.volume>0?100*buy/last.volume:null;
  const signals=[];
  if(fresh && limitHit(movePct,WATCH_RULES.goldHourPct)) signals.push('hour-'+direction(movePct));
  if(fresh && exact && last.close>high) signals.push('range-up');
  if(fresh && exact && last.close<low) signals.push('range-down');
  return {end,close:last.close,movePct,buyPct,high,low,fresh,signals};
}

const etDate = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const etClock = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const when = seconds => Number.isSafeInteger(seconds)&&seconds>0?seconds*1000:NaN;

// Yahoo chart is a reference feed. Only continuous, completed regular-session
// five-minute bars from a single New York trading date feed the hourly rule.
export function equityActivity(payload, symbol, now=Date.now()) {
  const s=payload?.chart?.result?.[0], m=s?.meta;
  const quoteTime=when(m?.regularMarketTime);
  if(m?.symbol!==symbol || m?.currency!=='USD'||!checked(m?.regularMarketPrice) ||
    !Number.isFinite(quoteTime)||quoteTime>now+TOLERANCE) throw new Error('美股报价格式或源时间异常');
  const reported=m.tradingPeriods?.regular??m.tradingPeriods;
  const periods=(Array.isArray(reported)?reported.flat(1):[]).concat(m.currentTradingPeriod?.regular??[])
    .map(p=>({open:when(p?.start),end:when(p?.end)}))
    .filter(p=>p.open<p.end && p.end-p.open<=7*HOUR);
  const quotePeriod=periods.find(p=>quoteTime>=p.open&&quoteTime<=p.end+TOLERANCE);
  const {open,end}=quotePeriod??{};
  const sameSession=!!quotePeriod;
  const recentClose=sameSession&&quoteTime>=end-5*60_000&&quoteTime<=end+TOLERANCE&&now>=end&&now-end<=70*60_000;
  const active=periods.some(p=>now>=p.open&&now<p.end);
  const quoteFresh=now-quoteTime<=15*60_000;
  const session=active?'regular':recentClose?'recent-close':'closed';
  const sessionKey=etDate.format(quoteTime);
  const closes=s?.indicators?.quote?.[0]?.close;
  const candles=Array.isArray(s?.timestamp)&&Array.isArray(closes)&&s.timestamp.length<=600?s.timestamp
    .map((t,i)=>({time:when(t),close:closes[i]}))
    .filter(x=>Number.isFinite(x.time)&&x.time<=now&&x.time<=quoteTime+TOLERANCE&&checked(x.close))
    .sort((a,b)=>a.time-b.time):[];
  const prior=candles.findLast(c=>etDate.format(c.time)<sessionKey&&etClock.format(c.time)>='09:30'&&etClock.format(c.time)<='16:00');
  const vendorPct=typeof m.regularMarketChangePercent==='number'&&Number.isFinite(m.regularMarketChangePercent)
    ? m.regularMarketChangePercent:null;
  const dayPct=vendorPct??(prior?pct(m.regularMarketPrice,prior.close):null);
  const window=sameSession?candles.filter(c=>c.time>=open&&c.time+FIVE<=Math.min(now,end)):[];
  const tail=window.slice(-13);
  const hourly=tail.length===13&&tail.every((c,i)=>i===0||c.time===tail[i-1].time+FIVE)&&now-tail.at(-1).time-FIVE<=(recentClose?70:15)*60_000;
  const hourPct=hourly?pct(tail.at(-1).close,tail[0].close):null;
  const flags=[];
  if((session==='regular'&&quoteFresh&&sameSession)||recentClose) {
    if(limitHit(hourPct,WATCH_RULES.stockHourPct)) flags.push('hour-'+direction(hourPct));
    if(limitHit(dayPct,WATCH_RULES.stockDayPct)) flags.push('day-'+direction(dayPct));
  }
  return {symbol,price:m.regularMarketPrice,quoteTime,session,sessionKey,quoteFresh,
    dayPct,daySource:vendorPct===null?(prior?'prior-5m-close':'unavailable'):'provider-regular-change',
    hourPct,hourEnd:hourly?tail.at(-1).time+FIVE:null,flags};
}

export function equitiesWidgetURL() {
  const groups=['AI 龙头','行业基准'].map(group=>({name:group,originalName:group,symbols:AI_WATCH.filter(s=>s.group===group)
    .map(s=>({name:'NASDAQ:'+s.symbol,displayName:s.name+' · '+s.symbol}))}));
  const url = new URL('https://www.tradingview-widget.com/embed-widget/market-quotes/');
  url.searchParams.set('locale','zh_CN');
  url.hash=encodeURIComponent(JSON.stringify({width:'100%',height:'100%',colorTheme:'dark',
    backgroundColor:'#151e2c',isTransparent:true,showSymbolLogo:true,locale:'zh_CN',symbolsGroups:groups}));
  return url.href;
}
