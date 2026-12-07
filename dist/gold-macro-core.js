// Shared by the browser, local preview, and the hosted Worker. All dates in data are UTC.
const macroBls = 'https://www.bls.gov/schedule/news_release/';
const macroFed = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';
const macroBea = 'https://www.bea.gov/news/schedule';
const macroTreasury = 'https://www.treasurydirect.gov/auctions/upcoming/';
const macroTopics = Object.freeze({
  jobs: {name:'美国非农就业', group:'jobs', badge:'就业', source:'美国劳工统计局', calendar:macroBls+'empsit.htm',
    impact:'就业和失业率会影响市场对下一步利率的判断。还要看前值修订，避免只看新增就业一个数字。'},
  cpi: {name:'美国 CPI', group:'inflation', badge:'通胀', source:'美国劳工统计局', calendar:macroBls+'cpi.htm',
    impact:'总体和核心通胀若偏离市场预期，可能带动美元、实际利率和黄金同时波动。'},
  pce: {name:'美国 PCE 通胀', group:'inflation', badge:'通胀', source:'美国经济分析局', calendar:macroBea,
    impact:'美联储以总体 PCE 通胀衡量其 2% 目标。核心 PCE 有助于观察较持久的通胀压力。'},
  fomc: {name:'美联储利率决议', group:'rates', badge:'利率', source:'美联储', calendar:macroFed,
    impact:'同时看目标利率、声明、经济预测及发布会。政策利率不是美债收益率，维持利率也可能引发波动。'},
  auction10: {name:'美国 10 年期国债拍卖', group:'bonds', badge:'美债', source:'美国财政部', calendar:macroTreasury,
    impact:'得标最高收益率和投标倍数反映本次拍卖的定价和需求。比较同期市场收益率，不把单笔拍卖当成黄金方向信号。'},
  auction30: {name:'美国 30 年期国债拍卖', group:'bonds', badge:'美债', source:'美国财政部', calendar:macroTreasury,
    impact:'长债拍卖可能扰动长端收益率与期限溢价。结果时间以财政部为准，倒计时指的是竞标截止。'},
});
const macroFilters = Object.freeze([['all','全部事件'],['jobs','就业'],['inflation','通胀'],['rates','利率'],['bonds','美债']]);
const macroMonths = Object.freeze(['January','February','March','April','May','June','July','August','September','October','November','December']);
const macroMonthIndex = new Map(macroMonths.flatMap((m,i)=>[[m.toLowerCase(),i+1],[m.slice(0,3).toLowerCase(),i+1], [m==='September'?'sept':m.toLowerCase(),i+1]]));
const macroEt = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const macroBj = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const macroParts = (fmt,value)=>Object.fromEntries(fmt.formatToParts(value).map(({type,value})=>[type,value]));
const macroDateKey = (fmt,value)=>{
  const p=macroParts(fmt,value);
  return p.year+'-'+p.month+'-'+p.day;
};
const macroPad = n=>String(n).padStart(2,'0');
const macroIsoTime = value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))return false;
  const t=Date.parse(value);
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===value.slice(0,19);
};
const macroMonthNum = value=>macroMonthIndex.get(String(value).trim().toLowerCase().replace(/\.$/,''))??null;
const macroMacroDay = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const macroMacroPeriod = /^\d{4}-(?:0[1-9]|1[0-2])(?:-\d{2})?$/;
const macroValue = v=>typeof v==='number'&&Number.isFinite(v)||Array.isArray(v)&&v.length===2&&v.every(x=>typeof x==='number'&&Number.isFinite(x))&&v[0]<=v[1];
const macroOfficialHosts = new Set(['www.bls.gov','blsmon1.bls.gov','api.bls.gov','www.bea.gov','apps.bea.gov','www.federalreserve.gov','www.treasurydirect.gov','api.fiscaldata.treasury.gov','fiscaldata.treasury.gov','fred.stlouisfed.org','alfred.stlouisfed.org']);

function macroOfficialUrl(value) {
  try {
    const u=new URL(value);
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&macroOfficialHosts.has(u.hostname)?u.href:null;
  } catch { return null; }
}
function macroEtTimestamp(day, time) {
  if(!macroMacroDay.test(day)||!/^\d{2}:\d{2}$/.test(time)) return null;
  const [y,m,d]=day.split('-').map(Number), [h,min]=time.split(':').map(Number);
  const wall=Date.UTC(y,m-1,d,h,min);
  if(y<1900||m<1||m>12||h>23||min>59||new Date(wall).toISOString().slice(0,10)!==day) return null;
  let t=wall+5*3_600_000;
  for(let attempt=0;attempt<3;attempt++) {
    const p=macroParts(macroEt,t);
    const delta=wall-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);
    if(delta===0) return new Date(t).toISOString();
    t+=delta;
  }
  return null;
}
function macroClock12(value) {
  const p=String(value).trim().match(/^(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?$/i);
  if(!p||+p[2]>59||+p[1]>(p[3]?12:23)||p[3]&&+p[1]<1) return null;
  return macroPad(p[3]? (+p[1]%12)+(p[3].toLowerCase()==='p'?12:0):+p[1])+':'+p[2];
}
function macroShiftMonth(key,delta) {
  if(!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(key)||!Number.isInteger(delta)) return null;
  const [y,m]=key.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7);
}
function macroYearAgoDate(day) {
  if(!macroMacroDay.test(day)) return null;
  const [y,m,d]=day.split('-').map(Number);
  const last=new Date(Date.UTC(y-1,m,0)).getUTCDate();
  return String(y-1)+'-'+macroPad(m)+'-'+macroPad(Math.min(last,d));
}
function macroEvent({kind,period,at,timing='release',calendar=macroTopics[kind]?.calendar,releaseUrl=null,ref=null}) {
  if(!Object.hasOwn(macroTopics,kind)||!macroMacroPeriod.test(period)||!macroIsoTime(at)||!['release','usual','bid-close'].includes(timing)) return null;
  const official=macroOfficialUrl(calendar);
  if(!official) return null;
  return {id:kind+':'+period+(ref?':'+ref:''),kind,period,at,timing,calendar:official,releaseUrl:macroOfficialUrl(releaseUrl),...(ref?{ref}:{}),result:null};
}
function macroMeasure(key,label,unit,value,previous=null,yearAgo=null,places) {
  const normalize=obs=>obs&&typeof obs.period==='string'&&macroValue(obs.value)
    ? {period:obs.period,value:obs.value,...(macroOfficialUrl(obs.source)?{source:macroOfficialUrl(obs.source)}:{})}
    : null;
  return {key,label,unit,actual:macroValue(value)?value:null,previous:normalize(previous),yearAgo:normalize(yearAgo),
    ...(Number.isInteger(places)&&places>=0&&places<=3?{places}:{})};
}
function macroJoinEvents(existing=[],updates=[]) {
  const all=new Map(existing.map(e=>[e.id,e]));
  for(const e of updates) {
    if(!e||!Object.hasOwn(macroTopics,e.kind)||!macroIsoTime(e.at)) continue;
    const old=all.get(e.id);
    all.set(e.id,{...old,...e,releaseUrl:e.releaseUrl??old?.releaseUrl??null,result:e.result??old?.result??null});
  }
  return [...all.values()].sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
}
function macroCompare(metric, baseline) {
  if(!baseline||!macroValue(metric?.actual)||!macroValue(baseline.value)) return null;
  if(metric.unit==='range') {
    if(!Array.isArray(metric.actual)||!Array.isArray(baseline.value)) return null;
    const left=Math.round(100*(metric.actual[0]-baseline.value[0]));
    const right=Math.round(100*(metric.actual[1]-baseline.value[1]));
    return {value:right, unit:'bp', basis:left===right?'目标区间':'区间上限'};
  }
  if(typeof metric.actual!=='number'||typeof baseline.value!=='number') return null;
  const decimals=metric.unit==='thousand'?0:metric.unit==='auction-yield'?1:metric.unit==='ratio'?2:1;
  const change=metric.actual-baseline.value;
  return {value:+(change*(metric.unit==='auction-yield'?100:1)).toFixed(decimals),
    unit:metric.unit==='auction-yield'?'bp':metric.unit==='percent'?'pp':metric.unit,basis:null};
}
function macroCountdown(at,now=Date.now()) {
  const s=Math.ceil((Date.parse(at)-now)/1000);
  if(!Number.isFinite(s)||s<=0) return null;
  return [Math.floor(s/86400),Math.floor(s/3600)%24,Math.floor(s/60)%60,s%60];
}
function macroFormatBj(at,withYear=false) {
  const t=typeof at==='number'?at:Date.parse(at);
  if(!Number.isFinite(t)) return '—';
  const b=macroParts(macroBj,t);
  return (withYear?b.year+'-':'')+b.month+'-'+b.day+' '+b.hour+':'+b.minute;
}
function macroFormatEt(at) {
  const t=typeof at==='number'?at:Date.parse(at);
  if(!Number.isFinite(t)) return '—';
  const p=macroParts(macroEt,t);
  return p.month+'-'+p.day+' '+p.hour+':'+p.minute+' 美东';
}
function macroEventStatus(e,now=Date.now()) {
  if(Date.parse(e.at)>now) return 'scheduled';
  return e.result&&macroIsoTime(e.result.syncedAt)&&Date.parse(e.result.syncedAt)<=now?'published':'awaiting';
}
export const GoldMacro=Object.freeze({
  topics:macroTopics,filters:macroFilters,months:macroMonths,monthNum:macroMonthNum,etTimestamp:macroEtTimestamp,clock12:macroClock12,
  officialUrl:macroOfficialUrl,event:macroEvent,measure:macroMeasure,joinEvents:macroJoinEvents,shiftMonth:macroShiftMonth,yearAgoDate:macroYearAgoDate,
  compare:macroCompare,countdown:macroCountdown,formatBj:macroFormatBj,formatEt:macroFormatEt,eventStatus:macroEventStatus,
  etDay:value=>macroDateKey(macroEt,value),periodPattern:macroMacroPeriod,isInstant:macroIsoTime
});
