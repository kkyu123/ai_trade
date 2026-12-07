// H-06 / XAUUSDT event study. Thresholds were fixed before collecting the historical windows.
export const GOLD_EVENT_RULES=Object.freeze({
  version:'XAU-E01',symbol:'XAUUSDT',barMs:300_000,confirmMinutes:15,entryMinutes:20,holdMinutes:60,
  minimumReactionPct:.10,minimumMatches:5,minimumWinRate:.70,roundTripCostPct:.15,stressCostPct:.30,
  thresholds:Object.freeze({jobs:50,cpi:.10,pce:.10,fomc:25,auctionYield:2.5,auctionCover:.05}),
});
const R=GOLD_EVENT_RULES, minute=60_000;
const kinds=new Set(['jobs','cpi','pce','fomc','auction10','auction30']);
const mkeys={jobs:['net'],cpi:['mom'],pce:['core-pce-mom'],fomc:['fed-range'],auction10:['high-yield','cover'],auction30:['high-yield','cover']};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const round=(v,d=6)=>+(v.toFixed(d));
const pct=(v,base)=>round((v/base-1)*100);
const parseTime=x=>typeof x==='number'?x:Date.parse(x);
const validPrice=x=>finite(x)&&x>0;
const direction=x=>x<0?-1:x>0?1:0;
const normalizedNum=x=>typeof x==='string'&&/^\d+(\.\d+)?$/.test(x)?+x:x;

export function goldEventWindow(at) {
  const t=parseTime(at);
  if(!Number.isSafeInteger(t)||t<=0||t%R.barMs!==0)return null;
  const confirm=t+R.confirmMinutes*minute,entry=t+R.entryMinutes*minute;
  return {at:t,pre:t-R.barMs,confirm,entry,exit:entry+R.holdMinutes*minute};
}
export function goldEventKlineUrl(at,now=Infinity) {
  const w=goldEventWindow(at);
  if(!w||now<w.confirm)return null;
  const end=Math.min(w.exit,Number.isFinite(now)?Math.floor(now/R.barMs)*R.barMs:w.exit)-1;
  return 'https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=5m&endTime='+end+'&limit='+Math.ceil((end+1-w.pre)/R.barMs);
}
export function goldEventValues(kind,result) {
  if(!kinds.has(kind)||!Array.isArray(result?.measures))return [];
  return mkeys[kind].flatMap(key=>{
    const row=result.measures.find(x=>x.key===key);
    return row?[{key,actual:row.actual,previous:row.previous?.value??null}]:[];
  });
}
export function goldEventClassify(kind,values=[]) {
  if(!kinds.has(kind)||!Array.isArray(values))return {side:null,delta:null,reason:'missing'};
  const value=k=>values.find(x=>x.key===k);
  const main=value(mkeys[kind][0]);
  const counter=value('cover');
  const extract=x=>kind==='fomc'&&Array.isArray(x)&&x.length===2&&x.every(finite)&&x[0]<=x[1]?x[1]:x;
  const a=extract(main?.actual),p=extract(main?.previous);
  if(!finite(a)||!finite(p)||kind==='fomc'&&(!Array.isArray(main.actual)||!Array.isArray(main.previous)))return {side:null,delta:null,reason:'missing'};
  const auction=kind.startsWith('auction');
  const delta=round((a-p)*(auction||kind==='fomc'?100:1));
  if(auction){
    if(!finite(counter?.actual)||!finite(counter?.previous))return {side:null,delta,reason:'missing'};
    const coverDelta=round(counter.actual-counter.previous);
    const agreed=Math.abs(delta)>=R.thresholds.auctionYield&&Math.abs(coverDelta)>=R.thresholds.auctionCover&&direction(coverDelta)===-direction(delta);
    return {side:agreed?-direction(delta):0,delta,coverDelta,reason:agreed?'aligned':'mixed'};
  }
  return {side:Math.abs(delta)>=R.thresholds[kind]?-direction(delta):0,delta,reason:Math.abs(delta)>=R.thresholds[kind]?'aligned':'small'};
}

// Use transaction candles only, and validate exactly the continuous segment consumed.
export function goldEventPrices(rows,at,now=Date.now()) {
  const w=goldEventWindow(at);
  if(!w||!Array.isArray(rows)||now<w.confirm)return null;
  const until=Math.min(Math.floor(now/R.barMs)*R.barMs,w.exit), bars=new Map();
  for(const row of rows){
    if(!Array.isArray(row))continue;
    const t=normalizedNum(row[0]);
    if(!Number.isSafeInteger(t)||t<w.pre||t>=until||t%R.barMs!==0)continue;
    if(bars.has(t))return null;
    const [o,h,l,c]=row.slice(1,5).map(normalizedNum);
    const closeTime=normalizedNum(row[6]);
    if(closeTime!==t+R.barMs-1||closeTime>=now||![o,h,l,c].every(validPrice)||h<Math.max(o,c,l)||l>Math.min(o,c,h))return null;
    bars.set(t,{o,h,l,c});
  }
  for(let t=w.pre;t<w.confirm;t+=R.barMs)if(!bars.has(t))return null;
  const base=bars.get(w.pre).c,confirmed=bars.get(w.confirm-R.barMs).c;
  let complete=until===w.exit;
  if(complete)for(let t=w.confirm;t<w.exit;t+=R.barMs)if(!bars.has(t)){complete=false;break;}
  let latest=confirmed;
  for(let t=w.confirm;t<until&&bars.has(t);t+=R.barMs)latest=bars.get(t).c;
  return {base,confirmed,latest,entry:complete?bars.get(w.entry).o:null,
    exit:complete?bars.get(w.exit-R.barMs).c:null,complete,first15Pct:pct(confirmed,base),
    holdPct:complete?pct(bars.get(w.exit-R.barMs).c,bars.get(w.entry).o):null};
}
function archivePrice(p){
  if(!p||![p.base,p.confirmed,p.entry,p.exit].every(validPrice))return null;
  return {base:p.base,confirmed:p.confirmed,latest:p.exit,entry:p.entry,exit:p.exit,complete:true,
    first15Pct:pct(p.confirmed,p.base),holdPct:pct(p.exit,p.entry)};
}
function median(values){
  const a=[...values].sort((x,y)=>x-y);
  return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null;
}
export function goldEventArchiveRows(data) {
  if(data?.version!==1||data.ruleVersion!==R.version||data.symbol!==R.symbol||!Array.isArray(data.rows)||data.rows.length>300)return [];
  const seen=new Set();
  return data.rows.flatMap(x=>{
    const p=archivePrice(x?.price),w=goldEventWindow(x?.at);
    if(!p||!w||!kinds.has(x.kind)||typeof x.id!=='string'||seen.has(x.id)||!Array.isArray(x.values))return [];
    seen.add(x.id);
    return [{...x,price:p,eligible:x.eligible===true}];
  });
}
export function goldEventHistory(kind,side,before,archive) {
  const filtered=(Array.isArray(archive)?archive:[]).filter(e=>{
    const w=goldEventWindow(e.at);
    return e.kind===kind&&w&&w.exit<=before&&e.price?.complete&&finite(e.price.holdPct)&&finite(e.price.first15Pct);
  }).sort((a,b)=>parseTime(a.at)-parseTime(b.at));
  const rows=[...new Map(filtered.map(e=>[e.id,e])).values()];
  const matches=side===1||side===-1?rows.filter(e=>e.eligible===true&&goldEventClassify(e.kind,e.values).side===side
    &&e.price.first15Pct*side>=R.minimumReactionPct):[];
  const gross=matches.map(e=>side*e.price.holdPct);
  const net=gross.map(x=>round(x-R.roundTripCostPct));
  const hits=net.filter(x=>x>0).length;
  return {rows,matches,available:rows.length,n:net.length,hits,winRate:net.length?hits/net.length:null,
    medianNet:median(net),stressMedian:median(gross.map(x=>round(x-R.stressCostPct))),
    worstNet:net.length?Math.min(...net):null,baselineMedian:median(rows.map(e=>e.price.holdPct))};
}
export function goldEventAssess({event,values=[],price=null,archive=[],now=Date.now(),knownAt=null,retrospective=false}={}) {
  const w=goldEventWindow(event?.at),macro=goldEventClassify(event?.kind,values);
  const history=goldEventHistory(event?.kind,macro.side,w?.confirm??0,archive);
  const stop=price?.base??null;
  const answer=(reason,side=0)=>({side,reason,w,macro,history,stop,price,retrospective:retrospective||Boolean(w&&now>=w.entry)});
  if(!w)return answer('schedule');
  if(now<w.at)return answer('before-release');
  if(!retrospective&&(!finite(knownAt)||knownAt<w.at||knownAt>now))return answer('awaiting-data');
  if(macro.side===null)return answer('missing-input');
  if(now<w.confirm)return answer('awaiting-close');
  if(!price||!finite(price.first15Pct))return answer('quotes-missing');
  if(macro.side===0)return answer('no-data-direction');
  if(price.first15Pct*macro.side<R.minimumReactionPct)return answer('not-confirmed');
  if(retrospective&&event.eligible!==true)return answer('reference-only');
  if(!retrospective&&knownAt>=w.entry)return answer('late-data');
  if(!retrospective&&now>=w.entry)return answer('expired');
  if(!retrospective&&finite(price.latest)&&finite(stop)&&(price.latest-stop)*macro.side<=0)return answer('invalidated');
  if(history.n<R.minimumMatches)return answer('too-few');
  if(history.winRate<R.minimumWinRate||history.medianNet<=0||history.stressMedian<=0)return answer('weak-history');
  return answer('supported',macro.side);
}
